
"use strict";

import { query, execute, withTransaction } from "./database.js";

const VALID_SLUG = /^[a-z0-9]+(?:-[a-z0-9]+)*$/;

const MAX_LIMIT = 1000000000;
const MAX_PRICE = 1000000000000;

function createError(code, message, status = 400) {
  return {
    success: false,
    status,
    code,
    message
  };
}

function normalizePlanName(value) {
  return String(value || "").trim();
}

function normalizeSlug(value) {
  return String(value || "")
    .trim()
    .toLowerCase();
}

function validatePlan(data, partial = false) {
  const result = {};

  if (!partial || data.name !== undefined) {
    const name = normalizePlanName(data.name);

    if (!name || name.length > 50) {
      return createError(
        "INVALID_PLAN_NAME",
        "Plan name must contain 1–50 characters."
      );
    }

    result.name = name;
  }

  if (!partial || data.slug !== undefined) {
    const slug = normalizeSlug(data.slug);

    if (!VALID_SLUG.test(slug) || slug.length > 50) {
      return createError(
        "INVALID_PLAN_SLUG",
        "Plan slug must contain valid lowercase letters, numbers and hyphens."
      );
    }

    result.slug = slug;
  }

  if (!partial || data.description !== undefined) {
    const description = String(data.description || "");

    if (description.length > 2000) {
      return createError(
        "INVALID_DESCRIPTION",
        "Description is too long."
      );
    }

    result.description = description;
  }

  const numericFields = {
    dailyLimit: {
      column: "daily_limit",
      min: 0,
      max: MAX_LIMIT,
      default: 100
    },
    monthlyLimit: {
      column: "monthly_limit",
      min: 0,
      max: MAX_LIMIT,
      default: 0
    },
    maxApiKeys: {
      column: "max_api_keys",
      min: 1,
      max: 100,
      default: 1
    },
    rateLimit: {
      column: "rate_limit",
      min: 1,
      max: 100000,
      default: 60
    },
    durationDays: {
      column: "duration_days",
      min: 1,
      max: 3650,
      default: 30
    },
    price: {
      column: "price",
      min: 0,
      max: MAX_PRICE,
      default: 0
    }
  };

  for (const [field, rules] of Object.entries(numericFields)) {
    if (partial && data[field] === undefined) {
      continue;
    }

    const value = Number(
      data[field] ?? rules.default
    );

    if (
      !Number.isFinite(value) ||
      value < rules.min ||
      value > rules.max ||
      (field !== "price" && !Number.isInteger(value))
    ) {
      return createError(
        "INVALID_PLAN_VALUE",
        `Invalid value for ${field}.`
      );
    }

    result[rules.column] = value;
  }

  const booleanFields = {
    premiumOnly: "premium_only",
    aiAccess: "ai_access"
  };

  for (const [field, column] of Object.entries(booleanFields)) {
    if (partial && data[field] === undefined) {
      continue;
    }

    if (
      data[field] !== undefined &&
      typeof data[field] !== "boolean"
    ) {
      return createError(
        "INVALID_BOOLEAN",
        `${field} must be a boolean.`
      );
    }

    result[column] = Boolean(data[field] ?? false);
  }

  return result;
}

