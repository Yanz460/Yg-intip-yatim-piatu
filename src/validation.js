
"use strict";

const MAX_BODY_SIZE = 1024 * 1024;
const MAX_PARAMETERS = 50;
const MAX_STRING_LENGTH = 10000;
const MAX_ARRAY_LENGTH = 100;

const CONTROL_CHARACTERS = /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/g;

function createError(code, message, status = 400, details) {
  return {
    success: false,
    status,
    code,
    message,
    ...(details !== undefined ? { details } : {})
  };
}

function normalizeType(type) {
  const allowed = [
    "string",
    "number",
    "integer",
    "boolean",
    "array",
    "object",
    "email",
    "url"
  ];

  return allowed.includes(type) ? type : null;
}

function sanitizeString(value, options = {}) {
  let result = String(value);

  if (options.removeControlCharacters !== false) {
    result = result.replace(CONTROL_CHARACTERS, "");
  }

  if (options.trim !== false) {
    result = result.trim();
  }

  return result;
}

function validateString(value, rule = {}) {
  if (typeof value !== "string") {
    return {
      valid: false,
      message: "Must be a string."
    };
  }

  const result = sanitizeString(value, rule);
  const min = Number(rule.minLength ?? 0);
  const max = Number(rule.maxLength ?? MAX_STRING_LENGTH);

  if (result.length < min) {
    return {
      valid: false,
      message: `Must contain at least ${min} characters.`
    };
  }

  if (result.length > max) {
    return {
      valid: false,
      message: `Must not exceed ${max} characters.`
    };
  }

  if (rule.pattern) {
    if (typeof rule.pattern !== "string" || rule.pattern.length > 300) {
      return {
        valid: false,
        message: "Invalid validation pattern."
      };
    }

    let regex;

    try {
      regex = new RegExp(rule.pattern);
    } catch {
      return {
        valid: false,
        message: "Invalid validation pattern."
      };
    }

    if (!regex.test(result)) {
      return {
        valid: false,
        message: rule.patternMessage || "Invalid format."
      };
    }
  }

  if (rule.enum && Array.isArray(rule.enum)) {
    if (!rule.enum.includes(result)) {
      return {
        valid: false,
        message: "Value is not an allowed option."
      };
    }
  }

  return {
    valid: true,
    value: result
  };
}

function validateNumber(value, rule = {}, integerOnly = false) {
  const number = typeof value === "number"
    ? value
    : typeof value === "string" && value.trim()
      ? Number(value)
      : NaN;

  if (!Number.isFinite(number)) {
    return {
      valid: false,
      message: "Must be a valid number."
    };
  }

  if (integerOnly && !Number.isInteger(number)) {
    return {
      valid: false,
      message: "Must be an integer."
    };
  }

  if (rule.min !== undefined && number < rule.min) {
    return {
      valid: false,
      message: `Must be at least ${rule.min}.`
    };
  }

  if (rule.max !== undefined && number > rule.max) {
    return {
      valid: false,
      message: `Must not exceed ${rule.max}.`
    };
  }

  return {
    valid: true,
    value: number
  };
}

function validateBoolean(value) {
  if (typeof value === "boolean") {
    return { valid: true, value };
  }

  if (value === "true" || value === "1") {
    return { valid: true, value: true };
  }

  if (value === "false" || value === "0") {
    return { valid: true, value: false };
  }

  return {
    valid: false,
    message: "Must be a boolean."
  };
}

function validateArray(value, rule = {}) {
  if (!Array.isArray(value)) {
    return {
      valid: false,
      message: "Must be an array."
    };
  }

  const maxItems = Math.min(
    MAX_ARRAY_LENGTH,
    Number(rule.maxItems ?? MAX_ARRAY_LENGTH)
  );

  const minItems = Math.max(
    0,
    Number(rule.minItems ?? 0)
  );

  if (value.length < minItems || value.length > maxItems) {
    return {
      valid: false,
      message: `Array must contain between ${minItems} and ${maxItems} items.`
    };
  }

  if (rule.items) {
    const output = [];

    for (let index = 0; index < value.length; index++) {
      const result = validateValue(
        value[index],
        rule.items,
        `${rule.name || "array"}[${index}]`
      );

      if (!result.valid) return result;

      output.push(result.value);
    }

    return {
      valid: true,
      value: output
    };
  }

  return {
    valid: true,
    value
  };
}

