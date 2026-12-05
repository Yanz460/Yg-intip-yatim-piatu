
"use strict";

const db = require("./database");
const usersModule = require("./users");
const registry = require("./registry");

function getPool() {
  if (typeof db.query !== "function") {
    throw new Error("Database query function is unavailable.");
  }
  return db;
}

function normalizePage(value, fallback = 1) {
  const number = Number.parseInt(value, 10);
  return Number.isInteger(number) && number > 0 ? number : fallback;
}

function normalizeLimit(value, fallback = 10) {
  const number = Number.parseInt(value, 10);
  return Number.isInteger(number)
    ? Math.min(Math.max(number, 1), 100)
    : fallback;
}

function normalizeSearch(value) {
  return String(value || "").trim().slice(0, 100);
}

function normalizeStatus(value) {
  const status = String(value || "").trim().toLowerCase();

  if (!status) return "";

  const allowed = ["active", "disabled", "maintenance", "suspended"];

  if (!allowed.includes(status)) {
    throw new Error("Invalid status filter.");
  }

  return status;
}

function normalizeUserStatus(value) {
  const status = String(value || "").trim().toLowerCase();

  if (!["active", "suspended"].includes(status)) {
    throw new Error("User status must be active or suspended.");
  }

  return status;
}

function normalizeToolStatus(value) {
  const status = String(value || "").trim().toLowerCase();

  if (!["active", "disabled", "maintenance"].includes(status)) {
    throw new Error("Invalid endpoint status.");
  }

  return status;
}

function escapeLike(value) {
  return value.replace(/[\\%_]/g, "\\$&");
}

async function overview() {
  const database = getPool();

  const [rows] = await database.query(`
    SELECT
      (SELECT COUNT(*) FROM users) AS totalUsers,
      (SELECT COUNT(*) FROM users WHERE status = 'active') AS activeUsers,
      (SELECT COUNT(*) FROM usage_logs) AS totalRequests,
      (SELECT COUNT(*) FROM api_keys WHERE status = 'active') AS activeKeys
  `);

  const result = rows[0] || {};

  return {
    totalUsers: Number(result.totalUsers || 0),
    activeUsers: Number(result.activeUsers || 0),
    totalRequests: Number(result.totalRequests || 0),
    activeKeys: Number(result.activeKeys || 0)
  };
}

async function listUsers(options = {}) {
  const database = getPool();

  const page = normalizePage(options.page);
  const limit = normalizeLimit(options.limit);
  const search = normalizeSearch(options.search);
  const offset = (page - 1) * limit;

  const where = [];
  const params = [];

  if (search) {
    where.push("(u.name LIKE ? OR u.email LIKE ?)");
    const term = `%${escapeLike(search)}%`;
    params.push(term, term);
  }

  const whereSql = where.length
    ? `WHERE ${where.join(" AND ")}`
    : "";

  const [countRows] = await database.query(
    `SELECT COUNT(*) AS total FROM users u ${whereSql}`,
    params
  );

  const total = Number(countRows[0]?.total || 0);

  const [rows] = await database.query(
    `
      SELECT
        u.id,
        u.name,
        u.email,
        u.role,
        u.status,
        u.plan,
        u.remaining_limit,
        u.created_at,
        u.plan_expires_at,
        (
          SELECT COUNT(*)
          FROM api_keys ak
          WHERE ak.user_id = u.id
            AND ak.status = 'active'
        ) AS active_keys
      FROM users u
      ${whereSql}
      ORDER BY u.created_at DESC
      LIMIT ? OFFSET ?
    `,
    [...params, limit, offset]
  );

  return {
    users: rows.map(user => ({
      ...user,
      remaining_limit: Number(user.remaining_limit || 0),
      active_keys: Number(user.active_keys || 0)
    })),
    page,
    limit,
    total,
    totalPages: Math.max(1, Math.ceil(total / limit))
  };
}

