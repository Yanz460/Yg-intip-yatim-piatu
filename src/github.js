
"use strict";

import config from "./core.js";

const GITHUB_API = "https://api.github.com";
const USER_AGENT = "YANZAPI-GitHub-Integration/1.0";

const REQUEST_TIMEOUT = 12000;
const MAX_RESULTS = 30;
const MAX_README_SIZE = 500000;

function createError(code, message, status = 400) {
  return {
    success: false,
    status,
    code,
    message
  };
}

function normalizeRepositoryName(value) {
  if (typeof value !== "string") return null;

  const name = value.trim();

  if (!/^[a-zA-Z0-9_.-]+\/[a-zA-Z0-9_.-]+$/.test(name)) {
    return null;
  }

  return name;
}

function normalizeAllowlist() {
  return Array.isArray(config.github.repositoryAllowlist)
    ? config.github.repositoryAllowlist
        .map(normalizeRepositoryName)
        .filter(Boolean)
        .map((item) => item.toLowerCase())
    : [];
}

function isRepositoryAllowed(fullName) {
  const allowlist = normalizeAllowlist();

  // Empty allowlist means discovery is unrestricted.
  // It does NOT mean repository code is trusted or executable.
  if (!allowlist.length) return true;

  const normalized = String(fullName || "").toLowerCase();

  return allowlist.some((allowed) => {
    return normalized === allowed ||
      normalized.startsWith(`${allowed}/`);
  });
}

function getHeaders() {
  const headers = {
    Accept: "application/vnd.github+json",
    "User-Agent": USER_AGENT,
    "X-GitHub-Api-Version": "2022-11-28"
  };

  if (config.github.token) {
    headers.Authorization = `Bearer ${config.github.token}`;
  }

  return headers;
}

async function githubRequest(path, options = {}) {
  if (
    typeof path !== "string" ||
    !path.startsWith("/") ||
    path.startsWith("//")
  ) {
    throw new Error("Invalid GitHub API path.");
  }

  const controller = new AbortController();

  const timeout = setTimeout(
    () => controller.abort(),
    REQUEST_TIMEOUT
  );

  try {
    const response = await fetch(
      `${GITHUB_API}${path}`,
      {
        method: "GET",
        headers: getHeaders(),
        signal: controller.signal,
        redirect: "error",
        ...options
      }
    );

    const remaining = response.headers.get("x-ratelimit-remaining");
    const reset = response.headers.get("x-ratelimit-reset");

    if (response.status === 403 || response.status === 429) {
      const rateLimited =
        response.headers.get("x-ratelimit-remaining") === "0" ||
        response.status === 429;

      if (rateLimited) {
        const resetAt = reset
          ? new Date(Number(reset) * 1000).toISOString()
          : null;

        throw Object.assign(
          new Error("GitHub API rate limit exceeded."),
          {
            code: "GITHUB_RATE_LIMIT",
            status: 429,
            resetAt
          }
        );
      }
    }

    if (response.status === 404) {
      throw Object.assign(
        new Error("GitHub resource not found."),
        {
          code: "GITHUB_NOT_FOUND",
          status: 404
        }
      );
    }

    if (!response.ok) {
      throw Object.assign(
        new Error(`GitHub API returned HTTP ${response.status}.`),
        {
          code: "GITHUB_REQUEST_FAILED",
          status: response.status
        }
      );
    }

    const data = await response.json();

    return {
      data,
      rateLimit: {
        remaining: remaining === null
          ? null
          : Number(remaining),
        resetAt: reset
          ? new Date(Number(reset) * 1000).toISOString()
          : null
      }
    };
  } catch (error) {
    if (error.name === "AbortError") {
      throw Object.assign(
        new Error("GitHub request timed out."),
        {
          code: "GITHUB_TIMEOUT",
          status: 504
        }
      );
    }

    throw error;
  } finally {
    clearTimeout(timeout);
  }
}

