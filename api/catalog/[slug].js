
import { getCatalogDetail } from "../../src/catalog.js";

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

export default async function handler(request, context) {
  if (request.method !== "GET") {
    return sendJson(405, {
      success: false,
      message: "Method not allowed"
    });
  }

  try {
    const slug = context?.params?.slug;
    const result = await getCatalogDetail(slug);

    if (!result) {
      return sendJson(404, {
        success: false,
        message: "API endpoint not found"
      });
    }

    return sendJson(200, {
      success: true,
      data: result
    });
  } catch (error) {
    console.error("[YANZAPI:CATALOG DETAIL]", error);

    return sendJson(500, {
      success: false,
      message: "Failed to load endpoint details"
    });
  }
}