function validateObject(value, rule = {}) {
  if (
    !value ||
    typeof value !== "object" ||
    Array.isArray(value)
  ) {
    return {
      valid: false,
      message: "Must be an object."
    };
  }

  const properties = rule.properties || {};
  const output = {};

  for (const [key, propertyRule] of Object.entries(properties)) {
    const exists = Object.prototype.hasOwnProperty.call(
      value,
      key
    );

    if (!exists) {
      if (propertyRule.required) {
        return {
          valid: false,
          message: `${key} is required.`
        };
      }

      continue;
    }

    const result = validateValue(
      value[key],
      propertyRule,
      key
    );

    if (!result.valid) return result;

    output[key] = result.value;
  }

  if (rule.additionalProperties === true) {
    for (const [key, item] of Object.entries(value)) {
      if (!Object.prototype.hasOwnProperty.call(properties, key)) {
        output[key] = item;
      }
    }
  } else {
    const unknown = Object.keys(value).filter(
      (key) => !Object.prototype.hasOwnProperty.call(properties, key)
    );

    if (unknown.length) {
      return {
        valid: false,
        message: `Unknown properties: ${unknown.slice(0, 10).join(", ")}`
      };
    }
  }

  return {
    valid: true,
    value: output
  };
}

function validateValue(value, rule = {}, field = "value") {
  const type = normalizeType(rule.type);

  if (!type) {
    return {
      valid: false,
      field,
      message: "Unsupported validation type."
    };
  }

  let result;

  switch (type) {
    case "string":
      result = validateString(value, rule);
      break;

    case "number":
      result = validateNumber(value, rule);
      break;

    case "integer":
      result = validateNumber(value, rule, true);
      break;

    case "boolean":
      result = validateBoolean(value);
      break;

    case "array":
      result = validateArray(value, rule);
      break;

    case "object":
      result = validateObject(value, rule);
      break;

    case "email": {
      result = validateString(value, {
        minLength: 3,
        maxLength: 254
      });

      if (
        result.valid &&
        !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(result.value)
      ) {
        result = {
          valid: false,
          message: "Must be a valid email address."
        };
      }

      break;
    }

    case "url": {
      result = validateString(value, {
        minLength: 1,
        maxLength: 2048
      });

      if (result.valid) {
        try {
          const url = new URL(result.value);

          if (!["http:", "https:"].includes(url.protocol)) {
            throw new Error("Unsupported protocol.");
          }

          if (url.username || url.password) {
            throw new Error("URL credentials are not allowed.");
          }

          result.value = url.toString();
        } catch {
          result = {
            valid: false,
            message: "Must be a valid HTTP or HTTPS URL."
          };
        }
      }

      break;
    }
  }

  if (!result.valid) {
    return {
      valid: false,
      field,
      message: result.message
    };
  }

  return {
    valid: true,
    value: result.value
  };
}

/**
 * Validate an object against a parameter schema.
 *
 * Schema example:
 * {
 *   text: { type: "string", required: true, maxLength: 1000 },
 *   count: { type: "integer", min: 1, max: 10 }
 * }
 */
export function validateParameters(input = {}, schema = {}) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input)
  ) {
    return createError(
      "VALIDATION_ERROR",
      "Parameters must be an object."
    );
  }

  if (
    !schema ||
    typeof schema !== "object" ||
    Array.isArray(schema)
  ) {
    return createError(
      "INVALID_SCHEMA",
      "Invalid parameter schema."
    );
  }

  const inputKeys = Object.keys(input);
  const schemaKeys = Object.keys(schema);

  if (inputKeys.length > MAX_PARAMETERS) {
    return createError(
      "TOO_MANY_PARAMETERS",
      `Maximum ${MAX_PARAMETERS} parameters are allowed.`
    );
  }

  if (schemaKeys.length > MAX_PARAMETERS) {
    return createError(
      "INVALID_SCHEMA",
      "Schema contains too many parameters."
    );
  }

  const output = {};
  const errors = [];

  for (const [key, rule] of Object.entries(schema)) {
    if (!/^[a-zA-Z0-9_.-]{1,100}$/.test(key)) {
      errors.push({
        field: key,
        message: "Invalid schema field name."
      });

      continue;
    }

    const exists = Object.prototype.hasOwnProperty.call(
      input,
      key
    );

    if (!exists) {
      if (rule.required) {
        errors.push({
          field: key,
          message: "This parameter is required."
        });
      } else if (rule.default !== undefined) {
        output[key] = rule.default;
      }

      continue;
    }

    const result = validateValue(input[key], rule, key);

    if (!result.valid) {
      errors.push({
        field: result.field,
        message: result.message
      });

      continue;
    }

    output[key] = result.value;
  }

  if (schema.additionalProperties !== true) {
    for (const key of inputKeys) {
      if (!Object.prototype.hasOwnProperty.call(schema, key)) {
        errors.push({
          field: key,
          message: "Unknown parameter."
        });
      }
    }
  }

  if (errors.length) {
    return createError(
      "VALIDATION_ERROR",
      "One or more parameters are invalid.",
      422,
      errors.slice(0, 50)
    );
  }

  return {
    success: true,
    data: output
  };
}

