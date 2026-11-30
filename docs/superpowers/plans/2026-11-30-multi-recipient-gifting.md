# Walden Multi-Recipient Gifting — Implementation Plan

**Goal:** Build the Walden Gift Studio in `walden-shopify-theme` and the `walden-gifts` Next.js companion service so buyers can buy individually packaged gifts for 2–50+ friends (with volume price breaks, free shipping, contacts import, Reserve-N gift links, and personalized physical cards) in one checkout.

**Architecture:** Storefront Gift Studio (`sections/gift-studio.liquid` + modular ES JS/CSS) submits structured gift batches to `walden-gifts` (`POST /api/gift-batches`), adds per-recipient line items to Shopify Cart with hidden `_gift_batch_id`/`_gift_recipient_id` properties, and hands off to Shopify Checkout. On `orders/paid`, `walden-gifts` holds only the gift line items on the parent order, creates `$0.00` `BYPASS`-inventory child orders with recipient shipping addresses and card notes for the 3PL, activates claim links, and emails the buyer their live Gift Tracker.

**Tech Stack:** Shopify Online Store 2.0 (Liquid, ES Modules, CSS custom properties, Node `node --test`) + Next.js 16 (App Router, React 19, TypeScript, Tailwind CSS 4, Prisma 7 + Neon Postgres, `jose` JWT, `zod`, Resend, Vitest).

**Design Spec:** `docs/superpowers/specs/2026-11-30-multi-recipient-gifting-design.md`

---

## Subsystem 1: Storefront Gift Studio (`/Users/eddie/Code/.worktrees/walden-shopify-theme-gifting`)

### Task 1.1: Pure Parsers, Volume Tier Calculator & Validation Module (TDD)
- Create `assets/gift-studio-parsers.js` (zero-DOM ES module):
  - `parseVCard(text)`: handles vCard 2.1/3.0/4.0, CRLF/LF line unfolding, multi-contact `.vcf`, `FN`, `N`, `ADR`, `EMAIL`, `TEL`, escaped chars, quoted-printable decoding.
  - `parseCsvOrTextList(text)`: handles quoted CSV with headers (`name, email, street, apt, city, state, zip, country, note`), headerless CSV, and simple pasted lines (`Alex Rivera, alex@example.com` or `Alex Rivera <alex@example.com>` or one name per line).
  - `computeVolumeTier(count, tiers)`: returns active tier, discount percent, next tier, items needed to unlock next tier, subtotal, discount cents, total cents.
  - `interpolateCardMessage(template, recipientName)`: replaces `{first_name}` cleanly with first name (or gracefully strips/falls back when unnamed).
  - `validateBatchForCheckout(state)`: validates sender signature, gift selection, direct-ship required address fields, auto-email claim-link emails; returns field-level errors with target IDs.
- Create `tests/gift-studio-parsers.test.mjs` and verify all tests pass via `node --test tests/gift-studio-parsers.test.mjs`.

### Task 1.2: Walden Gift Studio Section, Styles & Interactive Controller
- Create `sections/gift-studio.liquid`:
  - Theme Editor schema settings: `gift_collection`, `api_base_url` (default `https://gifts.walden.us`), `free_shipping_discount_code`, volume tier thresholds & percents (`5/10%`, `10/15%`, `20/20%`), max card characters (`280`), corporate concierge email (`hello@walden.us`).
  - Serializes curated collection products + variants + availability + prices + images into `<script type="application/json" data-gift-studio-catalog>`.
  - Semantic HTML landmarks, ARIA live status regions, accessible `<dialog>` modals for Google Contacts & CSV/Paste import.
- Create `assets/gift-studio.css`:
  - Native Walden styling (Geist, `#030302`, `#d3cec5`, `#f7f6f3`, subtle 2px radii matching theme).
  - Full Apple HIG compliance: 44px touch targets, `:focus-visible`, 4.5:1+ contrast, `prefers-reduced-motion`, 200% zoom stacking, clean card stock preview, responsive 1440px → 390px layout.
- Create `assets/gift-studio.js`:
  - State store with `localStorage` auto-save & restore (`walden_gift_studio_v1`).
  - Modes: `Same Gift for Everyone` | `Pick per Friend`.
  - Quick bulk bar: `+ 5`, `+ 10`, `+ 20` Gift Links + custom stepper.
  - Contact import toolbar: Apple `.vcf` file picker + drag-drop, Google Contacts OAuth popup + searchable picker sheet, CSV/Paste sheet with live preview, Android Contact Picker API (progressive), manual `Add Friend`.
  - Undoable remove & undoable apply-to-all cards banner.
  - Live printed card preview + per-friend editor.
  - Sticky summary rail + checkout orchestrator (`POST /api/gift-batches` → remove prior `_gift_batch_id` cart lines by `line.key` → `/cart/add.js` → `/cart/update.js` → `/checkout`).

