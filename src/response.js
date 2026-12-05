
"use strict";

import crypto from "node:crypto";

const DEFAULT_HEADERS = {
  "X-Content-Type-Options": "nosniff",
  "Cache-Control": "no-store",
  "Referrer-Policy": "no-referrer"
};

const ERROR_MESSAGES = {
  BAD_REQUEST: "The request is invalid.",
  UNAUTHORIZED: "Authentication is required.",
  INVALID_API_KEY: "The API key is invalid.",
  API_KEY_EXPIRED: "The API key has expired.",
  API_KEY_REVOKED: "The API key has been revoked.",
  FORBIDDEN: "You do not have permission to access this resource.",
  PREMIUM_REQUIRED: "This endpoint requires a Premium plan.",
  LIMIT_EXCEEDED: "Your API usage limit has been exhausted.",
  RATE_LIMITED: "Too many requests. Please try again later.",
  NOT_FOUND: "The requested resource was not found.",
  METHOD_NOT_ALLOWED: "The HTTP method is not supported.",
  MAINTENANCE: "The service is currently under maintenance.",
  VALIDATION_ERROR: "One or more parameters are invalid.",
  TIMEOUT: "The request timed out.",
  PAYLOAD_TOO_LARGE: "The request payload is too large.",
  INTERNAL_ERROR: "An unexpected server error occurred.",
  SERVICE_UNAVAILABLE: "The service is temporarily unavailable."
};

function createRequestId() {
  return crypto.randomUUID();
}

function normalizeStatus(status, fallback = 200) {
  const value = Number(status);

  if (
    !Number.isInteger(value) ||
    value < 100 ||
    value > 599
  ) {
    return fallback;
  }

  return value;
}

function normalizeHeaders(headers = {}) {
  const result = new Headers(DEFAULT_HEADERS);

  if (headers instanceof Headers) {
    for (const [key, value] of headers.entries()) {
      result.set(key, value);
    }

    return result;
  }

  if (headers && typeof headers === "object") {
    for (const [key, value] of Object.entries(headers)) {
      if (value !== undefined && value !== null) {
        result.set(key, String(value));
      }
    }
  }

  return result;
}

function getElapsedTime(startTime) {
  if (typeof startTime !== "number") return null;

  return Math.max(
    0,
    Math.round(performance.now() - startTime)
  );
}

function createBaseResponse({
  success,
  code,
  message,
  requestId,
  responseTime,
  data
}) {
  return {
    success,
    code,
    message,
    requestId,
    responseTime,
    timestamp: new Date().toISOString(),
    ...(data !== undefined ? { data } : {})
  };
}

/**
 * Create a standard JSON response.
 */
export function jsonResponse(data, options = {}) {
  const status = normalizeStatus(options.status, 200);
  const requestId = options.requestId || createRequestId();

  const body = createBaseResponse({
    success: options.success !== false,
    code: options.code || (status < 400 ? "SUCCESS" : "ERROR"),
    message: options.message || (
      status < 400 ? "Request completed successfully." : "Request failed."
    ),
    requestId,
    responseTime: options.responseTime ?? null,
    data
  });

  const headers = normalizeHeaders(options.headers);

  headers.set(
    "Content-Type",
    "application/json; charset=utf-8"
  );

  return new Response(
    JSON.stringify(body),
    {
      status,
      headers
    }
  );
}

/**
 * Create a success response.
 */
export function successResponse(data, options = {}) {
  return jsonResponse(data, {
    ...options,
    success: true,
    status: options.status || 200,
    code: options.code || "SUCCESS",
    message: options.message || "Request completed successfully."
  });
}

/**
 * Create a standardized error response.
 */
export function errorResponse(code, options = {}) {
  const status = normalizeStatus(options.status, 400);
  const requestId = options.requestId || createRequestId();

  const message = options.message ||
    ERROR_MESSAGES[code] ||
    "The request could not be completed.";

  const details = options.details;

  const data = details !== undefined
    ? { details }
    : undefined;

  return jsonResponse(data, {
    ...options,
    success: false,
    status,
    code,
    message,
    requestId
  });
}

/**
 * Handle validation errors.
 */
export function validationResponse(errors, options = {}) {
  const safeErrors = Array.isArray(errors)
    ? errors.slice(0, 50).map((item) => ({
        field: String(item.field || "unknown").slice(0, 100),
        message: String(item.message || "Invalid value.").slice(0, 300)
      }))
    : [];

  return errorResponse("VALIDATION_ERROR", {
    status: 422,
    details: safeErrors,
    ...options
  });
}

/**
 * Create a paginated response.
 */
