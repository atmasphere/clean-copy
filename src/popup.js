// Clean Copy — popup script (Chrome + Safari/iOS)

const IS_MOBILE = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);
if (IS_MOBILE) document.body.classList.add("mobile");

const statusEl = document.getElementById("status");

function setStatus(msg, type) {
  statusEl.textContent = msg;
  statusEl.className = "status " + (type || "");
  if (type === "success") {
    setTimeout(() => window.close(), IS_MOBILE ? 1200 : 800);
  }
}

// iOS-safe clipboard helper
function copyToClipboard(text) {
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text).catch(() => execCommandCopy(text));
  }
  return execCommandCopy(text);
}

function execCommandCopy(text) {
  return new Promise((resolve, reject) => {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    textarea.style.cssText =
      "position:fixed;top:0;left:0;width:1px;height:1px;padding:0;border:none;outline:none;opacity:0.01;";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    textarea.setSelectionRange(0, text.length);
    try {
      document.execCommand("copy");
      resolve();
    } catch (err) {
      reject(err);
    } finally {
      textarea.remove();
    }
  });
}

async function activeTab() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  return tab || null;
}

async function copyArticle(format) {
  setStatus("Extracting...");
  try {
    const tab = await activeTab();
    if (!tab) return setStatus("No active tab", "error");

    const response = await ccSendToTab(tab.id, { action: "extract", format });
    if (!response || response.error) {
      return setStatus(response ? response.error : "No response from page", "error");
    }

    await copyToClipboard(response.content);
    const title = response.title || "";
    setStatus(`Copied! (${title.length > 30 ? title.slice(0, 30) + "..." : title})`, "success");
  } catch (err) {
    setStatus("Couldn't read this page. Try reloading it.", "error");
    console.error("Clean Copy error:", err);
  }
}

document.getElementById("read-clean").addEventListener("click", async () => {
  try {
    const tab = await activeTab();
    if (!tab) return setStatus("No active tab", "error");
    await ccSendToTab(tab.id, { action: "toggle-reader" });
    window.close();
  } catch (err) {
    setStatus("Couldn't open the reader here. Try reloading the page.", "error");
    console.error("Clean Copy error:", err);
  }
});

document.getElementById("copy-md").addEventListener("click", () => copyArticle("markdown"));
document.getElementById("copy-text").addEventListener("click", () => copyArticle("text"));
document.getElementById("copy-html").addEventListener("click", () => copyArticle("html"));

// ── Options ────────────────────────────────────────────────────

const fmBox = document.getElementById("opt-frontmatter");
const autoSection = document.getElementById("auto-section");
const autoBox = document.getElementById("opt-auto");
const autoOpenRow = document.getElementById("auto-open-row");
const autoOpenBox = document.getElementById("opt-auto-open");
const siteNameEl = document.getElementById("site-name");

let settings = null;
let tab = null;
let siteKey = null;

const autoSupported =
  !!(chrome.permissions && chrome.permissions.request &&
     chrome.scripting && chrome.scripting.registerContentScripts);

async function initOptions() {
  settings = await ccGetSettings();
  fmBox.checked = !!settings.frontmatter;

  tab = await activeTab();
  let url = null;
  try { url = tab && tab.url ? new URL(tab.url) : null; } catch (e) { url = null; }
  if (!autoSupported || !url || !/^https?:$/.test(url.protocol)) return;

  siteKey = ccSiteKey(url.hostname);
  siteNameEl.textContent = siteKey;
  autoSection.classList.remove("hidden");

  const cfg = (settings.autoSites || {})[siteKey];
  autoBox.checked = !!cfg;
  autoOpenBox.checked = !!(cfg && cfg.openPanel);
  autoOpenRow.classList.toggle("hidden", !cfg);
}

fmBox.addEventListener("change", () => {
  ccSetSettings({ frontmatter: fmBox.checked });
});

autoBox.addEventListener("change", () => {
  if (!siteKey) return;
  const origins = ccSiteOrigins(siteKey);

  if (autoBox.checked) {
    // permissions.request must run straight from the click.
    chrome.permissions.request({ origins }, async (granted) => {
      if (!granted) {
        autoBox.checked = false;
        return setStatus("Auto mode needs access to this site.", "error");
      }
      const sites = Object.assign({}, settings.autoSites);
      sites[siteKey] = { openPanel: false };
      settings.autoSites = sites;
      await ccSetSettings({ autoSites: sites });
      try { await chrome.runtime.sendMessage({ action: "sync-auto" }); } catch (e) { /* background asleep */ }
      autoOpenBox.checked = false;
      autoOpenRow.classList.remove("hidden");
      try { await ccSendToTab(tab.id, { action: "auto-start" }); } catch (e) { /* page can't be scripted */ }
      setStatus(`Auto mode on for ${siteKey}`);
    });
  } else {
    (async () => {
      const sites = Object.assign({}, settings.autoSites);
      delete sites[siteKey];
      settings.autoSites = sites;
      await ccSetSettings({ autoSites: sites });
      try { await chrome.permissions.remove({ origins }); } catch (e) { /* already gone */ }
      try { await chrome.runtime.sendMessage({ action: "sync-auto" }); } catch (e) { /* background asleep */ }
      autoOpenRow.classList.add("hidden");
      setStatus(`Auto mode off for ${siteKey}`);
    })();
  }
});

autoOpenBox.addEventListener("change", async () => {
  if (!siteKey || !settings.autoSites[siteKey]) return;
  const sites = Object.assign({}, settings.autoSites);
  sites[siteKey] = Object.assign({}, sites[siteKey], { openPanel: autoOpenBox.checked });
  settings.autoSites = sites;
  await ccSetSettings({ autoSites: sites });
});

initOptions();
