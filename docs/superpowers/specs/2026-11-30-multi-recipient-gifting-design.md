# Walden Multi-Recipient Gifting — Design Specification

**Date:** 2026-11-30
**Status:** Approved for implementation planning
**Repositories:**
1. Storefront theme worktree: `/Users/eddie/Code/.worktrees/walden-shopify-theme-gifting` (branch `feature/multi-recipient-gifting` of `waldenmeditation/walden-shopify-theme`)
2. Companion service: `/Users/eddie/Code/active/walden-gifts` (Next.js + Prisma/Neon Postgres + Shopify Admin GraphQL API + Resend, deployed on Vercel team `ec-efed32ac`)

---

## 1. Goal & Scope

Revise Walden's gifting experience so a buyer can effortlessly purchase individually packaged Walden gifts for multiple friends in a single checkout, attach personalized physical gift cards, import recipients from contacts, and handle friends whose mailing addresses they don't know via branded Walden gift-claim links.

### Key Requirements
- **Hybrid delivery per recipient:** Buyer can ship directly (when they have a friend's address) OR send a Walden gift-claim link (when they don't have the address; friend sees their card, optionally confirms color/variant, and enters their own address).
- **Curated giftable catalog & free shipping:** Only products from a Theme-Editor-configurable curated collection (default `best-selling-gifts`) are offered in the Gift Studio. All multi-recipient gift orders include free shipping.
- **Individual packaging & physical cards via 3PL:** Each recipient resolves to one individual Shopify order with their shipping address and formatted personal card message in `order.note`, so Walden's 3PL automatically packs each box individually and prints the card/gift slip.
- **Zero revenue double-counting:** The buyer pays once on the Shopify parent order (real revenue). The parent order receives a Shopify fulfillment hold so the 3PL does not ship one consolidated box; each split child order is created at `$0.00` (100% discounted) and tagged `walden-gift-child`.
- **Effortless bulk contact entry:** Supports Apple Contacts `.vcf` drag-and-drop/file upload (client-side), Google Contacts OAuth picker (`contacts.readonly`), CSV/paste import, native Android Contact Picker API (progressive enhancement), and quick manual entry.
- **Calm Walden aesthetic + Apple HIG discipline:** Matches Walden's Geist typography, `#030302` ink, `#d3cec5` hairlines, and `#ffffff` / `#f7f6f3` surfaces. Follows HIG rules (content-first, one primary CTA per view, verb buttons, validate on blur, accessible labels, 44px touch targets, visible `:focus-visible`, `prefers-reduced-motion`, 200% text scaling, light/dark support on companion app).

---

## 2. System Architecture

```
┌──────────────────────────────────────────────────────────────────────┐
│ Storefront: walden.us/pages/gifting (walden-shopify-theme)           │
│  sections/gift-studio.liquid + assets/gift-studio.{js,css}           │
│  - Curated catalog (Liquid collection JSON)                          │
│  - Apple .vcf parser, CSV/paste parser, Android Contacts, manual UI  │
│  - Google Contacts OAuth popup -> companion /api/contacts/google/*   │
│  - Card composer w/ {first_name} batch-apply & live card preview     │
│  - Draft persistence in localStorage                                 │
└───────────────────┬─────────────────────────────┬────────────────────┘
                    │ 1. POST /api/gift-batches   │ 2. /cart/add.js +
                    │    (returns batchId +       │    /checkout?discount=
                    │     recipientIds)           │
                    ▼                             ▼
┌────────────────────────────────────────┐   ┌─────────────────────────┐
│ Companion Service: walden-gifts        │   │ Shopify Checkout        │
│ (Next.js App Router on Vercel + Neon)  │◄──┤ (Single payment,        │
│                                        │   │  orders/paid webhook,   │
│  - POST /api/gift-batches              │   │  fulfillments/create)   │
│  - POST /api/webhooks/shopify/orders-  │   └───────────┬─────────────┘
│         paid (HMAC verified)           │               │
│  - POST /api/webhooks/shopify/         │               │
│         fulfillments-create            │               │
│  - GET  /api/contacts/google/{start,   │               │ Shopify Admin
│         callback}                      │               │ GraphQL API
│  - /claim/[token] (recipient unwrap)   │───────────────┘
│  - /track/[token] (buyer tracker)      │  - fulfillmentOrderHold on
│  - /admin (password-gated ops console) │    parent order
└────────────────────────────────────────┘  - orderCreate ($0 child
                                              orders w/ address + note)
```

