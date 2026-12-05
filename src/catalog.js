
import { query } from "./database.js";
import { getToolCategories } from "./registry.js";

const MAX_LIMIT = 48;
const DEFAULT_LIMIT = 12;

function toPublicTool(tool) {
  return {
    id: Number(tool.id),
    slug: tool.slug,
    name: tool.name,
    description: tool.description || "",
    category: tool.category || "General",
    endpoint: tool.endpoint,
    method: tool.method || "GET",
    version: tool.version || "v1",
    premiumOnly: Boolean(tool.premium_only),
    status: tool.status,
    parameters: tool.parameters || {},
    responseType: tool.response_type || "json"
  };
}

export async function getCatalog({
  page = 1,
  limit = DEFAULT_LIMIT,
  search = "",
  category = ""
} = {}) {
  const currentPage = Math.max(1, Number.parseInt(page, 10) || 1);
  const pageSize = Math.min(
    MAX_LIMIT,
    Math.max(1, Number.parseInt(limit, 10) || DEFAULT_LIMIT)
  );

  const offset = (currentPage - 1) * pageSize;
  const keyword = String(search).trim().slice(0, 100);
  const selectedCategory = String(category).trim().slice(0, 60);

  const conditions = ["status = 'active'"];
  const values = [];

  if (keyword) {
    conditions.push(
      "(name LIKE ? OR description LIKE ? OR endpoint LIKE ? OR slug LIKE ?)"
    );

    const pattern = `%${keyword}%`;
    values.push(pattern, pattern, pattern, pattern);
  }

  if (selectedCategory) {
    conditions.push("category = ?");
    values.push(selectedCategory);
  }

  const where = conditions.join(" AND ");

  const [countRows, toolRows, categories] = await Promise.all([
    query(
      `SELECT COUNT(*) AS total
       FROM tools
       WHERE ${where}`,
      values
    ),

    query(
      `SELECT
         id,
         slug,
         name,
         description,
         category,
         endpoint,
         method,
         status,
         version,
         premium_only,
         parameters,
         response_type
       FROM tools
       WHERE ${where}
       ORDER BY category ASC, name ASC
       LIMIT ? OFFSET ?`,
      [...values, pageSize, offset]
    ),

    getToolCategories()
  ]);

  const total = Number(countRows[0]?.total || 0);
  const totalPages = Math.max(1, Math.ceil(total / pageSize));

  return {
    items: toolRows.map(toPublicTool),
    total,
    page: currentPage,
    limit: pageSize,
    totalPages,
    categories: categories || []
  };
}

export async function getCatalogDetail(slug) {
  const normalizedSlug = String(slug || "").trim().toLowerCase();

  if (!/^[a-z0-9][a-z0-9-]{0,79}$/.test(normalizedSlug)) {
    return null;
  }

  const rows = await query(
    `SELECT
       id,
       slug,
       name,
       description,
       category,
       endpoint,
       method,
       status,
       version,
       premium_only,
       parameters,
       response_type
     FROM tools
     WHERE slug = ?
       AND status = 'active'
     LIMIT 1`,
    [normalizedSlug]
  );

  if (!rows.length) return null;

  return toPublicTool(rows[0]);
}
