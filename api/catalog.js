
import { getCatalog } from "../src/catalog.js";

function sendJson(status, payload) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

export default async function handler(request) {
  if (request.method !== "GET") {
    return sendJson(405, {
      success: false,
      message: "Method not allowed"
    });
  }

  try {
    const url = new URL(request.url);

    const result = await getCatalog({
      page: url.searchParams.get("page") || 1,
      limit: url.searchParams.get("limit") || 12,
      search: url.searchParams.get("search") || "",
      category: url.searchParams.get("category") || ""
    });

    return sendJson(200, {
      success: true,
      data: result
    });
  } catch (error) {
    console.error("[YANZAPI:CATALOG]", error);

    return sendJson(500, {
      success: false,
      message: "Failed to load API catalog"
    });
  }
}
