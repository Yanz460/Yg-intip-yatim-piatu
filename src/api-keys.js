
"use strict";

import crypto from "node:crypto";
import { query, execute, withTransaction } from "./database.js";
import { config } from "./core.js";

const KEY_PREFIX = config.api.keyPrefix;
const KEY_LENGTH = config.api.keyLength;

function hashKey(key) {
  return crypto
    .createHash("sha256")
    .update(key, "utf8")
    .digest("hex");
}

function generateKey() {
  const random = crypto
    .randomBytes(KEY_LENGTH)
    .toString("base64url");

  return `${KEY_PREFIX}-${random}`;
}

function createError(code, message, status = 400) {
  return {
    success: false,
    status,
    code,
    message
  };
}

function normalizeDate(days) {
  if (days === null || days === undefined) {
    return null;
  }

  const duration = Number(days);

  if (
    !Number.isInteger(duration) ||
    duration < 1 ||
    duration > 3650
  ) {
    throw new Error("Invalid API Key expiration.");
  }

  const date = new Date(
    Date.now() + duration * 24 * 60 * 60 * 1000
  );

  return date.toISOString().slice(0, 19).replace("T", " ");
}

async function getUserPlan(connection, userId) {
  const [rows] = await connection.execute(
    `SELECT
       u.id,
       u.status,
       u.plan,
       u.plan_expires_at,
       p.id AS plan_id,
       p.slug AS plan_slug,
       p.daily_limit,
       p.max_api_keys,
       p.status AS plan_status
     FROM users u
     LEFT JOIN plans p ON p.id = u.plan_id
     WHERE u.id = ?
     LIMIT 1`,
    [userId]
  );

  const user = rows[0];

  if (!user) {
    return null;
  }

  if (user.status !== "active") {
    return {
      error: createError(
        "ACCOUNT_DISABLED",
        "This account is unavailable.",
        403
      )
    };
  }

  const planExpired =
    user.plan_expires_at &&
    new Date(user.plan_expires_at).getTime() <= Date.now();

  if (
    planExpired ||
    !user.plan_id ||
    user.plan_status !== "active"
  ) {
    const [freePlans] = await connection.execute(
      `SELECT id, slug, daily_limit, max_api_keys
       FROM plans
       WHERE slug = 'free' AND status = 'active'
       LIMIT 1`
    );

    if (!freePlans[0]) {
      return {
        error: createError(
          "PLAN_UNAVAILABLE",
          "The default plan is unavailable.",
          503
        )
      };
    }

    const freePlan = freePlans[0];

    await connection.execute(
      `UPDATE users
       SET plan = 'free',
           plan_id = ?,
           plan_expires_at = NULL
       WHERE id = ?`,
      [freePlan.id, userId]
    );

    return {
      ...user,
      plan: "free",
      plan_id: freePlan.id,
      plan_slug: freePlan.slug,
      daily_limit: freePlan.daily_limit,
      max_api_keys: freePlan.max_api_keys
    };
  }

  return user;
}

async function getActiveKeyCount(connection, userId) {
  const [rows] = await connection.execute(
    `SELECT COUNT(*) AS total
     FROM api_keys
     WHERE user_id = ?
       AND status = 'active'
       AND (expires_at IS NULL OR expires_at > CURRENT_TIMESTAMP)`,
    [userId]
  );

  return Number(rows[0]?.total || 0);
}

/**
 * Create a new API Key.
 * The raw key is returned once and never stored.
 */
