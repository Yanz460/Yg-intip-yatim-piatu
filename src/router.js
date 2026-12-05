
"use strict";

import { getToolByEndpoint } from "./registry.js";
import { executeTool } from "./tools.js";
import {
  protectApiRequest,
  reserveLimit,
  refundLimit
} from "./middleware.js";
import { recordUsage } from "./usage.js";
import {
  successResponse,
  errorResponse,
  binaryResponse,
  internalErrorResponse
} from "./response.js";
import {
  parseQueryParameters,
  readJsonBody,
  validateParameters
} from "./validation.js";
import { getMaintenanceStatus } from "./settings.js";

const MAX_REQUEST_ID_LENGTH = 100;

function getRequestId(request) {
  const supplied = request.headers.get("x-request-id");

  if (
    supplied &&
    supplied.length <= MAX_REQUEST_ID_LENGTH &&
    /^[a-zA-Z0-9._-]+$/.test(supplied)
  ) {
    return supplied;
  }

  return crypto.randomUUID();
}

function getEndpoint(pathname) {
  const normalized = pathname.replace(/\/+$/, "");

  if (!normalized || normalized === "/") {
    return "/";
  }

  return normalized.startsWith("/")
    ? normalized
    : `/${normalized}`;
}

function getClientIp(request) {
  // Prefer platform-provided IP headers.
  // Do not trust arbitrary forwarded IP chains.
  return request.headers.get("x-real-ip") ||
    request.headers.get("cf-connecting-ip") ||
    null;
}

function getResponseHeaders(requestId, elapsed) {
  return {
    "X-Request-ID": requestId,
    "X-Response-Time": `${elapsed}ms`
  };
}

function mapError(error, requestId, elapsed) {
  const code = error?.code || "INTERNAL_ERROR";
  const status = Number(error?.status) || 500;

  return errorResponse(code, {
    status,
    requestId,
    responseTime: elapsed,
    message: status >= 500
      ? undefined
      : error?.message
  });
}

/**
 * Main API gateway.
 *
 * Example:
 * GET /api/brat?text=Hello
 * x-api-key: YANZ-...
 */
export async function handleApiRequest(request) {
  const startedAt = performance.now();
  const requestId = getRequestId(request);

  let reservation = null;
  let usageRecorded = false;
  let authenticatedUser = null;
  let selectedTool = null;

  const elapsed = () => Math.max(
    0,
    Math.round(performance.now() - startedAt)
  );

  const fail = (code, status, message) => {
    return errorResponse(code, {
      status,
      requestId,
      responseTime: elapsed(),
      message,
      headers: getResponseHeaders(requestId, elapsed())
    });
  };

  try {
    const url = new URL(request.url);
    const endpoint = getEndpoint(url.pathname);
    const method = request.method.toUpperCase();

    if (!endpoint.startsWith("/api/")) {
      return fail("NOT_FOUND", 404);
    }

    if (!["GET", "POST"].includes(method)) {
      return fail("METHOD_NOT_ALLOWED", 405);
    }

    const maintenance = await getMaintenanceStatus();

    if (maintenance.enabled) {
      return fail(
        "MAINTENANCE",
        503,
        maintenance.message
      );
    }

    // Authenticate and apply rate limiting.
    const authentication = await protectApiRequest(
      request,
      {
        ip: getClientIp(request)
      }
    );

    if (!authentication?.success) {
      return fail(
        authentication?.code || "UNAUTHORIZED",
        authentication?.status || 401,
        authentication?.message
      );
    }

    authenticatedUser = authentication.user;

    // Find the registered endpoint.
    selectedTool = await getToolByEndpoint(endpoint);

    if (!selectedTool) {
      return fail("NOT_FOUND", 404);
    }

    if (selectedTool.method !== method) {
      return fail("METHOD_NOT_ALLOWED", 405);
    }

    if (selectedTool.status === "maintenance") {
      return fail("MAINTENANCE", 503);
    }

    if (selectedTool.status !== "active") {
      return fail("NOT_FOUND", 404);
    }

    if (
      selectedTool.premiumOnly &&
      authenticatedUser.plan !== "premium"
    ) {
      return fail("PREMIUM_REQUIRED", 403);
    }

    // Parse request parameters.
    let parameters;

    if (method === "GET") {
      const parsed = parseQueryParameters(url);

      if (!parsed.success) {
        return fail(
          parsed.code,
          parsed.status || 400,
          parsed.message
        );
      }

      parameters = parsed.data;
    } else {
      const parsed = await readJsonBody(request);

      if (!parsed.success) {
        return fail(
          parsed.code,
          parsed.status || 400,
          parsed.message
        );
      }

      parameters = parsed.data;
    }

    // Remove authentication credentials from adapter input.
    delete parameters.apikey;
    delete parameters.api_key;

    const parameterSchema =
      selectedTool.config?.parameters || {};

    const validation = validateParameters(
      parameters,
      parameterSchema
    );

    if (!validation.success) {
      return fail(
        validation.code || "VALIDATION_ERROR",
        validation.status || 422,
        validation.message
      );
    }

    // Reserve quota before executing the provider.
    const quota = await reserveLimit(
      authenticatedUser.apiKeyId
    );

    if (!quota?.success) {
      return fail(
        quota?.code || "LIMIT_EXCEEDED",
        quota?.status || 429,
        quota?.message
      );
    }

    reservation = quota;

    // Execute only registered, reviewed adapters.
    const result = await executeTool(
      endpoint,
      validation.data,
      authenticatedUser
    );

    if (!result?.success) {
      await refundLimit(
        authenticatedUser.apiKeyId,
        reservation
      );

      reservation = null;

      return fail(
        result?.code || "INTERNAL_ERROR",
        result?.status || 500,
        result?.message
      );
    }

    // Commit usage only after successful execution.
    // Reservation functions must be made idempotent
    // before production deployment.
    if (typeof reservation.commit === "function") {
      await reservation.commit();
    }

    reservation = null;

    const responseTime = elapsed();

    const logResult = await recordUsage({
      requestId,
      userId: authenticatedUser.id,
      apiKeyId: authenticatedUser.apiKeyId,
      toolId: selectedTool.id,
      endpoint,
      method,
      statusCode: 200,
      success: true,
      responseTimeMs: responseTime,
      responseSize: result.body?.length || 0,
      ip: getClientIp(request)
    });

    usageRecorded = Boolean(logResult?.success);

    const headers = getResponseHeaders(
      requestId,
      responseTime
    );

    if (Buffer.isBuffer(result.body) ||
        result.body instanceof Uint8Array) {
      return binaryResponse(result.body, {
        status: 200,
        contentType: result.contentType,
        headers,
        size: result.body.length,
        filename: result.filename
      });
    }

    return successResponse(result.body, {
      requestId,
      responseTime,
      headers
    });

  } catch (error) {
    console.error("[YANZAPI ROUTER]", {
      requestId,
      message: error?.message
    });

    if (reservation && authenticatedUser) {
      try {
        await refundLimit(
          authenticatedUser.apiKeyId,
          reservation
        );
      } catch (refundError) {
        console.error(
          "[YANZAPI QUOTA REFUND]",
          refundError.message
        );
      }
    }

    return internalErrorResponse(error, {
      requestId,
      responseTime: elapsed()
    });
  }
}

export default {
  handleApiRequest
};
