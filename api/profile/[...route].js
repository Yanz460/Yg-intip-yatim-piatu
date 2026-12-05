
"use strict";

const auth = require("../../src/auth");
const users = require("../../src/users");
const { sendSuccess, sendError } = require("../../src/response");

module.exports = async function handler(req, res) {
  try {
    const method = String(req.method || "GET").toUpperCase();
    const route = req.query?.route;
    const action = Array.isArray(route) ? route[0] : route;

    const user = await auth.getUserFromRequest(req);

    if (!user) {
      return sendError(res, 401, "Silakan login terlebih dahulu.");
    }

    if (action !== "me") {
      return sendError(res, 404, "Profile endpoint not found.");
    }

    if (method === "GET") {
      const profile = await users.getUserById(user.id);

      if (!profile) {
        return sendError(res, 404, "User tidak ditemukan.");
      }

      return sendSuccess(res, {
        profile: {
          id: profile.id,
          name: profile.name,
          email: profile.email,
          role: profile.role,
          plan: profile.plan,
          status: profile.status,
          created_at: profile.created_at,
          plan_expires_at: profile.plan_expires_at
        }
      });
    }

    if (method === "PATCH") {
      const { name } = req.body || {};

      if (typeof name !== "string" || name.trim().length < 2) {
        return sendError(res, 400, "Nama minimal 2 karakter.");
      }

      if (name.trim().length > 60) {
        return sendError(res, 400, "Nama maksimal 60 karakter.");
      }

      const updated = await users.updateUser(user.id, {
        name: name.trim()
      });

      return sendSuccess(res, {
        message: "Profil berhasil diperbarui.",
        profile: updated
      });
    }

    res.setHeader("Allow", "GET, PATCH");
    return sendError(res, 405, "Method not allowed.");
  } catch (error) {
    console.error("[YANZAPI PROFILE]", error);
    return sendError(res, 500, "Internal server error.");
  }
};
