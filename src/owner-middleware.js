
"use strict";

const { getUserFromRequest } = require("./auth");
const { sendError } = require("./response");

/**
 * Owner authorization middleware.
 *
 * Semua endpoint owner wajib melewati fungsi ini.
 * Jangan mengandalkan pemeriksaan role dari frontend.
 */

function getRequestMethod(req) {
  return String(req.method || "GET").toUpperCase();
}

function getHeader(req, name) {
  if (typeof req.headers?.get === "function") {
    return req.headers.get(name);
  }

  const headers = req.headers || {};
  return headers[name.toLowerCase()] || headers[name] || "";
}

function getOrigin(req) {
  return getHeader(req, "origin");
}

function getExpectedOrigin(req) {
  const forwardedHost = getHeader(req, "x-forwarded-host");
  const host = forwardedHost || getHeader(req, "host");

  if (!host) return null;

  const forwardedProto = getHeader(req, "x-forwarded-proto");
  const protocol = forwardedProto || "https";

  return `${protocol}://${host}`;
}

function verifySameOrigin(req) {
  const origin = getOrigin(req);

  // Browser requests with an Origin header must match the request host.
  // Non-browser clients without Origin are handled by session/auth checks.
  if (!origin) return true;

  let parsedOrigin;

  try {
    parsedOrigin = new URL(origin);
  } catch {
    return false;
  }

  const expected = getExpectedOrigin(req);

  if (!expected) return false;

  try {
    const parsedExpected = new URL(expected);

    return (
      parsedOrigin.protocol === parsedExpected.protocol &&
      parsedOrigin.host === parsedExpected.host
    );
  } catch {
    return false;
  }
}

function isMutationRequest(req) {
  return ["POST", "PUT", "PATCH", "DELETE"].includes(
    getRequestMethod(req)
  );
}

function isOwner(user) {
  if (!user) return false;

  return String(user.role || "").toLowerCase() === "owner";
}

async function requireOwner(req, res) {
  try {
    const user = await getUserFromRequest(req);

    if (!user) {
      sendError(res, 401, "Authentication required.");
      return null;
    }

    if (!isOwner(user)) {
      sendError(res, 403, "Owner permission required.");
      return null;
    }

    if (user.status && user.status !== "active") {
      sendError(res, 403, "This account is not active.");
      return null;
    }

    if (isMutationRequest(req) && !verifySameOrigin(req)) {
      sendError(res, 403, "Invalid request origin.");
      return null;
    }

    return user;
  } catch (error) {
    console.error("[OWNER AUTH]", error.message);

    sendError(res, 401, "Unable to verify owner session.");
    return null;
  }
}

function ownerOnly(handler) {
  if (typeof handler !== "function") {
    throw new TypeError("ownerOnly requires a handler function.");
  }

  return async function protectedOwnerHandler(req, res) {
    const owner = await requireOwner(req, res);

    if (!owner) return;

    req.owner = owner;

    return handler(req, res, owner);
  };
}

module.exports = {
  requireOwner,
  ownerOnly,
  isOwner,
  verifySameOrigin
};
