
"use strict";

import { query, execute } from "./database.js";

const VALID_METHODS = ["GET", "POST"];
const VALID_STATUSES = ["active", "disabled", "maintenance"];

const ENDPOINT_PATTERN = /^\/[a-zA-Z0-9/_-]+$/;
const SLUG_PATTERN = /^[a-z0-9][a-z0-9_-]*$/;

function normalizeTool(tool) {
  if (!tool || typeof tool !== "object") {
    throw new Error("Invalid tool data.");
  }

  const slug = String(tool.slug || "").trim().toLowerCase();
  const endpoint = String(tool.endpoint || "").trim();
  const method = String(tool.method || "GET").toUpperCase();

  if (!SLUG_PATTERN.test(slug)) {
    throw new Error("Invalid tool slug.");
  }

  if (!ENDPOINT_PATTERN.test(endpoint)) {
    throw new Error("Invalid tool endpoint.");
  }

  if (!VALID_METHODS.includes(method)) {
    throw new Error("Unsupported HTTP method.");
  }

  const status = tool.status || "active";

  if (!VALID_STATUSES.includes(status)) {
    throw new Error("Invalid tool status.");
  }

  const name = String(tool.name || "").trim();

  if (!name || name.length > 120) {
    throw new Error("Invalid tool name.");
  }

  const category = String(
    tool.category || "general"
  ).trim().toLowerCase();

  if (!SLUG_PATTERN.test(category)) {
    throw new Error("Invalid tool category.");
  }

  return {
    slug,
    name,
    description: String(tool.description || "").slice(0, 1000),
    endpoint,
    method,
    category,
    status,
    sourceType: tool.sourceType || "adapter",
    sourceRepository: tool.sourceRepository || null,
    adapter: tool.adapter || null,
    version: String(tool.version || "1.0.0"),
    premiumOnly: Boolean(tool.premiumOnly),
    config: tool.config || {}
  };
}

function validateConfig(config) {
  if (
    !config ||
    typeof config !== "object" ||
    Array.isArray(config)
  ) {
    throw new Error("Tool config must be an object.");
  }

  const serialized = JSON.stringify(config);

  if (serialized.length > 16000) {
    throw new Error("Tool config is too large.");
  }

  return serialized;
}

