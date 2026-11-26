// Clean Copy — background (Chrome service worker / Safari background script)
// Handles keyboard shortcuts, archive.today fetches, and auto mode.

// Chrome loads this as a service worker and needs shared.js imported;
// Safari lists shared.js before this file in the manifest.
if (typeof CC_DEFAULTS === "undefined" && typeof importScripts === "function") {
  importScripts("shared.js");
}

// ── Archive fetch ──────────────────────────────────────────────
// Content scripts can't do cross-origin fetches, so we proxy here.
// archive.today uses several mirror domains; try them in order.

const ARCHIVE_MIRRORS = [
  "https://archive.today",
  "https://archive.ph",
  "https://archive.is"
];

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "fetch-archive") {
    fetchArchive(request.url).then(sendResponse);
    return true; // keep channel open for async
  }

  // Auto mode: show a badge on the tab when Markdown is ready.
  const tabId = sender.tab && sender.tab.id;
  if (request.action === "auto-ready" && tabId != null) {
    setBadge(tabId, "MD");
    return;
  }
  if (request.action === "auto-clear" && tabId != null) {
    setBadge(tabId, "");
    return;
  }

  if (request.action === "sync-auto") {
    syncAutoScripts().then(() => sendResponse({ ok: true }));
    return true;
  }
});

async function fetchArchive(originalUrl) {
  for (const mirror of ARCHIVE_MIRRORS) {
    const archiveUrl = `${mirror}/newest/${originalUrl}`;
    try {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 8000);

      const resp = await fetch(archiveUrl, {
        redirect: "follow",
        signal: controller.signal
      });
      clearTimeout(timeout);

      if (!resp.ok) continue;

      const html = await resp.text();

      // Check for CAPTCHA or block page
      if (html.includes("Refresh the page") && html.includes("challenge")) {
        continue;
      }

      // archive.today wraps the original page — check we got real content
      if (html.length < 1000) continue;

      return { ok: true, html, finalUrl: resp.url };
    } catch (err) {
      // Timeout or network error — try next mirror
      continue;
    }
  }

  return { ok: false, error: "No archived version found. The page may not have been saved to archive.today yet." };
}

// ── Badge ──────────────────────────────────────────────────────

function setBadge(tabId, text) {
  if (!chrome.action || !chrome.action.setBadgeText) return;
  try {
    chrome.action.setBadgeText({ tabId, text });
    if (text && chrome.action.setBadgeBackgroundColor) {
      chrome.action.setBadgeBackgroundColor({ tabId, color: "#0f3460" });
    }
  } catch (e) { /* tab gone */ }
}

// ── Auto mode content scripts ──────────────────────────────────
// Auto mode runs only on sites the user turned on in the popup, and only
// where they granted the site permission. Registered scripts load
// content.js on those sites; content.js does the rest.

const AUTO_SCRIPT_ID = "clean-copy-auto";

async function syncAutoScripts() {
  if (!chrome.scripting || !chrome.scripting.registerContentScripts) return;

  const settings = await ccGetSettings();
  const matches = [];
  for (const key of Object.keys(settings.autoSites || {})) {
    for (const origin of ccSiteOrigins(key)) {
      let granted = false;
      try {
        granted = await chrome.permissions.contains({ origins: [origin] });
      } catch (e) { granted = false; }
      if (granted) matches.push(origin);
    }
  }

  try {
    await chrome.scripting.unregisterContentScripts({ ids: [AUTO_SCRIPT_ID] });
  } catch (e) { /* wasn't registered */ }

  if (!matches.length) return;

  await chrome.scripting.registerContentScripts([{
    id: AUTO_SCRIPT_ID,
    matches,
    js: CC_FILES,
    runAt: "document_idle"
  }]);
}

chrome.runtime.onInstalled.addListener(() => { syncAutoScripts(); });
if (chrome.runtime.onStartup) chrome.runtime.onStartup.addListener(() => { syncAutoScripts(); });
if (chrome.permissions && chrome.permissions.onRemoved) {
  chrome.permissions.onRemoved.addListener(() => { syncAutoScripts(); });
}
if (chrome.storage && chrome.storage.onChanged) {
  chrome.storage.onChanged.addListener((changes) => {
    if (changes.autoSites) syncAutoScripts();
  });
}

// ── Keyboard shortcuts (desktop only) ─────────────────────────
// chrome.commands is unavailable on iOS Safari — guard against it.

if (chrome.commands && chrome.commands.onCommand) {
  chrome.commands.onCommand.addListener(async (command) => {
    const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
    if (!tab) return;
    try {
      if (command === "toggle-reader") {
        await ccSendToTab(tab.id, { action: "toggle-reader" });
      } else if (command === "copy-markdown") {
        await ccSendToTab(tab.id, { action: "copy", format: "markdown" });
      }
    } catch (err) {
      console.error(`Clean Copy ${command} failed:`, err);
    }
  });
}
