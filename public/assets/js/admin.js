
const adminState = {
  page: 1,
  limit: 10,
  search: "",
  totalPages: 1,
  users: []
};

const adminElements = {
  users: document.getElementById("admin-users"),
  search: document.getElementById("admin-search"),
  pageInfo: document.getElementById("admin-page-info"),
  previous: document.getElementById("admin-prev"),
  next: document.getElementById("admin-next"),
  message: document.getElementById("admin-message"),
  modal: document.getElementById("admin-user-modal"),
  createButton: document.getElementById("admin-create-user"),
  cancelButton: document.getElementById("admin-cancel"),
  form: document.getElementById("admin-user-form"),
  submit: document.getElementById("admin-submit")
};

async function adminRequest(url, options = {}) {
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
    throw new Error("You do not have owner permission.");
  }

  if (!response.ok || result.success === false) {
    throw new Error(result.message || "Request failed.");
  }

  return result.data ?? result;
}

function showAdminMessage(message, type = "error") {
  adminElements.message.textContent = message;
  adminElements.message.className = "admin-message visible";
  adminElements.message.style.color =
    type === "success" ? "#536525" : "#a34b36";
}

function formatNumber(value) {
  return new Intl.NumberFormat("id-ID").format(Number(value) || 0);
}

function formatDate(value) {
  if (!value) return "—";

  const date = new Date(value);

  if (Number.isNaN(date.getTime())) return "—";

  return new Intl.DateTimeFormat("id-ID", {
    day: "2-digit",
    month: "short",
    year: "numeric"
  }).format(date);
}

function createCell(text, className = "") {
  const cell = document.createElement("td");
  cell.textContent = text ?? "—";

  if (className) cell.className = className;

  return cell;
}

function renderUser(user) {
  const row = document.createElement("tr");

  const identity = document.createElement("td");
  const name = document.createElement("div");
  name.className = "admin-user";
  name.textContent = user.name || "Unnamed user";

  const email = document.createElement("div");
  email.className = "muted";
  email.style.marginTop = "5px";
  email.textContent = user.email || "No email";

  identity.append(name, email);

  const plan = createCell(String(user.plan || "free").toUpperCase());
  const statusValue = String(user.status || "active").toLowerCase();
  const status = document.createElement("td");
  const badge = document.createElement("span");

  badge.className = `admin-badge ${
    statusValue === "active" ? "active" : "suspended"
  }`;
  badge.textContent = statusValue.toUpperCase();
  status.appendChild(badge);

  const remaining = createCell(
    formatNumber(user.remaining_limit ?? user.remaining_quota)
  );

  const joined = createCell(formatDate(user.created_at), "muted");

  const actionCell = document.createElement("td");
  const action = document.createElement("button");

  action.type = "button";
  action.className = "admin-action";
  action.textContent = statusValue === "active" ? "Suspend" : "Activate";
  action.addEventListener("click", () => toggleUserStatus(user));

  actionCell.appendChild(action);
  row.append(identity, plan, status, remaining, joined, actionCell);

  return row;
}

function renderUsers(users) {
  adminElements.users.replaceChildren();

  if (!Array.isArray(users) || users.length === 0) {
    const row = document.createElement("tr");
    const cell = document.createElement("td");

    cell.colSpan = 6;
    cell.className = "admin-empty";
    cell.textContent = "No user accounts found.";

    row.appendChild(cell);
    adminElements.users.appendChild(row);
    return;
  }

  const fragment = document.createDocumentFragment();

  users.forEach(user => {
    fragment.appendChild(renderUser(user));
  });

  adminElements.users.appendChild(fragment);
}

async function loadAdminStats() {
  const data = await adminRequest("/api/owner/overview");

  const stats = data.statistics || data;

  document.getElementById("stat-users").textContent =
    formatNumber(stats.totalUsers);

  document.getElementById("stat-active").textContent =
    formatNumber(stats.activeUsers);

  document.getElementById("stat-requests").textContent =
    formatNumber(stats.totalRequests);

  document.getElementById("stat-keys").textContent =
    formatNumber(stats.activeKeys);
}

