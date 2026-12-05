
const toolsState = {
  page: 1,
  limit: 10,
  search: "",
  status: "",
  totalPages: 1,
  items: []
};

const toolsUI = {
  list: document.getElementById("tools-list"),
  search: document.getElementById("tools-search"),
  filter: document.getElementById("tools-status-filter"),
  pageInfo: document.getElementById("tools-page-info"),
  previous: document.getElementById("tools-prev"),
  next: document.getElementById("tools-next"),
  refresh: document.getElementById("tools-refresh"),
  message: document.getElementById("tools-message"),
  modal: document.getElementById("tools-modal"),
  form: document.getElementById("tools-form"),
  open: document.getElementById("tools-refresh"),
  cancel: document.getElementById("tools-cancel"),
  submit: document.getElementById("tools-submit")
};

async function toolsRequest(url, options = {}) {
  const response = await fetch(url, {
    credentials: "same-origin",
    ...options,
    headers: {
      Accept: "application/json",
      ...(options.body ? { "Content-Type": "application/json" } : {}),
      ...options.headers
    }
  });

  const result = await response.json().catch(() => ({}));

  if (response.status === 401) {
    window.location.replace("/login");
    throw new Error("Your session has expired.");
  }

  if (response.status === 403) {
    throw new Error("Owner permission is required.");
  }

  if (!response.ok || result.success === false) {
    throw new Error(result.message || "Request failed.");
  }

  return result.data ?? result;
}

function showToolsMessage(message, type = "error") {
  toolsUI.message.textContent = message;
  toolsUI.message.className = "tools-message visible";
  toolsUI.message.style.color =
    type === "success" ? "#536525" : "#a34b36";
}

function createToolsCell(value, className = "") {
  const cell = document.createElement("td");
  cell.textContent = value ?? "—";

  if (className) cell.className = className;

  return cell;
}

function renderTool(tool) {
  const row = document.createElement("tr");

  const endpointCell = document.createElement("td");

  const endpoint = document.createElement("div");
  endpoint.className = "tools-endpoint";
  endpoint.textContent = tool.endpoint || "—";

  const name = document.createElement("div");
  name.className = "tools-muted";
  name.textContent = tool.name || tool.slug || "Unnamed endpoint";

  endpointCell.append(endpoint, name);

  const method = createToolsCell(
    String(tool.method || "GET").toUpperCase()
  );

  const category = createToolsCell(tool.category || "General");

  const statusCell = document.createElement("td");
  const badge = document.createElement("span");
  const currentStatus = String(tool.status || "disabled").toLowerCase();

  badge.className = `tools-status ${
    currentStatus === "active" ? "enabled" : "disabled"
  }`;

  badge.textContent = currentStatus.toUpperCase();
  statusCell.appendChild(badge);

  const actionCell = document.createElement("td");
  const action = document.createElement("button");

  action.type = "button";
  action.className = "tools-action";
  action.textContent =
    currentStatus === "active" ? "Disable" : "Enable";

  action.addEventListener("click", () => {
    updateToolStatus(tool, currentStatus);
  });

  actionCell.appendChild(action);

  row.append(
    endpointCell,
    method,
    category,
    statusCell,
    actionCell
  );

  return row;
}

function renderTools(items) {
  toolsUI.list.replaceChildren();

  if (!Array.isArray(items) || items.length === 0) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");

    cell.colSpan = 5;
    cell.className = "tools-empty";
    cell.textContent = "No endpoints found.";

    row.appendChild(cell);
    toolsUI.list.appendChild(row);
    return;
  }

  const fragment = document.createDocumentFragment();

  items.forEach(tool => {
    fragment.appendChild(renderTool(tool));
  });

  toolsUI.list.appendChild(fragment);
}

async function loadTools() {
  toolsUI.list.innerHTML =
    '<tr><td colspan="5" class="tools-empty">Loading API registry...</td></tr>';

  const params = new URLSearchParams({
    page: String(toolsState.page),
    limit: String(toolsState.limit)
  });

  if (toolsState.search) {
    params.set("search", toolsState.search);
  }

  if (toolsState.status) {
    params.set("status", toolsState.status);
  }

  try {
    const data = await toolsRequest(
      `/api/owner/tools?${params.toString()}`
    );

    const items = data.tools || data.items || [];

    toolsState.items = items;
    toolsState.totalPages = Math.max(
      1,
      Number(data.totalPages) || 1
    );

    renderTools(items);

    toolsUI.pageInfo.textContent =
      `Page ${toolsState.page} of ${toolsState.totalPages}`;

    toolsUI.previous.disabled = toolsState.page <= 1;
    toolsUI.next.disabled =
      toolsState.page >= toolsState.totalPages;
  } catch (error) {
    toolsUI.list.innerHTML =
      '<tr><td colspan="5" class="tools-empty">Unable to load API registry.</td></tr>';

    showToolsMessage(error.message);
  }
}