async function createUser(payload, actor) {
  if (!payload || typeof payload !== "object") {
    throw new Error("Invalid user payload.");
  }

  const name = String(payload.name || "").trim();
  const email = String(payload.email || "").trim().toLowerCase();
  const password = String(payload.password || "");
  const plan = String(payload.plan || "free").trim().toLowerCase();

  if (name.length < 2 || name.length > 80) {
    throw new Error("Name must contain 2–80 characters.");
  }

  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) {
    throw new Error("Invalid email address.");
  }

  if (password.length < 10 || password.length > 128) {
    throw new Error("Password must contain 10–128 characters.");
  }

  if (!["free", "premium"].includes(plan)) {
    throw new Error("Unsupported account plan.");
  }

  if (typeof usersModule.createUser !== "function") {
    throw new Error("User creation service is unavailable.");
  }

  return usersModule.createUser({
    name,
    email,
    password,
    plan,
    role: "user",
    created_by: actor?.id || null
  });
}

async function updateUser(userId, payload, actor) {
  if (!userId) throw new Error("User ID is required.");

  const database = getPool();

  const [rows] = await database.query(
    "SELECT id, role, status FROM users WHERE id = ? LIMIT 1",
    [userId]
  );

  const target = rows[0];

  if (!target) throw new Error("User not found.");

  if (String(target.role).toLowerCase() === "owner") {
    throw new Error("Owner accounts cannot be changed here.");
  }

  if (String(target.id) === String(actor?.id)) {
    throw new Error("You cannot modify your own account here.");
  }

  const status = normalizeUserStatus(payload?.status);

  if (typeof usersModule.updateUser === "function") {
    return usersModule.updateUser(userId, { status });
  }

  await database.query(
    "UPDATE users SET status = ? WHERE id = ?",
    [status, userId]
  );

  return { id: userId, status };
}

async function listTools(options = {}) {
  const page = normalizePage(options.page);
  const limit = normalizeLimit(options.limit);
  const search = normalizeSearch(options.search);
  const status = normalizeStatus(options.status);

  if (typeof registry.listTools !== "function") {
    throw new Error("Tool registry listing is unavailable.");
  }

  const result = await registry.listTools({
    page,
    limit,
    search,
    status,
    includeDisabled: true,
    includeMaintenance: true
  });

  const tools = Array.isArray(result)
    ? result
    : result.tools || result.items || [];

  const total = Number(result.total ?? tools.length);

  return {
    tools,
    page,
    limit,
    total,
    totalPages: Math.max(1, Math.ceil(total / limit))
  };
}

async function registerTool(payload, actor) {
  if (!payload || typeof payload !== "object") {
    throw new Error("Invalid endpoint payload.");
  }

  const name = String(payload.name || "").trim();
  const slug = String(payload.slug || "").trim().toLowerCase();
  const endpoint = String(payload.endpoint || "").trim();
  const method = String(payload.method || "GET").toUpperCase();
  const category = String(payload.category || "General").trim();
  const description = String(payload.description || "").trim();

  if (!name || !slug || !endpoint) {
    throw new Error("Name, slug and endpoint are required.");
  }

  if (!/^[a-z0-9-]{2,100}$/.test(slug)) {
    throw new Error("Invalid endpoint slug.");
  }

  if (!/^\/api\/[a-zA-Z0-9/_-]+$/.test(endpoint)) {
    throw new Error("Invalid endpoint path.");
  }

  if (!["GET", "POST"].includes(method)) {
    throw new Error("Only GET and POST methods are supported.");
  }

  if (typeof registry.registerTool !== "function") {
    throw new Error("Tool registration service is unavailable.");
  }

  return registry.registerTool({
    name,
    slug,
    endpoint,
    method,
    category,
    description,
    status: "disabled",
    reviewed: false,
    created_by: actor?.id || null
  });
}

async function updateTool(toolId, payload) {
  if (!toolId) throw new Error("Endpoint ID is required.");

  const status = normalizeToolStatus(payload?.status);

  if (typeof registry.updateTool !== "function") {
    throw new Error("Tool update service is unavailable.");
  }

  return registry.updateTool(toolId, { status });
}

module.exports = {
  overview,
  listUsers,
  createUser,
  updateUser,
  listTools,
  registerTool,
  updateTool
};
