
"use strict";

const REQUIRED_ENV = [
  "DB_HOST",
  "DB_USER",
  "DB_NAME"
];

const isProduction = process.env.NODE_ENV === "production";

function getEnv(name, fallback = "") {
  return process.env[name] ?? fallback;
}

function getNumber(name, fallback, min, max) {
  const value = Number(getEnv(name, fallback));

  if (!Number.isFinite(value) || value < min || value > max) {
    throw new Error(`Invalid environment value: ${name}`);
  }

  return value;
}

function validateEnvironment() {
  const missing = REQUIRED_ENV.filter(
    key => !process.env[key]
  );

  if (missing.length) {
    throw new Error(
      `Missing environment variables: ${missing.join(", ")}`
    );
  }

  if (isProduction) {
    for (const key of ["JWT_SECRET", "SESSION_SECRET"]) {
      if (!process.env[key] || process.env[key].length < 32) {
        throw new Error(
          `${key} must contain at least 32 characters in production.`
        );
      }
    }

    if (!process.env.OWNER_EMAIL || !process.env.OWNER_PASSWORD) {
      throw new Error("Owner bootstrap configuration is missing.");
    }
  }

  return true;
}

const config = Object.freeze({
  app: {
    name: getEnv("APP_NAME", "YANZAPI"),
    version: getEnv("APP_VERSION", "1.0.0"),
    url: getEnv("APP_URL", "http://localhost:3000"),
    environment: getEnv("NODE_ENV", "development"),
    production: isProduction
  },

  database: {
    host: getEnv("DB_HOST"),
    user: getEnv("DB_USER"),
    password: getEnv("DB_PASSWORD"),
    port: getNumber("DB_PORT", 3306, 1, 65535),
    name: getEnv("DB_NAME"),
    connectionLimit: getNumber(
      "DB_CONNECTION_LIMIT",
      2,
      1,
      5
    )
  },

  authentication: {
    jwtSecret: getEnv("JWT_SECRET"),
    jwtExpiresIn: getEnv("JWT_EXPIRES_IN", "1d"),
    sessionSecret: getEnv("SESSION_SECRET"),
    passwordRounds: getNumber("BCRYPT_ROUNDS", 12, 10, 15)
  },

  owner: {
    name: getEnv("OWNER_NAME", "Owner"),
    email: getEnv("OWNER_EMAIL").toLowerCase(),
    bootstrapPassword: getEnv("OWNER_PASSWORD")
  },

  api: {
    keyPrefix: getEnv("API_KEY_PREFIX", "YANZ"),
    keyLength: getNumber("API_KEY_LENGTH", 32, 32, 128),
    defaultLimit: getNumber(
      "API_DEFAULT_LIMIT",
      100,
      0,
      1000000000
    ),
    defaultExpireDays: getNumber(
      "API_DEFAULT_EXPIRE_DAYS",
      7,
      1,
      3650
    )
  },

  security: {
    rateLimitWindow: getNumber(
      "RATE_LIMIT_WINDOW",
      60000,
      1000,
      3600000
    ),
    rateLimitMax: getNumber(
      "RATE_LIMIT_MAX",
      60,
      1,
      100000
    )
  },

  github: {
    token: getEnv("GITHUB_TOKEN"),
    repositoryAllowlist: getEnv("GITHUB_REPOSITORY_ALLOWLIST")
      .split(",")
      .map(item => item.trim())
      .filter(Boolean)
  }
});

module.exports = {
  config,
  validateEnvironment,
  getEnv,
  getNumber
};