### Cross-Origin / App Proxy Strategy
- `sections/gift-studio.liquid` accepts a configurable `api_base_url` section setting (defaulting to `/apps/gifts` when configured as a Shopify App Proxy pointing to `https://gifts.walden.us/api/proxy`, OR directly to `https://gifts.walden.us` with explicit CORS allowlist for `https://walden.us`, `https://www.walden.us`, `https://waldenss.myshopify.com`, and `http://localhost:*` in dev).
- Supporting both App Proxy and direct CORS-allowlisted origin ensures local testing with `shopify theme dev` works out of the box.

---

## 3. Storefront Design (`walden-shopify-theme`)

### Files to Create / Modify
- **Modify:** `templates/page.gifting.json` — Replace placeholder blocks with `gift-studio` section (keeping a slim corporate/concierge contact footer link for 50+ order inquiries).
- **Modify:** `templates/page.gift-guide.json` — Add a clean editorial banner/callout block linking to `/pages/gifting` (*"Buying for multiple friends? Use Walden Gift Studio — individual boxes, personal cards, free shipping."*).
- **Create:** `sections/gift-studio.liquid` — Liquid markup, serialized curated collection data (`<script type="application/json">`), accessible structure, and Theme Editor schema settings.
- **Create:** `assets/gift-studio.css` — Walden-native styling, responsive layout, card preview, dialogs/sheets, HIG states (loading/empty/error/focus/reduced-motion/200% zoom).
- **Create:** `assets/gift-studio.js` — Modular ES module (state store + `localStorage` draft persistence, `.vcf` vCard 2.1/3.0/4.0 parser, CSV/paste parser, Android Contact Picker, Google Contacts popup bridge, card composer, checkout batch submission + `/cart/add.js`).
- **Create:** `assets/gift-studio-parsers.js` — Pure, zero-DOM contact/vCard/CSV/template-token parsing helpers (directly unit-testable with Node's built-in test runner `node --test`).
- **Create:** `tests/gift-studio-parsers.test.mjs` — Unit tests for `.vcf` multi-contact parsing, quoted-printable/UTF-8 unfolding, CSV/paste parsing, `{first_name}` card interpolation, and checkout payload validation.
- **Create:** `.shopifyignore` — Exclude `docs/`, `tests/`, `tasks/` from theme uploads.

### Storefront User Flow
1. **Header & Mode Selector (Content-First):**
   - Headline: *"Send Walden Gifts"*
   - Subtitle: *"Individually packaged and shipped to each friend with a printed card. Free shipping included."*
   - Mode segmented control: **`Same Gift for Everyone`** (default — fastest for bulk) | **`Pick per Friend`**.
2. **Step 1 — Choose Gift(s):**
   - Renders curated products from `section.settings.gift_collection` (fallback `collections['best-selling-gifts']`, then `collections['all']` with clear empty state if none).
   - Each card displays product photo, title, price, and inline variant pills/swatches (out-of-stock variants dimmed with `disabled` and `"Sold out"` label).
   - In `Same Gift for Everyone` mode, selecting a product/variant highlights it as the active gift for all recipients (existing recipients update automatically unless individually overridden).
   - In `Pick per Friend` mode, each recipient row includes an inline gift & variant selector populated from the curated catalog.
3. **Step 2 — Add Friends:**
   - Action toolbar above the recipient list:
     - **`Add Friend`** (adds focused empty row)
     - **`Import Apple Contacts (.vcf)`** (opens file picker + full dropzone for `.vcf`; parses `FN`, `N`, `ADR`, `EMAIL`, `TEL`; supports multi-contact vCards)
     - **`Import Google Contacts`** (opens OAuth popup to companion service; renders searchable multi-select `<dialog>` sheet with checkboxes + **"Add N Friends"** CTA; hidden/gracefully disabled with hint if `api_base_url` has Google Contacts disabled)
     - **`Paste or Upload CSV`** (opens `<dialog>` sheet supporting both raw paste like `Alex Rivera, alex@example.com` and CSV file upload with live parsed preview + **"Add N Friends"** CTA)
     - **`Pick from Phone Contacts`** (rendered automatically only when `'contacts' in navigator && 'ContactsManager' in window`, i.e., Android Chrome)
   - **Recipient List (each friend row):**
     - Header: Friend index + name preview + assigned gift badge + **`Remove`** button (with 6-second inline **"Removed [Name] — Undo"** bar instead of a nag modal).
     - Delivery segmented control: **`Ship Directly`** | **`Send Gift Link`**.
       - Smart default on import: contacts with street + city + zip default to `Ship Directly`; contacts without complete address default to `Send Gift Link`.
     - If `Ship Directly`: Full Name, Street Address, Apt/Suite (optional), City, State/Province, Postal Code, Country (US default), optional Recipient Email (for shipping updates). All fields have visible `<label>`s, `autocomplete` hints, and validate on blur with inline fix guidance.
     - If `Send Gift Link`: Recipient Name, delivery toggle (**`Email gift link automatically`** requiring Email, OR **`I'll share the link myself`** where email is optional and buyer gets copy/text links on checkout confirmation & Gift Tracker), plus checkbox **`Let friend choose their preferred color/variant`** (enabled by default when product has multiple same-price variants).
4. **Step 3 — Write Cards:**
   - **`From (Sender Signature)`** input (e.g., *"Eddie"*).
   - **`Write Once for Everyone`** panel: textarea with one-click **`+ {first_name}`** chip, live character count (280-char physical card limit), and **`Apply to All Cards`** button (offers undo if overwriting custom notes).
   - **Per-Friend Card List + Live Printed Card Preview:** Selecting any friend shows a calm heavyweight cream card preview (`To [First Name]`, formatted message, `From [Sender]`) beside their editable note textarea, with a badge showing `Custom` vs `Shared` vs `No message`.
5. **Sticky Summary Rail & Checkout Hand-Off:**
   - Displays total recipients, breakdown (`Direct ship` vs `Gift link`), free shipping line, and subtotal.
   - Displays inline validation summary (clickable items jump to & focus the exact invalid field).
   - Single primary filled button: **`Checkout N Gifts — $X,XXX`**.
   - On click:
     1. Validates all recipients and disables button with honest status (`"Saving your gift list…"`).
     2. Calls `POST {api_base_url}/api/gift-batches` with full recipient list + card notes + sender signature → receives `{ batchId, trackerUrl, recipients: [{ clientId, recipientId }] }`.
     3. Calls Shopify Ajax Cart API (`POST /cart/clear.js` optional or warns if existing non-gift items exist — specifically: **preserves existing non-gift cart items** by removing only any prior `_gift_batch_id` items if re-submitting a draft, then `POST /cart/add.js` with one line item per recipient):
        - Public properties (visible cleanly in cart drawer & checkout):
          - `Gift For`: `<Recipient Name>`
          - `Delivery`: `Direct Ship — <City, State>` or `Walden Gift Link`
          - `Gift Card`: `Included` (or `No card note`)
        - Private properties (underscore-prefixed, hidden in Horizon cart & checkout, persisted on Shopify order):
          - `_gift_batch_id`: `<batchId>`
          - `_gift_recipient_id`: `<recipientId>`
          - `_gift_mode`: `direct` | `claim_link`
     4. Updates `cart.attributes` (`gift_batch_id`, `gift_tracker_url`) via `POST /cart/update.js`.
     5. Redirects to `/checkout` (appending `?discount={free_shipping_code}` if configured in Theme Editor settings, e.g., `WALDEN-GIFT-SHIP`).
   - **Fallback Resilience:** If `api_base_url` is blank (e.g., theme preview before backend deploy), surfaces a clear inline notice in test/dev mode rather than failing silently.

---

## 4. Companion Service Design (`~/Code/active/walden-gifts`)

### Tech Stack & Project Structure
- Next.js 16 (App Router) + React 19 + TypeScript + Tailwind CSS 4
- Prisma 7 + `@prisma/adapter-pg` on Neon Postgres
- `jose` JWT for `/admin` session auth (shared `ADMIN_PASSWORD`, HTTP-only `SameSite=Lax` cookie)
- `zod` for request & webhook payload validation
- `vitest` for unit & route handler tests
- `resend` for transactional gift-claim & buyer-tracker emails (with console/dry-run mode when `RESEND_API_KEY` is absent in local dev)

```
~/Code/active/walden-gifts/
├── prisma/schema.prisma
├── src/
│   ├── app/
│   │   ├── layout.tsx                   # Geist font, Walden calm theme tokens (light + dark)
│   │   ├── page.tsx                     # Redirects to walden.us/pages/gifting (or status splash)
│   │   ├── claim/[token]/page.tsx       # Branded recipient gift unwrap & address claim page
│   │   ├── track/[token]/page.tsx       # Buyer gift tracker (statuses, copy/SMS links, resend)
│   │   ├── admin/
│   │   │   ├── login/page.tsx           # Shared-password login
│   │   │   └── page.tsx                 # Ops console: batches, failures, retry split, resend
│   │   └── api/
│   │       ├── gift-batches/route.ts    # POST create draft batch (CORS allowlisted)
│   │       ├── claim/[token]/route.ts   # GET claim payload, POST submit address & swap variant
│   │       ├── track/[token]/route.ts   # GET live tracker data, POST resend email
│   │       ├── contacts/google/
│   │       │   ├── start/route.ts       # Redirects popup to Google OAuth (contacts.readonly)
│   │       │   └── callback/route.ts    # Exchanges code, fetches contacts, postMessages opener
│   │       ├── webhooks/shopify/
│   │       │   ├── orders-paid/route.ts         # HMAC verify -> hold parent -> split direct children -> send links
│   │       │   └── fulfillments-create/route.ts # HMAC verify -> sync tracking URL to GiftRecipient
│   │       ├── admin/
│   │       │   ├── login/route.ts
│   │       │   ├── logout/route.ts
│   │       │   ├── batches/route.ts
│   │       │   └── recipients/[id]/retry/route.ts
│   │       └── health/route.ts
│   ├── lib/
│   │   ├── prisma.ts
│   │   ├── auth.ts                      # jose JWT + timingSafeEqual password verify
│   │   ├── cors.ts                      # Strict origin allowlist helper
│   │   ├── tokens.ts                    # 32-byte crypto.randomBytes hex tokens
│   │   ├── shopify.ts                   # Admin GraphQL client + HMAC verification + orderCreate + fulfillmentOrderHold + variant lookup
│   │   ├── split-order.ts               # Pure orchestration: reconcile paid order -> hold parent -> create child orders -> trigger emails
│   │   ├── card-note.ts                 # Formats order.note for 3PL printed card
│   │   └── email.ts                     # Resend templates: Gift Arrival email + Buyer Tracker email
│   └── proxy.ts                         # Next.js 16 middleware protecting /admin & /api/admin/*
├── tests/
│   ├── split-order.test.ts
│   ├── shopify-hmac.test.ts
│   ├── claim-flow.test.ts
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
  name                    String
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

### Order Splitting & Reconciliation Rules
1. **Webhook security & idempotency:**
   - Every Shopify webhook verifies `X-Shopify-Hmac-Sha256` against the raw request body using `crypto.timingSafeEqual`.
   - `X-Shopify-Webhook-Id` is recorded in `WebhookEvent`; duplicate deliveries immediately return `200 { duplicate: true }`.
2. **Line-item reconciliation:**
   - Extract all line items containing `_gift_batch_id` and `_gift_recipient_id`. If none exist, return `200 { ignored: true }`.
   - Verify the paid quantity and `variant_id` for each `_gift_recipient_id` match the stored `GiftRecipient` row.
   - If the buyer edited quantities or removed a recipient in Shopify Cart/Checkout:
     - Only split recipients actually present and paid for in the order.
     - Mark removed recipients `CANCELLED` (or omit from fulfillment) and record a note in `GiftBatch.mismatchNotes` with `BatchStatus.NEEDS_REVIEW` if an unexpected quantity mismatch occurred so `/admin` flags it immediately.
3. **Parent order hold:**
   - Query the parent order's `fulfillmentOrders` via Shopify Admin GraphQL.
   - Apply `fulfillmentOrderHold` (`reason: OTHER`, `reasonNotes: "Walden Multi-Gift parent order — individually fulfilled via split child orders"`) and add tag `walden-gift-parent`.
4. **Child order creation (for `DIRECT` on payment, and for `CLAIM_LINK` upon claim):**
   - Idempotent check: skip if `recipient.shopifyChildOrderId` is already populated.
   - Call Shopify Admin GraphQL `orderCreate`:
     - `lineItems`: `[{ variantId: gid://shopify/ProductVariant/<variantId>, quantity: 1, priceSet: { shopMoney: { amount: "0.00", currencyCode: "USD" } } }]` (or original price with 100% line discount `"Walden Multi-Gift — Paid on Order #<parentNumber>"` so Shopify reports $0 net revenue on child orders).
     - `financialStatus: PAID`
     - `shippingAddress`: recipient's validated address (`firstName`, `lastName`, `address1`, `address2`, `city`, `provinceCode`, `zip`, `countryCode`, `phone`)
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
     - `options`: `sendReceipt: false`, `sendFulfillmentReceipt: true` (when recipient email is present so they receive carrier tracking without ever seeing price/invoice).
   - Failure isolation: wrap each recipient's `orderCreate` in `try/catch`; on error store `status: FAILED` + `lastError` and continue splitting remaining recipients.
5. **Recipient Claim Page (`/claim/[token]`):**
   - Shows calm Walden presentation: product photo, title, sender's printed card preview, and (if `allowVariantSwap` is true) live in-stock variants of the same product at the **same unit price** (`unitPriceCents`) fetched from Shopify Admin GraphQL (with graceful fallback to the originally chosen variant if Shopify is unreachable).
   - Recipient fills shipping address + optional email for tracking and clicks **`Accept Gift & Ship to Me`**.
   - Server atomically transitions `status` from `AWAITING_CLAIM` → `CLAIMED` (conditional `updateMany` where `status = AWAITING_CLAIM` prevents double-claim race conditions!), stores address & selected variant, calls `createChildOrderForRecipient`, and updates status to `ORDER_CREATED`.
6. **Buyer Tracker (`/track/[token]`):**
   - Shows batch summary + every friend's status pill (`Waiting for Friend`, `Claimed — Preparing`, `Shipped` with tracking link, `Action Needed`).
   - For any `AWAITING_CLAIM` friend, provides one-tap **`Copy Gift Link`**, **`Text Link`** (`sms:?&body=...`), and **`Send Email`** / **`Resend Email`** actions.
7. **Google Contacts OAuth (`/api/contacts/google/*`):**
   - Uses minimal read-only scope `https://www.googleapis.com/auth/contacts.readonly`.
   - Callback fetches up to 1,000 connections via Google People API (`names,emailAddresses,phoneNumbers,addresses`), extracts a clean JSON array, posts it back to `window.opener` (strictly checking `targetOrigin` against the Shopify storefront origin allowlist), and closes the popup. **Zero contacts are stored in Postgres** until the buyer explicitly clicks Checkout.
8. **Auth & Security:**
   - `/admin` and `/api/admin/*` strictly require valid `jose` JWT session cookie minted via `/api/admin/login` using `timingSafeEqual` against `ADMIN_PASSWORD`.
   - `/claim/[token]` and `/track/[token]` use 256-bit cryptographically random hex tokens (never enumerable).
   - No PII or addresses are exposed in Shopify cart public properties or query strings.

---

## 5. Verification Strategy

1. **Theme unit tests:** `node --test tests/gift-studio-parsers.test.mjs` covering `.vcf` (single & multi-contact, Apple iCloud format, folded lines, addresses/phones/emails), CSV/paste parsing, `{first_name}` card formatting, and payload validation.
2. **Theme visual & interactive verification:** Local preview harness / rendered verification across desktop (1440px) & mobile (390px), keyboard-only navigation, 200% text scaling, empty/loading/error states, and real `.vcf` + CSV drag/import testing.
3. **Companion service automated tests:** `npm test` (Vitest) covering Shopify HMAC verification, idempotent webhook replay, parent hold + child order splitting, cart-edit mismatch handling, atomic claim race protection, same-price variant swap validation, card note formatting, and admin auth protection.
4. **Companion service live run & UI verification:** Run `npm run build` + `npm run dev` locally against test/mocked Shopify responses and inspect `/claim/[token]`, `/track/[token]`, and `/admin` in light & dark mode, narrow & wide viewports, keyboard-only.
5. **Production launch checklist (documented clearly for Eddie):**
   - Provision Neon DB & run `npx prisma db push`
   - Deploy `walden-gifts` to Vercel team `ec-efed32ac` + attach `gifts.walden.us`
   - Create Shopify custom app token (`write_orders`, `write_fulfillment_orders`, `read_products`) + register `orders/paid` & `fulfillments/create` webhooks
   - Configure free-shipping automatic discount or discount code in Shopify Admin
   - Create Google Cloud OAuth 2.0 Web Client (`contacts.readonly`) for Google Contacts import
   - Verify `walden.us` domain in Resend (or configure `RESEND_FROM`)
   - Run one real `$0.01` / test order end-to-end against `waldenss.myshopify.com` to confirm 3PL sees the child order's address & gift note and skips the held parent order.