async function loadUsers() {
  adminElements.users.innerHTML =
    '<tr><td colspan="6" class="admin-empty">Loading user accounts...</td></tr>';

  const params = new URLSearchParams({
    page: String(adminState.page),
    limit: String(adminState.limit)
  });

  if (adminState.search) {
    params.set("search", adminState.search);
  }

  try {
    const data = await adminRequest(
      `/api/owner/users?${params.toString()}`
    );

    const users = data.users || data.items || [];

    adminState.users = users;
    adminState.totalPages = Math.max(
      1,
      Number(data.totalPages) || 1
    );

    renderUsers(users);

    adminElements.pageInfo.textContent =
      `Page ${adminState.page} of ${adminState.totalPages}`;

    adminElements.previous.disabled = adminState.page <= 1;
    adminElements.next.disabled =
      adminState.page >= adminState.totalPages;
  } catch (error) {
    adminElements.users.innerHTML =
      '<tr><td colspan="6" class="admin-empty">Unable to load users.</td></tr>';

    showAdminMessage(error.message);
  }
}

async function loadAdmin() {
  try {
    await Promise.all([
      loadAdminStats(),
      loadUsers()
    ]);
  } catch (error) {
    showAdminMessage(error.message);
  }
}

async function toggleUserStatus(user) {
  const currentStatus = String(user.status || "active").toLowerCase();
  const nextStatus = currentStatus === "active" ? "suspended" : "active";

  const confirmed = window.confirm(
    `Change ${user.email}'s status to ${nextStatus}?`
  );

  if (!confirmed) return;

  try {
    await adminRequest(`/api/owner/users/${encodeURIComponent(user.id)}`, {
      method: "PATCH",
      body: JSON.stringify({ status: nextStatus })
    });

    showAdminMessage("User status updated.", "success");
    await loadAdmin();
  } catch (error) {
    showAdminMessage(error.message);
  }
}

function openCreateModal() {
  adminElements.modal.classList.add("open");
  adminElements.modal.setAttribute("aria-hidden", "false");
}

function closeCreateModal() {
  adminElements.modal.classList.remove("open");
  adminElements.modal.setAttribute("aria-hidden", "true");
}

async function createUser(event) {
  event.preventDefault();

  const formData = new FormData(adminElements.form);

  const payload = {
    name: String(formData.get("name") || "").trim(),
    email: String(formData.get("email") || "").trim(),
    password: String(formData.get("password") || ""),
    plan: String(formData.get("plan") || "free")
  };

  if (!payload.name || !payload.email || payload.password.length < 10) {
    showAdminMessage("Check the account details and password length.");
    return;
  }

  adminElements.submit.disabled = true;
  adminElements.submit.textContent = "Creating...";

  try {
    await adminRequest("/api/owner/users", {
      method: "POST",
      body: JSON.stringify(payload)
    });

    adminElements.form.reset();
    closeCreateModal();

    showAdminMessage("User account created successfully.", "success");

    adminState.page = 1;

    await loadAdmin();
  } catch (error) {
    showAdminMessage(error.message);
  } finally {
    adminElements.submit.disabled = false;
    adminElements.submit.textContent = "Create account →";
  }
}

let searchTimeout;

adminElements.search.addEventListener("input", event => {
  clearTimeout(searchTimeout);

  searchTimeout = setTimeout(() => {
    adminState.search = event.target.value.trim();
    adminState.page = 1;
    loadUsers();
  }, 350);
});

adminElements.previous.addEventListener("click", () => {
  if (adminState.page <= 1) return;

  adminState.page--;
  loadUsers();
});

adminElements.next.addEventListener("click", () => {
  if (adminState.page >= adminState.totalPages) return;

  adminState.page++;
  loadUsers();
});

adminElements.createButton.addEventListener("click", openCreateModal);
adminElements.cancelButton.addEventListener("click", closeCreateModal);
adminElements.form.addEventListener("submit", createUser);

adminElements.modal.addEventListener("click", event => {
  if (event.target === adminElements.modal) {
    closeCreateModal();
  }
});

document.addEventListener("keydown", event => {
  if (event.key === "Escape") {
    closeCreateModal();
  }
});

loadAdmin();
