# Multi-Recipient Gifting — Task Checklist

- [x] Clone `waldenmeditation/walden-shopify-theme` and create worktree `~/Code/.worktrees/walden-shopify-theme-gifting`
- [x] Write and review design specification (`docs/superpowers/specs/2026-11-30-multi-recipient-gifting-design.md`)
- [x] Write implementation plan (`docs/superpowers/plans/2026-11-30-multi-recipient-gifting.md`)
- [x] Build pure parsers, volume tier calculator, validation & unit tests (`assets/gift-studio-parsers.js`, `tests/gift-studio-parsers.test.mjs`)
- [x] Build Walden Gift Studio storefront section, CSS & interactive JS (`sections/gift-studio.liquid`, `assets/gift-studio.css`, `assets/gift-studio.js`)
- [x] Update `templates/page.gifting.json`, `templates/page.gift-guide.json`, and add `.shopifyignore`
- [x] Scaffold and build `~/Code/active/walden-gifts` companion service (Prisma schema, Shopify GraphQL order splitter, claim/tracker/admin APIs & UI, Google Contacts OAuth)
- [x] Run all tests, typecheck, build, and end-to-end interactive UI verification
