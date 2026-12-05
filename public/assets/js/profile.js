
const profileForm = document.getElementById("profile-form");
const profileName = document.getElementById("profile-name");
const profileEmail = document.getElementById("profile-email");
const profilePassword = document.getElementById("profile-password");
const profilePasswordConfirm = document.getElementById("profile-password-confirm");
const profileSave = document.getElementById("profile-save");
const profileMessage = document.getElementById("profile-message");

function showProfileMessage(message, type = "error") {
  profileMessage.textContent = message;
  profileMessage.className = `profile-message visible`;

  profileMessage.style.color =
    type === "success" ? "#52631d" : "#a34b36";
}

async function profileRequest(url, options = {}) {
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
    throw new Error(result.message || "Something went wrong.");
  }

  return result.data ?? result;
}

function renderProfile(user) {
  const name = user.name || "YANZAPI User";
  const email = user.email || "";

  profileName.value = name;
  profileEmail.value = email;

  document.getElementById("profile-display-name").textContent = name;
  document.getElementById("profile-display-email").textContent = email;

  document.getElementById("profile-avatar").textContent =
    name.trim().charAt(0).toUpperCase() || "Y";

  document.getElementById("profile-role").textContent =
    String(user.role || "user").toUpperCase();
}

async function loadProfile() {
  try {
    const result = await profileRequest("/api/dashboard/profile");
    const user = result.user || result;

    renderProfile(user);
  } catch (error) {
    showProfileMessage(error.message);
  }
}

async function saveProfile(event) {
  event.preventDefault();

  const name = profileName.value.trim();
  const password = profilePassword.value;
  const passwordConfirm = profilePasswordConfirm.value;

  if (!name) {
    showProfileMessage("Display name cannot be empty.");
    return;
  }

  if (password && password.length < 10) {
    showProfileMessage("Password must contain at least 10 characters.");
    return;
  }

  if (password !== passwordConfirm) {
    showProfileMessage("Password confirmation does not match.");
    return;
  }

  const payload = { name };

  if (password) {
    payload.password = password;
  }

  profileSave.disabled = true;
  profileSave.textContent = "Saving...";

  try {
    const result = await profileRequest("/api/dashboard/profile", {
      method: "PATCH",
      body: JSON.stringify(payload)
    });

    if (result.user) {
      renderProfile(result.user);
    } else {
      document.getElementById("profile-display-name").textContent = name;
      document.getElementById("profile-avatar").textContent =
        name.charAt(0).toUpperCase();
    }

    profilePassword.value = "";
    profilePasswordConfirm.value = "";

    showProfileMessage("Your profile has been updated.", "success");
  } catch (error) {
    showProfileMessage(error.message);
  } finally {
    profileSave.disabled = false;
    profileSave.textContent = "Save changes →";
  }
}

profileForm.addEventListener("submit", saveProfile);

loadProfile();
