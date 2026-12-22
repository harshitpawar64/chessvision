import { predictBoard } from "./board.js";
import { decodeDataUrl, resolveCropRect } from "./classifier.js";
import { detectBoard } from "./detector.js";

const HOST_PERMISSION = { origins: ["<all_urls>"] };

const scanBtn = document.getElementById("scan-btn");
const selectBtn = document.getElementById("select-btn");
const copyBtn = document.getElementById("copy-btn");
const openBtn = document.getElementById("open-btn");
const statusText = document.getElementById("status-text");
const lichessFrame = document.getElementById("lichess-frame");

let currentWindowId;
try {
  currentWindowId = (await chrome.windows.getCurrent())?.id;
} catch (err) {
  console.error("Failed to get current window:", err);
}
let hasHostPermission = false;
let latestRequestId = 0;
let currentBoard = null;
let copyTimer = null;
let activeSnipTabId = null;

async function refreshHostPermission() {
  try {
    hasHostPermission = await chrome.permissions.contains(HOST_PERMISSION);
  } catch (err) {
    console.error("Failed to check host permission:", err);
    hasHostPermission = false;
  }
}

await refreshHostPermission();
chrome.permissions.onAdded?.addListener(refreshHostPermission);
chrome.permissions.onRemoved?.addListener(refreshHostPermission);

try {
  await chrome.declarativeNetRequest.updateSessionRules({
    removeRuleIds: [1],
    addRules: [
      {
        id: 1,
        priority: 1,
        action: {
          type: "modifyHeaders",
          responseHeaders: [
            { header: "x-frame-options", operation: "remove" },
            { header: "content-security-policy", operation: "remove" },
            {
              header: "cross-origin-resource-policy",
              operation: "set",
              value: "cross-origin",
            },
          ],
        },
        condition: {
          urlFilter: "||lichess.org/*",
          tabIds: [chrome.tabs.TAB_ID_NONE],
          resourceTypes: ["sub_frame"],
        },
      },
    ],
  });
} catch (err) {
  console.error("Failed to configure Lichess frame rules:", err);
}

async function ensureHostPermission() {
  if (hasHostPermission) return true;
  try {
    hasHostPermission = await chrome.permissions.request(HOST_PERMISSION);
  } catch {
    hasHostPermission = false;
  }
  if (!hasHostPermission) {
    showStatus("Site access permission is required to scan chessboards.", true);
    return false;
  }
  return true;
}

function setActionsEnabled(enabled) {
  copyBtn.disabled = !enabled;
  openBtn.disabled = !enabled;
}

function resetCopyFeedback() {
  clearTimeout(copyTimer);
  copyBtn.classList.remove("copied");
  copyBtn.title = "Copy FEN";
}

function showStatus(message, isError = false) {
  currentBoard = null;
  setActionsEnabled(false);
  resetCopyFeedback();
  document.body.classList.remove("has-board");
  lichessFrame.src = "about:blank";
  statusText.textContent = message;
  statusText.classList.toggle("error", isError);
}

function showBoard(board) {
  currentBoard = board;
  setActionsEnabled(true);
  resetCopyFeedback();
  statusText.classList.remove("error");
  document.body.classList.add("has-board");
  lichessFrame.src = board.url;
}

async function captureAndPredict(windowId, rawCrop = null) {
  const requestId = ++latestRequestId;
  showStatus(
    rawCrop ? "Recognizing board position..." : "Scanning for chessboard...",
  );

  try {
    const dataUrl = await chrome.tabs.captureVisibleTab(windowId, {
      format: "png",
    });
    const bitmap = await decodeDataUrl(dataUrl);

    try {
      if (requestId !== latestRequestId) return;

      let crop;
      if (rawCrop) {
        const region = resolveCropRect(bitmap, rawCrop);
        crop = detectBoard(bitmap, region) ?? region;
      } else {
        crop = detectBoard(bitmap);
        if (!crop) {
          showStatus(
            "No chessboard detected. Try Select to drag manually.",
            true,
          );
          return;
        }
      }

      const board = await predictBoard(bitmap, crop);
      if (requestId === latestRequestId) {
        showBoard(board);
      }
    } finally {
      bitmap.close();
    }
  } catch (err) {
    if (requestId === latestRequestId) {
      const prefix = rawCrop ? "Prediction failed" : "Scan failed";
      showStatus(`${prefix}: ${err?.message || err}`, true);
    }
  }
}

async function cancelActiveSnip() {
  if (activeSnipTabId === null) return;
  const tabId = activeSnipTabId;
  activeSnipTabId = null;
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        if (!window.__chessvisionCleanupSnip) return;
        window.__chessvisionCleanupSnip();
        if (document.visibilityState !== "visible") return;
        return new Promise((resolve) =>
          requestAnimationFrame(() => requestAnimationFrame(resolve)),
        );
      },
    });
  } catch {
    // Tab may have navigated or closed.
  }
}

scanBtn.addEventListener("click", async () => {
  if (!(await ensureHostPermission())) return;
  await cancelActiveSnip();
  await captureAndPredict(currentWindowId);
});

selectBtn.addEventListener("click", async () => {
  if (!(await ensureHostPermission())) return;

  try {
    const [tab] = await chrome.tabs.query(
      currentWindowId === undefined
        ? { active: true, currentWindow: true }
        : { active: true, windowId: currentWindowId },
    );
    if (!tab?.id) {
      showStatus("No active tab found.", true);
      return;
    }

    if (activeSnipTabId !== null && activeSnipTabId !== tab.id) {
      await cancelActiveSnip();
    }

    await chrome.scripting.executeScript({
      target: { tabId: tab.id },
      files: ["src/content.js"],
    });
    activeSnipTabId = tab.id;
  } catch {
    showStatus("Cannot select board on this page.", true);
  }
});

copyBtn.addEventListener("click", async () => {
  if (!currentBoard) return;
  try {
    await navigator.clipboard.writeText(currentBoard.fen);
    copyBtn.classList.add("copied");
    copyBtn.title = "Copied!";
    clearTimeout(copyTimer);
    copyTimer = setTimeout(resetCopyFeedback, 1200);
  } catch (err) {
    console.error("Failed to copy FEN:", err);
  }
});

openBtn.addEventListener("click", () => {
  if (!currentBoard) return;
  chrome.tabs.create(
    currentWindowId === undefined
      ? { url: currentBoard.url }
      : { url: currentBoard.url, windowId: currentWindowId },
  );
});

chrome.runtime.onMessage.addListener((message, sender) => {
  if (
    message?.type !== "CHESSVISION_SNIP_COMPLETE" ||
    (currentWindowId !== undefined && sender.tab?.windowId !== currentWindowId)
  ) {
    return;
  }

  activeSnipTabId = null;
  captureAndPredict(sender.tab.windowId, message.crop);
});

window.addEventListener("keydown", (e) => {
  if (e.key === "Escape" && activeSnipTabId !== null) {
    cancelActiveSnip();
  }
});
