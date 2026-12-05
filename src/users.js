
"use strict";

import crypto from "node:crypto";
import { query, execute, withTransaction } from "./database.js";
import { hashPassword } from "./auth.js";

function error(code, message, status = 400) {
  return {
    success: false,
    status,
    code,
    message
  };
}

function normalizeEmail(email) {
  return String(email || "").trim().toLowerCase();
}

function normalizeName(name) {
  return String(name || "").trim();
}

function validEmail(email) {
  return /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email);
}

function normalizeDuration(days) {
  const value = Number(days);

  if (
    !Number.isInteger(value) ||
    value < 1 ||
    value > 3650
  ) {
    return null;
  }

  const date = new Date(
    Date.now() + value * 86400000
  );

  return date.toISOString().slice(0, 19).replace("T", " ");
}

function normalizeUser(row) {
  return {
    id: row.id,
    name: row.name,
    email: row.email,
    role: row.role,
    status: row.status,
    plan: row.plan,
    planId: row.plan_id,
    planExpiresAt: row.plan_expires_at,
    lastLoginAt: row.last_login_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

/**
 * Create a user account.
 * Only owner routes should call this function.
 */
export async function createUser(ownerId, options = {}) {
  const name = normalizeName(options.name);
  const email = normalizeEmail(options.email);
  const password = String(options.password || "");
  const requestedPlan = String(options.plan || "free").toLowerCase();

  if (!name || name.length > 120) {
    return error(
      "INVALID_NAME",
      "Name must contain between 1 and 120 characters."
    );
  }

  if (!validEmail(email) || email.length > 190) {
    return error(
      "INVALID_EMAIL",
      "Please provide a valid email address."
    );
  }

  if (password.length < 10 || password.length > 128) {
    return error(
      "INVALID_PASSWORD",
      "Password must contain between 10 and 128 characters."
    );
  }

  if (!["free", "premium"].includes(requestedPlan)) {
    return error(
      "INVALID_PLAN",
      "Unsupported user plan."
    );
  }

  try {
    return await withTransaction(async (connection) => {
      const [owners] = await connection.execute(
        `SELECT id, role
         FROM users
         WHERE id = ?
         LIMIT 1`,
        [ownerId]
      );

      if (owners[0]?.role !== "owner") {
        return error(
          "FORBIDDEN",
          "Owner permission required.",
          403
        );
      }

      const [existing] = await connection.execute(
        `SELECT id FROM users WHERE email = ? LIMIT 1`,
        [email]
      );

      if (existing.length) {
        return error(
          "EMAIL_EXISTS",
          "An account with this email already exists.",
          409
        );
      }

      const [plans] = await connection.execute(
        `SELECT id, slug, daily_limit
         FROM plans
         WHERE slug = ?
           AND status = 'active'
         LIMIT 1`,
        [requestedPlan]
      );

      const plan = plans[0];

      if (!plan) {
        return error(
          "PLAN_NOT_FOUND",
          "Selected plan is unavailable.",
          404
        );
      }

      const passwordHash = await hashPassword(password);

      const planExpiry =
        requestedPlan === "premium"
          ? normalizeDuration(options.durationDays ?? 30)
          : null;

      if (
        requestedPlan === "premium" &&
        !planExpiry
      ) {
        return error(
          "INVALID_DURATION",
          "Premium duration must be between 1 and 3650 days."
        );
      }

      const [result] = await connection.execute(
        `INSERT INTO users (
          name,
          email,
          password_hash,
          role,
          status,
          plan,
          plan_id,
          plan_expires_at,
          must_change_password
        )
        VALUES (?, ?, ?, 'user', 'active', ?, ?, ?, ?)`,
        [
          name,
          email,
          passwordHash,
          plan.slug,
          plan.id,
          planExpiry,
          Boolean(options.mustChangePassword)
        ]
      );

      return {
        success: true,
        message: "User account created successfully.",
        user: {
          id: result.insertId,
          name,
          email,
          role: "user",
          status: "active",
          plan: plan.slug,
          planExpiresAt: planExpiry
        }
      };
    });
  } catch (err) {
    console.error("[YANZAPI CREATE USER]", err.message);

    return error(
      "USER_CREATION_FAILED",
      "Unable to create user account.",
      500
    );
  }
}

/**
 * List users with pagination and filters.
 */
export async function listUsers(options = {}) {
  const page = Math.max(1, Math.floor(Number(options.page) || 1));
  const limit = Math.min(
    100,
    Math.max(1, Math.floor(Number(options.limit) || 20))
  );
  const offset = (page - 1) * limit;

  const conditions = ["u.role = 'user'"];
  const values = [];

  if (options.status && ["active", "suspended", "banned"].includes(options.status)) {
    conditions.push("u.status = ?");
    values.push(options.status);
  }

  if (options.plan && ["free", "premium"].includes(options.plan)) {
    conditions.push("u.plan = ?");
    values.push(options.plan);
  }

  if (options.search) {
    conditions.push("(u.name LIKE ? OR u.email LIKE ?)");
    const search = `%${String(options.search).slice(0, 100)}%`;
    values.push(search, search);
  }

  const where = conditions.join(" AND ");

  const rows = await query(
    `SELECT
       u.*,
       p.name AS plan_name,
       COUNT(DISTINCT ak.id) AS total_keys,
       COALESCE(SUM(ul.success = 1), 0) AS successful_requests
     FROM users u
     LEFT JOIN plans p ON p.id = u.plan_id
     LEFT JOIN api_keys ak ON ak.user_id = u.id
     LEFT JOIN usage_logs ul ON ul.user_id = u.id
     WHERE ${where}
     GROUP BY u.id
     ORDER BY u.created_at DESC
     LIMIT ? OFFSET ?`,
    [...values, limit, offset]
  );

  const countRows = await query(
    `SELECT COUNT(*) AS total
     FROM users u
     WHERE ${where}`,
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
    users: rows.map((row) => ({
      ...normalizeUser(row),
      planName: row.plan_name,
      totalKeys: Number(row.total_keys || 0),
      successfulRequests: Number(row.successful_requests || 0)
    }))
  };
}

/**
 * Get detailed user information.
 */
export async function getUserById(userId) {
  const rows = await query(
    `SELECT
       u.*,
       p.name AS plan_name,
       p.daily_limit,
       p.max_api_keys,
       (SELECT COUNT(*) FROM api_keys ak
        WHERE ak.user_id = u.id) AS total_keys,
       (SELECT COUNT(*) FROM usage_logs ul
        WHERE ul.user_id = u.id) AS total_requests,
       (SELECT COUNT(*) FROM usage_logs ul
        WHERE ul.user_id = u.id
          AND ul.success = 1) AS successful_requests
     FROM users u
     LEFT JOIN plans p ON p.id = u.plan_id
     WHERE u.id = ?
     LIMIT 1`,
    [userId]
  );

  if (!rows[0]) {
    return error(
      "USER_NOT_FOUND",
      "User not found.",
      404
    );
  }

  const user = rows[0];

  return {
    success: true,
    user: {
      ...normalizeUser(user),
      planName: user.plan_name,
      dailyLimit: Number(user.daily_limit || 0),
      maxApiKeys: Number(user.max_api_keys || 0),
      totalKeys: Number(user.total_keys || 0),
      totalRequests: Number(user.total_requests || 0),
      successfulRequests: Number(user.successful_requests || 0)
    }
  };
}

/**
 * Update basic profile information.
 */
export async function updateUser(userId, options = {}) {
  const fields = [];
  const values = [];

  if (options.name !== undefined) {
    const name = normalizeName(options.name);

    if (!name || name.length > 120) {
      return error("INVALID_NAME", "Invalid user name.");
    }

    fields.push("name = ?");
    values.push(name);
  }

  if (options.email !== undefined) {
    const email = normalizeEmail(options.email);

    if (!validEmail(email) || email.length > 190) {
      return error("INVALID_EMAIL", "Invalid email address.");
    }

    const existing = await query(
      `SELECT id FROM users WHERE email = ? AND id <> ? LIMIT 1`,
      [email, userId]
    );

    if (existing.length) {
      return error(
        "EMAIL_EXISTS",
        "Email address is already in use.",
        409
      );
    }

    fields.push("email = ?");
    values.push(email);
  }

  if (!fields.length) {
    return error(
      "NO_CHANGES",
      "No valid fields were provided."
    );
  }

  values.push(userId);

  const result = await execute(
    `UPDATE users
     SET ${fields.join(", ")}
     WHERE id = ? AND role = 'user'`,
    values
  );

  if (!result.affectedRows) {
    return error(
      "USER_NOT_FOUND",
      "User not found.",
      404
    );
  }

  return {
    success: true,
    message: "User information updated."
  };
}

/**
 * Change user plan.
 */
export async function changeUserPlan(userId, planSlug, durationDays = 30) {
  const slug = String(planSlug || "").toLowerCase();

  if (!["free", "premium"].includes(slug)) {
    return error("INVALID_PLAN", "Unsupported plan.");
  }

  const expiry =
    slug === "premium"
      ? normalizeDuration(durationDays)
      : null;

  if (slug === "premium" && !expiry) {
    return error(
      "INVALID_DURATION",
      "Invalid Premium duration."
    );
  }

  const plans = await query(
    `SELECT id, slug
     FROM plans
     WHERE slug = ? AND status = 'active'
     LIMIT 1`,
    [slug]
  );

  if (!plans[0]) {
    return error(
      "PLAN_NOT_FOUND",
      "Selected plan is unavailable.",
      404
    );
  }

  const result = await execute(
    `UPDATE users
     SET plan = ?,
         plan_id = ?,
         plan_expires_at = ?
     WHERE id = ? AND role = 'user'`,
    [slug, plans[0].id, expiry, userId]
  );

  if (!result.affectedRows) {
    return error(
      "USER_NOT_FOUND",
      "User not found.",
      404
    );
  }

  return {
    success: true,
    message: `User plan changed to ${slug}.`,
    plan: slug,
    expiresAt: expiry
  };
}

/**
 * Extend an existing Premium expiration date.
 */
export async function extendPremium(userId, additionalDays) {
  const days = Number(additionalDays);

  if (
    !Number.isInteger(days) ||
    days < 1 ||
    days > 3650
  ) {
    return error(
      "INVALID_DURATION",
      "Extension must be between 1 and 3650 days."
    );
  }

  return withTransaction(async (connection) => {
    const [rows] = await connection.execute(
      `SELECT id, plan, plan_expires_at
       FROM users
       WHERE id = ?
         AND role = 'user'
       FOR UPDATE`,
      [userId]
    );

    const user = rows[0];

    if (!user) {
      return error(
        "USER_NOT_FOUND",
        "User not found.",
        404
      );
    }

    const [plans] = await connection.execute(
      `SELECT id FROM plans
       WHERE slug = 'premium'
         AND status = 'active'
       LIMIT 1`
    );

    if (!plans[0]) {
      return error(
        "PLAN_NOT_FOUND",
        "Premium plan is unavailable.",
        404
      );
    }

    const currentExpiry =
      user.plan === "premium" &&
      user.plan_expires_at &&
      new Date(user.plan_expires_at).getTime() > Date.now()
        ? new Date(user.plan_expires_at)
        : new Date();

    currentExpiry.setDate(currentExpiry.getDate() + days);

    const expiry = currentExpiry
      .toISOString()
      .slice(0, 19)
      .replace("T", " ");

    await connection.execute(
      `UPDATE users
       SET plan = 'premium',
           plan_id = ?,
           plan_expires_at = ?
       WHERE id = ?`,
      [plans[0].id, expiry, userId]
    );

    return {
      success: true,
      message: "Premium extended successfully.",
      expiresAt: expiry
    };
  });
}

/**
 * Adjust all active API Key limits for a user.
 */
export async function adjustUserLimit(userId, amount, operation = "add") {
  const value = Number(amount);

  if (
    !Number.isSafeInteger(value) ||
    value < 1 ||
    value > 1000000000
  ) {
    return error(
      "INVALID_AMOUNT",
      "Limit adjustment amount is invalid."
    );
  }

  if (!["add", "subtract", "set"].includes(operation)) {
    return error(
      "INVALID_OPERATION",
      "Operation must be add, subtract, or set."
    );
  }

  return withTransaction(async (connection) => {
    const [users] = await connection.execute(
      `SELECT id FROM users
       WHERE id = ? AND role = 'user'
       FOR UPDATE`,
      [userId]
    );

    if (!users[0]) {
      return error(
        "USER_NOT_FOUND",
        "User not found.",
        404
      );
    }

    let sql;
    let params;

    if (operation === "add") {
      sql = `UPDATE api_keys
             SET remaining_limit = remaining_limit + ?
             WHERE user_id = ? AND status = 'active'`;
      params = [value, userId];
    } else if (operation === "subtract") {
      sql = `UPDATE api_keys
             SET remaining_limit = GREATEST(remaining_limit - ?, 0)
             WHERE user_id = ? AND status = 'active'`;
      params = [value, userId];
    } else {
      sql = `UPDATE api_keys
             SET remaining_limit = ?
             WHERE user_id = ? AND status = 'active'`;
      params = [value, userId];
    }

    const [result] = await connection.execute(sql, params);

    return {
      success: true,
      message: "API limits adjusted successfully.",
      affectedKeys: result.affectedRows,
      operation,
      amount: value
    };
  });
}

/**
 * Suspend a user account.
 */
export async function suspendUser(userId) {
  const result = await execute(
    `UPDATE users
     SET status = 'suspended'
     WHERE id = ? AND role = 'user'`,
    [userId]
  );

  if (!result.affectedRows) {
    return error(
      "USER_NOT_FOUND",
      "User not found.",
      404
    );
  }

  return {
    success: true,
    message: "User account suspended."
  };
}

/**
 * Ban a user account.
 */
export async function banUser(userId) {
  const result = await execute(
    `UPDATE users
     SET status = 'banned'
     WHERE id = ? AND role = 'user'`,
    [userId]
  );

  if (!result.affectedRows) {
    return error(
      "USER_NOT_FOUND",
      "User not found.",
      404
    );
  }

  return {
    success: true,
    message: "User account banned."
  };
}

/**
 * Reactivate a suspended or banned user.
 */
export async function activateUser(userId) {
  const result = await execute(
    `UPDATE users
     SET status = 'active'
     WHERE id = ? AND role = 'user'`,
    [userId]
  );

  if (!result.affectedRows) {
    return error(
      "USER_NOT_FOUND",
      "User not found.",
      404
    );
  }

  return {
    success: true,
    message: "User account activated."
  };
}

/**
 * Permanently delete a user account.
 */
export async function deleteUser(userId, confirmation) {
  if (confirmation !== "DELETE") {
    return error(
      "CONFIRMATION_REQUIRED",
      'Pass confirmation "DELETE" to remove this account.'
    );
  }

  const result = await execute(
    `DELETE FROM users
     WHERE id = ? AND role = 'user'`,
    [userId]
  );

  if (!result.affectedRows) {
    return error(
      "USER_NOT_FOUND",
      "User not found.",
      404
    );
  }

  return {
    success: true,
    message: "User account deleted permanently."
  };
}

export default {
  createUser,
  listUsers,
  getUserById,
  updateUser,
  changeUserPlan,
  extendPremium,
  adjustUserLimit,
  suspendUser,
  banUser,
  activateUser,
  deleteUser
};
