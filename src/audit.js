
"use strict";

import { query, execute } from "./database.js";
import crypto from "node:crypto";

const MAX_DETAILS_LENGTH = 10000;
const MAX_PAGE_SIZE = 100;

const SENSITIVE_KEYS = new Set([
  "password",
  "password_hash",
  "new_password",
  "old_password",
  "apikey",
  "api_key",
  "api_key_hash",
  "key",
  "key_hash",
  "token",
  "access_token",
  "refresh_token",
  "secret",
  "jwt",
  "authorization",
  "cookie",
  "session",
  "private_key",
  "client_secret"
]);

const VALID_ACTIONS = [
  "auth.login",
  "auth.logout",
  "auth.login_failed",
  "auth.password_changed",
  "user.created",
  "user.updated",
  "user.suspended",
  "user.activated",
  "user.banned",
  "user.deleted",
  "user.plan_changed",
  "user.limit_adjusted",
  "api_key.created",
  "api_key.revoked",
  "api_key.activated",
  "api_key.regenerated",
  "api_key.deleted",
  "plan.created",
  "plan.updated",
  "plan.disabled",
  "plan.enabled",
  "plan.deleted",
  "tool.created",
  "tool.updated",
  "tool.disabled",
  "tool.enabled",
  "tool.deleted",
  "settings.updated",
  "settings.reset",
  "announcement.created",
  "announcement.updated",
  "announcement.published",
  "announcement.archived",
  "announcement.deleted",
  "system.maintenance_enabled",
  "system.maintenance_disabled"
];

function createError(code, message, status = 400) {
  return {
    success: false,
    status,
    code,
    message
  };
}

function normalizeId(value) {
  if (value === null || value === undefined || value === "") {
    return null;
  }

  const id = Number(value);

  if (!Number.isSafeInteger(id) || id <= 0) {
    return undefined;
  }

  return id;
}

function normalizeText(value, maxLength = 255) {
  if (value === null || value === undefined) {
    return null;
  }

  return String(value).trim().slice(0, maxLength) || null;
}

function hashIp(ip) {
  if (!ip || typeof ip !== "string") {
    return null;
  }

  const salt = process.env.AUDIT_IP_SALT;

  if (!salt || salt.length < 32) {
    return null;
  }

  return crypto
    .createHmac("sha256", salt)
    .update(ip)
    .digest("hex");
}

/**
 * Remove sensitive fields before storing details.
 */
function sanitizeDetails(value, depth = 0) {
  if (depth > 8) {
    return "[MAX_DEPTH]";
  }

  if (value === null || value === undefined) {
    return value;
  }

  if (typeof value === "string") {
    return value.slice(0, 2000);
  }

  if (
    typeof value === "number" ||
    typeof value === "boolean"
  ) {
    return value;
  }

  if (Array.isArray(value)) {
    return value
      .slice(0, 50)
      .map((item) => sanitizeDetails(item, depth + 1));
  }

  if (typeof value === "object") {
    const result = {};

    for (const [key, item] of Object.entries(value).slice(0, 50)) {
      const normalizedKey = key.toLowerCase().replace(/[-\s]/g, "_");

      if (
        SENSITIVE_KEYS.has(normalizedKey) ||
        normalizedKey.includes("password") ||
        normalizedKey.includes("secret") ||
        normalizedKey.includes("token")
      ) {
        result[key] = "[REDACTED]";
        continue;
      }

      result[key] = sanitizeDetails(item, depth + 1);
    }

    return result;
  }

  return String(value);
}

function normalizeAuditRow(row) {
  let details = {};

  try {
    details = typeof row.details === "string"
      ? JSON.parse(row.details)
      : row.details || {};
  } catch {
    details = {};
  }

  return {
    id: row.id,
    actorId: row.actor_id,
    actorName: row.actor_name || null,
    actorEmail: row.actor_email || null,
    action: row.action,
    targetType: row.target_type,
    targetId: row.target_id,
    description: row.description,
    details,
    ipHash: row.ip_hash,
    createdAt: row.created_at
  };
}

