# Walden Multi-Recipient Gifting — Design Specification

**Date:** 2026-11-30
**Status:** Approved (v2 — includes volume tiers, reserve-N gift links, and spec-review fixes)
**Repositories:**
1. Storefront theme worktree: `/Users/eddie/Code/.worktrees/walden-shopify-theme-gifting` (branch `feature/multi-recipient-gifting` of `waldenmeditation/walden-shopify-theme`)
2. Companion service: `/Users/eddie/Code/active/walden-gifts` (Next.js + Prisma/Neon Postgres + Shopify Admin GraphQL API + Resend, deployed on Vercel team `ec-efed32ac`)

---

## 1. Goal & Scope

Revise Walden's gifting experience so a buyer can effortlessly purchase individually packaged Walden gifts for multiple friends (from 2 to 50+) in a single checkout, unlock automatic volume price breaks, attach personalized physical gift cards, import recipients from contacts, and handle friends whose mailing addresses they don't know via branded Walden gift-claim links.

### Key Requirements
- **Hybrid delivery per recipient:** Buyer can ship directly (when they have a friend's address), assign a named Walden gift-claim link, OR quickly reserve `N` unassigned gift links (e.g., buy 10–20 gifts in 30 seconds, get the volume break, then name friends, personalize each card, and text/email links from the Buyer Gift Tracker after checkout).
- **Curated giftable catalog, volume price breaks & free shipping:**
  - Products come from a Theme-Editor-configurable Shopify collection (default `best-selling-gifts`).
  - Automatic volume price breaks (configurable in Theme Editor and backed by matching Shopify Automatic Discounts configured to combine with free shipping):
    - **5+ gifts:** 10% off
    - **10+ gifts:** 15% off
    - **20+ gifts:** 20% off
  - Free shipping included on all multi-recipient gift orders.
- **Individual packaging & physical cards via 3PL:** Each recipient resolves to one individual Shopify order with their shipping address and formatted personal card message in `order.note`, so Walden's 3PL automatically packs each box individually and prints the card/gift slip.
- **Zero revenue & inventory double-counting:** The buyer pays once on the Shopify parent order (real revenue & real inventory decrement). Only the gift line items on the parent order receive a Shopify fulfillment hold so the 3PL does not ship one consolidated box; each split child order is created with `$0.00` `priceSet` (keeping both Gross Sales and Net Sales at `$0.00`) and `inventoryBehaviour: BYPASS` (for unchanged variants).
- **Effortless bulk contact entry:** Supports Apple Contacts `.vcf` drag-and-drop/file upload (client-side), Google Contacts OAuth picker (`contacts.readonly`), CSV/paste import, native Android Contact Picker API (progressive enhancement), manual entry, and the **Reserve N Gift Links** bulk stepper.
- **Calm Walden aesthetic + Apple HIG discipline:** Matches Walden's Geist typography, `#030302` ink, `#d3cec5` hairlines, and `#ffffff` / `#f7f6f3` surfaces. Follows HIG rules (content-first, one primary CTA per view, verb buttons, validate on blur, accessible labels, 44px touch targets, visible `:focus-visible`, `prefers-reduced-motion`, 200% text scaling, light/dark support on companion app).

---

## 2. System Architecture

```
┌──────────────────────────────────────────────────────────────────────┐
│ Storefront: walden.us/pages/gifting (walden-shopify-theme)           │
│  sections/gift-studio.liquid + assets/gift-studio.{js,css}           │
│  - Curated catalog (Liquid collection JSON) + volume tier banner     │
│  - Modes: Same Gift for Everyone | Pick per Friend                   │
│  - Add Friends: Reserve N Gift Links | Apple .vcf | Google Contacts  │
│    | CSV/paste | Android Contact Picker | Manual                     │
│  - Card composer w/ {first_name} batch-apply & live card preview     │
│  - Draft persistence in localStorage                                 │
└───────────────────┬─────────────────────────────┬────────────────────┘
                    │ 1. POST /api/gift-batches   │ 2. /cart/add.js +
                    │    (direct CORS allowlist)  │    /checkout?discount=
                    ▼                             ▼
┌────────────────────────────────────────┐   ┌─────────────────────────┐
│ Companion Service: walden-gifts        │   │ Shopify Checkout        │
│ (Next.js App Router on Vercel + Neon)  │◄──┤ (Single payment + auto  │
│  Hosted at https://gifts.walden.us     │   │  volume discount + free │
│                                        │   │  shipping)              │
│  - POST /api/gift-batches              │   └───────────┬─────────────┘
│  - POST /api/webhooks/shopify/orders-  │               │
│         paid (HMAC verified)           │               │
│  - POST /api/webhooks/shopify/         │               │
│         fulfillments-create            │               │
│  - GET  /api/contacts/google/{start,   │               │ Shopify Admin
│         callback}                      │               │ GraphQL API
│  - /claim/[token] (recipient unwrap)   │───────────────┘
│  - /track/[token] (buyer tracker +     │  - fulfillmentOrderSplit
│    post-checkout card personalization) │    (if mixed cart) +
│  - /admin (password-gated ops console) │    fulfillmentOrderHold
└────────────────────────────────────────┘  - orderCreate ($0 child
                                              orders w/ address + note)
```

### Origin & CORS Strategy
- `sections/gift-studio.liquid` exposes a Theme Editor setting `api_base_url` defaulting to `https://gifts.walden.us` (configurable to `http://localhost:3000` during local dev).
- Companion API endpoints (`POST /api/gift-batches`, `GET /api/contacts/google/start`, `OPTIONS` preflights) enforce a strict CORS allowlist (`ALLOWED_ORIGINS` env var, defaulting to `https://walden.us,https://www.walden.us,https://waldenss.myshopify.com`, plus `http://localhost:*` / `http://127.0.0.1:*` when `NODE_ENV !== "production"`).
- Google Contacts OAuth binds the validated requesting `origin` + a random CSRF nonce into an HMAC-signed `state` parameter (backed by an `HttpOnly` cookie), so `/api/contacts/google/callback` posts contacts back to `window.opener.postMessage(payload, verifiedOrigin)` safely across `walden.us`, `www.walden.us`, and localhost.

---

## 3. Storefront Design (`walden-shopify-theme`)

### Files to Create / Modify
- **Modify:** `templates/page.gifting.json` — Replace placeholder blocks with `gift-studio` section (plus a quiet concierge contact footer note for custom 50+ / corporate orders).
- **Modify:** `templates/page.gift-guide.json` — Add a clean editorial banner linking to `/pages/gifting` (*"Gifting multiple friends? Send individually boxed Walden gifts with personal cards, free shipping, and up to 20% off."*).
- **Create:** `sections/gift-studio.liquid` — Liquid markup, serialized curated collection + volume tier config (`<script type="application/json">`), accessible landmarks, and Theme Editor schema settings.
- **Create:** `assets/gift-studio.css` — Walden-native styling, responsive layout, card preview, `<dialog>` sheets, HIG states (loading/empty/error/focus/reduced-motion/200% zoom).
- **Create:** `assets/gift-studio.js` — Interactive controller: state store + `localStorage` persistence, mode/catalog selection, recipient management, Reserve-N bulk gift links, `.vcf`/CSV/Google/Android contact import, card composer, volume discount live calculator, and checkout submission.
- **Create:** `assets/gift-studio-parsers.js` — Pure ES module with zero DOM dependencies: vCard 2.1/3.0/4.0 parser, CSV/paste parser, `{first_name}` card template formatter, volume tier discount calculator, and recipient validation.
- **Create:** `tests/gift-studio-parsers.test.mjs` — Node built-in `node --test` unit test suite covering all parser, volume-tier, card-interpolation, and validation logic.
- **Create:** `.shopifyignore` — Exclude `docs/`, `tests/`, `tasks/` from Shopify theme uploads.

### Storefront User Flow
1. **Header, Volume Tier Strip & Mode Selector (Content-First):**
   - Headline: *"Send Walden Gifts"*
   - Subtitle: *"Individually packaged and shipped to each friend with a printed card. Free shipping included."*
   - Calm **Volume Tier Bar** (values read from Theme Editor settings, defaults: `5+ gifts: 10% off · 10+ gifts: 15% off · 20+ gifts: 20% off`), highlighting the active tier as the count grows.
   - Mode segmented control: **`Same Gift for Everyone`** (default) | **`Pick per Friend`**.
2. **Step 1 — Choose Gift(s):**
   - Pulls curated products from `section.settings.gift_collection` (fallback `collections['best-selling-gifts']`, then `collections['all']` with explicit empty state if none).
   - 3-column desktop / 1-column mobile grid with product photo, title, price, and inline variant pills (out-of-stock variants dimmed with `disabled` and `"Sold out"` text).
   - In `Same Gift for Everyone` mode, selecting a product/variant sets the active gift for all recipients (updating unassigned/default recipients immediately).
   - In `Pick per Friend` mode, each recipient row has an inline gift & variant picker populated from the curated catalog.
3. **Step 2 — Add Friends (or Reserve Bulk Gift Links):**
   - **Quick Bulk Gift-Links bar** (right at the top of Step 2 for fast 10–20 gift orders):
     - *"Don't have names or addresses handy yet?"* — quick buttons **`+ 5 Gift Links`**, **`+ 10 Gift Links`**, **`+ 20 Gift Links`**, or custom stepper (`Reserve N Gift Links`).
     - Adds `N` ready-to-share unassigned gift-link slots (labeled `"Gift Link #1"`, `"Gift Link #2"`, etc.) that buyers can name, personalize cards for, and copy/text/email right from their **Gift Tracker** after checkout!
   - **Contact Import toolbar:**
     - **`Add Friend`** (adds focused inline row)
     - **`Import Apple Contacts (.vcf)`** (file picker + drag-and-drop zone; parses `FN`, `N`, `ADR`, `EMAIL`, `TEL`, folded lines & multi-contact `.vcf` files 100% client-side)
     - **`Import Google Contacts`** (opens OAuth popup to `{api_base_url}/api/contacts/google/start`; populates a searchable multi-select `<dialog>` sheet with checkboxes + **"Add N Friends"** CTA)
     - **`Paste or Upload CSV`** (opens `<dialog>` sheet supporting pasted lines like `Alex Rivera, alex@example.com` or `.csv` files with live preview + **"Add N Friends"** CTA)
     - **`Pick from Phone Contacts`** (shown automatically only on browsers supporting `navigator.contacts.select`, i.e., Android Chrome)
   - **Recipient List (collapsible compact rows for large batches of 10–20+):**
     - Each row displays index, name (or `"Unassigned Gift Link #N"`), assigned gift, delivery badge, and **`Remove`** button (with inline **Undo** banner — never a confirmation nag modal).
     - Delivery segmented control: **`Ship Directly`** | **`Send Gift Link`**.
       - Smart default on contact import: complete address (street + city + postal code) → **`Ship Directly`**; missing address → **`Send Gift Link`**.
     - `Ship Directly` fields: Full Name, Street Address, Apt/Suite (optional), City, State/Province, Postal Code, Country (US default), optional Recipient Email (for carrier tracking updates). Visible `<label>`s, proper `autocomplete`/`inputmode`, validate on blur.
     - `Send Gift Link` fields: Friend's Name (optional for unassigned bulk slots — can be added after checkout on Gift Tracker), delivery choice (**`I'll share the link myself`** — default for unassigned slots — OR **`Email link automatically`** requiring Email), and checkbox **`Let friend choose their preferred color/variant`** (enabled by default when the gift has multiple same-price variants).
4. **Step 3 — Write Cards:**
   - **`From (Sender Signature)`** input (required before checkout, e.g. *"Eddie"*).
   - **`Write Once for Everyone`** panel: textarea with **`+ {first_name}`** quick-insert button (falls back cleanly to `"friend"` / omits greeting token when a slot is still unnamed), 280-char counter, and **`Apply to All Cards`** button (with inline Undo if overwriting custom notes).
   - **Per-Friend Card Editor + Live Printed Card Preview:** Selecting any friend shows a heavyweight cream card preview (`To [Name]`, message, `From [Sender]`) alongside their personal note textarea. Buyers reserving unassigned links can leave a shared default note now and customize individual cards on their Gift Tracker before sharing each link.
5. **Sticky Summary Rail & Single Checkout:**
   - Shows recipient breakdown (`15 gifts · 3 direct ship · 12 gift links`), volume tier progress (`"15% bulk gift savings unlocked"` or `"Add 2 more gifts to unlock 15% off"`), subtotal, estimated volume discount, `Shipping: Free`, and estimated total.
   - Inline validation checklist (clicking any error focuses the exact field).
   - Single primary filled button: **`Checkout N Gifts — $X,XXX`**.
   - On click:
     1. Validates all recipients and updates button label to `"Saving your gift list…"`.
     2. Calls `POST {api_base_url}/api/gift-batches` → receives `{ batchId, trackerUrl, recipients: [{ clientId, recipientId }] }`.
     3. Fetches current `/cart.js`; removes any previously added `_gift_batch_id` lines **by Shopify cart line `key`** (`POST /cart/update.js` with `updates: { [line.key]: 0 }`) while leaving any unrelated non-gift cart items intact.
     4. Calls `POST /cart/add.js` adding one line item per recipient:
        - Public properties (cleanly rendered by Horizon cart drawer & checkout):
          - `Gift For`: `<Recipient Name>` (or `Unassigned Gift Link #N`)
          - `Delivery`: `Direct Ship — <City, State>` or `Walden Gift Link`
          - `Gift Card`: `Included` or `Personalize after checkout`
        - Private properties (underscore-prefixed, hidden from storefront display, persisted on Shopify order):
          - `_gift_batch_id`: `<batchId>`
          - `_gift_recipient_id`: `<recipientId>`
          - `_gift_mode`: `direct` | `claim_link`
     5. Writes `cart.attributes` (`gift_batch_id`) via `POST /cart/update.js` and redirects to `/checkout` (appending `?discount={free_shipping_code}` if configured in Theme Editor; automatic Shopify discounts apply natively and combine with free shipping).

---

## 4. Companion Service Design (`~/Code/active/walden-gifts`)

### Tech Stack & Project Structure
- Next.js 16 (App Router) + React 19 + TypeScript + Tailwind CSS 4
- Prisma 7 + `@prisma/adapter-pg` on Neon Postgres
- `jose` JWT for `/admin` session auth (shared `ADMIN_PASSWORD`, HTTP-only `SameSite=Lax` cookie)
- `zod` for request & webhook payload validation
- `vitest` for unit & route handler tests
- `resend` for transactional Gift Arrival & Buyer Tracker emails (with safe dry-run logging when `RESEND_API_KEY` is unset locally)

```
~/Code/active/walden-gifts/
├── prisma/schema.prisma
├── prisma.config.ts
├── src/
│   ├── app/
│   │   ├── layout.tsx                             # Geist font, Walden calm theme tokens (light + dark)
│   │   ├── page.tsx                               # Links to walden.us/pages/gifting & /admin
│   │   ├── claim/[token]/page.tsx                 # Branded recipient gift unwrap, variant swap & address claim
│   │   ├── track/[token]/page.tsx                 # Buyer tracker: statuses, post-checkout personalize, copy/SMS/email links
│   │   ├── admin/
│   │   │   ├── login/page.tsx                     # Shared-password login
│   │   │   └── page.tsx                           # Ops console: batches, mismatch flags, retry child-order split, resend
│   │   └── api/
│   │       ├── gift-batches/route.ts              # POST create draft batch (CORS allowlisted)
│   │       ├── claim/[token]/route.ts             # GET claim payload (+ live same-price variants), POST claim gift
│   │       ├── track/[token]/route.ts             # GET live tracker data
│   │       ├── track/[token]/recipients/[id]/route.ts # PATCH personalize name/email/card before claimed; POST send/resend email
│   │       ├── contacts/google/
│   │       │   ├── start/route.ts                 # Validates origin, sets CSRF cookie, redirects to Google OAuth
│   │       │   └── callback/route.ts              # Exchanges code, fetches Google People connections, postMessages opener
│   │       ├── webhooks/shopify/
│   │       │   ├── orders-paid/route.ts           # HMAC verify -> reconcile -> partial hold parent -> split direct -> activate links -> email tracker
│   │       │   └── fulfillments-create/route.ts   # HMAC verify -> sync tracking URL & advance GiftBatch status
│   │       ├── admin/
│   │       │   ├── login/route.ts
│   │       │   ├── logout/route.ts
│   │       │   ├── batches/route.ts
│   │       │   └── recipients/[id]/retry/route.ts # Retry failed child-order creation or edit address before fulfillment
│   │       └── health/route.ts
│   ├── lib/
│   │   ├── prisma.ts
│   │   ├── auth.ts                                # jose JWT + timingSafeEqual password verify
│   │   ├── cors.ts                                # Strict ALLOWED_ORIGINS allowlist + preflight helper
│   │   ├── tokens.ts                              # 32-byte crypto.randomBytes hex tokens + HMAC state signing
│   │   ├── shopify.ts                             # Admin GraphQL client + HMAC verification + fulfillmentOrderSplit/Hold + orderCreate + variant lookup + inventory adjust
│   │   ├── split-order.ts                         # Pure orchestration for orders/paid + fulfillments/create + claim fulfillment
│   │   ├── card-note.ts                           # Formats order.note for 3PL printed card + {first_name} interpolation
│   │   └── email.ts                               # Resend templates: Gift Arrival email + Buyer Tracker email
│   └── proxy.ts                                   # Next.js 16 middleware protecting /admin & /api/admin/*
├── tests/
│   ├── split-order.test.ts
│   ├── shopify-hmac.test.ts
│   ├── claim-flow.test.ts
│   ├── tracker-personalize.test.ts
│   └── card-note.test.ts
└── .env.example
```

### Database Schema (`prisma/schema.prisma`)

```prisma
enum BatchStatus {
  DRAFT
  PAID
  NEEDS_REVIEW
  PARTIALLY_FULFILLED
  COMPLETED
  CANCELLED
}

enum DeliveryMode {
  DIRECT
  CLAIM_LINK
}

enum LinkDeliveryMethod {
  EMAIL_AUTO
  MANUAL_SHARE
}

enum RecipientStatus {
  PENDING_PAYMENT
  AWAITING_CLAIM
  CLAIMED
  ORDER_CREATED
  SHIPPED
  FAILED
  CANCELLED
}

model GiftBatch {
  id                       String          @id @default(cuid())
  status                   BatchStatus     @default(DRAFT)
  shopifyParentOrderId     String?         @unique
  shopifyParentOrderNumber String?
  buyerName                String?
  buyerEmail               String?
  senderSignature          String
  trackerToken             String          @unique
  mismatchNotes            String?
  paidAt                   DateTime?
  createdAt                DateTime        @default(now())
  updatedAt                DateTime        @updatedAt
  recipients               GiftRecipient[]
}

model GiftRecipient {
  id                      String              @id @default(cuid())
  batchId                 String
  batch                   GiftBatch           @relation(fields: [batchId], references: [id], onDelete: Cascade)
  mode                    DeliveryMode
  status                  RecipientStatus     @default(PENDING_PAYMENT)
  name                    String              @default("")
  email                   String?
  phone                   String?
  productId               String
  productHandle           String
  productTitle            String
  variantId               String
  variantTitle            String?
  unitPriceCents          Int
  imageUrl                String?
  allowVariantSwap        Boolean             @default(false)
  cardMessage             String              @default("")
  shippingAddressJson     Json?
  deliveryMethod          LinkDeliveryMethod?
  claimToken              String              @unique
  shopifyChildOrderId     String?             @unique
  shopifyChildOrderNumber String?
  trackingNumber          String?
  trackingUrl             String?
  lastError               String?
  claimedAt               DateTime?
  emailSentAt             DateTime?
  createdAt               DateTime            @default(now())
  updatedAt               DateTime            @updatedAt

  @@index([batchId])
  @@index([shopifyChildOrderId])
}

model WebhookEvent {
  id          String   @id
  topic       String
  processedAt DateTime @default(now())
}
```

### Order Splitting, Reconciliation & State-Transition Rules

1. **Webhook security & idempotency:**
   - Every Shopify webhook verifies `X-Shopify-Hmac-Sha256` against the raw request body using `crypto.timingSafeEqual`.
   - `X-Shopify-Webhook-Id` is persisted atomically in `WebhookEvent`; duplicate deliveries immediately return `200 { duplicate: true }`.
2. **Line-item reconciliation (`orders/paid`):**
   - Extract all line items containing `_gift_batch_id` and `_gift_recipient_id`. If none exist, return `200 { ignored: true }`.
   - For each matched `GiftRecipient`:
     - **Authoritatively overwrite `unitPriceCents`** from the paid Shopify line item's pre-discount unit price (`Math.round(Number(lineItem.price) * 100)`) so an unauthenticated storefront POST can never spoof a higher price tier for variant swaps.
     - Verify `lineItem.quantity === 1` and `String(lineItem.variant_id) === recipient.variantId`. Any quantity or variant discrepancy is logged in `GiftBatch.mismatchNotes` and sets `BatchStatus.NEEDS_REVIEW`.
   - Any stored `GiftRecipient` belonging to that batch whose ID is **not** present in the paid order (e.g., removed in cart before checkout) is marked `RecipientStatus.CANCELLED`.
3. **Mixed-cart-safe parent order hold (`orders/paid`):**
   - Query the parent order's open `fulfillmentOrders` and their `lineItems` via Shopify Admin GraphQL.
   - For each `FulfillmentOrder` containing gift line items:
     - If it contains **only** gift line items, call `fulfillmentOrderHold` directly (`reason: OTHER`, `reasonNotes: "Walden Multi-Gift parent order — fulfilled via split child orders"`).
     - If it contains **both** gift line items and non-gift personal items (mixed cart), first call `fulfillmentOrderSplit` to separate the gift line items into their own `FulfillmentOrder`, then call `fulfillmentOrderHold` **only** on the split gift `FulfillmentOrder` — so the buyer's personal items ship normally without being stranded!
   - Tag the parent order `walden-gift-parent`.
4. **Child order creation (`DIRECT` on `orders/paid`, and `CLAIM_LINK` upon claim):**
   - Idempotent guard: skip if `recipient.shopifyChildOrderId` is already set.
   - Call Shopify Admin GraphQL `orderCreate`:
     - `lineItems`: `[{ variantId: "gid://shopify/ProductVariant/<selectedVariantId>", quantity: 1, priceSet: { shopMoney: { amount: "0.00", currencyCode: "USD" } } }]` (keeps both Gross Sales and Net Sales at `$0.00` in Shopify Analytics and `walden-dashboard`).
     - `financialStatus: PAID`
     - `options`:
       - `inventoryBehaviour`: `"BYPASS"` when shipping the originally paid variant (parent order already decremented stock). When a claim-link recipient swaps to a different variant (`selectedVariantId !== originalVariantId`), use `"DECREMENT_OBEYING_POLICY"` for the new variant and record a restock adjustment (`+1`) on the original variant via `inventoryAdjustQuantities` (logged cleanly if location/inventory item lookup fails, without blocking gift fulfillment).
       - `sendReceipt: false` (friend never sees an invoice or `$0` receipt).
       - `sendFulfillmentReceipt: Boolean(recipient.email)` (when `order.email` is set to `recipient.email`, Shopify emails carrier tracking directly to the friend).
     - `email`: `recipient.email || undefined`
     - `shippingAddress`: recipient's validated address.
     - `note`: formatted physical card block:
       ```
       --- GIFT CARD MESSAGE ---
       To: Alex Rivera

       Wishing you a calm and restorative year ahead.

       From: Eddie
       -------------------------
       Walden Gift Order (Parent #10421)
       ```
     - `tags`: `["walden-gift-child", "gift-order", "parent:<parentNumber>"]`
     - `customAttributes`: `[{ key: "gift_parent_order", value: "#<parentNumber>" }, { key: "gift_recipient_name", value: "<name>" }]`
   - Failure isolation: each recipient's `orderCreate` runs inside its own `try/catch`; errors set `status: FAILED` + `lastError` and never block other recipients.
5. **Claim-link activation & emails (`orders/paid`):**
   - For each paid `CLAIM_LINK` recipient: transition `PENDING_PAYMENT` → `AWAITING_CLAIM`.
   - If `deliveryMethod === EMAIL_AUTO` and `recipient.email` is present, send the Walden Gift Arrival email via Resend and stamp `emailSentAt`.
   - Send the **Buyer Tracker Email** to `order.email` (buyer) containing their direct link to `https://gifts.walden.us/track/<trackerToken>` with a summary of direct shipments and ready-to-share claim links.
   - Update `GiftBatch.status` to `PAID` (or `NEEDS_REVIEW` if any mismatch/failure occurred).
6. **Fulfillment tracking sync (`fulfillments/create`):**
   - Normalize Shopify's numeric webhook `order_id` to GraphQL GID (`gid://shopify/Order/${payload.order_id}`) and match against `GiftRecipient.shopifyChildOrderId`. (Ignore non-matching orders.)
   - Update `trackingNumber`, `trackingUrl`, and `status: SHIPPED`.
   - Recompute parent `GiftBatch.status`: if all non-cancelled recipients are `SHIPPED` → `COMPLETED`; if at least one is `SHIPPED` → `PARTIALLY_FULFILLED`.
7. **Buyer Gift Tracker & Post-Checkout Personalization (`/track/[token]`):**
   - Displays batch summary, every recipient's live status (`Waiting for Friend`, `Claimed — Preparing`, `Shipped` + tracking link, `Action Needed`), and one-tap **`Copy Gift Link`** / **`Text Link`** (`sms:?&body=...`) / **`Send Email`** actions.
   - For any `AWAITING_CLAIM` recipient (especially unassigned slots from **Reserve N Gift Links**!), the buyer can click **`Personalize`** inline to edit the friend's **Name**, **Email**, and **Personal Card Message** (`PATCH /api/track/[token]/recipients/[id]`, allowed only while `status === AWAITING_CLAIM`) right before copying, texting, or emailing the link!
8. **Recipient Claim Page (`/claim/[token]`):**
   - Calm Walden unwrapping experience showing the sender's card (`To`, message, `From`), product photo, and description.
   - If `allowVariantSwap` is true, fetches live in-stock variants of `productId` via Shopify Admin GraphQL and strictly filters to variants whose current Shopify price is `<= recipient.unitPriceCents` (specifically equal to `recipient.unitPriceCents` so swaps stay same-price).
   - Submitting **"Accept Gift & Ship to Me"** executes an atomic conditional update (`updateMany` where `claimToken = token AND status = AWAITING_CLAIM` → `CLAIMED`), persists shipping address + chosen variant, invokes `createChildOrderForRecipient`, and transitions to `ORDER_CREATED`. Already-claimed links display a calm *"Gift Claimed"* status card with tracking once shipped.
9. **Auth & Admin Ops (`/admin`):**
   - `src/proxy.ts` enforces valid `jose` JWT session cookie on `/admin` (except `/admin/login`) and `/api/admin/*` (except `/api/admin/login`).
   - Password verified with `crypto.timingSafeEqual` against `ADMIN_PASSWORD`.
   - Ops console lists all `GiftBatch` records, highlights `NEEDS_REVIEW` / `FAILED` rows, and provides one-click **Retry Split Order** and **Resend Email** actions.

---

## 5. Verification Strategy

1. **Theme unit tests:** `node --test tests/gift-studio-parsers.test.mjs` covering `.vcf` (single & multi-contact, Apple iCloud format, folded lines, addresses/phones/emails), CSV/paste parsing, volume discount tier calculation, `{first_name}` card formatting, and recipient validation.
2. **Theme visual & interactive verification:** Local standalone HTML preview harness rendering `gift-studio.css` + `gift-studio.js` against realistic Walden products, checked across desktop (1440px) & phone (390px), keyboard-only navigation, 200% text scaling, empty/loading/error states, `.vcf` drag/import, CSV paste, Reserve-N bulk links, and volume tier transitions.
3. **Companion service automated tests:** `npm test` (Vitest) covering Shopify HMAC verification, idempotent webhook replay, mixed-cart `fulfillmentOrderSplit` + partial `fulfillmentOrderHold`, `$0.00` `priceSet` + `BYPASS` inventory child order creation, authoritative `unitPriceCents` overwrite, cart-edit mismatch handling, atomic claim race protection, same-price variant swap validation, post-checkout personalization guard (rejected once claimed), `fulfillments/create` GID matching + batch status rollup, and admin auth protection.
4. **Companion service live run & UI verification:** Run `npm run typecheck`, `npm test`, `npm run build`, and `npm run dev` locally; inspect `/claim/[token]`, `/track/[token]`, and `/admin` in light & dark mode, narrow & wide viewports, keyboard-only.
5. **Production launch checklist (for Eddie):**
   - Provision Neon DB & run `npx prisma db push`
   - Deploy `walden-gifts` to Vercel team `ec-efed32ac` + attach `gifts.walden.us`
   - Create Shopify custom app Admin API token (`write_orders`, `write_fulfillment_orders`, `read_products`, `write_inventory`) + register `orders/paid` & `fulfillments/create` webhooks
   - Configure Shopify Automatic Volume Discounts (5+ = 10%, 10+ = 15%, 20+ = 20% on curated gift collection) AND Free Shipping discount (`WALDEN-GIFT-SHIP` or automatic), both set to **combine** with product/order/shipping discounts
   - Create Google Cloud OAuth 2.0 Web Client (`contacts.readonly`) for Google Contacts import
   - Verify `walden.us` domain in Resend (or set `RESEND_FROM`)
   - Run one real test order end-to-end against `waldenss.myshopify.com` to confirm 3PL sees the child order's address & gift note and skips the held parent order.
