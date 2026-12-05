
"use strict";

const bcrypt = require("bcryptjs");
const { SignJWT, jwtVerify } = require("jose");
const { config } = require("./core");
const database = require("./database");

function getSecret() {
  const secret = config.authentication.jwtSecret;

  if (!secret || secret.length < 32) {
    throw new Error("JWT_SECRET must contain at least 32 characters.");
  }

  return new TextEncoder().encode(secret);
}

async function hashPassword(password) {
  if (typeof password !== "string" || password.length < 8) {
    throw new Error("Password must contain at least 8 characters.");
  }

  return bcrypt.hash(password, config.authentication.passwordRounds);
}

async function verifyPassword(password, hash) {
  if (!password || !hash) return false;
  return bcrypt.compare(password, hash);
}

async function createToken(user) {
  return new SignJWT({
    sub: String(user.id),
    email: user.email,
    role: user.role
  })
    .setProtectedHeader({ alg: "HS256" })
    .setIssuedAt()
    .setExpirationTime(config.authentication.jwtExpiresIn)
    .sign(getSecret());
}

function parseCookies(req) {
  const header = req.headers?.cookie || "";

  return Object.fromEntries(
    header.split(";").map(part => {
      const index = part.indexOf("=");
      if (index < 0) return ["", ""];

      return [
        part.slice(0, index).trim(),
        decodeURIComponent(part.slice(index + 1).trim())
      ];
    }).filter(([key]) => key)
  );
}

function createSessionCookie(token) {
  const secure = config.app.production ? "; Secure" : "";

  return [
    `yanzapi_session=${encodeURIComponent(token)}`,
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    `Max-Age=${86400}`,
    secure
  ].filter(Boolean).join("; ");
}

function clearSessionCookie() {
  const secure = config.app.production ? "; Secure" : "";

  return [
    "yanzapi_session=",
    "Path=/",
    "HttpOnly",
    "SameSite=Lax",
    "Max-Age=0",
    secure
  ].filter(Boolean).join("; ");
}

async function getUserFromRequest(req) {
  const cookies = parseCookies(req);
  const token = cookies.yanzapi_session;

  if (!token) return null;

  try {
    const { payload } = await jwtVerify(token, getSecret());

    if (!payload.sub) return null;

    const rows = await database.query(
      `SELECT id, name, email, role, plan, status
       FROM users
       WHERE id = ?
       LIMIT 1`,
      [payload.sub]
    );

    const user = rows[0];

    if (!user || user.status !== "active") return null;

    req.user = user;
    return user;
  } catch {
    return null;
  }
}

module.exports = {
  hashPassword,
  verifyPassword,
  createToken,
  parseCookies,
  createSessionCookie,
  clearSessionCookie,
  getUserFromRequest
};
