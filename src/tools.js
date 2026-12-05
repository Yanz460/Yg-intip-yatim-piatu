
"use strict";

import { getToolByEndpoint } from "./registry.js";

const adapters = new Map();

const DEFAULT_TIMEOUT = 8000;
const MAX_OUTPUT_SIZE = 8 * 1024 * 1024;

const SUPPORTED_CONTENT_TYPES = new Set([
  "application/json",
  "image/png",
  "image/jpeg",
  "image/webp",
  "image/gif",
  "video/mp4",
  "text/plain"
]);

function normalizeContentType(value) {
  const type = String(
    value || "application/json"
  ).split(";")[0].trim().toLowerCase();

  if (!SUPPORTED_CONTENT_TYPES.has(type)) {
    throw new Error("Unsupported output content type.");
  }

  return type;
}

function validateInput(input) {
  if (
    !input ||
    typeof input !== "object" ||
    Array.isArray(input)
  ) {
    throw new Error("Invalid tool input.");
  }

  if (Object.keys(input).length > 50) {
    throw new Error("Too many parameters.");
  }

  for (const [key, value] of Object.entries(input)) {
    if (
      typeof key !== "string" ||
      key.length > 100
    ) {
      throw new Error("Invalid parameter name.");
    }

    if (
      typeof value === "string" &&
      value.length > 10000
    ) {
      throw new Error(`Parameter too large: ${key}`);
    }

    if (
      value !== null &&
      !["string", "number", "boolean"].includes(typeof value) &&
      !Array.isArray(value)
    ) {
      throw new Error(`Unsupported parameter: ${key}`);
    }
  }

  return input;
}

function createTimeout(timeout) {
  const controller = new AbortController();

  const timer = setTimeout(
    () => controller.abort(),
    timeout
  );

  return {
    signal: controller.signal,
    clear: () => clearTimeout(timer)
  };
}

async function executeWithTimeout(
  adapter,
  context,
  timeout
) {
  const timeoutState = createTimeout(timeout);

  try {
    return await Promise.race([
      adapter(context),
      new Promise((_, reject) => {
        timeoutState.signal.addEventListener(
          "abort",
          () => reject(
            new Error("Tool execution timed out.")
          ),
          { once: true }
        );
      })
    ]);
  } finally {
    timeoutState.clear();
  }
}

function normalizeResult(result) {
  if (
    result === null ||
    result === undefined
  ) {
    throw new Error("Tool returned an empty result.");
  }

  if (
    typeof result === "object" &&
    !(result instanceof Buffer) &&
    !(result instanceof Uint8Array) &&
    !ArrayBuffer.isView(result) &&
    !(result instanceof ArrayBuffer)
  ) {
    const contentType = normalizeContentType(
      result.contentType
    );

    const body = result.body;

    if (
      typeof body !== "string" &&
      !Buffer.isBuffer(body) &&
      !(body instanceof Uint8Array) &&
      !(body instanceof ArrayBuffer)
    ) {
      throw new Error("Invalid tool response body.");
    }

    const buffer = Buffer.isBuffer(body)
      ? body
      : Buffer.from(body);

    if (buffer.length > MAX_OUTPUT_SIZE) {
      throw new Error("Tool output exceeds the allowed size.");
    }

    return {
      body: buffer,
      contentType,
      headers: result.headers || {}
    };
  }

  const body = Buffer.from(result);

  if (body.length > MAX_OUTPUT_SIZE) {
    throw new Error("Tool output exceeds the allowed size.");
  }

  return {
    body,
    contentType: "application/octet-stream",
    headers: {}
  };
}

export function registerAdapter(name, handler) {
  if (
    typeof name !== "string" ||
    !/^[a-z0-9_-]+$/i.test(name)
  ) {
    throw new Error("Invalid adapter name.");
  }

  if (typeof handler !== "function") {
    throw new Error("Adapter must be a function.");
  }

  if (adapters.has(name)) {
    throw new Error(`Adapter already registered: ${name}`);
  }

  adapters.set(name, handler);

  return true;
}

export function unregisterAdapter(name) {
  return adapters.delete(name);
}

export function getRegisteredAdapters() {
  return [...adapters.keys()];
}

export async function executeTool({
  endpoint,
  method = "GET",
  input = {},
  user,
  apiKey,
  requestId
}) {
  const startedAt = Date.now();

  const tool = await getToolByEndpoint(
    endpoint,
    method
  );

  if (!tool) {
    return {
      success: false,
      status: 404,
      code: "TOOL_NOT_FOUND",
      message: "API endpoint not found."
    };
  }

  if (tool.status === "maintenance") {
    return {
      success: false,
      status: 503,
      code: "TOOL_MAINTENANCE",
      message: "This API is under maintenance."
    };
  }

  if (tool.status !== "active") {
    return {
      success: false,
      status: 403,
      code: "TOOL_DISABLED",
      message: "This API is currently disabled."
    };
  }

  if (
    tool.premiumOnly &&
    (!user || user.plan !== "premium")
  ) {
    return {
      success: false,
      status: 403,
      code: "PREMIUM_REQUIRED",
      message: "Premium access is required."
    };
  }

  if (!tool.adapter) {
    return {
      success: false,
      status: 501,
      code: "ADAPTER_UNAVAILABLE",
      message: "Tool adapter is not configured."
    };
  }

  const adapter = adapters.get(tool.adapter);

  if (!adapter) {
    return {
      success: false,
      status: 503,
      code: "ADAPTER_UNAVAILABLE",
      message: "Tool adapter is unavailable."
    };
  }

  let safeInput;

  try {
    safeInput = validateInput(input);
  } catch (error) {
    return {
      success: false,
      status: 400,
      code: "INVALID_INPUT",
      message: error.message
    };
  }

  try {
    const result = await executeWithTimeout(
      adapter,
      {
        tool,
        input: safeInput,
        user,
        apiKey,
        requestId,
        signal: undefined
      },
      Math.min(
        Math.max(Number(tool.config?.timeout) || DEFAULT_TIMEOUT, 1000),
        8000
      )
    );

    const normalized = normalizeResult(result);

    return {
      success: true,
      status: 200,
      tool: {
        slug: tool.slug,
        name: tool.name
      },
      response: normalized,
      duration: Date.now() - startedAt
    };
  } catch (error) {
    return {
      success: false,
      status: 502,
      code: "TOOL_EXECUTION_FAILED",
      message: "The requested tool could not be executed.",
      duration: Date.now() - startedAt
    };
  }
}

export default {
  registerAdapter,
  unregisterAdapter,
  getRegisteredAdapters,
  executeTool
};