export async function createApiKey(userId, options = {}) {
  const name = String(options.name || "Default Key").trim();

  if (!name || name.length > 100) {
    return createError(
      "INVALID_KEY_NAME",
      "Key name must be between 1 and 100 characters."
    );
  }

  const expirationDays =
    options.expirationDays === undefined
      ? config.api.defaultExpireDays
      : options.expirationDays;

  let expiresAt;

  try {
    expiresAt = normalizeDate(expirationDays);
  } catch {
    return createError(
      "INVALID_EXPIRATION",
      "Invalid API Key expiration."
    );
  }

  try {
    return await withTransaction(async (connection) => {
      const user = await getUserPlan(connection, userId);

      if (!user) {
        return createError(
          "USER_NOT_FOUND",
          "User not found.",
          404
        );
      }

      if (user.error) {
        return user.error;
      }

      const maxKeys = Number(user.max_api_keys || 1);
      const activeKeys = await getActiveKeyCount(
        connection,
        userId
      );

      if (activeKeys >= maxKeys) {
        return createError(
          "KEY_LIMIT_REACHED",
          `Your plan allows a maximum of ${maxKeys} active API Key(s).`,
          403
        );
      }

      const rawKey = generateKey();
      const keyHash = hashKey(rawKey);
      const keyPrefix = rawKey.slice(0, KEY_PREFIX.length + 9);

      const [result] = await connection.execute(
        `INSERT INTO api_keys (
          user_id,
          name,
          key_hash,
          key_prefix,
          remaining_limit,
          status,
          expires_at
        )
        VALUES (?, ?, ?, ?, ?, 'active', ?)`,
        [
          userId,
          name,
          keyHash,
          keyPrefix,
          Number(user.daily_limit || config.api.defaultLimit),
          expiresAt
        ]
      );

      return {
        success: true,
        message: "API Key created successfully.",
        apiKey: {
          id: result.insertId,
          name,
          key: rawKey,
          prefix: keyPrefix,
          remainingLimit: Number(
            user.daily_limit || config.api.defaultLimit
          ),
          expiresAt,
          createdAt: new Date().toISOString()
        },
        warning: "Save this API Key now. It cannot be displayed again."
      };
    });
  } catch (error) {
    console.error("[YANZAPI CREATE KEY]", error.message);

    return createError(
      "KEY_CREATION_FAILED",
      "Unable to create API Key.",
      500
    );
  }
}

/**
 * List API Keys without exposing their hashes.
 */
export async function listApiKeys(userId) {
  const rows = await query(
    `SELECT
       id,
       name,
       key_prefix,
       remaining_limit,
       total_used,
       status,
       expires_at,
       last_used_at,
       created_at
     FROM api_keys
     WHERE user_id = ?
     ORDER BY created_at DESC`,
    [userId]
  );

  return {
    success: true,
    total: rows.length,
    apiKeys: rows.map((key) => ({
      id: key.id,
      name: key.name,
      prefix: key.key_prefix,
      remainingLimit: Number(key.remaining_limit),
      totalUsed: Number(key.total_used),
      status: key.status,
      expired:
        key.expires_at !== null &&
        new Date(key.expires_at).getTime() <= Date.now(),
      expiresAt: key.expires_at,
      lastUsedAt: key.last_used_at,
      createdAt: key.created_at
    }))
  };
}

/**
 * Revoke an API Key.
 */
export async function revokeApiKey(userId, keyId) {
  const result = await execute(
    `UPDATE api_keys
     SET status = 'revoked'
     WHERE id = ?
       AND user_id = ?
       AND status = 'active'`,
    [keyId, userId]
  );

  if (!result.affectedRows) {
    return createError(
      "KEY_NOT_FOUND",
      "Active API Key not found.",
      404
    );
  }

  return {
    success: true,
    message: "API Key revoked successfully."
  };
}

/**
 * Reactivate a revoked or disabled API Key.
 */