/**
 * Safely read a JSON request body.
 */
export async function readJsonBody(request, options = {}) {
  const maxSize = Math.min(
    MAX_BODY_SIZE,
    Math.max(
      1024,
      Number(options.maxSize) || MAX_BODY_SIZE
    )
  );

  const contentType = request.headers
    .get("content-type")
    ?.split(";")[0]
    ?.trim()
    .toLowerCase();

  if (contentType !== "application/json") {
    return createError(
      "INVALID_CONTENT_TYPE",
      "Content-Type must be application/json.",
      415
    );
  }

  const contentLength = request.headers.get("content-length");

  if (contentLength !== null) {
    const size = Number(contentLength);

    if (!Number.isFinite(size) || size < 0 || size > maxSize) {
      return createError(
        "PAYLOAD_TOO_LARGE",
        "Request body exceeds the allowed size.",
        413
      );
    }
  }

  if (!request.body) {
    return {
      success: true,
      data: {}
    };
  }

  const reader = request.body.getReader();
  const chunks = [];
  let totalSize = 0;

  try {
    while (true) {
      const { done, value } = await reader.read();

      if (done) break;

      totalSize += value.byteLength;

      if (totalSize > maxSize) {
        await reader.cancel();

        return createError(
          "PAYLOAD_TOO_LARGE",
          "Request body exceeds the allowed size.",
          413
        );
      }

      chunks.push(value);
    }
  } catch {
    return createError(
      "INVALID_REQUEST_BODY",
      "Unable to read request body."
    );
  }

  const bytes = new Uint8Array(totalSize);
  let offset = 0;

  for (const chunk of chunks) {
    bytes.set(chunk, offset);
    offset += chunk.byteLength;
  }

  let parsed;

  try {
    const text = new TextDecoder("utf-8", {
      fatal: true
    }).decode(bytes);

    parsed = JSON.parse(text);
  } catch {
    return createError(
      "INVALID_JSON",
      "Request body contains invalid JSON."
    );
  }

  if (
    !parsed ||
    typeof parsed !== "object" ||
    Array.isArray(parsed)
  ) {
    return createError(
      "INVALID_JSON",
      "JSON body must be an object."
    );
  }

  return {
    success: true,
    data: parsed
  };
}

/**
 * Convert URL query parameters into a plain object.
 * Duplicate keys are rejected to avoid ambiguous input.
 */
export function parseQueryParameters(url) {
  let parsedUrl;

  try {
    parsedUrl = url instanceof URL
      ? url
      : new URL(url);
  } catch {
    return createError(
      "INVALID_URL",
      "Invalid request URL."
    );
  }

  const params = new URLSearchParams(parsedUrl.search);
  const output = {};

  for (const [key, value] of params.entries()) {
    if (Object.prototype.hasOwnProperty.call(output, key)) {
      return createError(
        "DUPLICATE_PARAMETER",
        `Duplicate query parameter: ${key}`
      );
    }

    output[key] = value;

    if (Object.keys(output).length > MAX_PARAMETERS) {
      return createError(
        "TOO_MANY_PARAMETERS",
        `Maximum ${MAX_PARAMETERS} query parameters are allowed.`
      );
    }
  }

  return {
    success: true,
    data: output
  };
}

/**
 * Validate common request headers.
 */
export function validateRequestHeaders(request) {
  if (!(request instanceof Request)) {
    return createError(
      "INVALID_REQUEST",
      "Invalid request object."
    );
  }

  const userAgent = request.headers.get("user-agent");

  if (userAgent && userAgent.length > 1000) {
    return createError(
      "INVALID_USER_AGENT",
      "User-Agent header is too long."
    );
  }

  return {
    success: true
  };
}

export default {
  validateParameters,
  readJsonBody,
  parseQueryParameters,
  validateRequestHeaders
};
