
const form = document.getElementById("play-form");
const endpointSelect = document.getElementById("play-endpoint");
const methodSelect = document.getElementById("play-method");
const keyInput = document.getElementById("play-key");
const paramsInput = document.getElementById("play-params");
const submitButton = document.getElementById("play-submit");
const output = document.getElementById("play-output");
const statusLabel = document.getElementById("play-status");
const timeLabel = document.getElementById("play-time");
const stateLabel = document.getElementById("play-response-state");

function showOutput(value) {
  output.textContent = typeof value === "string"
    ? value
    : JSON.stringify(value, null, 2);
}

async function loadEndpoints() {
  try {
    const response = await fetch("/api/catalog?limit=48");
    const result = await response.json();

    if (!response.ok || !result.success) {
      throw new Error("Unable to load API catalog.");
    }

    endpointSelect.innerHTML = '<option value="">Select endpoint</option>';

    for (const api of result.data.items || []) {
      const option = document.createElement("option");
      option.value = api.endpoint;
      option.textContent = `${api.method} — ${api.name}`;
      option.dataset.method = api.method;
      endpointSelect.appendChild(option);
    }
  } catch (error) {
    endpointSelect.innerHTML = '<option value="">Catalog unavailable</option>';
    showOutput({ error: error.message });
  }
}

endpointSelect.addEventListener("change", () => {
  const option = endpointSelect.selectedOptions[0];

  if (option?.dataset.method) {
    methodSelect.value = option.dataset.method;
  }
});

form.addEventListener("submit", async (event) => {
  event.preventDefault();

  const apiKey = keyInput.value.trim();
  const endpoint = endpointSelect.value;
  const method = methodSelect.value;

  if (!apiKey || !endpoint) {
    showOutput({ error: "API key and endpoint are required." });
    return;
  }

  let parameters = {};

  try {
    const raw = paramsInput.value.trim();

    if (raw) {
      parameters = JSON.parse(raw);

      if (
        !parameters ||
        typeof parameters !== "object" ||
        Array.isArray(parameters)
      ) {
        throw new Error("Parameters must be a JSON object.");
      }
    }
  } catch (error) {
    showOutput({ error: `Invalid JSON: ${error.message}` });
    return;
  }

  submitButton.disabled = true;
  submitButton.textContent = "Sending request...";
  stateLabel.textContent = "RUNNING";
  statusLabel.textContent = "STATUS —";
  timeLabel.textContent = "TIME —";
  showOutput("Waiting for server response...");

  const startedAt = performance.now();

  try {
    const url = new URL(endpoint, window.location.origin);
    const options = {
      method,
      headers: {
        Accept: "application/json, image/*, video/mp4",
        "X-API-Key": apiKey
      }
    };

    if (method === "GET") {
      for (const [key, value] of Object.entries(parameters)) {
        if (value !== undefined && value !== null) {
          url.searchParams.set(
            key,
            typeof value === "object" ? JSON.stringify(value) : String(value)
          );
        }
      }
    } else {
      options.headers["Content-Type"] = "application/json";
      options.body = JSON.stringify(parameters);
    }

    const response = await fetch(url, options);
    const elapsed = Math.round(performance.now() - startedAt);
    const contentType = response.headers.get("content-type") || "";

    statusLabel.textContent = `STATUS ${response.status}`;
    timeLabel.textContent = `TIME ${elapsed} MS`;
    stateLabel.textContent = response.ok ? "COMPLETED" : "FAILED";

    if (contentType.includes("application/json")) {
      const data = await response.json();
      showOutput(data);
    } else if (contentType.startsWith("image/")) {
      const blob = await response.blob();
      const imageUrl = URL.createObjectURL(blob);

      output.textContent = "Image response received.";

      const image = document.createElement("img");
      image.src = imageUrl;
      image.alt = "API response";
      image.style.cssText = "display:block;max-width:100%;margin-top:15px";

      output.appendChild(image);
    } else if (contentType.startsWith("video/")) {
      const blob = await response.blob();
      const videoUrl = URL.createObjectURL(blob);

      output.textContent = "Video response received.";

      const video = document.createElement("video");
      video.src = videoUrl;
      video.controls = true;
      video.style.cssText = "display:block;max-width:100%;margin-top:15px";

      output.appendChild(video);
    } else {
      showOutput(await response.text());
    }
  } catch (error) {
    stateLabel.textContent = "ERROR";
    showOutput({
      error: error.message,
      hint: "Check your connection and endpoint configuration."
    });
  } finally {
    submitButton.disabled = false;
    submitButton.textContent = "Run request →";
  }
});

loadEndpoints();
