
const usageElements = {
  total: document.getElementById("usage-total"),
  success: document.getElementById("usage-success"),
  failed: document.getElementById("usage-failed"),
  list: document.getElementById("usage-list"),
  search: document.getElementById("usage-search"),
  status: document.getElementById("usage-status"),
  refresh: document.getElementById("usage-refresh"),
  previous: document.getElementById("usage-prev"),
  next: document.getElementById("usage-next"),
  pageInfo: document.getElementById("usage-page-info"),
  message: document.getElementById("usage-message")
};

const usageState = {
  page: 1,
  limit: 15,
  totalPages: 1,
  search: "",
  status: ""
};

let searchTimeout;

function usageNumber(value) {
  return new Intl.NumberFormat("en-US").format(Number(value) || 0);
}

function usageDate(value) {
  if (!value) return "—";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric",
    hour: "2-digit",
    minute: "2-digit"
  });
}

function usageMessage(message, type = "error") {
  usageElements.message.textContent = message;
  usageElements.message.className = "usage-message visible";
  usageElements.message.style.color =
    type === "error" ? "#a34b36" : "#52631d";
}

async function usageRequest(url) {
  const response = await fetch(url, {
    method: "GET",
    credentials: "same-origin",
    headers: {
      Accept: "application/json"
    }
  });

  const result = await response.json().catch(() => ({}));

  if (response.status === 401) {
    window.location.replace("/login");
    throw new Error("Your session has expired.");
  }

  if (!response.ok || result.success === false) {
    throw new Error(result.message || "Unable to load usage data.");
  }

  return result.data ?? result;
}

function renderUsageRows(items = []) {
  usageElements.list.replaceChildren();

  if (!items.length) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");

    cell.colSpan = 6;
    cell.className = "usage-empty";
    cell.textContent = "No matching API requests found.";

    row.appendChild(cell);
    usageElements.list.appendChild(row);
    return;
  }

  for (const item of items) {
    const row = document.createElement("tr");

    const success = item.success === true ||
      item.success === 1 ||
      item.success === "1";

    const statusCell = document.createElement("td");
    const statusBadge = document.createElement("span");

    statusBadge.className = `usage-status ${success ? "success" : "failed"}`;
    statusBadge.textContent = success ? "SUCCESS" : "FAILED";
    statusCell.appendChild(statusBadge);

    const values = [
      item.endpoint || item.tool_name || "Unknown",
      item.method || "GET"
    ];

    for (const value of values) {
      const cell = document.createElement("td");
      const code = document.createElement("code");

      code.textContent = String(value);
      cell.appendChild(code);
      row.appendChild(cell);
    }

    row.appendChild(statusCell);

    const codeCell = document.createElement("td");
    codeCell.textContent = item.status_code ?? "—";
    row.appendChild(codeCell);

    const responseCell = document.createElement("td");
    responseCell.textContent = item.response_time_ms != null
      ? `${usageNumber(item.response_time_ms)} ms`
      : "—";
    row.appendChild(responseCell);

    const dateCell = document.createElement("td");
    dateCell.textContent = usageDate(item.created_at);
    row.appendChild(dateCell);

    usageElements.list.appendChild(row);
  }
}

function updatePagination(data) {
  const page = Number(data.page || usageState.page);
  const totalPages = Math.max(1, Number(data.totalPages || 1));

  usageState.page = page;
  usageState.totalPages = totalPages;

  usageElements.pageInfo.textContent =
    `Page ${page} of ${totalPages}`;

  usageElements.previous.disabled = page <= 1;
  usageElements.next.disabled = page >= totalPages;
}

async function loadUsage() {
  usageElements.refresh.disabled = true;
  usageElements.refresh.textContent = "Loading...";

  usageElements.list.innerHTML = `
    <tr>
      <td colspan="6" class="usage-empty">Loading request history...</td>
    </tr>
  `;

  const params = new URLSearchParams({
    page: String(usageState.page),
    limit: String(usageState.limit),
    search: usageState.search,
    status: usageState.status
  });

  try {
    const data = await usageRequest(
      `/api/dashboard/usage?${params.toString()}`
    );

    const items = Array.isArray(data.items) ? data.items : [];

    const stats = data.statistics || data.summary || {};

    usageElements.total.textContent = usageNumber(
      stats.total ?? data.total ?? items.length
    );

    usageElements.success.textContent = usageNumber(
      stats.success ?? stats.successful ?? 0
    );

    usageElements.failed.textContent = usageNumber(
      stats.failed ?? 0
    );

    renderUsageRows(items);
    updatePagination(data);

    usageElements.message.className = "usage-message";
  } catch (error) {
    usageElements.list.innerHTML = `
      <tr>
        <td colspan="6" class="usage-empty">Unable to load request history.</td>
      </tr>
    `;

    usageMessage(error.message);
  } finally {
    usageElements.refresh.disabled = false;
    usageElements.refresh.textContent = "↻ Refresh data";
  }
}

function changePage(direction) {
  const nextPage = usageState.page + direction;

  if (nextPage < 1 || nextPage > usageState.totalPages) return;

  usageState.page = nextPage;
  loadUsage();
}

usageElements.refresh.addEventListener("click", loadUsage);

usageElements.previous.addEventListener("click", () => {
  changePage(-1);
});

usageElements.next.addEventListener("click", () => {
  changePage(1);
});

usageElements.status.addEventListener("change", () => {
  usageState.status = usageElements.status.value;
  usageState.page = 1;
  loadUsage();
});

usageElements.search.addEventListener("input", () => {
  clearTimeout(searchTimeout);

  searchTimeout = setTimeout(() => {
    usageState.search = usageElements.search.value.trim().slice(0, 100);
    usageState.page = 1;
    loadUsage();
  }, 350);
});

loadUsage();