### Task 1.3: Wire Templates & Preview Harness
- Update `templates/page.gifting.json` to mount `sections/gift-studio.liquid`.
- Update `templates/page.gift-guide.json` to add an editorial multi-recipient gifting callout banner linking to `/pages/gifting`.
- Add `.shopifyignore` excluding `docs/`, `tests/`, `tasks/`.
- Verify UI interactively with a local preview HTML page (in scratch dir, not committed) rendered across desktop & phone viewports and keyboard navigation.

---

## Subsystem 2: Companion Service (`/Users/eddie/Code/active/walden-gifts`)

### Task 2.1: Project Scaffold, Prisma Schema & Auth Foundation
- Initialize git repo at `/Users/eddie/Code/active/walden-gifts` (Next.js 16, React 19, TypeScript, Tailwind CSS 4, Prisma 7, `jose`, `zod`, `resend`, `vitest`).
- Create `prisma/schema.prisma`, `prisma.config.ts`, `src/lib/prisma.ts`, `.env.example`.
- Create `src/lib/auth.ts` (`jose` JWT + `timingSafeEqual` password verification), `src/proxy.ts` (protecting `/admin` & `/api/admin/*`), `src/lib/cors.ts`, `src/lib/tokens.ts`.
- Create `src/lib/card-note.ts` (3PL physical card note formatter + `{first_name}` interpolation).

### Task 2.2: Shopify Admin GraphQL Client & Order-Splitting Engine (TDD)
- Create `src/lib/shopify.ts`:
  - `verifyShopifyWebhookHmac(rawBody, hmacHeader, secret)`
  - `fetchParentFulfillmentOrders(orderGid)`, `splitFulfillmentOrder(foId, giftLineItems)`, `holdFulfillmentOrder(foId, reasonNotes)`, `tagOrder(orderGid, tags)`
  - `createChildGiftOrder(input)` (`priceSet: "0.00"`, `financialStatus: PAID`, `inventoryBehaviour: BYPASS | DECREMENT_OBEYING_POLICY`, `sendReceipt: false`, `sendFulfillmentReceipt: Boolean(email)`, `note`, `tags`)
  - `fetchSamePriceAvailableVariants(productId, unitPriceCents)`
  - `restockOriginalVariant(variantId)` (for variant swaps)
  - Clean mock/dry-run mode when `SHOPIFY_MOCK_MODE=1` for local end-to-end testing.
- Create `src/lib/split-order.ts`:
  - `processOrdersPaidWebhook(eventId, payload, deps)` — idempotent, authoritative `unitPriceCents` overwrite, mixed-cart-safe split+hold, isolated child-order creation, claim-link activation, Resend emails.
  - `processFulfillmentCreatedWebhook(eventId, payload, deps)` — GID normalization, tracking sync, `GiftBatch` status rollup (`PARTIALLY_FULFILLED` / `COMPLETED`).
  - `claimGiftRecipient(claimToken, claimInput, deps)` — atomic `updateMany` race guard (`AWAITING_CLAIM` → `CLAIMED`), same-price variant validation, child order creation.
- Create `src/lib/email.ts` (calm Walden HTML + plaintext templates for Gift Arrival & Buyer Tracker via Resend, with safe dev dry-run fallback).

### Task 2.3: API Routes & Google Contacts OAuth
- `POST /api/gift-batches` (Zod validated, CORS allowlisted, returns `batchId`, `trackerUrl`, mapped `recipientId`s)
- `GET/POST /api/claim/[token]`
- `GET /api/track/[token]`
- `PATCH/POST /api/track/[token]/recipients/[id]` (post-checkout personalize name/email/card while `AWAITING_CLAIM`; send/resend claim email)
- `GET /api/contacts/google/start` & `GET /api/contacts/google/callback` (signed origin+nonce OAuth state, People API read-only fetch, safe `postMessage`)
- `POST /api/webhooks/shopify/orders-paid` & `POST /api/webhooks/shopify/fulfillments-create`
- `/api/admin/login`, `/api/admin/logout`, `/api/admin/batches`, `/api/admin/recipients/[id]/retry`, `/api/health`

### Task 2.4: Walden UI Pages (HIG Compliant, Light + Dark Mode)
- `/claim/[token]` — Serene Walden digital unwrapping card preview, optional same-price variant selector, validated shipping address form, atomic claim submission, claimed/tracking confirmation state.
- `/track/[token]` — Buyer Gift Tracker with live status summary, per-friend cards, inline **Personalize** form (name, email, card message) for unassigned/unclaimed slots, one-tap **Copy Link**, **Text Link (`sms:`)**, and **Send/Resend Email**.
- `/admin/login` & `/admin` — Password-gated ops console showing all batches, mismatch/failure flags, recipient details, and one-click **Retry Split Order** / **Resend Email**.

### Task 2.5: Automated Tests, Build & End-to-End Verification
- Write comprehensive Vitest suite (`tests/card-note.test.ts`, `tests/shopify-hmac.test.ts`, `tests/split-order.test.ts`, `tests/claim-flow.test.ts`, `tests/tracker-personalize.test.ts`).
- Run `npm run typecheck`, `npm test`, `npm run build`.
- Smoke-test live local server (`next dev`) + curl/fetch tests against all endpoints + visual verification of both the Gift Studio storefront and companion pages.