function normalizeRepository(repository) {
  return {
    id: repository.id,
    name: repository.name,
    fullName: repository.full_name,
    description: repository.description || "",
    url: repository.html_url,
    cloneUrl: repository.clone_url,
    defaultBranch: repository.default_branch,
    language: repository.language,
    topics: repository.topics || [],
    stars: repository.stargazers_count,
    forks: repository.forks_count,
    watchers: repository.watchers_count,
    openIssues: repository.open_issues_count,
    size: repository.size,
    archived: repository.archived,
    disabled: repository.disabled,
    fork: repository.fork,
    visibility: repository.visibility,
    license: repository.license
      ? {
          key: repository.license.key,
          name: repository.license.name,
          url: repository.license.url
        }
      : null,
    createdAt: repository.created_at,
    updatedAt: repository.updated_at,
    pushedAt: repository.pushed_at,
    owner: {
      login: repository.owner?.login || null,
      type: repository.owner?.type || null,
      url: repository.owner?.html_url || null
    },
    allowedByPolicy: isRepositoryAllowed(
      repository.full_name
    )
  };
}

function validateSearchOptions(options = {}) {
  const search = String(options.query || "").trim();

  if (!search || search.length > 200) {
    return {
      error: createError(
        "INVALID_SEARCH_QUERY",
        "Search query must contain between 1 and 200 characters."
      )
    };
  }

  const page = Math.max(
    1,
    Math.min(10, Math.floor(Number(options.page) || 1))
  );

  const perPage = Math.max(
    1,
    Math.min(
      MAX_RESULTS,
      Math.floor(Number(options.perPage) || 10)
    )
  );

  const sortOptions = [
    "best-match",
    "stars",
    "forks",
    "updated"
  ];

  const sort = sortOptions.includes(options.sort)
    ? options.sort
    : "best-match";

  return {
    value: {
      query: search,
      page,
      perPage,
      sort
    }
  };
}

/**
 * Search GitHub repositories.
 *
 * Example:
 * searchRepositories({
 *   query: "telegram api nodejs",
 *   sort: "stars",
 *   perPage: 10
 * })
 */
export async function searchRepositories(options = {}) {
  const validation = validateSearchOptions(options);

  if (validation.error) return validation.error;

  const {
    query: search,
    page,
    perPage,
    sort
  } = validation.value;

  const params = new URLSearchParams({
    q: search,
    page: String(page),
    per_page: String(perPage)
  });

  if (sort !== "best-match") {
    params.set("sort", sort);
    params.set("order", "desc");
  }

  try {
    const result = await githubRequest(
      `/search/repositories?${params.toString()}`
    );

    const repositories = result.data.items || [];

    return {
      success: true,
      total: result.data.total_count || 0,
      incompleteResults: Boolean(
        result.data.incomplete_results
      ),
      pagination: {
        page,
        perPage
      },
      repositories: repositories.map(normalizeRepository),
      rateLimit: result.rateLimit
    };
  } catch (error) {
    console.error("[YANZAPI GITHUB SEARCH]", error.message);

    return createError(
      error.code || "GITHUB_SEARCH_FAILED",
      error.message || "Unable to search GitHub repositories.",
      error.status || 502
    );
  }
}

/**
 * Get a repository's details.
 *
 * Example: getRepository("owner/repository")
 */
export async function getRepository(repositoryName) {
  const fullName = normalizeRepositoryName(repositoryName);

  if (!fullName) {
    return createError(
      "INVALID_REPOSITORY",
      "Repository must use the owner/repository format."
    );
  }

  try {
    const result = await githubRequest(
      `/repos/${fullName.split("/").map(encodeURIComponent).join("/")}`
    );

    return {
      success: true,
      repository: normalizeRepository(result.data),
      rateLimit: result.rateLimit
    };
  } catch (error) {
    console.error("[YANZAPI GITHUB REPOSITORY]", error.message);

    return createError(
      error.code || "GITHUB_REPOSITORY_FAILED",
      error.message || "Unable to retrieve repository.",
      error.status || 502
    );
  }
}

/**
 * Get repository README.
 */
export async function getRepositoryReadme(repositoryName) {
  const fullName = normalizeRepositoryName(repositoryName);

  if (!fullName) {
    return createError(
      "INVALID_REPOSITORY",
      "Invalid repository name."
    );
  }

  try {
    const result = await githubRequest(
      `/repos/${fullName}/readme`,
      {
        headers: {
          ...getHeaders(),
          Accept: "application/vnd.github.raw+json"
        }
      }
    );

    const content = typeof result.data === "string"
      ? result.data
      : JSON.stringify(result.data);

    if (Buffer.byteLength(content, "utf8") > MAX_README_SIZE) {
      return createError(
        "README_TOO_LARGE",
        "Repository README exceeds the allowed size."
      );
    }

    return {
      success: true,
      repository: fullName,
      content,
      rateLimit: result.rateLimit
    };
  } catch (error) {
    console.error("[YANZAPI GITHUB README]", error.message);

    return createError(
      error.code || "GITHUB_README_FAILED",
      error.message || "Unable to retrieve repository README.",
      error.status || 502
    );
  }
}