function normalizePlan(row) {
  return {
    id: row.id,
    name: row.name,
    slug: row.slug,
    description: row.description,
    dailyLimit: Number(row.daily_limit),
    monthlyLimit: Number(row.monthly_limit),
    maxApiKeys: Number(row.max_api_keys),
    rateLimit: Number(row.rate_limit),
    premiumOnly: Boolean(row.premium_only),
    aiAccess: Boolean(row.ai_access),
    price: Number(row.price),
    durationDays: Number(row.duration_days),
    status: row.status,
    userCount: row.user_count === undefined
      ? undefined
      : Number(row.user_count),
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

/**
 * List all plans.
 */
export async function listPlans(options = {}) {
  const includeDisabled = options.includeDisabled === true;

  const rows = await query(
    `SELECT
       p.*,
       COUNT(u.id) AS user_count
     FROM plans p
     LEFT JOIN users u ON u.plan_id = p.id
     ${includeDisabled ? "" : "WHERE p.status = 'active'"}
     GROUP BY p.id
     ORDER BY p.price ASC, p.id ASC`
  );

  return {
    success: true,
    total: rows.length,
    plans: rows.map(normalizePlan)
  };
}

/**
 * Get one plan by slug.
 */
export async function getPlanBySlug(slug) {
  const normalized = normalizeSlug(slug);

  const rows = await query(
    `SELECT
       p.*,
       COUNT(u.id) AS user_count
     FROM plans p
     LEFT JOIN users u ON u.plan_id = p.id
     WHERE p.slug = ?
     GROUP BY p.id
     LIMIT 1`,
    [normalized]
  );

  if (!rows[0]) {
    return createError(
      "PLAN_NOT_FOUND",
      "Plan not found.",
      404
    );
  }

  return {
    success: true,
    plan: normalizePlan(rows[0])
  };
}

/**
 * Create a new plan.
 */
export async function createPlan(data = {}) {
  const validated = validatePlan(data);

  if (validated.success === false) {
    return validated;
  }

  if (["free", "premium"].includes(validated.slug)) {
    return createError(
      "RESERVED_SLUG",
      "The free and premium slugs are reserved."
    );
  }

  try {
    const result = await execute(
      `INSERT INTO plans (
         name,
         slug,
         description,
         daily_limit,
         monthly_limit,
         max_api_keys,
         rate_limit,
         premium_only,
         ai_access,
         price,
         duration_days
       )
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      [
        validated.name,
        validated.slug,
        validated.description,
        validated.daily_limit,
        validated.monthly_limit,
        validated.max_api_keys,
        validated.rate_limit,
        validated.premium_only,
        validated.ai_access,
        validated.price,
        validated.duration_days
      ]
    );

    return {
      success: true,
      message: "Plan created successfully.",
      planId: result.insertId,
      slug: validated.slug
    };
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY") {
      return createError(
        "PLAN_ALREADY_EXISTS",
        "A plan with this name or slug already exists.",
        409
      );
    }

    console.error("[YANZAPI CREATE PLAN]", err.message);

    return createError(
      "PLAN_CREATION_FAILED",
      "Unable to create plan.",
      500
    );
  }
}

/**
 * Update plan configuration.
 */
export async function updatePlan(planId, data = {}) {
  const validated = validatePlan(data, true);

  if (validated.success === false) {
    return validated;
  }

  const allowedColumns = [
    "name",
    "slug",
    "description",
    "daily_limit",
    "monthly_limit",
    "max_api_keys",
    "rate_limit",
    "premium_only",
    "ai_access",
    "price",
    "duration_days"
  ];

  const fields = [];
  const values = [];

  for (const column of allowedColumns) {
    if (validated[column] === undefined) continue;

    if (
      column === "slug" &&
      ["free", "premium"].includes(validated.slug)
    ) {
      return createError(
        "RESERVED_SLUG",
        "The free and premium slugs are reserved."
      );
    }

    fields.push(`${column} = ?`);
    values.push(validated[column]);
  }

  if (!fields.length) {
    return createError(
      "NO_CHANGES",
      "No plan fields were provided."
    );
  }

  values.push(planId);

  try {
    const result = await execute(
      `UPDATE plans
       SET ${fields.join(", ")}
       WHERE id = ?`,
      values
    );

    if (!result.affectedRows) {
      const exists = await query(
        `SELECT id FROM plans WHERE id = ? LIMIT 1`,
        [planId]
      );

      if (!exists.length) {
        return createError(
          "PLAN_NOT_FOUND",
          "Plan not found.",
          404
        );
      }
    }

    return {
      success: true,
      message: "Plan updated successfully."
    };
  } catch (err) {
    if (err.code === "ER_DUP_ENTRY") {
      return createError(
        "PLAN_ALREADY_EXISTS",
        "Plan name or slug is already in use.",
        409
      );
    }

    console.error("[YANZAPI UPDATE PLAN]", err.message);

    return createError(
      "PLAN_UPDATE_FAILED",
      "Unable to update plan.",
      500
    );
  }
}

/**
 * Enable or disable a plan.
 */
export async function setPlanStatus(planId, status) {
  if (!["active", "disabled"].includes(status)) {
    return createError(
      "INVALID_STATUS",
      "Status must be active or disabled."
    );
  }

  if (status === "disabled") {
    const users = await query(
      `SELECT COUNT(*) AS total
       FROM users
       WHERE plan_id = ?`,
      [planId]
    );

    if (Number(users[0]?.total || 0) > 0) {
      return createError(
        "PLAN_IN_USE",
        "Move existing users to another plan before disabling this plan.",
        409
      );
    }
  }

  const result = await execute(
    `UPDATE plans
     SET status = ?
     WHERE id = ?`,
    [status, planId]
  );

  if (!result.affectedRows) {
    return createError(
      "PLAN_NOT_FOUND",
      "Plan not found.",
      404
    );
  }

  return {
    success: true,
    message: `Plan ${status}.`
  };
}

/**
 * Delete an unused plan.
 */
export async function deletePlan(planId, confirmation) {
  if (confirmation !== "DELETE") {
    return createError(
      "CONFIRMATION_REQUIRED",
      'Pass confirmation "DELETE" to remove this plan.'
    );
  }

  if ([1, 2].includes(Number(planId))) {
    return createError(
      "PROTECTED_PLAN",
      "Default plans cannot be deleted."
    );
  }

  return withTransaction(async (connection) => {
    const [plans] = await connection.execute(
      `SELECT id, slug
       FROM plans
       WHERE id = ?
       FOR UPDATE`,
      [planId]
    );

    const plan = plans[0];

    if (!plan) {
      return createError(
        "PLAN_NOT_FOUND",
        "Plan not found.",
        404
      );
    }

    const [users] = await connection.execute(
      `SELECT COUNT(*) AS total
       FROM users
       WHERE plan_id = ?`,
      [planId]
    );

    if (Number(users[0]?.total || 0) > 0) {
      return createError(
        "PLAN_IN_USE",
        "Cannot delete a plan currently assigned to users.",
        409
      );
    }

    await connection.execute(
      `DELETE FROM plans WHERE id = ?`,
      [planId]
    );

    return {
      success: true,
      message: "Plan deleted successfully."
    };
  });
}

/**
 * Get user distribution across plans.
 */
export async function getPlanStatistics() {
  const rows = await query(
    `SELECT
       p.id,
       p.name,
       p.slug,
       p.price,
       p.status,
       COUNT(u.id) AS total_users,
       SUM(u.status = 'active') AS active_users,
       SUM(u.status = 'suspended') AS suspended_users
     FROM plans p
     LEFT JOIN users u ON u.plan_id = p.id
     GROUP BY p.id
     ORDER BY p.price ASC`
  );

  return {
    success: true,
    statistics: rows.map((row) => ({
      id: row.id,
      name: row.name,
      slug: row.slug,
      price: Number(row.price),
      status: row.status,
      totalUsers: Number(row.total_users || 0),
      activeUsers: Number(row.active_users || 0),
      suspendedUsers: Number(row.suspended_users || 0)
    }))
  };
}

export default {
  listPlans,
  getPlanBySlug,
  createPlan,
  updatePlan,
  setPlanStatus,
  deletePlan,
  getPlanStatistics
};
