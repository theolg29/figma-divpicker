/**
 * popup.js — Controls the extension popup UI.
 * Injects the content script on demand, sends the mode, then closes the popup
 * so the user can interact with the page immediately.
 */

const pickBtn = document.getElementById("pick-btn");
const pageBtn = document.getElementById("page-btn");
const statusEl = document.getElementById("status");

function setStatus(text, cls = "") {
  statusEl.textContent = text;
  statusEl.className = "status" + (cls ? ` ${cls}` : "");
}

function setButtonsDisabled(disabled) {
  pickBtn.classList.toggle("disabled", disabled);
  pageBtn.classList.toggle("disabled", disabled);
}

/**
 * Inject content script, send mode, then close popup.
 * Closing immediately gives focus back to the page so the
 * first click lands on the picker (no wasted click).
 */
async function inject(mode) {
  setButtonsDisabled(true);
  setStatus(mode === "fullpage" ? "Capturing..." : "Starting...", "picking");

  try {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });

    if (!tab?.id) {
      setStatus("No active tab found", "error");
      setButtonsDisabled(false);
      return;
    }

    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["content.js"],
    });

    chrome.tabs.sendMessage(tab.id, { type: "DIV_PICKER_MODE", mode });

    // Close popup immediately so the page gets focus
    window.close();
  } catch (err) {
    console.error("Injection failed:", err);
    setStatus("Cannot access this page", "error");
    setButtonsDisabled(false);
  }
}

pickBtn.addEventListener("click", () => inject("pick"));
pageBtn.addEventListener("click", () => inject("fullpage"));
