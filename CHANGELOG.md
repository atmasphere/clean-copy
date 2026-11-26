# Changelog

## 1.3.0 — 2026-11-26

### Added
- Auto mode: turn it on per site from the popup. Clean Copy extracts the article once the page settles, keeps Markdown ready, shows an **MD** badge, follows single-page URL changes, and can open the reader automatically.
- Frontmatter on Markdown copies (title, source, author, published date, site, capture date, description, tags), on by default with a popup toggle.
- Theme, font, size, and panel width are remembered.

### Changed
- One source tree (`src/`) for Chrome and Safari, with `node build.mjs` writing `dist/chrome` and `dist/safari`. The separate `ios/` copy is gone; its clipboard fallback and touch layout are now in the shared code.
- Clean Copy no longer loads on every page. It's injected when you use it, on archive.today pages, and on auto-mode sites only.
- Readability updated to 0.6.0 and Turndown to 7.2.5.

### Fixed
- Article HTML is parsed in an inert document before cleaning, so inline handlers in page or archive HTML can't run.
- Only http, https, and mailto links (and http(s)/raster data images) survive cleaning; `javascript:` links are dropped.
- Title, byline, site name, and archive links are escaped before they're shown in the panel.
- Article images without width/height attributes were being removed as tracking pixels.
