
"use strict";

import { query, execute } from "./database.js";

const VALID_TYPES = [
  "info",
  "success",
  "warning",
  "danger"
];

const VALID_STATUSES = [
  "published",
  "draft",
  "archived"
];

function createError(code, message, status = 400) {
  return {
    success: false,
    status,
    code,
    message
  };
}

function normalizeText(value, maxLength) {
  return String(value || "").trim().slice(0, maxLength);
}

function normalizeDate(value) {
  if (!value) return null;

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) {
    return undefined;
  }

  return date.toISOString().slice(0, 19).replace("T", " ");
}

function normalizeAnnouncement(row) {
  return {
    id: row.id,
    title: row.title,
    content: row.content,
    type: row.type,
    status: row.status,
    publishedAt: row.published_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at
  };
}

/**
 * Create a new announcement.
 */
export async function createAnnouncement(data = {}) {
  const title = normalizeText(data.title, 200);
  const content = String(data.content || "").trim();
  const type = data.type || "info";
  const status = data.status || "draft";

  if (!title) {
    return createError(
      "INVALID_TITLE",
      "Announcement title is required."
    );
  }

  if (!content || content.length > 10000) {
    return createError(
      "INVALID_CONTENT",
      "Content must contain between 1 and 10000 characters."
    );
  }

  if (!VALID_TYPES.includes(type)) {
    return createError(
      "INVALID_TYPE",
      "Unsupported announcement type."
    );
  }

  if (!VALID_STATUSES.includes(status)) {
    return createError(
      "INVALID_STATUS",
      "Unsupported announcement status."
    );
  }

  const scheduledDate = normalizeDate(data.publishedAt);

  if (scheduledDate === undefined) {
    return createError(
      "INVALID_DATE",
      "Invalid publication date."
    );
  }

  const publishedAt = status === "published"
    ? scheduledDate || new Date().toISOString().slice(0, 19).replace("T", " ")
    : scheduledDate;

  try {
    const result = await execute(
      `INSERT INTO announcements (
        title,
        content,
        type,
        status,
        published_at
      )
      VALUES (?, ?, ?, ?, ?)`,
      [title, content, type, status, publishedAt]
    );

    return {
      success: true,
      message: "Announcement created successfully.",
      announcementId: result.insertId
    };
  } catch (error) {
    console.error("[YANZAPI ANNOUNCEMENT CREATE]", error.message);

    return createError(
      "ANNOUNCEMENT_CREATE_FAILED",
      "Unable to create announcement.",
      500
    );
  }
}

/**
 * Get announcements visible to users.
 */
export async function getPublicAnnouncements(options = {}) {
  const page = Math.max(1, Math.floor(Number(options.page) || 1));
  const limit = Math.min(
    50,
    Math.max(1, Math.floor(Number(options.limit) || 10))
  );

  const offset = (page - 1) * limit;

  const rows = await query(
    `SELECT
       id,
       title,
       content,
       type,
       status,
       published_at,
       created_at,
       updated_at
     FROM announcements
     WHERE status = 'published'
       AND (published_at IS NULL OR published_at <= CURRENT_TIMESTAMP)
     ORDER BY published_at DESC, id DESC
     LIMIT ? OFFSET ?`,
    [limit, offset]
  );

  const counts = await query(
    `SELECT COUNT(*) AS total
     FROM announcements
     WHERE status = 'published'
       AND (published_at IS NULL OR published_at <= CURRENT_TIMESTAMP)`
  );

  const total = Number(counts[0]?.total || 0);

  return {
    success: true,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    },
    announcements: rows.map(normalizeAnnouncement)
  };
}

/**
 * Get all announcements for owner dashboard.
 */
export async function getAllAnnouncements(options = {}) {
  const page = Math.max(1, Math.floor(Number(options.page) || 1));
  const limit = Math.min(
    100,
    Math.max(1, Math.floor(Number(options.limit) || 20))
  );

  const offset = (page - 1) * limit;
  const conditions = [];
  const values = [];

  if (options.status) {
    if (!VALID_STATUSES.includes(options.status)) {
      return createError(
        "INVALID_STATUS",
        "Unsupported announcement status."
      );
    }

    conditions.push("status = ?");
    values.push(options.status);
  }

  if (options.type) {
    if (!VALID_TYPES.includes(options.type)) {
      return createError(
        "INVALID_TYPE",
        "Unsupported announcement type."
      );
    }

    conditions.push("type = ?");
    values.push(options.type);
  }

  const where = conditions.length
    ? `WHERE ${conditions.join(" AND ")}`
    : "";

  const rows = await query(
    `SELECT *
     FROM announcements
     ${where}
     ORDER BY created_at DESC
     LIMIT ? OFFSET ?`,
    [...values, limit, offset]
  );

  const counts = await query(
    `SELECT COUNT(*) AS total
     FROM announcements
     ${where}`,
    values
  );

  const total = Number(counts[0]?.total || 0);

  return {
    success: true,
    pagination: {
      page,
      limit,
      total,
      totalPages: Math.ceil(total / limit)
    },
    announcements: rows.map(normalizeAnnouncement)
  };
}