function mapTool(row) {
  if (!row) return null;

  let config = {};

  try {
    config = row.config
      ? JSON.parse(row.config)
      : {};
  } catch {
    config = {};
  }

  return {
    id: row.id,
    slug: row.slug,
    name: row.name,
    description: row.description,
    endpoint: row.endpoint,
    method: row.method,
    category: row.category,
    status: row.status,
    sourceType: row.source_type,
    sourceRepository: row.source_repository,
    adapter: row.adapter,
    version: row.version,
    premiumOnly: Boolean(row.premium_only),
    config,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

const SELECT_COLUMNS = `
  id,
  slug,
  name,
  description,
  endpoint,
  method,
  category,
  status,
  source_type,
  source_repository,
  adapter,
  version,
  premium_only,
  config,
  created_at,
  updated_at
`;

export async function registerTool(input) {
  const tool = normalizeTool(input);
  const config = validateConfig(tool.config);

  if (
    tool.sourceRepository &&
    !/^https:\/\/github\.com\/[^/]+\/[^/]+\/?$/.test(
      tool.sourceRepository
    )
  ) {
    throw new Error("Invalid GitHub repository URL.");
  }

  if (
    tool.sourceType === "adapter" &&
    !tool.adapter
  ) {
    throw new Error("Adapter identifier is required.");
  }

  if (
    tool.sourceType !== "adapter" &&
    tool.sourceType !== "external"
  ) {
    throw new Error("Unsupported tool source type.");
  }

  const result = await execute(
    `INSERT INTO tools (
      slug,
      name,
      description,
      endpoint,
      method,
      category,
      status,
      source_type,
      source_repository,
      adapter,
      version,
      premium_only,
      config
    ) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
    [
      tool.slug,
      tool.name,
      tool.description,
      tool.endpoint,
      tool.method,
      tool.category,
      tool.status,
      tool.sourceType,
      tool.sourceRepository,
      tool.adapter,
      tool.version,
      tool.premiumOnly ? 1 : 0,
      config
    ]
  );

  return getToolById(result.insertId);
}

export async function getToolById(id) {
  const rows = await query(
    `SELECT ${SELECT_COLUMNS}
     FROM tools
     WHERE id = ?
     LIMIT 1`,
    [id]
  );

  return mapTool(rows[0]);
}

export async function getToolBySlug(slug) {
  const rows = await query(
    `SELECT ${SELECT_COLUMNS}
     FROM tools
     WHERE slug = ?
     LIMIT 1`,
    [slug]
  );

  return mapTool(rows[0]);
}

export async function getToolByEndpoint(endpoint, method = "GET") {
  const rows = await query(
    `SELECT ${SELECT_COLUMNS}
     FROM tools
     WHERE endpoint = ?
       AND method = ?
       AND status = 'active'
     LIMIT 1`,
    [
      endpoint,
      String(method).toUpperCase()
    ]
  );

  return mapTool(rows[0]);
}

export async function listTools(options = {}) {
  const {
    category,
    status,
    search,
    limit = 50,
    offset = 0
  } = options;

  const conditions = [];
  const values = [];

  if (category) {
    conditions.push("category = ?");
    values.push(category);
  }

  if (status) {
    conditions.push("status = ?");
    values.push(status);
  }

  if (search) {
    conditions.push(
      "(name LIKE ? OR slug LIKE ? OR description LIKE ?)"
    );

    const keyword = `%${search}%`;

    values.push(keyword, keyword, keyword);
  }

  const where = conditions.length
    ? `WHERE ${conditions.join(" AND ")}`
    : "";

  const safeLimit = Math.min(
    Math.max(Number(limit) || 50, 1),
    100
  );

  const safeOffset = Math.max(
    Number(offset) || 0,
    0
  );

  const rows = await query(
    `SELECT ${SELECT_COLUMNS}
     FROM tools
     ${where}
     ORDER BY id DESC
     LIMIT ${safeLimit}
     OFFSET ${safeOffset}`,
    values
  );

  return rows.map(mapTool);
}

export async function updateToolStatus(id, status) {
  if (!VALID_STATUSES.includes(status)) {
    throw new Error("Invalid tool status.");
  }

  const result = await execute(
    `UPDATE tools
     SET status = ?
     WHERE id = ?`,
    [status, id]
  );

  return result.affectedRows > 0;
}

export async function deleteTool(id) {
  const result = await execute(
    "DELETE FROM tools WHERE id = ?",
    [id]
  );

  return result.affectedRows > 0;
}

export async function updateTool(id, changes) {
  const allowed = [
    "name",
    "description",
    "category",
    "version",
    "premiumOnly",
    "config"
  ];

  const updates = [];
  const values = [];

  for (const key of allowed) {
    if (!(key in changes)) continue;

    const column = {
      name: "name",
      description: "description",
      category: "category",
      version: "version",
      premiumOnly: "premium_only",
      config: "config"
    }[key];

    let value = changes[key];

    if (key === "premiumOnly") {
      value = value ? 1 : 0;
    }

    if (key === "config") {
      value = validateConfig(value);
    }

    updates.push(`${column} = ?`);
    values.push(value);
  }

  if (!updates.length) {
    throw new Error("No valid fields to update.");
  }

  values.push(id);

  const result = await execute(
    `UPDATE tools
     SET ${updates.join(", ")}
     WHERE id = ?`,
    values
  );

  return result.affectedRows > 0;
}

export async function getToolCategories() {
  return query(
    `SELECT category, COUNT(*) AS total
     FROM tools
     GROUP BY category
     ORDER BY category ASC`
  );
}

export default {
  registerTool,
  getToolById,
  getToolBySlug,
  getToolByEndpoint,
  listTools,
  updateToolStatus,
  deleteTool,
  updateTool,
  getToolCategories
};