export async function activateApiKey(userId, keyId) {
  try {
    return await withTransaction(async (connection) => {
      const [keys] = await connection.execute(
        `SELECT id, status, expires_at
         FROM api_keys
         WHERE id = ? AND user_id = ?
         FOR UPDATE`,
        [keyId, userId]
      );

      const key = keys[0];

      if (!key) {
        return createError(
          "KEY_NOT_FOUND",
          "API Key not found.",
          404
        );
      }

      if (
        key.expires_at &&
        new Date(key.expires_at).getTime() <= Date.now()
      ) {
        return createError(
          "KEY_EXPIRED",
          "Expired API Keys cannot be activated.",
          403
        );
      }

      if (key.status === "active") {
        return createError(
          "KEY_ALREADY_ACTIVE",
          "This API Key is already active."
        );
      }

      const user = await getUserPlan(connection, userId);

      if (!user || user.error) {
        return user?.error || createError(
          "USER_NOT_FOUND",
          "User not found.",
          404
        );
      }

      const activeKeys = await getActiveKeyCount(
        connection,
        userId
      );

      if (activeKeys >= Number(user.max_api_keys || 1)) {
        return createError(
          "KEY_LIMIT_REACHED",
          "Your plan has reached its active API Key limit.",
          403
        );
      }

      await connection.execute(
        `UPDATE api_keys
         SET status = 'active'
         WHERE id = ? AND user_id = ?`,
        [keyId, userId]
      );

      return {
        success: true,
        message: "API Key activated successfully."
      };
    });
  } catch (error) {
    console.error("[YANZAPI ACTIVATE KEY]", error.message);

    return createError(
      "KEY_ACTIVATION_FAILED",
      "Unable to activate API Key.",
      500
    );
  }
}

/**
 * Permanently delete an API Key.
 */
export async function deleteApiKey(userId, keyId) {
  const result = await execute(
    `DELETE FROM api_keys
     WHERE id = ? AND user_id = ?`,
    [keyId, userId]
  );

  if (!result.affectedRows) {
    return createError(
      "KEY_NOT_FOUND",
      "API Key not found.",
      404
    );
  }

  return {
    success: true,
    message: "API Key deleted permanently."
  };
}

/**
 * Regenerate a key.
 * The previous key is revoked and a new key is created.
 */
export async function regenerateApiKey(userId, keyId) {
  try {
    return await withTransaction(async (connection) => {
      const [rows] = await connection.execute(
        `SELECT id, name, expires_at
         FROM api_keys
         WHERE id = ?
           AND user_id = ?
           AND status = 'active'
         FOR UPDATE`,
        [keyId, userId]
      );

      const oldKey = rows[0];

      if (!oldKey) {
        return createError(
          "KEY_NOT_FOUND",
          "Active API Key not found.",
          404
        );
      }

      if (
        oldKey.expires_at &&
        new Date(oldKey.expires_at).getTime() <= Date.now()
      ) {
        return createError(
          "KEY_EXPIRED",
          "Expired API Keys cannot be regenerated.",
          403
        );
      }

      const newRawKey = generateKey();
      const newHash = hashKey(newRawKey);
      const newPrefix = newRawKey.slice(
        0,
        KEY_PREFIX.length + 9
      );

      await connection.execute(
        `UPDATE api_keys
         SET status = 'revoked'
         WHERE id = ?`,
        [keyId]
      );

      const [result] = await connection.execute(
        `INSERT INTO api_keys (
          user_id,
          name,
          key_hash,
          key_prefix,
          remaining_limit,
          total_used,
          status,
          expires_at
        )
        SELECT
          user_id,
          name,
          ?,
          ?,
          remaining_limit,
          total_used,
          'active',
          expires_at
        FROM api_keys
        WHERE id = ?`,
        [newHash, newPrefix, keyId]
      );

      return {
        success: true,
        message: "API Key regenerated successfully.",
        apiKey: {
          id: result.insertId,
          name: oldKey.name,
          key: newRawKey,
          prefix: newPrefix,
          expiresAt: oldKey.expires_at
        },
        warning: "Save this new API Key now. It cannot be displayed again."
      };
    });
  } catch (error) {
    console.error("[YANZAPI REGENERATE KEY]", error.message);

    return createError(
      "KEY_REGENERATION_FAILED",
      "Unable to regenerate API Key.",
      500
    );
  }
}

export default {
  createApiKey,
  listApiKeys,
  revokeApiKey,
  activateApiKey,
  deleteApiKey,
  regenerateApiKey
};