/**
 * Record an activity.
 *
 * Do not pass raw passwords, API keys, tokens,
 * or other secrets inside details.
 */
export async function recordAudit(data = {}) {
  const actorId = normalizeId(data.actorId);
  const targetId = normalizeId(data.targetId);

  if (actorId === undefined || targetId === undefined) {
    return createError(
      "INVALID_ID",
      "Invalid actor or target ID."
    );
  }

  const action = normalizeText(data.action, 100);

  if (!action || !/^[a-z0-9_.-]+$/i.test(action)) {
    return createError(
      "INVALID_ACTION",
      "Invalid audit action."
    );
  }

  const targetType = normalizeText(data.targetType, 50);
  const description = normalizeText(data.description, 500);

  let details = sanitizeDetails(data.details || {});

  try {
    let serializedDetails = JSON.stringify(details);

    if (
      Buffer.byteLength(serializedDetails, "utf8") >
      MAX_DETAILS_LENGTH
    ) {
      details = {
        truncated: true,
        message: "Audit details exceeded the storage limit."
      };

      serializedDetails = JSON.stringify(details);
    }

    const ipHash = hashIp(data.ip);

    const result = await execute(
      `INSERT INTO audit_logs (
        actor_id,
        action,
        target_type,
        target_id,
        description,
        details,
        ip_hash
      )
      VALUES (?, ?, ?, ?, ?, ?, ?)`,
      [
        actorId,
        action,
        targetType,
        targetId,
        description,
        serializedDetails,
        ipHash
      ]
    );

    return {
      success: true,
      auditId: result.insertId
    };
  } catch (error) {
    console.error("[YANZAPI AUDIT WRITE]", error.message);

    return createError(
      "AUDIT_WRITE_FAILED",
      "Unable to record activity.",
      500
    );
  }
}

/**
 * Get audit logs with filters.
 */
export async function getAuditLogs(options = {}) {
  const page = Math.max(
    1,
    Math.floor(Number(options.page) || 1)
  );

  const limit = Math.min(
    MAX_PAGE_SIZE,
    Math.max(
      1,
      Math.floor(Number(options.limit) || 20)
    )
  );

  const offset = (page - 1) * limit;

  const conditions = [];
  const values = [];

  const actorId = options.actorId !== undefined
    ? normalizeId(options.actorId)
    : null;

  if (actorId === undefined) {
    return createError(
      "INVALID_ACTOR_ID",
      "Invalid actor ID."
    );
  }

  if (actorId !== null) {
    conditions.push("a.actor_id = ?");
    values.push(actorId);
  }

  if (options.action) {
    const action = normalizeText(options.action, 100);

    if (!action || !/^[a-z0-9_.-]+$/i.test(action)) {
      return createError(
        "INVALID_ACTION",
        "Invalid action filter."
      );
    }

    conditions.push("a.action = ?");
    values.push(action);
  }

  if (options.targetType) {
    conditions.push("a.target_type = ?");
    values.push(normalizeText(options.targetType, 50));
  }

  if (options.targetId !== undefined) {
    const targetId = normalizeId(options.targetId);

    if (targetId === undefined) {
      return createError(
        "INVALID_TARGET_ID",
        "Invalid target ID."
      );
    }

    if (targetId !== null) {
      conditions.push("a.target_id = ?");
      values.push(targetId);
    }
  }

  if (options.from) {
    const from = new Date(options.from);

    if (Number.isNaN(from.getTime())) {
      return createError(
        "INVALID_DATE",
        "Invalid start date."
      );
    }

    conditions.push("a.created_at >= ?");
    values.push(from);
  }

  if (options.to) {
    const to = new Date(options.to);

    if (Number.isNaN(to.getTime())) {
      return createError(
        "INVALID_DATE",
        "Invalid end date."
      );
    }

    conditions.push("a.created_at <= ?");
    values.push(to);
  }

  const where = conditions.length
    ? `WHERE ${conditions.join(" AND ")}`
    : "";

  try {
    const rows = await query(
      `SELECT
        a.*,
        u.name AS actor_name,
        u.email AS actor_email
      FROM audit_logs a
      LEFT JOIN users u ON u.id = a.actor_id
      ${where}
      ORDER BY a.created_at DESC, a.id DESC
      LIMIT ? OFFSET ?`,
      [...values, limit, offset]
    );

    const countRows = await query(
      `SELECT COUNT(*) AS total
       FROM audit_logs a
       ${where}`,
      values
    );

    const total = Number(countRows[0]?.total || 0);

    return {
      success: true,
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit)
      },
      logs: rows.map(normalizeAuditRow)
    };
  } catch (error) {
    console.error("[YANZAPI AUDIT READ]", error.message);

    return createError(
      "AUDIT_READ_FAILED",
      "Unable to retrieve audit logs.",
      500
    );
  }
}

