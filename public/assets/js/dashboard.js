
const $ = (selector) => document.querySelector(selector);

const elements = {
  message: $("#dashboard-message"),
  remaining: $("#stat-remaining"),
  total: $("#stat-total"),
  keys: $("#stat-keys"),
  plan: $("#stat-plan"),
  expiry: $("#stat-expiry"),
  key: $("#dashboard-key"),
  planName: $("#plan-name"),
  planDescription: $("#plan-description"),
  usageFill: $("#usage-fill"),
  usageUsed: $("#usage-used"),
  usageTotal: $("#usage-total"),
  history: $("#dashboard-history"),
  date: $("#dashboard-date"),
  copyKey: $("#copy-key"),
  generateKey: $("#generate-key"),
  logout: $("#logout-button")
};

let currentApiKey = null;

function formatNumber(value) {
  return new Intl.NumberFormat("en-US").format(Number(value) || 0);
}

function formatDate(value) {
  if (!value) return "No expiration";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric"
  });
}

function showMessage(message, type = "error") {
  elements.message.textContent = message;
  elements.message.style.color = type === "error" ? "#c34c35" : "#667a25";
}

async function request(url, options = {}) {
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

  if (!response.ok || result.success === false) {
    throw new Error(result.message || "Request failed.");
  }

  return result.data ?? result;
}

function renderHistory(items = []) {
  if (!Array.isArray(items) || items.length === 0) {
    elements.history.innerHTML = `
      <tr>
        <td colspan="5" class="dash-empty">No API requests yet.</td>
      </tr>
    `;
    return;
  }

  elements.history.replaceChildren();

  for (const item of items.slice(0, 8)) {
    const row = document.createElement("tr");

    const values = [
      item.endpoint || item.tool_name || "Unknown",
      item.method || "GET",
      item.status_code ? String(item.status_code) : item.success ? "Success" : "Failed",
      item.response_time_ms != null ? `${item.response_time_ms} ms` : "—",
      formatDate(item.created_at)
    ];

    for (const value of values) {
      const cell = document.createElement("td");
      const code = document.createElement("code");
      code.textContent = String(value);
      cell.appendChild(code);
      row.appendChild(cell);
    }

    elements.history.appendChild(row);
  }
}

function renderDashboard(data) {
  const user = data.user || {};
  const usage = data.usage || {};
  const plan = data.plan || {};
  const keys = data.apiKeys || [];
  const history = data.recentRequests || [];

  const remaining = Number(usage.remaining ?? 0);
  const used = Number(usage.used ?? 0);
  const total = Number(usage.total ?? remaining + used);

  elements.remaining.textContent = formatNumber(remaining);
  elements.total.textContent = formatNumber(used);
  elements.keys.textContent = formatNumber(
    keys.filter((key) => key.status === "active").length
  );

  elements.plan.textContent = plan.name || user.plan || "Free";
  elements.expiry.textContent = `Expires: ${formatDate(plan.expiresAt || user.plan_expires_at)}`;

  elements.planName.textContent = plan.name || "Free";
  elements.planDescription.textContent =
    plan.description || "Your current API access information.";

  const percentage = total > 0
    ? Math.min(100, Math.max(0, (used / total) * 100))
    : 0;

  elements.usageFill.style.width = `${percentage}%`;
  elements.usageUsed.textContent = `${formatNumber(used)} used`;
  elements.usageTotal.textContent = `${formatNumber(total)} total`;

  const primaryKey = keys.find((key) => key.is_primary) || keys[0];

  currentApiKey = primaryKey?.key || null;

  elements.key.textContent = currentApiKey
    ? currentApiKey
    : "No API key generated";

  renderHistory(history);

  elements.date.textContent = user.name
    ? `SIGNED IN AS ${user.name.toUpperCase()}`
    : "YANZAPI / USER";
}

async function loadDashboard() {
  try {
    elements.date.textContent = "LOADING WORKSPACE...";

    const data = await request("/api/dashboard/overview");

    renderDashboard(data);
  } catch (error) {
    showMessage(error.message);
    elements.date.textContent = "WORKSPACE UNAVAILABLE";
  }
}

async function generateApiKey() {
  const confirmed = window.confirm(
    "Generate a new API key? Your existing primary key may become unusable."
  );

  if (!confirmed) return;

  elements.generateKey.disabled = true;
  elements.generateKey.textContent = "Generating...";

  try {
    const result = await request("/api/dashboard/keys", {
      method: "POST",
      body: JSON.stringify({})
    });

    const newKey = result.key || result.apiKey;

    if (!newKey) {
      throw new Error("The server did not return the new API key.");
    }

    currentApiKey = newKey;
    elements.key.textContent = newKey;

    showMessage(
      "API key generated. Copy and save it now; it may only be displayed once.",
      "success"
    );

    await loadDashboard();
    elements.key.textContent = newKey;
  } catch (error) {
    showMessage(error.message);
  } finally {
    elements.generateKey.disabled = false;
    elements.generateKey.textContent = "Generate key";
  }
}

async function copyApiKey() {
  if (!currentApiKey) {
    showMessage("You do not have an API key yet.");
    return;
  }

  try {
    await navigator.clipboard.writeText(currentApiKey);
    showMessage("API key copied to clipboard.", "success");
  } catch {
    showMessage("Unable to copy. Please copy the key manually.");
  }
}

async function logout() {
  elements.logout.disabled = true;
  elements.logout.textContent = "Signing out...";

  try {
    await request("/api/auth/logout", {
      method: "POST"
    });
  } catch {
    // Continue to login even if the session has already expired.
  }

  window.location.replace("/login");
}

elements.copyKey?.addEventListener("click", copyApiKey);
elements.generateKey?.addEventListener("click", generateApiKey);
elements.logout?.addEventListener("click", logout);

elements.date.textContent = new Date().toLocaleDateString("id-ID", {
  weekday: "long",
  day: "2-digit",
  month: "long",
  year: "numeric"
});

loadDashboard();
