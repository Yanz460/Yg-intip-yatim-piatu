
"use strict";

const database = require("../src/database");
const { sendSuccess, sendError } = require("../src/response");

module.exports = async function handler(req, res) {
  if (req.method !== "GET") {
    res.setHeader("Allow", "GET");
    return sendError(res, 405, "Method not allowed.");
  }

  try {
    await database.checkDatabase();

    return sendSuccess(res, {
      name: "YANZAPI",
      status: "operational",
      database: "connected",
      timestamp: new Date().toISOString()
    });
  } catch (error) {
    console.error("[YANZAPI HEALTH]", error);

    return sendError(res, 503, "Service temporarily unavailable.");
  }
};
