
"use strict";

const auth = require("../../../src/auth");
const users = require("../../../src/users");
const { sendSuccess, sendError } = require("../../../src/response");

module.exports = async function handler(req, res) {
  try {
    const route = req.query?.route;
    const action = Array.isArray(route) ? route[0] : route;
    const method = String(req.method || "GET").toUpperCase();

    if (action === "login") {
      if (method !== "POST") {
        res.setHeader("Allow", "POST");
        return sendError(res, 405, "Method not allowed.");
      }

      const { email, password } = req.body || {};

      if (!email || !password) {
        return sendError(res, 400, "Email dan password wajib diisi.");
      }

      const user = await users.getUserByEmail(email);

      if (!user || user.status !== "active") {
        return sendError(res, 401, "Email atau password salah.");
      }

      const valid = await auth.verifyPassword(
        password,
        user.password_hash
      );

      if (!valid) {
        return sendError(res, 401, "Email atau password salah.");
      }

      const token = await auth.createToken(user);

      res.setHeader(
        "Set-Cookie",
        auth.createSessionCookie(token)
      );

      return sendSuccess(res, {
        user: {
          id: user.id,
          name: user.name,
          email: user.email,
          role: user.role
        }
      });
    }

    if (action === "logout") {
      if (method !== "POST") {
        res.setHeader("Allow", "POST");
        return sendError(res, 405, "Method not allowed.");
      }

      res.setHeader(
        "Set-Cookie",
        auth.clearSessionCookie()
      );

      return sendSuccess(res, {
        message: "Berhasil logout."
      });
    }

    return sendError(res, 404, "Auth endpoint not found.");
  } catch (error) {
    console.error("[YANZAPI AUTH]", error);

    return sendError(
      res,
      500,
      "Internal server error."
    );
  }
};
