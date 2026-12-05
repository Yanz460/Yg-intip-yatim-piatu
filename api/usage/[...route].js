
"use strict";

const auth = require("../../src/auth");
const usage = require("../../src/usage");
const { sendSuccess, sendError } = require("../../src/response");

module.exports = async function handler(req, res) {
  try {
    if (req.method !== "GET") {
      res.setHeader("Allow", "GET");
      return sendError(res, 405, "Method not allowed.");
    }

    const user = await auth.getUserFromRequest(req);

    if (!user) {
      return sendError(res, 401, "Silakan login terlebih dahulu.");
    }

    const route = req.query?.route;
    const action = Array.isArray(route) ? route[0] : route;

    if (action === "history") {
      const page = Math.max(1, Number(req.query?.page || 1));
      const limit = Math.min(100, Math.max(1, Number(req.query?.limit || 20)));

      const result = await usage.getUserUsage(user.id, {
        page,
        limit
      });

      return sendSuccess(res, result);
    }

    if (action === "summary") {
      const [summary, daily, topEndpoints] = await Promise.all([
        usage.getUserUsageSummary(user.id),
        usage.getUserDailyUsage(user.id),
        usage.getUserTopEndpoints(user.id)
      ]);

      return sendSuccess(res, {
        summary,
        daily,
        topEndpoints
      });
    }

    return sendError(res, 404, "Usage endpoint not found.");
  } catch (error) {
    console.error("[YANZAPI USAGE]", error);
    return sendError(res, 500, "Internal server error.");
  }
};
