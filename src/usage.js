
"use strict";

import crypto from "node:crypto";
import { query, execute, withTransaction } from "./database.js";

function hashIp(ip) {
  if (!ip) return null;

  return crypto
    .createHash("sha256")
    .update(String(ip))
    .digest("hex");
}

function normalizePagination(page = 1, limit = 20) {
  const currentPage = Math.max(1, Math.floor(Number(page) || 1));
  const perPage = Math.min(
    100,
    Math.max(1, Math.floor(Number(limit) || 20))
  );

  return {
    page: currentPage,
    limit: perPage,
    offset: (currentPage - 1) * perPage
  };
}

function normalizeStatus(status) {
  const allowed = ["success", "failed"];

  if (!status) return null;

  return allowed.includes(status) ? status : null;
}

function normalizeDate(value) {
  if (!value) return null;

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return null;
  }

  return date.toISOString().slice(0, 19).replace("T", " ");
}

/**
 * Record one API request.
 */
export async function recordUsage(data = {}) {
  const requestId = data.requestId || crypto.randomUUID();

  const responseTime = Math.max(
    0,
    Math.min(2147483647, Number(data.responseTimeMs) || 0)
  );

  const responseSize = Math.max(
    0,
    Math.min(Number.MAX_SAFE_INTEGER, Number(data.responseSize) || 0)
  );

  const success = Boolean(data.success);

  try {
    await withTransaction(async (connection) => {
      await connection.execute(
        `INSERT INTO usage_logs (
          request_id,
          user_id,
          api_key_id,
          tool_id,
          endpoint,
          method,
          status_code,
          success,
          response_time_ms,
          response_size,
          ip_hash,
          error_code
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
        [
          requestId,
          data.userId || null,
          data.apiKeyId || null,
          data.toolId || null,
          String(data.endpoint || "/unknown").slice(0, 255),
          String(data.method || "GET").slice(0, 10),
          Number(data.statusCode) || (success ? 200 : 500),
          success,
          responseTime,
          responseSize,
          hashIp(data.ip),
          data.errorCode
            ? String(data.errorCode).slice(0, 100)
            : null
        ]
      );

      if (success && data.apiKeyId) {
        await connection.execute(
          `UPDATE api_keys
           SET total_used = total_used + 1,
               last_used_at = CURRENT_TIMESTAMP
           WHERE id = ?`,
          [data.apiKeyId]
        );
      }

      if (success && data.toolId) {
        await connection.execute(
          `UPDATE tools
           SET total_requests = total_requests + 1
           WHERE id = ?`,
          [data.toolId]
        );
      }
    });

    return {
      success: true,
      requestId
    };
  } catch (error) {
    console.error("[YANZAPI USAGE LOG]", error.message);

    return {
      success: false,
      requestId,
      error: "Unable to record usage."
    };
  }
}

/**
 * User request history.
 */
export async function getUserUsage(userId, options = {}) {
  const pagination = normalizePagination(
    options.page,
    options.limit
  );

  const conditions = ["ul.user_id = ?"];
  const values = [userId];

  if (options.endpoint) {
    conditions.push("ul.endpoint = ?");
    values.push(String(options.endpoint).slice(0, 255));
  }

  const status = normalizeStatus(options.status);

  if (status) {
    conditions.push("ul.success = ?");
    values.push(status === "success");
  }

  const from = normalizeDate(options.from);
  const to = normalizeDate(options.to);

  if (from) {
    conditions.push("ul.created_at >= ?");
    values.push(from);
  }

  if (to) {
    conditions.push("ul.created_at <= ?");
    values.push(to);
  }

  const where = conditions.join(" AND ");

  const rows = await query(
    `SELECT
       ul.request_id,
       ul.endpoint,
       ul.method,
       ul.status_code,
       ul.success,
       ul.response_time_ms,
       ul.response_size,
       ul.error_code,
       ul.created_at,
       t.name AS tool_name,
       t.category AS tool_category
     FROM usage_logs ul
     LEFT JOIN tools t ON t.id = ul.tool_id
     WHERE ${where}
     ORDER BY ul.created_at DESC
     LIMIT ? OFFSET ?`,
    [...values, pagination.limit, pagination.offset]
  );

  const countRows = await query(
    `SELECT COUNT(*) AS total
     FROM usage_logs ul
     WHERE ${where}`,
    values
  );

  return {
    success: true,
    pagination: {
      page: pagination.page,
      limit: pagination.limit,
      total: Number(countRows[0]?.total || 0),
      totalPages: Math.ceil(
        Number(countRows[0]?.total || 0) / pagination.limit
      )
    },
    history: rows.map((row) => ({
      requestId: row.request_id,
      endpoint: row.endpoint,
      method: row.method,
      statusCode: Number(row.status_code),
      success: Boolean(row.success),
      responseTimeMs: Number(row.response_time_ms),
      responseSize: Number(row.response_size),
      errorCode: row.error_code,
      tool: row.tool_name
        ? {
            name: row.tool_name,
            category: row.tool_category
          }
        : null,
      createdAt: row.created_at
    }))
  };
}

/**
 * User usage summary.
 */
export async function getUserUsageSummary(userId) {
  const rows = await query(
    `SELECT
       COUNT(*) AS total_requests,
       SUM(success = 1) AS successful_requests,
       SUM(success = 0) AS failed_requests,
       COALESCE(SUM(response_size), 0) AS total_response_size,
       COALESCE(AVG(response_time_ms), 0) AS average_response_time,
       COALESCE(MAX(response_time_ms), 0) AS max_response_time
     FROM usage_logs
     WHERE user_id = ?`,
    [userId]
  );

  const todayRows = await query(
    `SELECT
       COUNT(*) AS total,
       SUM(success = 1) AS successful,
       SUM(success = 0) AS failed
     FROM usage_logs
     WHERE user_id = ?
       AND created_at >= CURRENT_DATE`,
    [userId]
  );

  const keyRows = await query(
    `SELECT
       COALESCE(SUM(remaining_limit), 0) AS remaining_limit,
       COALESCE(SUM(total_used), 0) AS total_used
     FROM api_keys
     WHERE user_id = ?
       AND status = 'active'`,
    [userId]
  );

  const summary = rows[0] || {};
  const today = todayRows[0] || {};
  const keys = keyRows[0] || {};

  return {
    success: true,
    totalRequests: Number(summary.total_requests || 0),
    successfulRequests: Number(summary.successful_requests || 0),
    failedRequests: Number(summary.failed_requests || 0),
    averageResponseTimeMs: Math.round(
      Number(summary.average_response_time || 0)
    ),
    maxResponseTimeMs: Number(summary.max_response_time || 0),
    totalResponseSize: Number(summary.total_response_size || 0),
    today: {
      total: Number(today.total || 0),
      successful: Number(today.successful || 0),
      failed: Number(today.failed || 0)
    },
    apiKeys: {
      remainingLimit: Number(keys.remaining_limit || 0),
      totalUsed: Number(keys.total_used || 0)
    }
  };
}

/**
 * Daily request chart.
 */
export async function getUserDailyUsage(userId, days = 7) {
  const period = Math.min(
    90,
    Math.max(1, Math.floor(Number(days) || 7))
  );

  const rows = await query(
    `SELECT
       DATE(created_at) AS usage_date,
       COUNT(*) AS total,
       SUM(success = 1) AS successful,
       SUM(success = 0) AS failed
     FROM usage_logs
     WHERE user_id = ?
       AND created_at >= CURRENT_DATE - INTERVAL ? DAY
     GROUP BY DATE(created_at)
     ORDER BY usage_date ASC`,
    [userId, period - 1]
  );

  return {
    success: true,
    periodDays: period,
    data: rows.map((row) => ({
      date: row.usage_date,
      total: Number(row.total),
      successful: Number(row.successful || 0),
      failed: Number(row.failed || 0)
    }))
  };
}

/**
 * Most frequently used endpoints by a user.
 */
export async function getUserTopEndpoints(userId, limit = 5) {
  const safeLimit = Math.min(
    20,
    Math.max(1, Math.floor(Number(limit) || 5))
  );

  const rows = await query(
    `SELECT
       ul.endpoint,
       t.name AS tool_name,
       COUNT(*) AS total_requests,
       SUM(ul.success = 1) AS successful_requests,
       SUM(ul.success = 0) AS failed_requests
     FROM usage_logs ul
     LEFT JOIN tools t ON t.id = ul.tool_id
     WHERE ul.user_id = ?
     GROUP BY ul.endpoint, t.name
     ORDER BY total_requests DESC
     LIMIT ?`,
    [userId, safeLimit]
  );

  return {
    success: true,
    endpoints: rows.map((row) => ({
      endpoint: row.endpoint,
      name: row.tool_name,
      totalRequests: Number(row.total_requests),
      successfulRequests: Number(row.successful_requests || 0),
      failedRequests: Number(row.failed_requests || 0)
    }))
  };
}

/**
 * Owner overview across the entire platform.
 */
export async function getOwnerUsageOverview() {
  const [summary, today, endpoints, users] = await Promise.all([
    query(
      `SELECT
         COUNT(*) AS total_requests,
         SUM(success = 1) AS successful_requests,
         SUM(success = 0) AS failed_requests,
         COALESCE(AVG(response_time_ms), 0) AS average_response_time
       FROM usage_logs`
    ),

    query(
      `SELECT
         COUNT(*) AS total_requests,
         SUM(success = 1) AS successful_requests,
         SUM(success = 0) AS failed_requests
       FROM usage_logs
       WHERE created_at >= CURRENT_DATE`
    ),

    query(
      `SELECT
         ul.endpoint,
         t.name AS tool_name,
         COUNT(*) AS total_requests,
         SUM(ul.success = 1) AS successful_requests
       FROM usage_logs ul
       LEFT JOIN tools t ON t.id = ul.tool_id
       GROUP BY ul.endpoint, t.name
       ORDER BY total_requests DESC
       LIMIT 10`
    ),

    query(
      `SELECT
         u.id,
         u.name,
         u.email,
         COUNT(ul.id) AS total_requests
       FROM users u
       LEFT JOIN usage_logs ul ON ul.user_id = u.id
       GROUP BY u.id, u.name, u.email
       ORDER BY total_requests DESC
       LIMIT 10`
    )
  ]);

  const all = summary[0] || {};
  const daily = today[0] || {};

  return {
    success: true,
    overview: {
      totalRequests: Number(all.total_requests || 0),
      successfulRequests: Number(all.successful_requests || 0),
      failedRequests: Number(all.failed_requests || 0),
      averageResponseTimeMs: Math.round(
        Number(all.average_response_time || 0)
      )
    },
    today: {
      totalRequests: Number(daily.total_requests || 0),
      successfulRequests: Number(daily.successful_requests || 0),
      failedRequests: Number(daily.failed_requests || 0)
    },
    topEndpoints: endpoints.map((row) => ({
      endpoint: row.endpoint,
      name: row.tool_name,
      totalRequests: Number(row.total_requests),
      successfulRequests: Number(row.successful_requests || 0)
    })),
    topUsers: users.map((row) => ({
      id: row.id,
      name: row.name,
      email: row.email,
      totalRequests: Number(row.total_requests)
    }))
  };
}

export default {
  recordUsage,
  getUserUsage,
  getUserUsageSummary,
  getUserDailyUsage,
  getUserTopEndpoints,
  getOwnerUsageOverview
};