export function paginatedResponse(items, pagination = {}, options = {}) {
  const page = Math.max(
    1,
    Math.floor(Number(pagination.page) || 1)
  );

  const limit = Math.max(
    1,
    Math.floor(Number(pagination.limit) || 10)
  );

  const total = Math.max(
    0,
    Math.floor(Number(pagination.total) || 0)
  );

  return successResponse(
    {
      items: Array.isArray(items) ? items : [],
      pagination: {
        page,
        limit,
        total,
        totalPages: Math.ceil(total / limit),
        hasNextPage: page * limit < total,
        hasPreviousPage: page > 1
      }
    },
    options
  );
}

/**
 * Create a binary response for images, videos, or files.
 */
export function binaryResponse(body, options = {}) {
  if (
    !Buffer.isBuffer(body) &&
    !(body instanceof Uint8Array) &&
    !(body instanceof ArrayBuffer) &&
    !(body instanceof Blob) &&
    !(body instanceof ReadableStream)
  ) {
    return errorResponse("INTERNAL_ERROR", {
      status: 500
    });
  }

  const contentType = String(
    options.contentType || "application/octet-stream"
  ).toLowerCase();

  const headers = normalizeHeaders(options.headers);

  headers.set("Content-Type", contentType);
  headers.set(
    "Content-Disposition",
    options.inline === false ? "attachment" : "inline"
  );

  if (options.filename) {
    const filename = String(options.filename)
      .replace(/[^a-zA-Z0-9._-]/g, "_")
      .slice(0, 120);

    headers.set(
      "Content-Disposition",
      `${options.inline === false ? "attachment" : "inline"}; filename="${filename}"`
    );
  }

  if (options.cacheControl) {
    headers.set("Cache-Control", options.cacheControl);
  }

  if (options.size !== undefined) {
    const size = Number(options.size);

    if (Number.isSafeInteger(size) && size >= 0) {
      headers.set("Content-Length", String(size));
    }
  }

  return new Response(body, {
    status: normalizeStatus(options.status, 200),
    headers
  });
}

/**
 * Convert internal exceptions into safe public responses.
 */
export function internalErrorResponse(error, options = {}) {
  const requestId = options.requestId || createRequestId();

  // Keep technical details in server logs only.
  console.error("[YANZAPI INTERNAL ERROR]", {
    requestId,
    name: error?.name || "Error",
    message: error?.message || "Unknown error"
  });

  return errorResponse("INTERNAL_ERROR", {
    status: 500,
    requestId,
    responseTime: options.responseTime
  });
}

/**
 * Create a standard response from a result returned by a module.
 */
export function resultResponse(result, options = {}) {
  if (!result || typeof result !== "object") {
    return errorResponse("INTERNAL_ERROR", {
      status: 500,
      ...options
    });
  }

  if (result.success === false) {
    return errorResponse(
      result.code || "BAD_REQUEST",
      {
        status: normalizeStatus(result.status, 400),
        message: result.message,
        details: result.details,
        ...options
      }
    );
  }

  return successResponse(
    result.data !== undefined ? result.data : result,
    options
  );
}

/**
 * Create a 404 response.
 */
export function notFoundResponse(options = {}) {
  return errorResponse("NOT_FOUND", {
    status: 404,
    ...options
  });
}

/**
 * Create a 405 response.
 */
export function methodNotAllowedResponse(allowed = [], options = {}) {
  const headers = normalizeHeaders(options.headers);

  if (Array.isArray(allowed) && allowed.length) {
    headers.set("Allow", allowed.join(", "));
  }

  return errorResponse("METHOD_NOT_ALLOWED", {
    status: 405,
    headers,
    ...options
  });
}

/**
 * Create a 429 response.
 */
export function rateLimitResponse(options = {}) {
  const headers = normalizeHeaders(options.headers);

  if (options.retryAfter !== undefined) {
    const seconds = Math.max(
      1,
      Math.floor(Number(options.retryAfter) || 1)
    );

    headers.set("Retry-After", String(seconds));
  }

  return errorResponse("RATE_LIMITED", {
    status: 429,
    headers,
    ...options
  });
}

/**
 * Read a safe public error message.
 */
export function getPublicErrorMessage(code) {
  return ERROR_MESSAGES[code] ||
    "The request could not be completed.";
}

export default {
  jsonResponse,
  successResponse,
  errorResponse,
  validationResponse,
  paginatedResponse,
  binaryResponse,
  internalErrorResponse,
  resultResponse,
  notFoundResponse,
  methodNotAllowedResponse,
  rateLimitResponse,
  getPublicErrorMessage
};
