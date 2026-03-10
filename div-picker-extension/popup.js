/**
 * popup.js — Controls the extension popup UI.
 * Injects the content script on demand and relays status messages.
 */

const pickBtn = document.getElementById("pick-btn");
const statusEl = document.getElementById("status");

/**
 * Update the status label with an optional style class.
 * @param {string} text
 * @param {"picking"|"success"|"error"|""} cls
 */
function setStatus(text, cls = "") {
  statusEl.textContent = text;
  statusEl.className = "status" + (cls ? ` ${cls}` : "");
}

/* ── Inject content script into active tab ── */
pickBtn.addEventListener("click", async () => {
  pickBtn.classList.add("disabled");
  setStatus("Picking...", "picking");

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    if (!tab?.id) {
      setStatus("No active tab found", "error");
      pickBtn.classList.remove("disabled");
      return;
    }

    // Inject the content script programmatically
    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"],
    });
  } catch (err) {
    console.error("Injection failed:", err);
    setStatus("Cannot access this page", "error");
    pickBtn.classList.remove("disabled");
  }
});

/* ── Listen for messages from the content script ── */
chrome.runtime.onMessage.addListener((msg) => {
  if (msg.type === "DIV_PICKER_STATUS") {
    switch (msg.status) {
      case "picked":
        setStatus("Copied to clipboard!", "success");
        break;
      case "cancelled":
        setStatus("Cancelled", "");
        break;
      case "error":
        setStatus(msg.message || "Something went wrong", "error");
        break;
    }
    pickBtn.classList.remove("disabled");
  }
});
