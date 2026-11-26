// Clean Copy — shared settings and injection helpers.
// Loaded by the background, the popup, and (before content.js) in pages.
// Uses var + guarded assignments so a second injection into a page is harmless.

var CC_DEFAULTS = globalThis.CC_DEFAULTS || {
  theme: "",            // "", "dark", "sepia"
  fontFamily: "sans",   // "sans", "serif", "mono"
  sizeIdx: 1,           // index into small/medium/large/xlarge
  panelWidth: 420,      // px, desktop only
  frontmatter: true,    // add a YAML properties block to Markdown copies
  autoSites: {}         // { "example.com": { openPanel: false } }
};

// Files injected into a page, in order.
var CC_FILES = ["lib/Readability.js", "lib/turndown.js", "shared.js", "content.js"];

function ccStorageArea() {
  if (typeof chrome === "undefined" || !chrome.storage) return null;
  return chrome.storage.sync || chrome.storage.local || null;
}

function ccGetSettings() {
  return new Promise(resolve => {
    const area = ccStorageArea();
    if (!area) return resolve(Object.assign({}, CC_DEFAULTS));
    try {
      area.get(CC_DEFAULTS, items => {
        resolve(Object.assign({}, CC_DEFAULTS, items || {}));
      });
    } catch (e) {
      resolve(Object.assign({}, CC_DEFAULTS));
    }
  });
}

function ccSetSettings(patch) {
  return new Promise(resolve => {
    const area = ccStorageArea();
    if (!area) return resolve();
    try {
      area.set(patch, () => resolve());
    } catch (e) {
      resolve();
    }
  });
}

// Auto mode is keyed by hostname without a leading "www.".
function ccSiteKey(hostname) {
  return String(hostname || "").toLowerCase().replace(/^www\./, "");
}

// Host-permission patterns for one site (bare and www).
function ccSiteOrigins(key) {
  return [`*://${key}/*`, `*://www.${key}/*`];
}

// Make sure content.js is running in a tab: ping it, inject if it isn't.
// Needs activeTab (popup/shortcut) or a host permission for the site.
async function ccEnsureInjected(tabId) {
  try {
    const res = await chrome.tabs.sendMessage(tabId, { action: "ping" });
    if (res && res.ok) return;
  } catch (e) { /* not injected yet */ }
  await chrome.scripting.executeScript({ target: { tabId }, files: CC_FILES });
}

// Send a message to a tab's content script, injecting first if needed.
async function ccSendToTab(tabId, message) {
  await ccEnsureInjected(tabId);
  return chrome.tabs.sendMessage(tabId, message);
}

globalThis.CC_DEFAULTS = CC_DEFAULTS;
