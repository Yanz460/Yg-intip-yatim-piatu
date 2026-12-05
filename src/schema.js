
"use strict";

import { getPool } from "./database.js";

const SCHEMA = [
  `
  CREATE TABLE IF NOT EXISTS plans (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(50) NOT NULL UNIQUE,
    slug VARCHAR(50) NOT NULL UNIQUE,
    description TEXT NULL,
    daily_limit BIGINT UNSIGNED NOT NULL DEFAULT 100,
    monthly_limit BIGINT UNSIGNED NOT NULL DEFAULT 0,
    max_api_keys INT UNSIGNED NOT NULL DEFAULT 1,
    rate_limit INT UNSIGNED NOT NULL DEFAULT 60,
    premium_only BOOLEAN NOT NULL DEFAULT FALSE,
    ai_access BOOLEAN NOT NULL DEFAULT FALSE,
    price DECIMAL(15,2) NOT NULL DEFAULT 0,
    duration_days INT UNSIGNED NOT NULL DEFAULT 7,
    status ENUM('active','disabled') NOT NULL DEFAULT 'active',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `,

  `
  CREATE TABLE IF NOT EXISTS users (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    name VARCHAR(120) NOT NULL,
    email VARCHAR(190) NOT NULL UNIQUE,
    password_hash VARCHAR(255) NOT NULL,
    role ENUM('owner','user') NOT NULL DEFAULT 'user',
    status ENUM('active','suspended','banned') NOT NULL DEFAULT 'active',
    plan VARCHAR(50) NOT NULL DEFAULT 'free',
    plan_id BIGINT UNSIGNED NULL,
    plan_expires_at DATETIME NULL,
    email_verified BOOLEAN NOT NULL DEFAULT FALSE,
    must_change_password BOOLEAN NOT NULL DEFAULT FALSE,
    last_login_at DATETIME NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_users_status (status),
    INDEX idx_users_plan (plan),
    CONSTRAINT fk_users_plan
      FOREIGN KEY (plan_id) REFERENCES plans(id)
      ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `,

  `
  CREATE TABLE IF NOT EXISTS api_keys (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    user_id BIGINT UNSIGNED NOT NULL,
    name VARCHAR(100) NOT NULL DEFAULT 'Default Key',
    key_hash CHAR(64) NOT NULL UNIQUE,
    key_prefix VARCHAR(40) NOT NULL,
    remaining_limit BIGINT UNSIGNED NOT NULL DEFAULT 100,
    total_used BIGINT UNSIGNED NOT NULL DEFAULT 0,
    status ENUM('active','revoked','disabled') NOT NULL DEFAULT 'active',
    expires_at DATETIME NULL,
    last_used_at DATETIME NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_api_keys_user (user_id),
    INDEX idx_api_keys_status (status),
    INDEX idx_api_keys_expiry (expires_at),
    CONSTRAINT fk_api_keys_user
      FOREIGN KEY (user_id) REFERENCES users(id)
      ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `,

  `
  CREATE TABLE IF NOT EXISTS tools (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    slug VARCHAR(100) NOT NULL UNIQUE,
    name VARCHAR(150) NOT NULL,
    description TEXT NULL,
    endpoint VARCHAR(255) NOT NULL UNIQUE,
    method ENUM('GET','POST') NOT NULL DEFAULT 'GET',
    category VARCHAR(100) NOT NULL DEFAULT 'General',
    status ENUM('active','disabled','maintenance') NOT NULL DEFAULT 'active',
    source_type ENUM('adapter','external') NOT NULL DEFAULT 'adapter',
    source_repository VARCHAR(500) NULL,
    adapter VARCHAR(120) NULL,
    version VARCHAR(40) NOT NULL DEFAULT '1.0.0',
    premium_only BOOLEAN NOT NULL DEFAULT FALSE,
    config JSON NULL,
    total_requests BIGINT UNSIGNED NOT NULL DEFAULT 0,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_tools_category (category),
    INDEX idx_tools_status (status),
    INDEX idx_tools_adapter (adapter)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `,

  `
  CREATE TABLE IF NOT EXISTS usage_logs (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    request_id CHAR(36) NOT NULL UNIQUE,
    user_id BIGINT UNSIGNED NULL,
    api_key_id BIGINT UNSIGNED NULL,
    tool_id BIGINT UNSIGNED NULL,
    endpoint VARCHAR(255) NOT NULL,
    method VARCHAR(10) NOT NULL,
    status_code SMALLINT UNSIGNED NOT NULL DEFAULT 200,
    success BOOLEAN NOT NULL DEFAULT FALSE,
    response_time_ms INT UNSIGNED NOT NULL DEFAULT 0,
    response_size BIGINT UNSIGNED NOT NULL DEFAULT 0,
    ip_hash CHAR(64) NULL,
    error_code VARCHAR(100) NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_usage_user (user_id, created_at),
    INDEX idx_usage_key (api_key_id, created_at),
    INDEX idx_usage_tool (tool_id, created_at),
    INDEX idx_usage_success (success, created_at),
    CONSTRAINT fk_usage_user
      FOREIGN KEY (user_id) REFERENCES users(id)
      ON DELETE SET NULL,
    CONSTRAINT fk_usage_key
      FOREIGN KEY (api_key_id) REFERENCES api_keys(id)
      ON DELETE SET NULL,
    CONSTRAINT fk_usage_tool
      FOREIGN KEY (tool_id) REFERENCES tools(id)
      ON DELETE SET NULL
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `,

  `
  CREATE TABLE IF NOT EXISTS api_rate_limits (
    key_id BIGINT UNSIGNED PRIMARY KEY,
    window_start BIGINT NOT NULL,
    request_count INT UNSIGNED NOT NULL DEFAULT 0,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ON UPDATE CURRENT_TIMESTAMP,
    CONSTRAINT fk_rate_key
      FOREIGN KEY (key_id) REFERENCES api_keys(id)
      ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `,

  `
  CREATE TABLE IF NOT EXISTS sessions (
    id CHAR(64) PRIMARY KEY,
    user_id BIGINT UNSIGNED NOT NULL,
    expires_at DATETIME NOT NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    INDEX idx_sessions_user (user_id),
    INDEX idx_sessions_expiry (expires_at),
    CONSTRAINT fk_sessions_user
      FOREIGN KEY (user_id) REFERENCES users(id)
      ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `,

  `
  CREATE TABLE IF NOT EXISTS settings (
    setting_key VARCHAR(120) PRIMARY KEY,
    setting_value JSON NULL,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ON UPDATE CURRENT_TIMESTAMP
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `,

  `
  CREATE TABLE IF NOT EXISTS announcements (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    title VARCHAR(200) NOT NULL,
    content TEXT NOT NULL,
    type ENUM('info','success','warning','danger') NOT NULL DEFAULT 'info',
    status ENUM('published','draft','archived') NOT NULL DEFAULT 'draft',
    published_at DATETIME NULL,
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
      ON UPDATE CURRENT_TIMESTAMP,
    INDEX idx_announcements_status (status, published_at)
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `,

  `
  CREATE TABLE IF NOT EXISTS quota_reservations (
    id BIGINT UNSIGNED AUTO_INCREMENT PRIMARY KEY,
    request_id CHAR(36) NOT NULL UNIQUE,
    api_key_id BIGINT UNSIGNED NOT NULL,
    status ENUM('reserved','committed','refunded') NOT NULL DEFAULT 'reserved',
    created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
    completed_at DATETIME NULL,
    INDEX idx_reservation_key (api_key_id),
    INDEX idx_reservation_status (status, created_at),
    CONSTRAINT fk_reservation_key
      FOREIGN KEY (api_key_id) REFERENCES api_keys(id)
      ON DELETE CASCADE
  ) ENGINE=InnoDB DEFAULT CHARSET=utf8mb4 COLLATE=utf8mb4_unicode_ci
  `
];

