
"use strict";

const owner = require("../../src/owner");
const { ownerOnly } = require("../../src/owner-middleware");
const { sendSuccess, sendError } = require("../../src/response");

function getRoute(req) {
  const route = req.query?.route;

  if (Array.isArray(route)) return route;
  if (typeof route === "string") return route.split("/").filter(Boolean);

  return [];
}

function getPagination(req) {
  return {
    page: Number(req.query?.page || 1),
    limit: Number(req.query?.limit || 10),
    search: String(req.query?.search || ""),
    status: String(req.query?.status || "")
  };
}

function methodNotAllowed(res, methods) {
  res.setHeader("Allow", methods.join(", "));
  return sendError(res, 405, "Method not allowed.");
}

module.exports = async function handler(req, res) {
  try {
    const authorized = await ownerOnly(req, res);
    if (!authorized) return;

    const route = getRoute(req);
    const method = String(req.method || "GET").toUpperCase();
    const body = req.body || {};

    if (route.length === 1 && route[0] === "overview") {
      if (method !== "GET") return methodNotAllowed(res, ["GET"]);

      return sendSuccess(res, await owner.overview());
    }

    if (route.length === 1 && route[0] === "users") {
      if (method === "GET") {
        return sendSuccess(res, await owner.listUsers(getPagination(req)));
      }

      if (method === "POST") {
        const result = await owner.createUser(body, req.user);
        return sendSuccess(res, result, 201);
      }

      return methodNotAllowed(res, ["GET", "POST"]);
    }

    if (route.length === 2 && route[0] === "users") {
      if (method !== "PATCH") return methodNotAllowed(res, ["PATCH"]);

      const result = await owner.updateUser(
        route[1],
        body,
        req.user
      );

      return sendSuccess(res, result);
    }

    if (route.length === 1 && route[0] === "tools") {
      if (method === "GET") {
        return sendSuccess(res, await owner.listTools(getPagination(req)));
      }

      if (method === "POST") {
        const result = await owner.registerTool(body, req.user);
        return sendSuccess(res, result, 201);
      }

      return methodNotAllowed(res, ["GET", "POST"]);
    }

    if (route.length === 2 && route[0] === "tools") {
      if (method !== "PATCH") return methodNotAllowed(res, ["PATCH"]);

      const result = await owner.updateTool(route[1], body);
      return sendSuccess(res, result);
    }

    return sendError(res, 404, "Owner endpoint not found.");
  } catch (error) {
    console.error("[YANZAPI OWNER]", error);

    return sendError(
      res,
      500,
      "Internal server error."
    );
  }
};
