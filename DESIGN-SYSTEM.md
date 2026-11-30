# Walden Storefront Design Language & Asset Guide

*Distilled from live `walden.us` captures (`/`, `/pages/holiday`, `/collections/best-selling-gifts`, `/products/meditation-bench`) and theme tokens (`config/settings_data.json`, `snippets/theme-styles-variables.liquid`, `assets/custom-code.css`, `blocks/ai_gen_block_eaf5122.liquid`) on 2026-11-30.*

**Every new section, template, or companion page for Walden MUST follow this guide before writing CSS or markup.**

---

## 1. Brand Feeling & Core Visual Rules

Walden is **Japanese-architectural gallery minimalism** — quiet, grounded, tactile, unhurried. Photography and whitespace carry the page; UI chrome disappears.

### Do
- **Let Geist Regular (`400`) lead everything** — including display headings (`h1`, `h2`, `h3` all resolve to `var(--font-body--family)` at weight `400`). Build hierarchy with **size, whitespace, and opacity/tone**, almost never bold weight.
- **Borderless `#EFEFEF` / `#F2F2F2` product studio tiles** — `1:1` square tiles with generous inner breathing room around transparent cutout renders, tight `6px`–`12px` gutters on a pure `#FFFFFF` canvas, and **zero outer card borders**.
- **Full-bleed / `1400px` architectural editorial photography** — hero headlines sit quietly over calm photography in white Regular `36px` + `18px` subheadline, left-aligned, with no opaque white boxes behind text.
- **Underline text tabs** (`Description  Specs  Usage & Care`) — active tab uses `#030302` text + a `1.5px solid #030302` bottom border; inactive tabs use muted `#8c8a85` text with no box or background fill.
- **Quiet `#F2F2F2` borderless info strips** — stacked with `6px` gaps under primary actions (`● In stock. Ships in 1-2 days.`, `30-Day Returns · Free Shipping`, `Laurel.svg` social proof).
- **Signature 8px callout dot** — `#0d2b80` (Walden cobalt) for editorial callouts (`● 2026 Gift Guide Favorite`) and `#16a34a` (soft green) for live availability (`● In stock`).
- **Rectilinear `0px`–`2px` geometry** — flat `#000000` primary buttons (`#FFFFFF` Regular `14px` text, `48px` height, `2px` radius), hairline `1px solid #d3cec5` outlined variant buttons (selected = `1px solid #030302` on white), and `16px` round color swatches with `1px` outer selection ring.
- **Whitespace + single horizontal hairlines** (`1px solid #e5e2dc` or centered `max-width: 800px` `#d9d5d5` rule) to separate sections — not stacked boxes.

### Never Do (Anti-Patterns)
- **Never wrap product cards in `1px` bordered boxes** or add chunky dark pill badges over product imagery.
- **Never use SaaS form chrome:** no circled step numbers (`① ② ③`), no grey rounded segmented-control tubs, no heavy 4-sided bordered callout cards stacked inside bordered containers, no thick bold uppercase eyebrow/title combos.
- **Never use drop shadows** on cards, buttons, or summary panels (except modals/drawers).
- **Never default to system fonts in local previews** — always load Geist (`400`, `500`, `600`).

---

## 2. Design Tokens (Live Theme Values)

### Typography
- **Font family:** `Geist, sans-serif`
  - Live CDN woff2 weights: `400` (`geist_n4`), `500` (`geist_n5`), `600` (`geist_n6`), `700` (`geist_n7`).
  - Theme CSS vars: `--font-body--family`, `--font-subheading--family`, `--font-heading--family`.
- **Scale & Weights:**
  - Hero overlay heading: `36px` (`2.25rem`) desktop / `22px` mobile, weight `400`, line-height `1.2`, letter-spacing `-0.015em`.
  - Page / PDP title (`h1`): `28px`–`32px` (`1.75rem`–`2rem`), weight `400`, line-height `1.2`.
  - Section heading (`h2`): `22px`–`26px` (`1.375rem`–`1.625rem`), weight `400`, line-height `1.25`.
  - Subheading / item title (`h3`/`h4`): `15px`–`16px` (`0.9375rem`–`1rem`), weight `400`–`500`.
  - Body / paragraph: `14px` (`0.875rem`), weight `400`, line-height `1.6`, color `rgba(3, 3, 2, 0.76)` (`#030302c2`).
  - Meta / labels / prices: `13px`–`14px`, weight `400`–`500`; secondary muted `#76736e` (passes 4.5:1+ AA on `#ffffff` and `#f2f2f2`).

### Color Palette (`config/settings_data.json`)
| Role | Hex / Value | Usage |
|---|---|---|
| Canvas background | `#ffffff` | Page ground (`scheme-1`) |
| Product tile ground | `#efefef` / `#f2f2f2` | Borderless studio cutout tiles & PDP info strips |
| Announcement bar | `#3e3839` | Top bar (`scheme-2`) |
| Primary ink | `#030302` | Headings, active tabs, selected outlines |
| Body ink | `rgba(3, 3, 2, 0.76)` (`#030302c2`) | Paragraphs & descriptions |
| Muted ink | `#6f6c67` | Inactive tabs, secondary metadata (AA contrast) |
| Hairline border | `#d3cec5` / `#e5e2dc` | Horizontal dividers, unselected option boxes, inputs |
| Primary button | `#000000` bg / `#ffffff` text | Hover `#2d2d2d` or `opacity: 0.85` |
| Editorial callout dot | `#0d2b80` | 8px circle next to editorial tags |
| Brand deep pine | `#162319` | `scheme-4` deep botanical accent (use sparingly) |
| Brand plum | `#713f50` | `scheme-3` editorial accent |
| Cotton card stock | `#faf9f6` | Printed physical Walden gift card surface |

