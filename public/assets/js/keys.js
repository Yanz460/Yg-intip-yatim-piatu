
const keyElements = {
  list: document.getElementById("keys-list"),
  count: document.getElementById("keys-count"),
  message: document.getElementById("keys-message"),
  create: document.getElementById("create-key"),
  modal: document.getElementById("key-modal"),
  output: document.getElementById("key-output"),
  copy: document.getElementById("copy-new-key"),
  close: document.getElementById("close-key-modal")
};

let newlyGeneratedKey = null;

function formatKeyDate(value) {
  if (!value) return "No expiry";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "—";

  return date.toLocaleDateString("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric"
  });
}

function showKeyMessage(message, type = "error") {
  keyElements.message.textContent = message;
  keyElements.message.className = `keys-message visible ${type}`;
}

async function keyRequest(url, options = {}) {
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
    throw new Error(result.message || "Unable to complete the request.");
  }

  return result.data ?? result;
}

function createCell(value, isCode = false) {
  const cell = document.createElement("td");

  if (isCode) {
    const code = document.createElement("code");
    code.textContent = value;
    cell.appendChild(code);
  } else {
    cell.textContent = value;
  }

  return cell;
}

function renderKeys(keys = []) {
  keyElements.count.textContent = `${keys.length} KEYS`;
  keyElements.list.replaceChildren();

  if (!keys.length) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");

    cell.colSpan = 5;
    cell.className = "keys-empty";
    cell.textContent = "No API keys found. Generate your first key to get started.";

    row.appendChild(cell);
    keyElements.list.appendChild(row);
    return;
  }

  for (const key of keys) {
    const row = document.createElement("tr");

    const nameCell = document.createElement("td");
    const name = document.createElement("div");
    const preview = document.createElement("code");

    name.textContent = key.name || "API Key";
    preview.textContent = key.key_preview || "YANZ-••••••••";

    nameCell.append(name, preview);

    const statusCell = document.createElement("td");
    const status = document.createElement("span");
    const statusValue = String(key.status || "unknown").toLowerCase();

    status.className = `key-status ${statusValue}`;
    status.textContent = statusValue.toUpperCase();
    statusCell.appendChild(status);

    const remaining = Number(key.remaining_limit ?? 0);

    row.append(
      nameCell,
      statusCell,
      createCell(remaining.toLocaleString("en-US")),
      createCell(formatKeyDate(key.expires_at))
    );

    const actionCell = document.createElement("td");

    if (statusValue === "active") {
      const revokeButton = document.createElement("button");

      revokeButton.type = "button";
      revokeButton.className = "key-revoke";
      revokeButton.textContent = "Revoke";
      revokeButton.addEventListener("click", () => revokeKey(key.id));

      actionCell.appendChild(revokeButton);
    } else {
      actionCell.textContent = "—";
    }

    row.append(actionCell);
    keyElements.list.appendChild(row);
  }
}

async function loadKeys() {
  keyElements.list.innerHTML = `
    <tr>
      <td colspan="5" class="keys-empty">Loading API keys...</td>
    </tr>
  `;

  try {
    const result = await keyRequest("/api/dashboard/keys");

    const keys = Array.isArray(result)
      ? result
      : result.items || result.keys || [];

    renderKeys(keys);
  } catch (error) {
    keyElements.list.innerHTML = `
      <tr>
        <td colspan="5" class="keys-empty">Unable to load API keys.</td>
      </tr>
    `;

    showKeyMessage(error.message);
  }
}

async function generateKey() {
  keyElements.create.disabled = true;
  keyElements.create.textContent = "Generating...";

  try {
    const result = await keyRequest("/api/dashboard/keys", {
      method: "POST",
      body: JSON.stringify({
        name: "API Key"
      })
    });

    newlyGeneratedKey = result.key || result.apiKey;

    if (!newlyGeneratedKey) {
      throw new Error("The server did not return the generated key.");
    }

    keyElements.output.textContent = newlyGeneratedKey;
    keyElements.modal.classList.add("open");
    keyElements.copy.textContent = "Copy API key";

    showKeyMessage(
      "API key created. Copy it now because the full key will only be shown once.",
      "success"
    );

    await loadKeys();
  } catch (error) {
    showKeyMessage(error.message);
  } finally {
    keyElements.create.disabled = false;
    keyElements.create.textContent = "+ Generate new key";
  }
}

async function revokeKey(id) {
  if (!id) return;

  const confirmed = window.confirm(
    "Revoke this API key? Applications using it will immediately lose access."
  );

  if (!confirmed) return;

  try {
    await keyRequest(`/api/dashboard/keys/${encodeURIComponent(id)}`, {
      method: "DELETE"
    });

    showKeyMessage("API key revoked successfully.", "success");
    await loadKeys();
  } catch (error) {
    showKeyMessage(error.message);
  }
}

async function copyGeneratedKey() {
  if (!newlyGeneratedKey) return;

  try {
    await navigator.clipboard.writeText(newlyGeneratedKey);
    keyElements.copy.textContent = "Copied!";
    showKeyMessage("API key copied successfully.", "success");
  } catch {
    showKeyMessage("Copy failed. Please select and copy the key manually.");
  }
}

function closeKeyModal() {
  keyElements.modal.classList.remove("open");

  // The raw key is intentionally not retained after closing.
  newlyGeneratedKey = null;
  keyElements.output.textContent = "";
}

keyElements.create.addEventListener("click", generateKey);
keyElements.copy.addEventListener("click", copyGeneratedKey);
keyElements.close.addEventListener("click", closeKeyModal);

keyElements.modal.addEventListener("click", (event) => {
  if (event.target === keyElements.modal) {
    closeKeyModal();
  }
});

document.addEventListener("keydown", (event) => {
  if (event.key === "Escape") {
    closeKeyModal();
  }
});

loadKeys();
