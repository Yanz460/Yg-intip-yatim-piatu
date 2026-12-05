
const content = document.getElementById("detail-content");

const params = new URLSearchParams(window.location.search);
const slug = params.get("slug");

function escapeHTML(value) {
  return String(value ?? "").replace(/[&<>"']/g, (char) => ({
    "&": "&amp;",
    "<": "&lt;",
    ">": "&gt;",
    '"': "&quot;",
    "'": "&#39;"
  })[char]);
}

function renderParameters(schema = {}) {
  const properties = schema.properties || schema;

  if (!properties || typeof properties !== "object") {
    return `
      <div class="detail-error">
        No parameter information available.
      </div>
    `;
  }

  const entries = Object.entries(properties).filter(
    ([key, value]) =>
      key !== "additionalProperties" &&
      value &&
      typeof value === "object"
  );

  if (!entries.length) {
    return `
      <div class="detail-error">
        This endpoint does not require any parameters.
      </div>
    `;
  }

  return `
    <div class="detail-table-wrap">
      <table class="detail-table">
        <thead>
          <tr>
            <th>PARAMETER</th>
            <th>TYPE</th>
            <th>REQUIRED</th>
            <th>DESCRIPTION</th>
          </tr>
        </thead>
        <tbody>
          ${entries.map(([name, rule]) => `
            <tr>
              <td><code>${escapeHTML(name)}</code></td>
              <td>${escapeHTML(rule.type || "string")}</td>
              <td>${rule.required ? "Yes" : "No"}</td>
              <td>${escapeHTML(rule.description || "—")}</td>
            </tr>
          `).join("")}
        </tbody>
      </table>
    </div>
  `;
}

function renderDetail(api) {
  const endpoint = escapeHTML(api.endpoint);
  const method = escapeHTML(api.method || "GET");
  const name = escapeHTML(api.name);
  const description = escapeHTML(api.description || "No description available.");
  const category = escapeHTML(api.category || "General");
  const version = escapeHTML(api.version || "v1");

  const sample = `curl -X ${method} "${window.location.origin}${endpoint}" \\
  -H "x-api-key: YOUR_API_KEY"`;

  content.innerHTML = `
    <div class="detail-heading">
      <div class="detail-kicker">
        ${category.toUpperCase()} / ${version.toUpperCase()}
      </div>
      <h1>${name}</h1>
      <p>${description}</p>
    </div>

    <div class="detail-endpoint">
      <span class="detail-method">${method}</span>
      <code class="detail-path">${endpoint}</code>
    </div>

    <div class="detail-layout">
      <div>
        <section class="detail-section">
          <h2>Overview</h2>
          <p>${description}</p>
        </section>

        <section class="detail-section">
          <h2>Request parameters</h2>
          ${renderParameters(api.parameters)}
        </section>

        <section class="detail-section">
          <h2>Example request</h2>
          <pre class="detail-code">${escapeHTML(sample)}</pre>
        </section>

        <section class="detail-section">
          <h2>Response format</h2>
          <p>
            Expected response type:
            <strong>${escapeHTML(api.responseType || "json")}</strong>
          </p>
        </section>
      </div>

      <aside class="detail-sidebar">
        <h3>Endpoint information</h3>
        <dl>
          <dt>Endpoint</dt>
          <dd>${endpoint}</dd>

          <dt>Method</dt>
          <dd>${method}</dd>

          <dt>Category</dt>
          <dd>${category}</dd>

          <dt>Version</dt>
          <dd>${version}</dd>

          <dt>Access</dt>
          <dd>${api.premiumOnly ? "Premium" : "Free & Premium"}</dd>

          <dt>Status</dt>
          <dd>Active</dd>
        </dl>
        <a href="/login" class="button button-dark" style="width:100%;justify-content:center">
          Open API Playground
        </a>
      </aside>
    </div>
  `;
}

async function loadDetail() {
  if (!slug || !/^[a-z0-9][a-z0-9-]{0,79}$/i.test(slug)) {
    showError("Invalid endpoint", "The requested API endpoint is not valid.");
    return;
  }

  try {
    const response = await fetch(
      `/api/catalog/${encodeURIComponent(slug)}`,
      {
        method: "GET",
        headers: { Accept: "application/json" }
      }
    );

    const result = await response.json();

    if (!response.ok || !result.success || !result.data) {
      throw new Error(result.message || "Endpoint not found.");
    }

    renderDetail(result.data);
    document.title = `${result.data.name} — YANZAPI`;
  } catch (error) {
    showError("Endpoint unavailable", error.message);
  }
}

function showError(title, message) {
  content.innerHTML = `
    <div class="detail-error">
      <strong>${escapeHTML(title)}</strong>
      ${escapeHTML(message)}
      <p style="margin-top:18px">
        <a href="/explorer">← Back to API Explorer</a>
      </p>
    </div>
  `;
}

loadDetail();