const DEFAULT_PLANS = [
  {
    name: "Free",
    slug: "free",
    description: "Starter plan for developers.",
    daily_limit: 100,
    monthly_limit: 0,
    max_api_keys: 1,
    rate_limit: 60,
    premium_only: false,
    ai_access: false,
    price: 0,
    duration_days: 7
  },
  {
    name: "Premium",
    slug: "premium",
    description: "Higher limits and premium endpoints.",
    daily_limit: 5000,
    monthly_limit: 0,
    max_api_keys: 5,
    rate_limit: 300,
    premium_only: false,
    ai_access: true,
    price: 0,
    duration_days: 30
  }
];

const DEFAULT_SETTINGS = [
  ["maintenance_mode", false],
  ["registration_enabled", false],
  ["announcement_enabled", true],
  ["default_plan", "free"],
  ["api_key_generation_enabled", true],
  ["website_name", "YANZAPI"]
];

export async function initializeSchema() {
  const pool = await getPool();
  const connection = await pool.getConnection();

  try {
    await connection.beginTransaction();

    for (const statement of SCHEMA) {
      await connection.query(statement);
    }

    for (const plan of DEFAULT_PLANS) {
      await connection.execute(
        `INSERT INTO plans (
          name, slug, description,
          daily_limit, monthly_limit,
          max_api_keys, rate_limit,
          premium_only, ai_access,
          price, duration_days
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        ON DUPLICATE KEY UPDATE
          slug = VALUES(slug)`,
        [
          plan.name,
          plan.slug,
          plan.description,
          plan.daily_limit,
          plan.monthly_limit,
          plan.max_api_keys,
          plan.rate_limit,
          plan.premium_only,
          plan.ai_access,
          plan.price,
          plan.duration_days
        ]
      );
    }

    for (const [key, value] of DEFAULT_SETTINGS) {
      await connection.execute(
        `INSERT IGNORE INTO settings (
          setting_key,
          setting_value
        ) VALUES (?, ?)`,
        [key, JSON.stringify(value)]
      );
    }

    await connection.commit();

    return {
      success: true,
      tables: SCHEMA.length,
      plans: DEFAULT_PLANS.length,
      settings: DEFAULT_SETTINGS.length
    };
  } catch (error) {
    await connection.rollback();
    console.error("[YANZAPI SCHEMA]", error.message);
    throw new Error("Database schema initialization failed.");
  } finally {
    connection.release();
  }
}

export async function checkSchema() {
  const pool = await getPool();

  const [rows] = await pool.query(
    `SELECT COUNT(*) AS total
     FROM information_schema.tables
     WHERE table_schema = DATABASE()
       AND table_name IN (
         'users',
         'plans',
         'api_keys',
         'tools',
         'usage_logs',
         'api_rate_limits',
         'sessions',
         'settings',
         'announcements',
         'quota_reservations'
       )`
  );

  return {
    ready: Number(rows[0]?.total) === SCHEMA.length,
    existingTables: Number(rows[0]?.total || 0),
    requiredTables: SCHEMA.length
  };
}

export default {
  initializeSchema,
  checkSchema
};
