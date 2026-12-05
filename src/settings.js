
"use strict";

import { query, execute, withTransaction } from "./database.js";

const SETTINGS = {
  website_name: {
    type: "string",
    default: "YANZAPI",
    maxLength: 100,
    public: true
  },
  website_description: {
    type: "string",
    default: "Unified API Gateway for Developers.",
    maxLength: 500,
    public: true
  },
  maintenance_mode: {
    type: "boolean",
    default: false,
    public: true
  },
  maintenance_message: {
    type: "string",
    default: "We are currently performing maintenance.",
    maxLength: 1000,
    public: true
  },
  registration_enabled: {
    type: "boolean",
    default: false,
    public: true
  },
  announcement_enabled: {
    type: "boolean",
    default: true,
    public: true
  },
  default_plan: {
    type: "string",
    default: "free",
    maxLength: 50,
    public: false
  },
  api_key_generation_enabled: {
    type: "boolean",
    default: true,
    public: true
  },
  global_rate_limit: {
    type: "number",
    default: 1000,
    min: 1,
    max: 1000000,
    public: false
  },
  support_email: {
    type: "string",
    default: "",
    maxLength: 190,
    public: true
  },
  documentation_enabled: {
    type: "boolean",
    default: true,
    public: true
  },
  playground_enabled: {
    type: "boolean",
    default: true,
    public: true
  }
};

function createError(code, message, status = 400) {
  return {
    success: false,
    status,
    code,
    message
  };
}

function normalizeValue(key, value) {
  const definition = SETTINGS[key];

  if (!definition) {
    return {
      error: createError(
        "UNKNOWN_SETTING",
        `Unknown setting: ${key}`
      )
    };
  }

  if (definition.type === "boolean") {
    if (typeof value !== "boolean") {
      return {
        error: createError(
          "INVALID_SETTING_VALUE",
          `${key} must be a boolean.`
        )
      };
    }

    return { value };
  }

  if (definition.type === "number") {
    const number = Number(value);

    if (
      !Number.isFinite(number) ||
      number < definition.min ||
      number > definition.max
    ) {
      return {
        error: createError(
          "INVALID_SETTING_VALUE",
          `Invalid numeric value for ${key}.`
        )
      };
    }

    return { value: number };
  }

  if (definition.type === "string") {
    if (typeof value !== "string") {
      return {
        error: createError(
          "INVALID_SETTING_VALUE",
          `${key} must be a string.`
        )
      };
    }

    const normalized = value.trim();

    if (normalized.length > definition.maxLength) {
      return {
        error: createError(
          "INVALID_SETTING_VALUE",
          `${key} exceeds the maximum length.`
        )
      };
    }

    if (
      key === "support_email" &&
      normalized &&
      !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(normalized)
    ) {
      return {
        error: createError(
          "INVALID_SETTING_VALUE",
          "Invalid support email address."
        )
      };
    }

    if (
      key === "default_plan" &&
      !/^[a-z0-9-]+$/.test(normalized)
    ) {
      return {
        error: createError(
          "INVALID_SETTING_VALUE",
          "Invalid default plan slug."
        )
      };
    }

    return { value: normalized };
  }

  return {
    error: createError(
      "INVALID_SETTING_TYPE",
      "Unsupported setting type."
    )
  };
}

/**
 * Read a single setting.
 */
export async function getSetting(key) {
  if (!SETTINGS[key]) {
    return createError(
      "UNKNOWN_SETTING",
      "Setting does not exist."
    );
  }

  const rows = await query(
    `SELECT setting_value
     FROM settings
     WHERE setting_key = ?
     LIMIT 1`,
    [key]
  );

  if (!rows.length) {
    return SETTINGS[key].default;
  }

  const stored = rows[0].setting_value;

  try {
    return typeof stored === "string"
      ? JSON.parse(stored)
      : stored;
  } catch {
    return SETTINGS[key].default;
  }
}

/**
 * Read all settings.
 * Public mode excludes private settings.
 */
export async function getSettings(options = {}) {
  const publicOnly = options.publicOnly === true;

  const rows = await query(
    `SELECT setting_key, setting_value
     FROM settings`
  );

  const stored = new Map();

  for (const row of rows) {
    try {
      stored.set(
        row.setting_key,
        typeof row.setting_value === "string"
          ? JSON.parse(row.setting_value)
          : row.setting_value
      );
    } catch {
      continue;
    }
  }

  const result = {};

  for (const [key, definition] of Object.entries(SETTINGS)) {
    if (publicOnly && !definition.public) {
      continue;
    }

    result[key] = stored.has(key)
      ? stored.get(key)
      : definition.default;
  }

  return {
    success: true,
    settings: result
  };
}

/**
 * Update one setting.
 */