### Layout & Spacing
- Editorial max container width: `1400px` (with `clamp(1.25rem, 3.5vw, 3rem)` side gutters).
- Vertical section spacing: `60px`–`92px` (`--spacing-vertical: 92px` in `settings_data.json`).
- Product grid gap: `8px`–`12px` between borderless `#efefef` tiles, `28px`–`36px` vertical row gap.
- Border radii: `0px` on photography & editorial banners, `2px` on buttons & option boxes, `999px` on `16px` color swatches.

---

## 3. Asset Inventory

### Repo Assets (`assets/`)
- **Brand marks & icons:** `Laurel.svg`, `Arrow.svg`, `icon-cart.svg`, `icon-account.svg`, `icon-search.svg`, `icon-plus.svg`, `icon-minus.svg`, `icon-close.svg`, `icon-checkmark.svg`, `icon-delete.svg`, `icon-discount.svg`, `icon-arrow.svg`, `icon-caret.svg`.
- **Editorial & product photography in repo:**
  - `assets/hinoki-meditation-bench-holiday-2026-v2.webp`
  - `assets/block-incense-holder-top-down.jpg`
  - `assets/black-friday-banner-2026.png`
  - `assets/Chip Background.png`

### Live Storefront CDN Assets (`walden.us/cdn/shop/files/`)
- **Logos:** `Logo_Black.png`, `Logo_White.png`, `store-favicon.png`
- **Holiday & Gifting Editorial Banners (`templates/page.gift-guide.json`):**
  - Hero: `Website_Header.png` (woman meditating on cushion in mossy stone garden — `1400×500`)
  - Category tiles: `Gifts_for_her.png`, `Gifts_for_him.png`, `Gifts_Under_100.png`, `Aroma_Gifts.png`, `Seating_Gifts.png`, `Home_Gifts.png`
  - Editorial 4:3 product features: `cushion_set_gift_guide.png`, `Salt_Lamp_Gift.png`, `journey_set_gift.png`, `Mesa_Holder.png`, `42ebc0316a2834bb2ccd863c43e4002c741e5018-3000x2000.png` (Bouclé Set), `390c55f0a17f598cafe337e1b5259ea6523f45aa-1728x987.png` (Flow Set)
  - Corporate / etching (`templates/page.gifting.json`): `Block-on-nighstand_5a01891c-7343-4f70-8798-4b99a49f40ea.jpg`, `Etching.jpg`
  - Press / trust: `Frame_17.png` (5 stars), `goop_logo.png`
- **Best-Selling Gifts Collection (`collections/best-selling-gifts`, 20 live products):**
  - Clean cutout studio renders on `#EFEFEF` ground:
    - *The Original Meditation Cushion + Mat Set* (`$254`, 8 variants) — `Clay_Cushion_Mat_Side.png`
    - *The Meditation Bench* (`$424`, 6 variants) — `Hinoki_Bench_Front_a89b0135-4943-45e4-bf3c-65ec39538ef6.png`
    - *Block Incense Holder* (`$75`, 5 variants) — `Block_Incense_Holder_Side_View_887686d6-224e-4b6f-b85a-4cc829871fa2.png`
    - *The Original Meditation Cushion* (`$135`, 5 variants) — `Frame11-pichi.png`
    - *Mesa Palo Santo Set* (`$101`, 3 variants) — `mesa-silver-pdp-05-site-crop-pichi.jpg`
    - *Palo Santo Sticks* (`$33`, 1 variant) — `Incense_Sticks_Packaging_PaloSanto_Front_Open_V008_Edited-pichi.jpg`
    - *Salt Lamp* (`$211`, 1 variant) — `Walden_SaltLamp_FrontOff_01_01_CLEAR.png`
    - *The Bouclé Meditation Cushion & Mat Set* (`$296`, 1 variant) — `Cushion_Mat_Boucle_Clay_Render_PDP_Front_V004_ALPHA-pichi.png`
    - *Aluminum Incense Vase* (`$38`, 3 variants) — `Vase_PDP_Gold_Sticks_Front_V002.png`
    - *Facial Ice Roller by Quiet Hours* (`$41`, 2 variants) — `Clay.png`
    - *The Flow Yoga Mat* (`$84`, 2 variants) — `claymat_top_no_BG_890a95c2-a1c4-408f-a9f5-80a8c8906b99.png`
    - *Prism Incense Burner* (`$58`, 3 variants) — `Artboard1.png`

---

## 4. Storefront Route Notes
- `/pages/holiday` (`templates/page.gift-guide.json`) is the live Holiday Gift Guide page linked from the announcement bar.
- `/pages/gifting` (`templates/page.gifting.json`) is currently unpublished / 404 on live `walden.us` — publish a Shopify Page with handle `gifting` assigned to template `page.gifting` (or assign `gift-studio` directly on `/pages/holiday`) when launching.