/**
 * Get announcement by ID.
 */
export async function getAnnouncementById(id) {
  const rows = await query(
    `SELECT *
     FROM announcements
     WHERE id = ?
     LIMIT 1`,
    [id]
  );

  if (!rows[0]) {
    return createError(
      "ANNOUNCEMENT_NOT_FOUND",
      "Announcement not found.",
      404
    );
  }

  return {
    success: true,
    announcement: normalizeAnnouncement(rows[0])
  };
}

/**
 * Update announcement information.
 */
export async function updateAnnouncement(id, data = {}) {
  const fields = [];
  const values = [];

  if (data.title !== undefined) {
    const title = normalizeText(data.title, 200);

    if (!title) {
      return createError(
        "INVALID_TITLE",
        "Announcement title is required."
      );
    }

    fields.push("title = ?");
    values.push(title);
  }

  if (data.content !== undefined) {
    const content = String(data.content || "").trim();

    if (!content || content.length > 10000) {
      return createError(
        "INVALID_CONTENT",
        "Invalid announcement content."
      );
    }

    fields.push("content = ?");
    values.push(content);
  }

  if (data.type !== undefined) {
    if (!VALID_TYPES.includes(data.type)) {
      return createError(
        "INVALID_TYPE",
        "Unsupported announcement type."
      );
    }

    fields.push("type = ?");
    values.push(data.type);
  }

  if (data.status !== undefined) {
    if (!VALID_STATUSES.includes(data.status)) {
      return createError(
        "INVALID_STATUS",
        "Unsupported announcement status."
      );
    }

    fields.push("status = ?");
    values.push(data.status);

    if (data.status === "published") {
      fields.push(
        "published_at = COALESCE(published_at, CURRENT_TIMESTAMP)"
      );
    }
  }

  if (data.publishedAt !== undefined) {
    const date = normalizeDate(data.publishedAt);

    if (date === undefined) {
      return createError(
        "INVALID_DATE",
        "Invalid publication date."
      );
    }

    fields.push("published_at = ?");
    values.push(date);
  }

  if (!fields.length) {
    return createError(
      "NO_CHANGES",
      "No valid fields were provided."
    );
  }

  values.push(id);

  const result = await execute(
    `UPDATE announcements
     SET ${fields.join(", ")}
     WHERE id = ?`,
    values
  );

  if (!result.affectedRows) {
    const existing = await query(
      `SELECT id FROM announcements WHERE id = ? LIMIT 1`,
      [id]
    );

    if (!existing.length) {
      return createError(
        "ANNOUNCEMENT_NOT_FOUND",
        "Announcement not found.",
        404
      );
    }
  }

  return {
    success: true,
    message: "Announcement updated successfully."
  };
}

/**
 * Publish an announcement immediately.
 */
export async function publishAnnouncement(id) {
  const result = await execute(
    `UPDATE announcements
     SET status = 'published',
         published_at = CURRENT_TIMESTAMP
     WHERE id = ?`,
    [id]
  );

  if (!result.affectedRows) {
    return createError(
      "ANNOUNCEMENT_NOT_FOUND",
      "Announcement not found.",
      404
    );
  }

  return {
    success: true,
    message: "Announcement published successfully."
  };
}

/**
 * Archive an announcement.
 */
export async function archiveAnnouncement(id) {
  const result = await execute(
    `UPDATE announcements
     SET status = 'archived'
     WHERE id = ?`,
    [id]
  );

  if (!result.affectedRows) {
    return createError(
      "ANNOUNCEMENT_NOT_FOUND",
      "Announcement not found.",
      404
    );
  }

  return {
    success: true,
    message: "Announcement archived successfully."
  };
}

/**
 * Delete an announcement permanently.
 */
export async function deleteAnnouncement(id, confirmation) {
  if (confirmation !== "DELETE") {
    return createError(
      "CONFIRMATION_REQUIRED",
      'Pass confirmation "DELETE" to remove this announcement.'
    );
  }

  const result = await execute(
    `DELETE FROM announcements
     WHERE id = ?`,
    [id]
  );

  if (!result.affectedRows) {
    return createError(
      "ANNOUNCEMENT_NOT_FOUND",
      "Announcement not found.",
      404
    );
  }

  return {
    success: true,
    message: "Announcement deleted successfully."
  };
}

export default {
  createAnnouncement,
  getPublicAnnouncements,
  getAllAnnouncements,
  getAnnouncementById,
  updateAnnouncement,
  publishAnnouncement,
  archiveAnnouncement,
  deleteAnnouncement
};
