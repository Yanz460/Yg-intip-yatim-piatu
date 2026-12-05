
"use strict";

import crypto from "node:crypto";
import { query, execute } from "./database.js";
import { config } from "./core.js";

const API_KEY_HEADER = "x-api-key";
const MAX_KEY_LENGTH = 200;

function createError(status, code, message) {
  return {
    success: false,
    status,
    code,
    message
  };
}

function hashApiKey(apiKey) {
  return crypto
    .createHash("sha256")
    .update(apiKey, "utf8")
    .digest("hex");
}

function extractApiKey(req) {
  const header = req.headers?.[API_KEY_HEADER];

  if (typeof header === "string" && header.trim()) {
    return header.trim();
  }

  const authorization =
    req.headers?.authorization || "";

  const match = authorization.match(/^ApiKey\s+(.+)$/i);

  if (match) return match[1].trim();

  // Compatibility with the original YanzAPI URL format.
  // Prefer x-api-key because query parameters may appear in logs.
  if (typeof req.query?.apikey === "string") {
    return req.query.apikey.trim();
  }

  return null;
}

function validKeyFormat(key) {
  if (
    typeof key !== "string" ||
    key.length > MAX_KEY_LENGTH
  ) {
    return false;
  }

  const prefix = config.api.keyPrefix;

  return new RegExp(
    `^${prefix}-[A-Za-z0-9_-]{32,128}$`
  ).test(key);
}

export async function authenticateApiKey(req) {
  const apiKey = extractApiKey(req);

  if (!apiKey || !validKeyFormat(apiKey)) {
    return {
      error: createError(
        401,
        "INVALID_API_KEY",
        "A valid API Key is required."
      )
    };
  }

  const keyHash = hashApiKey(apiKey);

  const rows = await query(
    `SELECT
       ak.id AS api_key_id,
       ak.user_id,
       ak.remaining_limit,
       ak.status AS key_status,
       ak.expires_at,
       u.email,
       u.name,
       u.role,
       u.status AS user_status,
       u.plan
     FROM api_keys ak
     INNER JOIN users u ON u.id = ak.user_id
     WHERE ak.key_hash = ?
     LIMIT 1`,
    [keyHash]
  );

  const record = rows[0];

  if (!record) {
    return {
      error: createError(
        401,
        "INVALID_API_KEY",
        "API Key not recognized."
      )
    };
  }

  if (record.key_status !== "active") {
    return {
      error: createError(
        403,
        "API_KEY_DISABLED",
        "This API Key is disabled."
      )
    };
  }

  if (record.user_status !== "active") {
    return {
      error: createError(
        403,
        "ACCOUNT_DISABLED",
        "This account is unavailable."
      )
    };
  }

  if (
    record.expires_at &&
    new Date(record.expires_at).getTime() <= Date.now()
  ) {
    return {
      error: createError(
        403,
        "API_KEY_EXPIRED",
        "This API Key has expired."
      )
    };
  }

  if (Number(record.remaining_limit) <= 0) {
    return {
      error: createError(
        429,
        "LIMIT_EXCEEDED",
        "Your API Key has no remaining limit."
      )
    };
  }

  return {
    apiKey: {
      id: record.api_key_id,
      userId: record.user_id,
      remainingLimit: Number(record.remaining_limit)
    },
    user: {
      id: record.user_id,
      email: record.email,
      name: record.name,
      role: record.role,
      status: record.user_status,
      plan: record.plan
    }
  };
}

/**
 * Database-backed fixed-window rate limiter.
 * Requires api_rate_limits table with:
 * key_id PRIMARY KEY, window_start BIGINT,
 * request_count INT.
 */
export async function checkRateLimit(apiKeyId) {
  const windowMs = config.security.rateLimitWindow;
  const maxRequests = config.security.rateLimitMax;

  const now = Date.now();
  const windowStart = now - (now % windowMs);

  await execute(
    `INSERT INTO api_rate_limits (
       key_id,
       window_start,
       request_count
     )
     VALUES (?, ?, 1)
     ON DUPLICATE KEY UPDATE
       request_count = IF(
         window_start = VALUES(window_start),
         request_count + 1,
         1
       ),
       window_start = VALUES(window_start)`,
    [apiKeyId, windowStart]
  );

  const rows = await query(
    `SELECT request_count
     FROM api_rate_limits
     WHERE key_id = ?
     LIMIT 1`,
    [apiKeyId]
  );

  const count = Number(rows[0]?.request_count || 0);

  return {
    allowed: count <= maxRequests,
    limit: maxRequests,
    remaining: Math.max(0, maxRequests - count),
    resetAt: windowStart + windowMs
  };
}

/**
 * Atomically reserve one usage unit.
 * Refund it if tool execution fails.
 */
export async function reserveLimit(apiKeyId) {
  const result = await execute(
    `UPDATE api_keys
     SET remaining_limit = remaining_limit - 1
     WHERE id = ?
       AND status = 'active'
       AND remaining_limit > 0
       AND (
         expires_at IS NULL
         OR expires_at > CURRENT_TIMESTAMP
       )`,
    [apiKeyId]
  );

  if (result.affectedRows !== 1) {
    return {
      success: false,
      error: createError(
        429,
        "LIMIT_EXCEEDED",
        "No remaining API limit."
      )
    };
  }

  return {
    success: true,
    reserved: true
  };
}

export async function refundLimit(apiKeyId) {
  const result = await execute(
    `UPDATE api_keys
     SET remaining_limit = remaining_limit + 1
     WHERE id = ?`,
    [apiKeyId]
  );

  return result.affectedRows === 1;
}

/**
 * Main API authentication pipeline.
 */
export async function protectApiRequest(req) {
  const authentication = await authenticateApiKey(req);

  if (authentication.error) {
    return authentication;
  }

  const { apiKey, user } = authentication;

  const rate = await checkRateLimit(apiKey.id);

  if (!rate.allowed) {
    return {
      error: createError(
        429,
        "RATE_LIMIT_EXCEEDED",
        "Too many requests. Please try again later."
      ),
      rate
    };
  }

  return {
    success: true,
    apiKey,
    user,
    rate
  };
}

export default {
  authenticateApiKey,
  checkRateLimit,
  reserveLimit,
  refundLimit,
  protectApiRequest
};
