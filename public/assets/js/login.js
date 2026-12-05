
const loginForm = document.getElementById("login-form");
const emailInput = document.getElementById("login-email");
const passwordInput = document.getElementById("login-password");
const submitButton = document.getElementById("login-submit");
const messageBox = document.getElementById("login-message");

function showMessage(message, type = "error") {
  messageBox.textContent = message;
  messageBox.className = `auth-message visible ${type}`;
}

loginForm.addEventListener("submit", async (event) => {
  event.preventDefault();

  const email = emailInput.value.trim();
  const password = passwordInput.value;

  if (!email || !password) {
    showMessage("Please enter your email and password.");
    return;
  }

  submitButton.disabled = true;
  submitButton.textContent = "Signing in...";
  messageBox.className = "auth-message";
  messageBox.textContent = "";

  try {
    const response = await fetch("/api/auth/login", {
      method: "POST",
      headers: {
        "Content-Type": "application/json",
        Accept: "application/json"
      },
      credentials: "same-origin",
      body: JSON.stringify({ email, password })
    });

    const result = await response.json().catch(() => ({}));

    if (!response.ok || !result.success) {
      throw new Error(
        result.message || "Unable to sign in. Check your credentials."
      );
    }

    showMessage("Login successful. Redirecting...", "success");

    window.location.replace(
      result.data?.redirect || "/dashboard"
    );
  } catch (error) {
    showMessage(error.message);
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = "Sign in →";
  }
});