async function updateToolStatus(tool, currentStatus) {
  const nextStatus = currentStatus === "active"
    ? "disabled"
    : "active";

  const confirmed = window.confirm(
    `Change ${tool.name || tool.slug} status to ${nextStatus}?`
  );

  if (!confirmed) return;

  try {
    await toolsRequest(
      `/api/owner/tools/${encodeURIComponent(tool.id)}`,
      {
        method: "PATCH",
        body: JSON.stringify({ status: nextStatus })
      }
    );

    showToolsMessage("Endpoint status updated.", "success");
    await loadTools();
  } catch (error) {
    showToolsMessage(error.message);
  }
}

function openToolsModal() {
  toolsUI.modal.classList.add("open");
  toolsUI.modal.setAttribute("aria-hidden", "false");
}

function closeToolsModal() {
  toolsUI.modal.classList.remove("open");
  toolsUI.modal.setAttribute("aria-hidden", "true");
}

async function registerTool(event) {
  event.preventDefault();

  const formData = new FormData(toolsUI.form);

  const payload = {
    name: String(formData.get("name") || "").trim(),
    slug: String(formData.get("slug") || "").trim(),
    endpoint: String(formData.get("endpoint") || "").trim(),
    method: String(formData.get("method") || "GET").toUpperCase(),
    category: String(formData.get("category") || "General").trim(),
    description: String(formData.get("description") || "").trim()
  };

  if (!payload.name || !payload.slug || !payload.endpoint) {
    showToolsMessage("Complete all required fields.");
    return;
  }

  if (!/^[a-z0-9-]+$/.test(payload.slug)) {
    showToolsMessage("Slug may only contain lowercase letters, numbers and hyphens.");
    return;
  }

  if (!/^\/api\/[a-zA-Z0-9/_-]+$/.test(payload.endpoint)) {
    showToolsMessage("Endpoint must start with /api/ and contain a valid path.");
    return;
  }

  toolsUI.submit.disabled = true;
  toolsUI.submit.textContent = "Registering...";

  try {
    await toolsRequest("/api/owner/tools", {
      method: "POST",
      body: JSON.stringify(payload)
    });

    toolsUI.form.reset();
    closeToolsModal();

    toolsState.page = 1;

    showToolsMessage(
      "Endpoint registered. It remains unavailable until a reviewed adapter is connected.",
      "success"
    );

    await loadTools();
  } catch (error) {
    showToolsMessage(error.message);
  } finally {
    toolsUI.submit.disabled = false;
    toolsUI.submit.textContent = "Register endpoint →";
  }
}

let toolsSearchTimeout;

toolsUI.search.addEventListener("input", event => {
  clearTimeout(toolsSearchTimeout);

  toolsSearchTimeout = setTimeout(() => {
    toolsState.search = event.target.value.trim();
    toolsState.page = 1;
    loadTools();
  }, 350);
});

toolsUI.filter.addEventListener("change", event => {
  toolsState.status = event.target.value;
  toolsState.page = 1;
  loadTools();
});

toolsUI.previous.addEventListener("click", () => {
  if (toolsState.page <= 1) return;

  toolsState.page--;
  loadTools();
});

toolsUI.next.addEventListener("click", () => {
  if (toolsState.page >= toolsState.totalPages) return;

  toolsState.page++;
  loadTools();
});

toolsUI.refresh.addEventListener("click", loadTools);
toolsUI.cancel.addEventListener("click", closeToolsModal);
toolsUI.form.addEventListener("submit", registerTool);

toolsUI.modal.addEventListener("click", event => {
  if (event.target === toolsUI.modal) {
    closeToolsModal();
  }
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    closeToolsModal();
  }
});

// Modal dibuka melalui tombol shortcut keyboard: Alt + N.
document.addEventListener("keydown", event => {
  if (event.altKey && event.key.toLowerCase() === "n") {
    event.preventDefault();
    openToolsModal();
  }
});

loadTools();