export async function updateSetting(key, value) {
  const normalized = normalizeValue(key, value);

  if (normalized.error) {
    return normalized.error;
  }

  if (key === "default_plan") {
    const plans = await query(
      `SELECT id
       FROM plans
       WHERE slug = ?
         AND status = 'active'
       LIMIT 1`,
      [normalized.value]
    );

    if (!plans.length) {
      return createError(
        "PLAN_NOT_FOUND",
        "The selected default plan is unavailable."
      );
    }
  }

  await execute(
    `INSERT INTO settings (
       setting_key,
       setting_value
     )
     VALUES (?, ?)
     ON DUPLICATE KEY UPDATE
       setting_value = VALUES(setting_value)`,
    [key, JSON.stringify(normalized.value)]
  );

  return {
    success: true,
    key,
    value: normalized.value
  };
}

/**
 * Update multiple settings atomically.
 */
export async function updateSettings(data = {}) {
  if (
    !data ||
    typeof data !== "object" ||
    Array.isArray(data)
  ) {
    return createError(
      "INVALID_SETTINGS",
      "Settings must be an object."
    );
  }

  const entries = Object.entries(data);

  if (!entries.length || entries.length > 30) {
    return createError(
      "INVALID_SETTINGS",
      "Provide between 1 and 30 settings."
    );
  }

  const normalized = [];

  for (const [key, value] of entries) {
    const result = normalizeValue(key, value);

    if (result.error) {
      return result.error;
    }

    normalized.push([key, result.value]);
  }

  const defaultPlan = normalized.find(
    ([key]) => key === "default_plan"
  );

  if (defaultPlan) {
    const plans = await query(
      `SELECT id
       FROM plans
       WHERE slug = ?
         AND status = 'active'
       LIMIT 1`,
      [defaultPlan[1]]
    );

    if (!plans.length) {
      return createError(
        "PLAN_NOT_FOUND",
        "The selected default plan is unavailable."
      );
    }
  }

  try {
    await withTransaction(async (connection) => {
      for (const [key, value] of normalized) {
        await connection.execute(
          `INSERT INTO settings (
             setting_key,
             setting_value
           )
           VALUES (?, ?)
           ON DUPLICATE KEY UPDATE
             setting_value = VALUES(setting_value)`,
          [key, JSON.stringify(value)]
        );
      }
    });

    return {
      success: true,
      message: "Settings updated successfully.",
      updated: normalized.map(([key]) => key)
    };
  } catch (error) {
    console.error("[YANZAPI SETTINGS]", error.message);

    return createError(
      "SETTINGS_UPDATE_FAILED",
      "Unable to update settings.",
      500
    );
  }
}

/**
 * Check website maintenance state.
 */
export async function getMaintenanceStatus() {
  const [enabled, message] = await Promise.all([
    getSetting("maintenance_mode"),
    getSetting("maintenance_message")
  ]);

  return {
    enabled: Boolean(enabled),
    message
  };
}

/**
 * Toggle maintenance mode.
 */
export async function setMaintenanceMode(enabled, message) {
  if (typeof enabled !== "boolean") {
    return createError(
      "INVALID_VALUE",
      "Maintenance mode must be a boolean."
    );
  }

  const data = {
    maintenance_mode: enabled
  };

  if (message !== undefined) {
    data.maintenance_message = message;
  }

  return updateSettings(data);
}

/**
 * Restore default values for settings.
 */
export async function resetSettings(keys = []) {
  if (!Array.isArray(keys) || keys.length > 30) {
    return createError(
      "INVALID_SETTINGS",
      "Invalid settings list."
    );
  }

  const selected = keys.length
    ? keys
    : Object.keys(SETTINGS);

  for (const key of selected) {
    if (!SETTINGS[key]) {
      return createError(
        "UNKNOWN_SETTING",
        `Unknown setting: ${key}`
      );
    }
  }

  return withTransaction(async (connection) => {
    for (const key of selected) {
      await connection.execute(
        `INSERT INTO settings (
           setting_key,
           setting_value
         )
         VALUES (?, ?)
         ON DUPLICATE KEY UPDATE
           setting_value = VALUES(setting_value)`,
        [
          key,
          JSON.stringify(SETTINGS[key].default)
        ]
      );
    }

    return {
      success: true,
      message: "Settings restored successfully.",
      reset: selected
    };
  });
}

export function getSettingDefinitions() {
  return Object.fromEntries(
    Object.entries(SETTINGS).map(([key, definition]) => [
      key,
      {
        type: definition.type,
        default: definition.default,
        public: definition.public
      }
    ])
  );
}

export default {
  getSetting,
  getSettings,
  updateSetting,
  updateSettings,
  getMaintenanceStatus,
  setMaintenanceMode,
  resetSettings,
  getSettingDefinitions
};
