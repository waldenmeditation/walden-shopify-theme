# Lessons — walden-shopify-theme

## 2026-11-30 — Study live `walden.us` screenshots & tokens BEFORE styling any UI
- **What happened:** Built the first pass of Walden Gift Studio by guessing styles from color tokens alone without screenshotting live `walden.us` pages. Resulted in a generic boxed SaaS form (1px bordered product cards, circled step numbers, grey segmented-control tubs, bold headings, missing real Walden cutout imagery) — Eddie: *"looks like shit. study the walden.us page to see the design language and all the assets and save the learnigns to the repo"*.
- **Root cause:** Reading hex colors in `settings_data.json` does NOT reveal a brand's visual grammar (proportion, font weight, borderlessness, editorial photography, negative space, tab style, studio tile treatment).
- **Rules:**
  1. Before designing or styling ANY page in `walden-shopify-theme`, read `DESIGN-SYSTEM.md` and compare your rendered output side-by-side against live `walden.us` pages (`/`, `/pages/holiday`, `/collections/best-selling-gifts`, `/products/meditation-bench`).
  2. Never use boxed SaaS chrome (card borders, step-number circles, rounded segmented tubs, bold uppercase headings) on Walden. Use Geist Regular (`400`), borderless `#EFEFEF` square product tiles with floating cutout renders, bare underlined tabs, `#F2F2F2` borderless info strips, `8px` `#0d2b80` callout dots, flat `#000000` buttons, and generous pure `#FFFFFF` whitespace.
  3. Local preview harnesses MUST load real Geist woff2 fonts and real Walden CDN studio product images + editorial hero photography — never broken/empty image placeholders or system-font fallbacks.