/**
 * List repository files and directories.
 */
export async function getRepositoryContents(
  repositoryName,
  directory = ""
) {
  const fullName = normalizeRepositoryName(repositoryName);

  if (!fullName) {
    return createError(
      "INVALID_REPOSITORY",
      "Invalid repository name."
    );
  }

  if (
    typeof directory !== "string" ||
    directory.length > 500 ||
    directory.startsWith("/") ||
    directory.split("/").includes("..")
  ) {
    return createError(
      "INVALID_DIRECTORY",
      "Invalid repository directory."
    );
  }

  try {
    const encodedDirectory = directory
      .split("/")
      .filter(Boolean)
      .map(encodeURIComponent)
      .join("/");

    const path =
      `/repos/${fullName}/contents/${encodedDirectory}`;

    const result = await githubRequest(path);

    if (!Array.isArray(result.data)) {
      return {
        success: true,
        contents: [{
          name: result.data.name,
          path: result.data.path,
          type: result.data.type,
          size: result.data.size,
          url: result.data.html_url
        }],
        rateLimit: result.rateLimit
      };
    }

    return {
      success: true,
      contents: result.data.map((item) => ({
        name: item.name,
        path: item.path,
        type: item.type,
        size: item.size,
        url: item.html_url
      })),
      rateLimit: result.rateLimit
    };
  } catch (error) {
    console.error("[YANZAPI GITHUB CONTENTS]", error.message);

    return createError(
      error.code || "GITHUB_CONTENTS_FAILED",
      error.message || "Unable to retrieve repository contents.",
      error.status || 502
    );
  }
}

/**
 * Check repository suitability for manual review.
 * This is a metadata screening result, not a security audit.
 */
export async function reviewRepository(repositoryName) {
  const result = await getRepository(repositoryName);

  if (!result.success) return result;

  const repository = result.repository;
  const warnings = [];
  const checks = {
    exists: true,
    archived: !repository.archived,
    enabled: !repository.disabled,
    hasDescription: Boolean(repository.description),
    hasLicense: Boolean(repository.license),
    hasRecentActivity: false,
    allowlisted: repository.allowedByPolicy
  };

  if (repository.archived) {
    warnings.push("Repository is archived.");
  }

  if (repository.disabled) {
    warnings.push("Repository is disabled.");
  }

  if (!repository.description) {
    warnings.push("Repository has no description.");
  }

  if (!repository.license) {
    warnings.push(
      "No detected license. Usage rights need manual verification."
    );
  }

  if (!repository.allowedByPolicy) {
    warnings.push(
      "Repository is not included in the configured allowlist."
    );
  }

  if (repository.pushedAt) {
    const lastPush = new Date(repository.pushedAt);
    const ageDays = (
      Date.now() - lastPush.getTime()
    ) / 86400000;

    checks.hasRecentActivity = ageDays <= 365;

    if (!checks.hasRecentActivity) {
      warnings.push(
        "No repository push activity in the last 365 days."
      );
    }
  } else {
    warnings.push("Repository activity date is unavailable.");
  }

  const eligibleForManualReview =
    checks.exists &&
    checks.archived &&
    checks.enabled &&
    checks.allowlisted;

  return {
    success: true,
    repository,
    checks,
    warnings,
    eligibleForManualReview,
    recommendation: eligibleForManualReview
      ? "READY_FOR_MANUAL_REVIEW"
      : "NEEDS_REVIEW",
    notice:
      "Metadata checks do not establish that repository code is safe, compatible, licensed for your intended use, or suitable for production."
  };
}

/**
 * Get GitHub API rate-limit information.
 */
export async function getGitHubRateLimit() {
  try {
    const result = await githubRequest("/rate_limit");

    return {
      success: true,
      resources: result.data.resources,
      rateLimit: result.rateLimit
    };
  } catch (error) {
    console.error("[YANZAPI GITHUB RATE LIMIT]", error.message);

    return createError(
      error.code || "GITHUB_RATE_LIMIT_FAILED",
      error.message || "Unable to retrieve rate limit.",
      error.status || 502
    );
  }
}

export default {
  searchRepositories,
  getRepository,
  getRepositoryReadme,
  getRepositoryContents,
  reviewRepository,
  getGitHubRateLimit
};
