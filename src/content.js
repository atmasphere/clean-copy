// Clean Copy — content script (Chrome + Safari/iOS)
// Extracts article content using Readability.js, converts to Markdown via Turndown
// Also provides an in-page reading panel and per-site auto mode.
//
// Injected on demand (popup, shortcut), on archive.today pages, and on sites
// the user has turned auto mode on for. The guard below keeps a second
// injection into the same page from running everything twice.

(() => {
if (globalThis.__cleanCopyLoaded) return;
globalThis.__cleanCopyLoaded = true;

// ── Safe HTML helpers ──────────────────────────────────────────
// Page and archive HTML is untrusted. Parse it in an inert document (no
// scripts, no event handlers, no image loads) and only ever write text or
// sanitized HTML into the page.

function parseInert(html) {
  return new DOMParser().parseFromString("<!doctype html><body>" + (html || ""), "text/html");
}

function escapeHTML(str) {
  return String(str == null ? "" : str)
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;")
    .replace(/'/g, "&#39;");
}

// Only http(s) and mailto links survive; javascript:, data:, etc. are dropped.
function safeHref(href) {
  if (!href) return null;
  try {
    const u = new URL(href, window.location.href);
    return /^(https?:|mailto:)$/.test(u.protocol) ? u.href : null;
  } catch (e) {
    return null;
  }
}

// Images: http(s) or inline raster data only.
function safeSrc(src) {
  if (!src) return null;
  if (/^data:image\/(png|jpe?g|gif|webp|avif);/i.test(src)) return src;
  try {
    const u = new URL(src, window.location.href);
    return /^https?:$/.test(u.protocol) ? u.href : null;
  } catch (e) {
    return null;
  }
}

function hostnameOf(url) {
  try { return new URL(url).hostname; } catch (e) { return ""; }
}

// Published date: Readability's value, else common meta tags.
function findPublished(doc, readabilityValue) {
  if (readabilityValue) return readabilityValue;
  const sel = [
    'meta[property="article:published_time"]',
    'meta[name="article:published_time"]',
    'meta[itemprop="datePublished"]',
    'meta[name="date"]',
    'meta[name="dc.date"]',
    'meta[name="DC.date.issued"]'
  ];
  for (const q of sel) {
    const el = doc.querySelector(q);
    if (el && el.getAttribute("content")) return el.getAttribute("content");
  }
  const t = doc.querySelector("time[datetime]");
  return t ? t.getAttribute("datetime") : null;
}

// ── Settings ───────────────────────────────────────────────────
// Defaults and storage helpers live in shared.js, injected before this file.

let settings = Object.assign({}, CC_DEFAULTS);
const settingsReady = ccGetSettings().then(s => { settings = s; return s; });

// ── Clipboard helper (iOS Safari compatible) ─────────────────
// navigator.clipboard.writeText fails in content scripts on iOS Safari.
// Fall back to execCommand('copy') with a temporary textarea.

function copyToClipboard(text) {
  // Try the modern API first (works on desktop Safari and Chrome)
  if (navigator.clipboard && navigator.clipboard.writeText) {
    return navigator.clipboard.writeText(text).catch(() => execCommandCopy(text));
  }
  return execCommandCopy(text);
}

function execCommandCopy(text) {
  return new Promise((resolve, reject) => {
    const textarea = document.createElement("textarea");
    textarea.value = text;
    // Must be visible and in viewport for iOS
    textarea.style.cssText =
      "position:fixed;top:0;left:0;width:1px;height:1px;padding:0;border:none;outline:none;opacity:0.01;";
    document.body.appendChild(textarea);
    textarea.focus();
    textarea.select();
    // iOS needs setSelectionRange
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

// ── Extraction ─────────────────────────────────────────────────

function extractArticle() {
  const clone = document.cloneNode(true);

  // If on archive.today, strip their toolbar/header first
  if (isArchivePage()) {
    clone.querySelectorAll("#HEADER, .HEADER, #wm-ipp-base, #wm-ipp, #donato, #__top, [id*='archive']").forEach(el => el.remove());
  }

  // Pre-clean the DOM while class/ID names are still intact
  preCleanDOM(clone);

  const reader = new Readability(clone);
  const article = reader.parse();
  if (!article) return null;

  return {
    title: article.title,
    byline: article.byline,
    siteName: article.siteName,
    html: postCleanHTML(article.content),
    excerpt: article.excerpt,
    published: findPublished(document, article.publishedTime),
    url: window.location.href
  };
}

// Strip ads, sponsored content, and non-article elements from the DOM
// BEFORE Readability processes it (class/ID names still exist here)
function preCleanDOM(doc) {
  // Hard-remove: ad delivery infrastructure. These never contain article text.
  const hardAdPattern = /ad[-_]?(slot|unit|banner|box|break|place|block|hold|region|zone|leader|native|inline|interstitial|label)|dfp[-_]|gpt[-_]?ad|google[-_]?ad|taboola|outbrain|native[-_]?ad|content[-_]?marketing/i;

  // Soft-remove: patterns that MIGHT wrap article content for logged-in users
  // (paywall containers, subscription wrappers, newsletter modules).
  // Only remove these if they contain very little text (< 200 chars).
  const softPattern = /sponsor|promo(tion)?[-_]?|newsletter|related[-_]?(article|post|storie|content|reading)|recircul|trending|recommend|paid[-_]?(content|post|partner)|commercial|marketing[-_]?module|cta[-_]?(module|bar|banner)|signup[-_]?(module|bar|form)|subscription|paywall|metering|reg[-_]?wall|piano[-_]|braze|sailthru|resources[-_]?(module|section|widget|sidebar)/i;

  const TEXT_THRESHOLD = 200;

  doc.querySelectorAll("*").forEach(el => {
    const cls = typeof el.className === "string" ? el.className : "";
    const id = el.id || "";
    const classAndId = cls + " " + id;

    if (hardAdPattern.test(classAndId)) {
      el.remove();
      return;
    }

    if (softPattern.test(classAndId)) {
      const textLen = (el.textContent || "").replace(/\s+/g, " ").trim().length;
      if (textLen < TEXT_THRESHOLD) {
        el.remove();
      }
    }
  });

  // Remove known non-content elements
  doc.querySelectorAll(
    "iframe, object, embed, form, input, button, select, textarea, " +
    "nav, [role='complementary'], [role='banner'], [role='navigation'], " +
    "[aria-label*='advertisement' i], [aria-label*='sponsor' i], " +
    "[data-ad], [data-testid*='ad' i], [data-testid*='sponsor' i], " +
    "script, style, noscript, svg, [hidden]"
  ).forEach(el => el.remove());

  // Remove <aside> elements only if they're small (pull quotes are fine,
  // but some sites use <aside> for large sidebar content)
  doc.querySelectorAll("aside").forEach(el => {
    const textLen = (el.textContent || "").replace(/\s+/g, " ").trim().length;
    if (textLen < TEXT_THRESHOLD) el.remove();
  });

  // Remove elements whose text is just ad labels
  doc.querySelectorAll("div, section, span, p, a").forEach(el => {
    const text = (el.textContent || "").replace(/\u00A0/g, " ").trim();
    if (/^(sponsors?e?d?|adverti[sz]e?ment|content provided by\s*.+|promoted|resources)$/i.test(text)) {
      el.remove();
    }
  });

  // Remove images from ad networks or tracking pixels
  doc.querySelectorAll("img").forEach(img => {
    const src = (img.getAttribute("src") || "").toLowerCase();
    const w = parseInt(img.getAttribute("width")) || 0;
    const h = parseInt(img.getAttribute("height")) || 0;
    // Only treat an image as a tracking pixel when it says it's tiny;
    // most article images have no width/height attributes at all.
    const tiny = (img.hasAttribute("width") && w <= 2) || (img.hasAttribute("height") && h <= 2);
    if (tiny ||
        /doubleclick|googlesyndication|googleadservices|adnxs|criteo|taboola|outbrain|amazon-adsystem|moatads|serving-sys|adroll|pubmatic|rubiconproject|openx|quantserve|scorecardresearch|2mdn\.net|zqtk\.net|adsrvr\.org|adform\.net/.test(src)) {
      img.remove();
    }
  });
}

// Clean Readability's HTML output (class names are already gone here)
function postCleanHTML(html) {
  const doc = parseInert(html);
  const container = doc.body;

  function visibleText(el) {
    return (el.textContent || "").replace(/\u00A0/g, " ").trim();
  }

  // 1. Only keep allowed elements. Everything else: unwrap inline, remove block.
  const INLINE_ALLOWED = new Set([
    "A", "STRONG", "B", "EM", "I", "CODE", "SPAN",
    "SUP", "SUB", "MARK", "ABBR", "TIME", "CITE", "DFN",
    "DEL", "INS", "SMALL", "S", "U", "KBD", "VAR", "SAMP"
  ]);
  const BLOCK_ALLOWED = new Set([
    "P", "H1", "H2", "H3", "H4", "H5", "H6",
    "BLOCKQUOTE", "UL", "OL", "LI", "PRE",
    "TABLE", "THEAD", "TBODY", "TFOOT", "TR", "TD", "TH", "CAPTION",
    "FIGURE", "FIGCAPTION", "HR", "BR", "IMG",
    "DL", "DT", "DD", "DETAILS", "SUMMARY"
  ]);

  // Process bottom-up so child removals propagate
  const all = [...container.querySelectorAll("*")].reverse();
  for (const el of all) {
    if (!el.parentElement) continue;
    const tag = el.tagName;

    if (INLINE_ALLOWED.has(tag) || BLOCK_ALLOWED.has(tag)) {
      // Allowed — strip all attributes except href (a) and src/alt (img)
      const href = el.tagName === "A" ? safeHref(el.getAttribute("href")) : null;
      const src = el.tagName === "IMG" ? safeSrc(el.getAttribute("src")) : null;
      const alt = el.tagName === "IMG" ? el.getAttribute("alt") : null;
      while (el.attributes.length > 0) el.removeAttribute(el.attributes[0].name);
      if (href) el.setAttribute("href", href);
      if (src) el.setAttribute("src", src);
      if (alt) el.setAttribute("alt", alt);
      continue;
    }

    // Not allowed — unwrap (replace with children) for divs/sections/articles,
    // remove entirely for anything else unrecognized
    if (["DIV", "SECTION", "ARTICLE", "MAIN", "HGROUP", "ADDRESS", "CENTER"].includes(tag)) {
      el.replaceWith(...el.childNodes);
    } else {
      el.remove();
    }
  }

  // 2. Remove empty block elements (recursive pass)
  let changed = true;
  while (changed) {
    changed = false;
    container.querySelectorAll("p, h1, h2, h3, h4, h5, h6, blockquote, li, figure, figcaption, td, th, tr, table, ul, ol, dl, dt, dd").forEach(el => {
      if (!el.parentElement) return;
      const text = visibleText(el);
      const hasMedia = el.querySelector("img, video, canvas, audio, picture");
      if (!text && !hasMedia) {
        el.remove();
        changed = true;
      }
    });
  }

  // 3. Remove images that are likely non-article (ad banners with no alt,
  //    or very wide/short aspect ratio outside figures)
  container.querySelectorAll("img").forEach(img => {
    const src = (img.getAttribute("src") || "").toLowerCase();
    // No src
    if (!src || src === "about:blank" || src.startsWith("data:image/gif")) {
      img.remove();
      return;
    }
    // Ad network URLs (in case any survived)
    if (/doubleclick|googlesyndication|adnxs|criteo|taboola|outbrain/.test(src)) {
      img.remove();
    }
  });

  // 4. Merge broken paragraphs (ad insertion splits sentences)
  function mergeBrokenParagraphs(parent) {
    const children = [...parent.childNodes].filter(
      n => n.nodeType === 1 || (n.nodeType === 3 && n.textContent.trim())
    );

    for (let i = 0; i < children.length - 1; i++) {
      const curr = children[i];
      const next = children[i + 1];
      if (curr.nodeType !== 1 || next.nodeType !== 1) continue;
      if (!curr.parentElement || !next.parentElement) continue;

      const currText = visibleText(curr);
      const nextText = visibleText(next);
      if (!currText || !nextText) continue;

      // Current ends mid-sentence, next starts lowercase
      if (!/[.!?:;"\u201D)\]]$/.test(currText) && /^[a-z]/.test(nextText)) {
        curr.append(doc.createTextNode(" "));
        while (next.firstChild) curr.appendChild(next.firstChild);
        next.remove();
        i--; // re-check at same index
      }
    }
  }
  mergeBrokenParagraphs(container);

  // 5. Clean excessive br/whitespace
  container.innerHTML = container.innerHTML
    .replace(/(<br\s*\/?\s*>\s*){3,}/gi, "<br><br>")
    .replace(/\n{3,}/g, "\n\n");

  return container.innerHTML;
}

// ── Paywall detection ──────────────────────────────────────────

function looksPaywalled(article) {
  // Heuristic 1: very short extracted body (< 500 chars of visible text)
  const temp = parseInert(article.html).body;
  const textLen = (temp.textContent || "").replace(/\s+/g, " ").trim().length;
  if (textLen < 500) return true;

  // Heuristic 2: page DOM has paywall indicators
  const body = document.body;
  if (!body) return false;
  const haystack = body.innerHTML.toLowerCase();
  const indicators = [
    "paywall", "subscriber-only", "premium-content", "subscription-required",
    "piano-offer", "gate-content", "metered-content", "registration-wall",
    "subscribe to read", "subscribe to continue", "sign in to read",
    "this article is for subscribers", "free articles remaining",
    "create a free account", "already a subscriber"
  ];
  return indicators.some(term => haystack.includes(term));
}

// Parse archived HTML (from archive.today) through Readability
function extractFromArchiveHTML(html) {
  const parser = new DOMParser();
  const doc = parser.parseFromString(html, "text/html");

  // archive.today sometimes wraps content in an iframe or special div
  // Remove archive.today's own toolbar/header
  doc.querySelectorAll("#HEADER, .HEADER, #wm-ipp-base, #wm-ipp, #donato, #archiveorg").forEach(el => el.remove());

  preCleanDOM(doc);

  const reader = new Readability(doc);
  const article = reader.parse();
  if (!article) return null;

  return {
    title: article.title,
    byline: article.byline,
    siteName: article.siteName,
    html: postCleanHTML(article.content),
    excerpt: article.excerpt,
    published: findPublished(doc, article.publishedTime),
    url: window.location.href
  };
}

// ── Format converters ──────────────────────────────────────────

// YAML double-quoted scalars use JSON string escaping, so JSON.stringify is safe here.
function yamlString(v) {
  return JSON.stringify(String(v).replace(/\s+/g, " ").trim());
}

function isoDate(value) {
  if (!value) return null;
  const d = new Date(value);
  if (isNaN(d.getTime())) return null;
  return d.toISOString().slice(0, 10);
}

function localDate(d) {
  const pad = n => String(n).padStart(2, "0");
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
}

// Obsidian Web Clipper-style properties block.
function buildFrontmatter(article) {
  const lines = ["---"];
  lines.push(`title: ${yamlString(article.title || "Untitled")}`);
  lines.push(`source: ${yamlString(article.url)}`);
  if (article.byline) lines.push(`author: ${yamlString(article.byline)}`);
  const published = isoDate(article.published);
  if (published) lines.push(`published: ${published}`);
  else if (article.published) lines.push(`published: ${yamlString(article.published)}`);
  const site = article.siteName || hostnameOf(article.url);
  if (site) lines.push(`site: ${yamlString(site)}`);
  lines.push(`captured: ${localDate(new Date())}`);
  if (article.excerpt) lines.push(`description: ${yamlString(article.excerpt)}`);
  lines.push("tags:", "  - clippings");
  lines.push("---");
  return lines.join("\n");
}

function articleToMarkdown(article, opts) {
  const withFrontmatter = opts && "frontmatter" in opts ? opts.frontmatter : settings.frontmatter;
  const turndown = new TurndownService({
    headingStyle: "atx",
    codeBlockStyle: "fenced",
    bulletListMarker: "-"
  });
  turndown.addRule("removeEmptyLinks", {
    filter: (node) => node.nodeName === "A" && !node.textContent.trim(),
    replacement: () => ""
  });

  const body = turndown.turndown(article.html);
  const parts = [];
  if (withFrontmatter) parts.push(buildFrontmatter(article), "");
  parts.push(`# ${article.title}`);
  if (!withFrontmatter) {
    if (article.byline) parts.push(`*${article.byline}*`);
    const source = article.siteName || hostnameOf(article.url);
    if (source) parts.push(`Source: [${source}](${article.url})`);
  }
  parts.push("", body);
  return parts.join("\n");
}

function articleToPlainText(article) {
  const temp = parseInert(article.html).body;
  temp.querySelectorAll("img, script, style, figure, figcaption").forEach(el => el.remove());
  const text = temp.textContent || temp.innerText || "";
  const cleaned = text.replace(/[ \t]+/g, " ").replace(/\n{3,}/g, "\n\n").trim();
  const parts = [article.title];
  if (article.byline) parts.push(article.byline);
  parts.push(article.url, "", cleaned);
  return parts.join("\n");
}

// ── Reading Panel ──────────────────────────────────────────────

const PANEL_ID = "clean-copy-reader-panel";
const PANEL_DEFAULT_WIDTH = 420;
const PANEL_MIN_WIDTH = 280;
const PANEL_MAX_WIDTH = 900;

// Detect iOS/mobile for touch-friendly behavior
const IS_MOBILE = /iPhone|iPad|iPod|Android/i.test(navigator.userAgent);

function getOrCreatePanel() {
  let panel = document.getElementById(PANEL_ID);
  if (panel) return panel;

  panel = document.createElement("div");
  panel.id = PANEL_ID;

  const shadow = panel.attachShadow({ mode: "open" });
  shadow.innerHTML = `
    <style>
      :host {
        all: initial;
        position: fixed;
        top: 0;
        right: 0;
        width: ${IS_MOBILE ? "100vw" : PANEL_DEFAULT_WIDTH + "px"};
        height: 100vh;
        height: 100dvh;
        z-index: 2147483647;
        font-family: system-ui, -apple-system, "Segoe UI", Helvetica, sans-serif;
        transition: transform .25s ease;
      }
      :host(.hidden) { transform: translateX(100%); }
      :host(.resizing) { transition: none; }

      * { box-sizing: border-box; margin: 0; padding: 0; }

      .panel {
        width: 100%;
        height: 100%;
        display: flex;
        flex-direction: column;
        background: var(--bg);
        color: var(--text);
        border-left: 1px solid var(--border);
        box-shadow: -4px 0 20px rgba(0,0,0,.15);
      }

      /* Themes */
      .panel {
        --bg: #fafaf7; --text: #1a1a1a; --text2: #666;
        --border: #e0e0e0; --link: #1a5276;
        --code-bg: #f4f4f4; --qborder: #ccc; --qbg: #f9f9f6;
      }
      .panel.dark {
        --bg: #1a1a2e; --text: #e0e0e0; --text2: #999;
        --border: #333; --link: #6fb3d2;
        --code-bg: #16213e; --qborder: #444; --qbg: #16213e;
      }
      .panel.sepia {
        --bg: #f4ecd8; --text: #3b2e1a; --text2: #7a6a52;
        --border: #d4c9a8; --link: #5b3a1a;
        --code-bg: #efe5cc; --qborder: #c4b48a; --qbg: #f0e6cc;
      }

      /* Toolbar */
      .toolbar {
        display: flex;
        align-items: center;
        gap: ${IS_MOBILE ? "8px" : "6px"};
        padding: ${IS_MOBILE ? "10px 14px" : "8px 12px"};
        border-bottom: 1px solid var(--border);
        font-family: system-ui, -apple-system, sans-serif;
        font-size: ${IS_MOBILE ? "14px" : "12px"};
        flex-shrink: 0;
        background: var(--bg);
        padding-top: max(${IS_MOBILE ? "10px" : "8px"}, env(safe-area-inset-top));
        flex-wrap: ${IS_MOBILE ? "wrap" : "nowrap"};
      }
      .toolbar button, .toolbar select {
        background: none;
        border: 1px solid var(--border);
        border-radius: ${IS_MOBILE ? "8px" : "4px"};
        color: var(--text);
        padding: ${IS_MOBILE ? "8px 12px" : "3px 8px"};
        font-size: ${IS_MOBILE ? "14px" : "11px"};
        cursor: pointer;
        font-family: system-ui, sans-serif;
        line-height: 1.4;
        min-height: ${IS_MOBILE ? "40px" : "auto"};
        -webkit-tap-highlight-color: transparent;
        -webkit-appearance: none;
        touch-action: manipulation;
      }
      .toolbar button:active { opacity: 0.6; }
      .toolbar button:hover { opacity: 0.7; }
      .toolbar .spacer { flex: 1; }
      .theme-btn {
        min-width: ${IS_MOBILE ? "40px" : "28px"};
        text-align: center;
        font-size: ${IS_MOBILE ? "18px" : "14px"} !important;
      }
      .close-btn {
        border: none !important;
        font-size: ${IS_MOBILE ? "22px" : "16px"} !important;
        padding: ${IS_MOBILE ? "4px 10px" : "2px 6px"} !important;
        line-height: 1 !important;
        min-width: ${IS_MOBILE ? "40px" : "auto"};
      }

      /* Content */
      .content {
        flex: 1;
        overflow-y: auto;
        padding: 24px 20px 60px;
        padding-bottom: max(60px, env(safe-area-inset-bottom));
        -webkit-user-select: text;
        user-select: text;
        -webkit-overflow-scrolling: touch;
      }
      .content h1.title {
        font-size: 1.5em;
        line-height: 1.25;
        margin-bottom: 8px;
      }
      .meta {
        color: var(--text2);
        font-size: 0.85em;
        margin-bottom: 20px;
        padding-bottom: 16px;
        border-bottom: 1px solid var(--border);
        font-family: system-ui, sans-serif;
      }
      .meta a { color: var(--link); text-decoration: none; }

      /* Article body */
      .body { font-family: system-ui, -apple-system, "Segoe UI", Helvetica, sans-serif; }
      .body p { margin-bottom: 1.1em; line-height: 1.7; }
      .body h2 { font-size: 1.3em; margin: 1.4em 0 0.5em; }
      .body h3 { font-size: 1.15em; margin: 1.2em 0 0.4em; }
      .body a { color: var(--link); text-decoration: underline; text-underline-offset: 2px; }
      .body img { max-width: 100%; height: auto; border-radius: 4px; margin: 0.8em 0; }
      .body blockquote {
        border-left: 3px solid var(--qborder);
        background: var(--qbg);
        padding: 10px 16px;
        margin: 1em 0;
        font-style: italic;
      }
      .body pre { background: var(--code-bg); padding: 12px; border-radius: 6px; overflow-x: auto; margin: 1em 0; font-size: 0.85em; }
      .body code { background: var(--code-bg); padding: 1px 4px; border-radius: 3px; font-size: 0.9em; }
      .body pre code { background: none; padding: 0; }
      .body ul, .body ol { margin: 0.8em 0; padding-left: 1.4em; }
      .body li { margin-bottom: 0.3em; }
      .body figure { margin: 1.2em 0; }
      .body figcaption { color: var(--text2); font-size: 0.8em; margin-top: 4px; text-align: center; }

      /* Safety net: force-reset any stray divs/spans/sections that survive cleanup */
      .body div, .body section, .body aside, .body span, .body article {
        display: contents;
      }

      /* Font sizes */
      .content.size-small .body { font-size: 0.88em; }
      .content.size-medium .body { font-size: 1em; }
      .content.size-large .body { font-size: 1.12em; }
      .content.size-xlarge .body { font-size: 1.25em; }

      /* Font family overrides */
      .content.font-serif, .content.font-serif .body { font-family: Georgia, "Times New Roman", serif; }
      .content.font-mono, .content.font-mono .body { font-family: "SF Mono", "Fira Code", Consolas, monospace; }

      .loading { color: var(--text2); padding: 40px; text-align: center; font-family: system-ui, sans-serif; }
      .error { color: #ef5350; }

      /* Toast */
      .toast {
        position: absolute;
        bottom: 20px;
        bottom: max(20px, env(safe-area-inset-bottom));
        left: 50%;
        transform: translateX(-50%);
        background: var(--text);
        color: var(--bg);
        padding: 8px 16px;
        border-radius: 6px;
        font-size: 12px;
        font-family: system-ui, sans-serif;
        opacity: 0;
        transition: opacity .2s;
        pointer-events: none;
      }
      .toast.show { opacity: 1; }

      /* Archive fallback prompt */
      .archive-prompt {
        margin: 20px 0;
        padding: 16px;
        border: 1px dashed var(--border);
        border-radius: 8px;
        text-align: center;
        font-family: system-ui, sans-serif;
        font-size: 0.85em;
        color: var(--text2);
        line-height: 1.5;
      }
      .archive-prompt p { margin-bottom: 10px; }
      .archive-btn {
        display: inline-block;
        padding: ${IS_MOBILE ? "12px 20px" : "8px 16px"};
        background: var(--link);
        color: var(--bg);
        border: none;
        border-radius: ${IS_MOBILE ? "10px" : "6px"};
        font-size: ${IS_MOBILE ? "15px" : "13px"};
        font-family: system-ui, sans-serif;
        cursor: pointer;
        -webkit-tap-highlight-color: transparent;
        touch-action: manipulation;
      }
      .archive-btn:active { opacity: 0.7; }
      .archive-btn:hover { opacity: 0.85; }
      .archive-btn:disabled { opacity: 0.5; cursor: default; }
      .archive-note {
        margin-top: 8px;
        font-size: 0.8em;
        color: var(--text2);
        opacity: 0.7;
      }

      /* Resize handle — hidden on mobile (panel is full width) */
      .resize-handle {
        position: absolute;
        top: 0;
        left: 0;
        width: 6px;
        height: 100%;
        cursor: col-resize;
        z-index: 10;
        background: transparent;
        transition: background .15s;
        display: ${IS_MOBILE ? "none" : "block"};
      }
      .resize-handle:hover, .resize-handle.active {
        background: var(--link);
        opacity: 0.4;
      }
    </style>

    <div class="resize-handle"></div>
    <div class="panel">
      <div class="toolbar">
        <button class="theme-btn" title="Light theme">\u263C</button>
        <button class="size-down" title="Smaller text">A-</button>
        <button class="size-up" title="Larger text">A+</button>
        <select class="font-select" title="Font">
          <option value="sans" selected>Sans</option>
          <option value="serif">Serif</option>
          <option value="mono">Mono</option>
        </select>
        <button class="copy-md" title="Copy as Markdown">Copy MD</button>
        <button class="copy-text" title="Copy as plain text">Copy Text</button>
        <span class="spacer"></span>
        <button class="close-btn" title="Close">&times;</button>
      </div>
      <div class="content size-medium">
        <div class="loading">Extracting article...</div>
      </div>
      <div class="toast"></div>
    </div>
  `;

  document.documentElement.appendChild(panel);

  // Wire up toolbar
  const root = shadow;
  const panelEl = root.querySelector(".panel");
  const contentEl = root.querySelector(".content");
  const toastEl = root.querySelector(".toast");

  // Theme toggle: light → dark → sepia, shown as moon phases
  const themes = ["", "dark", "sepia"];
  const themeIcons = ["\u263C", "\u263D", "\u263E"]; // ☼ ☽ ☾
  const themeTitles = ["Light theme", "Dark theme", "Sepia theme"];
  let themeIdx = Math.max(0, themes.indexOf(settings.theme || ""));
  const themeBtn = root.querySelector(".theme-btn");
  function applyTheme() {
    panelEl.className = "panel " + themes[themeIdx];
    themeBtn.textContent = themeIcons[themeIdx];
    themeBtn.title = themeTitles[themeIdx];
  }
  themeBtn.addEventListener("click", () => {
    themeIdx = (themeIdx + 1) % themes.length;
    applyTheme();
    ccSetSettings({ theme: themes[themeIdx] });
  });

  // Font size
  const sizes = ["size-small", "size-medium", "size-large", "size-xlarge"];
  let sizeIdx = Math.min(sizes.length - 1, Math.max(0, Number(settings.sizeIdx) || 0));
  function applySize() {
    contentEl.className = contentEl.className.replace(/size-\w+/g, "").trim() + " " + sizes[sizeIdx];
  }
  root.querySelector(".size-down").addEventListener("click", () => {
    if (sizeIdx > 0) { sizeIdx--; applySize(); ccSetSettings({ sizeIdx }); }
  });
  root.querySelector(".size-up").addEventListener("click", () => {
    if (sizeIdx < sizes.length - 1) { sizeIdx++; applySize(); ccSetSettings({ sizeIdx }); }
  });

  // Font family
  const fontSelect = root.querySelector(".font-select");
  function applyFont(value) {
    contentEl.className = contentEl.className.replace(/font-\w+/g, "").trim();
    if (value !== "sans") contentEl.classList.add("font-" + value);
  }
  fontSelect.addEventListener("change", (e) => {
    applyFont(e.target.value);
    ccSetSettings({ fontFamily: e.target.value });
  });

  // Restore saved look
  applyTheme();
  applySize();
  if (["sans", "serif", "mono"].includes(settings.fontFamily)) {
    fontSelect.value = settings.fontFamily;
    applyFont(settings.fontFamily);
  }
  if (!IS_MOBILE && settings.panelWidth) {
    const w = Math.min(PANEL_MAX_WIDTH, Math.max(PANEL_MIN_WIDTH, Number(settings.panelWidth)));
    panel.style.width = w + "px";
  }

  function showToast(msg) {
    toastEl.textContent = msg;
    toastEl.classList.add("show");
    setTimeout(() => toastEl.classList.remove("show"), 1500);
  }

  // Copy buttons — use iOS-safe clipboard helper
  root.querySelector(".copy-md").addEventListener("click", () => {
    const article = panel._articleData;
    if (!article) return;
    copyToClipboard(articleToMarkdown(article)).then(() => showToast("Copied as Markdown"));
  });

  root.querySelector(".copy-text").addEventListener("click", () => {
    const article = panel._articleData;
    if (!article) return;
    copyToClipboard(articleToPlainText(article)).then(() => showToast("Copied as plain text"));
  });

  root.querySelector(".close-btn").addEventListener("click", () => {
    panel.classList.add("hidden");
    document.documentElement.style.marginRight = "";
  });

  // Resize handle (desktop only — hidden on mobile via CSS)
  if (!IS_MOBILE) {
    const resizeHandle = root.querySelector(".resize-handle");
    let isResizing = false;

    resizeHandle.addEventListener("mousedown", (e) => {
      e.preventDefault();
      isResizing = true;
      panel.classList.add("resizing");
      resizeHandle.classList.add("active");

      const onMouseMove = (e) => {
        if (!isResizing) return;
        const newWidth = Math.min(PANEL_MAX_WIDTH, Math.max(PANEL_MIN_WIDTH, window.innerWidth - e.clientX));
        panel.style.width = newWidth + "px";
        document.documentElement.style.marginRight = newWidth + "px";
      };

      const onMouseUp = () => {
        isResizing = false;
        const w = parseInt(panel.style.width, 10);
        if (w) ccSetSettings({ panelWidth: w });
        panel.classList.remove("resizing");
        resizeHandle.classList.remove("active");
        document.removeEventListener("mousemove", onMouseMove);
        document.removeEventListener("mouseup", onMouseUp);
      };

      document.addEventListener("mousemove", onMouseMove);
      document.addEventListener("mouseup", onMouseUp);
    });
  }

  return panel;
}

function showReadingPanel() {
  const panel = getOrCreatePanel();
  const shadow = panel.shadowRoot;
  const contentEl = shadow.querySelector(".content");

  panel.classList.remove("hidden");
  if (!IS_MOBILE) {
    // Use current width if previously resized, otherwise default
    const currentWidth = panel.style.width || (PANEL_DEFAULT_WIDTH + "px");
    document.documentElement.style.marginRight = currentWidth;
  }

  const article = extractArticle();
  if (!article) {
    contentEl.innerHTML = '<div class="loading error">Could not extract article from this page.</div>';
    return;
  }

  panel._articleData = article;

  const metaParts = [];
  if (article.byline) metaParts.push(escapeHTML(article.byline));
  if (article.siteName) metaParts.push(escapeHTML(article.siteName));
  const pageHref = safeHref(article.url);
  if (pageHref) metaParts.push(`<a href="${escapeHTML(pageHref)}" target="_blank" rel="noopener">${escapeHTML(hostnameOf(pageHref))}</a>`);

  const isPaywalled = looksPaywalled(article);

  const existingClasses = contentEl.className;
  contentEl.innerHTML = `
    <h1 class="title">${escapeHTML(article.title)}</h1>
    <div class="meta">${metaParts.join(" \u00B7 ")}</div>
    ${isPaywalled ? `
      <div class="archive-prompt">
        <p>This article looks truncated — it may be behind a paywall.</p>
        <button class="archive-btn">Try archive.today</button>
        <div class="archive-note">Fetches a cached version if one exists</div>
      </div>
    ` : ""}
    <div class="body">${article.html}</div>
  `;
  contentEl.className = existingClasses;
  contentEl.scrollTop = 0;

  // Wire up archive button if present
  const archiveBtn = contentEl.querySelector(".archive-btn");
  if (archiveBtn) {
    archiveBtn.addEventListener("click", () => {
      archiveBtn.disabled = true;
      archiveBtn.textContent = "Fetching...";
      loadFromArchive(panel, contentEl, metaParts);
    });
  }
}

// Archive fetch — resilient to background script death on iOS.
// If sendMessage fails (background is dead), fall back to manual links.
// Only link to archive.today mirrors, never to an arbitrary URL from a response.
function archiveLink(url) {
  const href = safeHref(url);
  const host = hostnameOf(href || "");
  const ok = href && ARCHIVE_DOMAINS.some(d => host === d || host.endsWith("." + d));
  if (!ok) return "";
  return `<a href="${escapeHTML(href)}" target="_blank" rel="noopener" style="color:var(--link)">Open in archive.today</a>`;
}

async function loadFromArchive(panel, contentEl, metaParts) {
  const url = window.location.href;

  let result;
  try {
    result = await chrome.runtime.sendMessage({
      action: "fetch-archive",
      url: url
    });
  } catch (err) {
    // Background script is dead (common on iOS Safari).
    // Fall back to manual archive links.
    result = { ok: false, error: "background_dead" };
  }

  if (!result || !result.ok) {
    const prompt = contentEl.querySelector(".archive-prompt");
    if (prompt) {
      prompt.innerHTML = `
        <p>Couldn't fetch automatically — ${result && result.error === "background_dead" ? "the background process isn't running" : "archive.today may be blocking the request"}.</p>
        <div style="display:flex; gap:8px; justify-content:center; flex-wrap:wrap; margin-top:10px;">
          <a href="https://archive.today/newest/${encodeURIComponent(url)}" target="_blank" class="archive-btn" style="text-decoration:none; color:var(--bg);">Open in archive.today</a>
          <a href="https://archive.today/?url=${encodeURIComponent(url)}" target="_blank" class="archive-btn" style="text-decoration:none; color:var(--bg); opacity:0.7;">Save new copy</a>
        </div>
        <div class="archive-note">If a cached version exists, open it in your browser — Clean Copy will detect it there</div>
      `;
    }
    return;
  }

  // Parse the archived page through Readability
  const article = extractFromArchiveHTML(result.html);
  if (!article) {
    const prompt = contentEl.querySelector(".archive-prompt");
    if (prompt) {
      prompt.innerHTML = `<p>Found an archived version but couldn't extract the article.</p><div class="archive-note">${archiveLink(result.finalUrl)}</div>`;
    }
    return;
  }

  // Update panel with full article
  panel._articleData = article;

  const existingClasses = contentEl.className;
  contentEl.innerHTML = `
    <h1 class="title">${escapeHTML(article.title)}</h1>
    <div class="meta">${metaParts.join(" \u00B7 ")} · <span style="color:var(--link)">via archive.today</span></div>
    <div class="body">${article.html}</div>
  `;
  contentEl.className = existingClasses;
  contentEl.scrollTop = 0;
}

function toggleReadingPanel() {
  const panel = document.getElementById(PANEL_ID);
  if (panel && !panel.classList.contains("hidden")) {
    panel.classList.add("hidden");
    document.documentElement.style.marginRight = "";
  } else {
    showReadingPanel();
  }
}

// ── Archive.today auto-detect ──────────────────────────────────
// When the user lands on an archive.today page (after saving or browsing),
// show a slim banner offering to read the article clean.

const ARCHIVE_DOMAINS = ["archive.today", "archive.ph", "archive.is", "archive.li", "archive.vn", "archive.fo", "archive.md"];

function isArchivePage() {
  return ARCHIVE_DOMAINS.some(d => window.location.hostname === d || window.location.hostname.endsWith("." + d));
}

function showArchiveBanner() {
  const BANNER_ID = "clean-copy-archive-banner";
  if (document.getElementById(BANNER_ID)) return;

  const banner = document.createElement("div");
  banner.id = BANNER_ID;

  const shadow = banner.attachShadow({ mode: "open" });
  shadow.innerHTML = `
    <style>
      :host {
        all: initial;
        position: fixed;
        top: 0;
        left: 0;
        right: 0;
        z-index: 2147483647;
        font-family: system-ui, -apple-system, sans-serif;
      }
      .banner {
        display: flex;
        align-items: center;
        justify-content: center;
        gap: 12px;
        padding: 10px 16px;
        padding-top: max(10px, env(safe-area-inset-top));
        background: #1a1a2e;
        color: #e0e0e0;
        font-size: 13px;
        box-shadow: 0 2px 8px rgba(0,0,0,.3);
        animation: slideDown .25s ease;
      }
      @keyframes slideDown {
        from { transform: translateY(-100%); }
        to { transform: translateY(0); }
      }
      .banner button {
        padding: ${IS_MOBILE ? "10px 18px" : "5px 14px"};
        border: none;
        border-radius: ${IS_MOBILE ? "8px" : "5px"};
        font-size: ${IS_MOBILE ? "15px" : "12px"};
        font-family: system-ui, sans-serif;
        cursor: pointer;
        -webkit-tap-highlight-color: transparent;
        touch-action: manipulation;
        min-height: ${IS_MOBILE ? "40px" : "auto"};
      }
      .banner button:hover { opacity: 0.85; }
      .read-btn { background: #6fb3d2; color: #1a1a2e; font-weight: 600; }
      .dismiss-btn { background: transparent; color: #999; border: 1px solid #444 !important; }
    </style>
    <div class="banner">
      <span>Archived article detected</span>
      <button class="read-btn">Read Clean</button>
      <button class="dismiss-btn">Dismiss</button>
    </div>
  `;

  document.documentElement.appendChild(banner);

  shadow.querySelector(".read-btn").addEventListener("click", () => {
    banner.remove();
    showReadingPanel();
  });

  shadow.querySelector(".dismiss-btn").addEventListener("click", () => {
    banner.remove();
  });
}

// Auto-detect on archive.today pages.
if (isArchivePage()) {
  function archivePageHasContent() {
    const bodyText = document.body.textContent || "";
    const isArchiveUI =
      document.querySelector("form[action*='submit']") ||
      document.querySelector("#HEADER input[type='url']") ||
      document.querySelector("input[name='url']") ||
      /my url is alive and target_url/i.test(bodyText) ||
      /already archived|saving page|submitting|enter the URL/i.test(bodyText);

    if (isArchiveUI) return false;

    const path = window.location.pathname;
    if (/^\/(submit|newest|search|faq|about|login)/i.test(path) || path === "/") {
      return false;
    }

    const clone = document.body.cloneNode(true);
    clone.querySelectorAll("script, style, noscript, nav, header, footer, form, #HEADER, .HEADER").forEach(el => el.remove());
    const textLen = (clone.textContent || "").replace(/\s+/g, " ").trim().length;
    return textLen > 800;
  }

  function checkWithRetry(attempts) {
    if (document.getElementById("clean-copy-archive-banner")) return;
    if (archivePageHasContent()) {
      showArchiveBanner();
    } else if (attempts > 0) {
      setTimeout(() => checkWithRetry(attempts - 1), 1000);
    }
  }

  if (document.readyState === "complete") {
    checkWithRetry(5);
  } else {
    window.addEventListener("load", () => checkWithRetry(5));
  }

  const observer = new MutationObserver(() => {
    if (!document.getElementById("clean-copy-archive-banner") && archivePageHasContent()) {
      showArchiveBanner();
      observer.disconnect();
    }
  });
  observer.observe(document.body || document.documentElement, {
    childList: true, subtree: true
  });

  setTimeout(() => observer.disconnect(), 60000);
}

// ── Toast on the page (used by the copy shortcut) ─────────────

function showPageToast(msg) {
  const host = document.createElement("div");
  const shadow = host.attachShadow({ mode: "open" });
  const el = document.createElement("div");
  el.textContent = msg;
  el.style.cssText =
    "position:fixed;top:20px;right:20px;z-index:2147483647;padding:12px 20px;" +
    "background:#1a1a2e;color:#fff;border-radius:8px;font:14px/1.4 system-ui,sans-serif;" +
    "box-shadow:0 4px 12px rgba(0,0,0,.3);transition:opacity .3s";
  shadow.appendChild(el);
  document.documentElement.appendChild(host);
  setTimeout(() => {
    el.style.opacity = "0";
    setTimeout(() => host.remove(), 300);
  }, 1500);
}

// ── Auto mode ──────────────────────────────────────────────────
// On sites the user turned on, wait for the page to finish loading and
// settle, extract the article from what's on the page, and keep Markdown
// (with frontmatter) ready so copying is instant. Reads only the page as
// the browser shows it.

// Fire-and-forget message; the background may be asleep or (on iOS) gone.
function notifyBackground(msg) {
  try {
    const p = chrome.runtime.sendMessage(msg);
    if (p && typeof p.catch === "function") p.catch(() => {});
  } catch (e) { /* extension context gone */ }
}

const auto = { url: null, article: null, markdown: null, running: false };

function siteKey(hostname) {
  return ccSiteKey(hostname || window.location.hostname);
}

function autoConfig() {
  const sites = settings.autoSites || {};
  return sites[siteKey()] || null;
}

function whenSettled(quietMs, maxMs) {
  return new Promise(resolve => {
    let quiet, cap;
    const done = () => {
      observer.disconnect();
      clearTimeout(quiet);
      clearTimeout(cap);
      resolve();
    };
    const observer = new MutationObserver(() => {
      clearTimeout(quiet);
      quiet = setTimeout(done, quietMs);
    });
    observer.observe(document.documentElement, { childList: true, subtree: true, characterData: true });
    quiet = setTimeout(done, quietMs);
    cap = setTimeout(done, maxMs);
  });
}

function visibleTextLength(html) {
  return (parseInert(html).body.textContent || "").replace(/\s+/g, " ").trim().length;
}

async function runAuto(force) {
  const cfg = autoConfig();
  if (!cfg || auto.running) return;
  if (!force && auto.url === window.location.href && auto.markdown) return;
  auto.running = true;
  try {
    if (document.readyState !== "complete") {
      await new Promise(r => window.addEventListener("load", r, { once: true }));
    }
    await whenSettled(1200, 8000);
    const article = extractArticle();
    if (!article || visibleTextLength(article.html) < 200) {
      auto.url = window.location.href;
      auto.article = auto.markdown = null;
      notifyBackground({ action: "auto-clear" });
      return;
    }
    auto.url = window.location.href;
    auto.article = article;
    auto.markdown = articleToMarkdown(article);
    notifyBackground({ action: "auto-ready" });
    if (cfg.openPanel) {
      const panel = document.getElementById(PANEL_ID);
      if (!panel || panel.classList.contains("hidden")) showReadingPanel();
    }
  } finally {
    auto.running = false;
  }
}

function cachedArticle() {
  return auto.article && auto.url === window.location.href ? auto.article : null;
}

function startAutoWatch() {
  if (startAutoWatch.started) return;
  startAutoWatch.started = true;
  runAuto();
  // Single-page sites change the URL without a reload; re-run when it moves.
  let lastHref = window.location.href;
  setInterval(() => {
    if (window.location.href !== lastHref && autoConfig()) {
      lastHref = window.location.href;
      auto.article = auto.markdown = null;
      notifyBackground({ action: "auto-clear" });
      runAuto(true);
    }
  }, 1500);
}

settingsReady.then(() => {
  if (!isArchivePage() && autoConfig()) startAutoWatch();
});

if (chrome.storage && chrome.storage.onChanged) {
  chrome.storage.onChanged.addListener((changes) => {
    for (const [key, { newValue }] of Object.entries(changes)) {
      if (key in CC_DEFAULTS) settings[key] = newValue === undefined ? CC_DEFAULTS[key] : newValue;
    }
    if (changes.autoSites && !isArchivePage() && autoConfig()) startAutoWatch();
    if (changes.frontmatter && auto.article) auto.markdown = articleToMarkdown(auto.article);
  });
}

// ── Message listener ───────────────────────────────────────────

function formatArticle(article, format) {
  if (format === "markdown") {
    const cached = cachedArticle();
    if (cached === article && auto.markdown) return auto.markdown;
    return articleToMarkdown(article);
  }
  if (format === "html") return article.html;
  return articleToPlainText(article);
}

chrome.runtime.onMessage.addListener((request, sender, sendResponse) => {
  if (request.action === "ping") {
    sendResponse({ ok: true });
    return;
  }

  if (request.action === "extract" || request.action === "copy") {
    settingsReady.then(() => {
      const article = cachedArticle() || extractArticle();
      if (!article) {
        if (request.action === "copy") showPageToast("Couldn't find an article on this page");
        sendResponse({ error: "Could not extract article from this page." });
        return;
      }
      const content = formatArticle(article, request.format || "markdown");
      if (request.action === "copy") {
        copyToClipboard(content)
          .then(() => { showPageToast("Copied clean article"); sendResponse({ ok: true }); })
          .catch(err => { showPageToast("Copy failed"); sendResponse({ error: String(err) }); });
      } else {
        sendResponse({ content, title: article.title, format: request.format });
      }
    });
    return true;
  }

  if (request.action === "toggle-reader") {
    settingsReady.then(() => {
      toggleReadingPanel();
      sendResponse({ ok: true });
    });
    return true;
  }

  if (request.action === "auto-start") {
    settingsReady.then(() => ccGetSettings()).then(s => {
      settings = s;
      if (autoConfig()) { startAutoWatch(); runAuto(true); }
      sendResponse({ ok: true });
    });
    return true;
  }
});

})();
