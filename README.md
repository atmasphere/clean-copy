# Clean Copy

A Chrome and Safari extension that extracts clean article text from any webpage — no ads, no popups, no copy protection. Read it in a side panel or copy it as Markdown, plain text, or clean HTML.

Chrome's built-in Reading Mode renders clean text but blocks copy/paste. Clean Copy gives you a reading panel that's fully selectable and copyable, with article extraction that strips ads, sponsored content, and newsletter CTAs before they hit the page.

## Features

- **Reading panel** — slides in from the right side of the page with clean article text, resizable by dragging the left edge
- **Copy as Markdown** — one click or keyboard shortcut, with an optional frontmatter block (title, source, author, published date, site, capture date, tags) in the style of Obsidian Web Clipper
- **Auto mode** — turn it on per site and Clean Copy gets the article ready as Markdown as soon as each page finishes loading; the toolbar icon shows **MD** when it's ready, and it can open the reading panel for you
- **Copy as plain text or HTML** — via the toolbar popup
- **Paywall fallback** — detects truncated/paywalled articles and offers to fetch the full text from archive.today
- **Archive.today detection** — automatically offers to clean up archived pages when you visit them
- **Subscriber-aware** — if you're signed into a site (WSJ, NYT, etc.), extracts the full subscriber content
- **Theme toggle** — light, dark, and sepia modes (sun/moon icons)
- **Font controls** — sans-serif (default), serif, or monospace; adjustable size
- **Remembers your setup** — theme, font, size, and panel width are saved
- **Light footprint** — only loads on a page when you use it (or on sites where you've turned on auto mode)
- **Ad stripping** — pre-cleans the DOM before extraction, post-cleans the output, and uses CSS safety nets to collapse anything that slips through

## How it works

1. Strips ad containers, sponsored content, and non-article elements from a cloned DOM (while class/ID names are still intact)
2. Runs [Mozilla Readability](https://github.com/mozilla/readability) to extract the article
3. Post-processes with an allowlist — only keeps known content elements (paragraphs, headings, lists, tables, etc.)
4. Merges sentence fragments that were split by inline ad insertion
5. Renders in a shadow DOM panel so page styles can't interfere

## Install

Clean Copy has one source tree (`src/`) and a small build step that writes a folder per browser. It needs Node 18 or later and has no dependencies.

```
node build.mjs
```

This creates `dist/chrome` and `dist/safari`.

**Chrome, Arc, Brave, Edge**

1. Open `chrome://extensions`
2. Enable **Developer mode** (top right)
3. Click **Load unpacked** and select `dist/chrome`

**Safari (macOS, iOS, iPadOS)**

Point Xcode's Safari Web Extension converter at `dist/safari`:

```
xcrun safari-web-extension-converter dist/safari
```

Rebuild with `node build.mjs safari` after changes; the Xcode project picks up the files from `dist/safari`.

## Usage

| Action | How |
|--------|-----|
| Open reading panel | `Option+Shift+R` (Mac) / `Alt+Shift+R` (Win) or click extension icon → **Read Clean** |
| Copy as Markdown | `Option+Shift+C` (Mac) / `Alt+Shift+C` (Win) |
| Frontmatter on/off | Click extension icon → **Add frontmatter to Markdown** |
| Auto mode for a site | Click extension icon → **Auto mode on (site)**, then allow access to that site |
| Auto-open the reader | Click extension icon → **Open the reader automatically** (after turning on auto mode) |
| Copy as plain text | Click extension icon → **Copy as Plain Text** |
| Copy as clean HTML | Click extension icon → **Copy as Clean HTML** |
| Toggle theme | Click the sun/moon icon in the panel toolbar |
| Resize panel | Drag the left edge of the panel |
| Paywall fallback | Click **Try archive.today** when prompted |
| Close panel | Click `×` or press `Option+Shift+R` again |

## Paywall fallback

When Clean Copy detects a truncated article (short extracted text or paywall indicators in the page), it shows a **Try archive.today** button. This first attempts an automatic fetch. If archive.today blocks the request, you get two options:

- **Open in archive.today** — opens the cached snapshot in your browser, where Clean Copy's archive banner will detect it
- **Save new copy** — for pages not yet archived (requires completing a CAPTCHA on archive.today)

When you visit an archive.today snapshot page directly, Clean Copy automatically shows a banner offering to open the article in a clean reading panel.

**Note:** This feature retrieves publicly cached copies of web pages for personal reading. It is not intended to systematically circumvent paywalls. If you value a publication's work, consider subscribing.

## Auto mode

Auto mode is off everywhere until you turn it on for a site from the popup. Chrome then asks for access to that one site. On those sites, Clean Copy waits for each page to finish loading and settle, extracts the article from what's on the page, and keeps the Markdown ready so the copy shortcut is instant. It also follows URL changes on single-page sites. Turning it off removes the site's access again.

Auto mode only reads the page as your browser shows it.

## Permissions

- **activeTab, scripting** — load Clean Copy into the current tab when you click the icon or use a shortcut
- **storage** — remember your settings and auto-mode sites
- **archive.today domains** — fetch cached copies and show the snapshot banner
- **Optional site access** — requested one site at a time, only when you turn on auto mode

## Libraries

- [Readability.js](https://github.com/mozilla/readability) (Mozilla, Apache 2.0) — article extraction
- [Turndown](https://github.com/mixmark-io/turndown) (MIT) — HTML to Markdown conversion

## License

MIT
