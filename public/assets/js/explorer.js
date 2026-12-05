
"use strict";

(() => {
  const API_URL = "/api/catalog";
  const PAGE_SIZE = 12;

  const elements = {
    search: document.querySelector("#api-search"),
    category: document.querySelector("#api-category"),
    grid: document.querySelector("#api-grid"),
    count: document.querySelector("#api-result-count"),
    pagination: document.querySelector("#api-pagination"),
    previous: document.querySelector("#api-previous"),
    next: document.querySelector("#api-next"),
    pageNumber: document.querySelector("#api-page-number")
  };

  if (!elements.grid || !elements.search || !elements.category) {
    return;
  }

  const state = {
    search: "",
    category: "",
    page: 1,
    totalPages: 1,
    loading: false,
    requestController: null
  };

  function escapeHTML(value) {
    return String(value ?? "").replace(/[&<>"']/g, (char) => {
      const entities = {
        "&": "&amp;",
        "<": "&lt;",
        ">": "&gt;",
        '"': "&quot;",
        "'": "&#39;"
      };

      return entities[char];
    });
  }

  function showMessage(title, description) {
    elements.grid.innerHTML = `
      <div class="explorer-empty">
        <strong>${escapeHTML(title)}</strong>
        ${escapeHTML(description)}
      </div>
    `;
  }

  function normalizeResponse(payload) {
    const data = payload?.data ?? payload;

    if (Array.isArray(data)) {
      return {
        items: data,
        total: data.length,
        page: 1,
        totalPages: 1,
        categories: []
      };
    }

    return {
      items: Array.isArray(data?.items) ? data.items : [],
      total: Number(data?.total) || 0,
      page: Number(data?.page) || state.page,
      totalPages: Math.max(1, Number(data?.totalPages) || 1),
      categories: Array.isArray(data?.categories)
        ? data.categories
        : []
    };
  }

  function createApiCard(tool) {
    const name = escapeHTML(tool.name || "Untitled API");
    const description = escapeHTML(
      tool.description || "No description available."
    );
    const category = escapeHTML(tool.category || "General");
    const endpoint = escapeHTML(tool.endpoint || "/");
    const method = escapeHTML(
      String(tool.method || "GET").toUpperCase()
    );
    const version = escapeHTML(tool.version || "v1");

    const isPremium = Boolean(tool.premiumOnly);

    const status = tool.status === "active"
      ? "Available"
      : tool.status === "maintenance"
        ? "Maintenance"
        : "Unavailable";

    const statusClass = isPremium ? "premium" : "";

    const slug = encodeURIComponent(
      String(tool.slug || "")
    );

    const detailUrl = `/explorer/${slug}`;

    return `
      <article class="api-card">
        <div class="api-card-top">
          <span class="api-category">${category}</span>
          <span class="api-status ${statusClass}">
            ${isPremium ? "Premium" : escapeHTML(status)}
          </span>
        </div>

        <h2>${name}</h2>

        <p class="api-description">${description}</p>

        <div class="api-endpoint">
          <span class="api-method">${method}</span>
          <span class="api-path">${endpoint}</span>
        </div>

        <div class="api-card-bottom">
          <span class="api-version">${version}</span>

          <a
            href="${detailUrl}"
            class="api-detail-link"
            aria-label="View details for ${name}"
          >
            View details <span aria-hidden="true">↗</span>
          </a>
        </div>
      </article>
    `;
  }

  function updatePagination(data) {
    state.page = data.page;
    state.totalPages = data.totalPages;

    elements.pagination.hidden = state.totalPages <= 1;

    elements.previous.disabled = state.page <= 1;
    elements.next.disabled = state.page >= state.totalPages;

    elements.pageNumber.textContent =
      `${state.page} / ${state.totalPages}`;
  }

  function updateCategories(categories) {
    if (!categories.length) return;

    const currentValue = state.category;

    const options = [
      '<option value="">All categories</option>',
      ...categories.map((category) => {
        const value = escapeHTML(category.slug || category.name);
        const label = escapeHTML(category.name || category.slug);

        return `<option value="${value}">${label}</option>`;
      })
    ];

    elements.category.innerHTML = options.join("");

    if (
      [...elements.category.options].some(
        (option) => option.value === currentValue
      )
    ) {
      elements.category.value = currentValue;
    }
  }

  async function loadTools() {
    if (state.loading) {
      state.requestController?.abort();
    }

    const controller = new AbortController();
    state.requestController = controller;
    state.loading = true;

    showMessage("Loading API directory", "Fetching available endpoints...");

    const params = new URLSearchParams({
      page: String(state.page),
      limit: String(PAGE_SIZE)
    });

    if (state.search.trim()) {
      params.set("search", state.search.trim());
    }

    if (state.category) {
      params.set("category", state.category);
    }

    try {
      const response = await fetch(`${API_URL}?${params}`, {
        method: "GET",
        headers: {
          Accept: "application/json"
        },
        credentials: "same-origin",
        signal: controller.signal
      });

      const payload = await response.json().catch(() => null);

      if (!response.ok || payload?.success === false) {
        throw new Error(
          payload?.message || "Unable to load the API directory."
        );
      }

      const data = normalizeResponse(payload);

      updateCategories(data.categories);

      if (!data.items.length) {
        showMessage(
          "No APIs found",
          "Try another keyword or select a different category."
        );
      } else {
        elements.grid.innerHTML = data.items
          .map(createApiCard)
          .join("");
      }

      elements.count.textContent =
        `${data.total} API${data.total === 1 ? "" : "S"} FOUND`;

      updatePagination(data);

    } catch (error) {
      if (error.name === "AbortError") return;

      console.error("[YANZAPI EXPLORER]", error);

      showMessage(
        "Something went wrong",
        "The API directory could not be loaded. Please try again."
      );

      elements.count.textContent = "UNABLE TO LOAD API DIRECTORY";
      elements.pagination.hidden = true;

    } finally {
      if (state.requestController === controller) {
        state.loading = false;
        state.requestController = null;
      }
    }
  }

  let searchTimeout;

  elements.search.addEventListener("input", () => {
    clearTimeout(searchTimeout);

    searchTimeout = setTimeout(() => {
      state.search = elements.search.value;
      state.page = 1;
      loadTools();
    }, 300);
  });

  elements.category.addEventListener("change", () => {
    state.category = elements.category.value;
    state.page = 1;
    loadTools();
  });

  elements.previous.addEventListener("click", () => {
    if (state.page <= 1) return;

    state.page -= 1;
    loadTools();
  });

  elements.next.addEventListener("click", () => {
    if (state.page >= state.totalPages) return;

    state.page += 1;
    loadTools();
  });

  loadTools();
})();