/**
 * Get recent activity for owner dashboard.
 */
export async function getRecentAuditLogs(limit = 10) {
  const safeLimit = Math.min(
    50,
    Math.max(1, Math.floor(Number(limit) || 10))
  );

  return getAuditLogs({
    page: 1,
    limit: safeLimit
  });
}

/**
 * Get activity statistics.
 */
export async function getAuditStatistics(options = {}) {
  const days = Math.min(
    365,
    Math.max(1, Math.floor(Number(options.days) || 30))
  );

  try {
    const [summary, actions, daily] = await Promise.all([
      query(
        `SELECT
          COUNT(*) AS total,
          COUNT(DISTINCT actor_id) AS unique_actors
        FROM audit_logs
        WHERE created_at >= DATE_SUB(
          CURRENT_TIMESTAMP,
          INTERVAL ? DAY
        )`,
        [days]
      ),

      query(
        `SELECT
          action,
          COUNT(*) AS total
        FROM audit_logs
        WHERE created_at >= DATE_SUB(
          CURRENT_TIMESTAMP,
          INTERVAL ? DAY
        )
        GROUP BY action
        ORDER BY total DESC
        LIMIT 20`,
        [days]
      ),

      query(
        `SELECT
          DATE(created_at) AS date,
          COUNT(*) AS total
        FROM audit_logs
        WHERE created_at >= DATE_SUB(
          CURRENT_TIMESTAMP,
          INTERVAL ? DAY
        )
        GROUP BY DATE(created_at)
        ORDER BY date ASC`,
        [days]
      )
    ]);

    return {
      success: true,
      periodDays: days,
      summary: {
        total: Number(summary[0]?.total || 0),
        uniqueActors: Number(
          summary[0]?.unique_actors || 0
        )
      },
      actions: actions.map((item) => ({
        action: item.action,
        total: Number(item.total)
      })),
      daily: daily.map((item) => ({
        date: item.date,
        total: Number(item.total)
      }))
    };
  } catch (error) {
    console.error("[YANZAPI AUDIT STATS]", error.message);

    return createError(
      "AUDIT_STATS_FAILED",
      "Unable to retrieve audit statistics.",
      500
    );
  }
}

/**
 * Delete old audit logs.
 *
 * This should only be called by an authorized owner
 * or a trusted scheduled maintenance task.
 */
export async function deleteOldAuditLogs(days = 180) {
  const retentionDays = Math.min(
    3650,
    Math.max(30, Math.floor(Number(days) || 180))
  );

  try {
    const result = await execute(
      `DELETE FROM audit_logs
       WHERE created_at < DATE_SUB(
         CURRENT_TIMESTAMP,
         INTERVAL ? DAY
       )`,
      [retentionDays]
    );

    return {
      success: true,
      deleted: result.affectedRows,
      retentionDays
    };
  } catch (error) {
    console.error("[YANZAPI AUDIT CLEANUP]", error.message);

    return createError(
      "AUDIT_CLEANUP_FAILED",
      "Unable to clean up audit logs.",
      500
    );
  }
}

export const AUDIT_ACTIONS = Object.freeze(
  [...VALID_ACTIONS]
);

export default {
  recordAudit,
  getAuditLogs,
  getRecentAuditLogs,
  getAuditStatistics,
  deleteOldAuditLogs,
  AUDIT_ACTIONS
};
