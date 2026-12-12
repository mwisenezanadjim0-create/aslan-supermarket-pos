# Aslan Supermarket POS — Development Roadmap

This roadmap is organized by priority. Major feature phases await your approval before implementation.

---

## Phase 1: Critical Fixes & Stabilization (Immediate Priority)
- **Credentials & Environment Safety (`database.js`, `.env.example`):**
  - Remove hardcoded Neon PostgreSQL URL from `database.js:20`.
  - Create `.env.example` documenting `DATABASE_URL`, `PORT`, `DB_ENGINE`.
  - Default local execution cleanly to `node:sqlite` (`supermarket.db`) when `DATABASE_URL` is unset; fail loudly and clearly if `DATABASE_URL` is configured but `pg` or connection fails (no silent fallback to an empty database in production).
- **Database Schema & SQL Compatibility (`database.js`, `server.js`):**
  - Add `initPgSchema()` for PostgreSQL (`NUMERIC` columns for currency/totals).
  - Fix `translateToPg()` so `RETURNING id` is not appended to `settings` inserts, convert `LIKE` -> `ILIKE`, and normalize `DATE` outputs to `YYYY-MM-DD` strings.
  - Replace `url.parse()` with `new URL()` in `server.js`.
- **Checkout Atomicity & Integrity (`server.js`, `pos.js`):**
  - Wrap `POST /api/orders` in a database transaction (`BEGIN` / `COMMIT` / `ROLLBACK`).
  - Recompute prices/totals server-side from DB product rows and validate `quantity > 0`.
  - Perform atomic stock deduction (`WHERE id = ? AND stock >= ?`).
  - Use a collision-free receipt number generator (sequence or `MAX(id)`/timestamp+counter).
  - Fix inconsistent tax defaults (`5.0` vs `18.0`) and support `0%` tax in `pos.js`.
  - Export `window.POS.holdCart` so `F8` shortcut works.
- **Deduplicate Frontend Files:**
  - Consolidate `public/` as the single source of truth for static assets (or remove redundant root duplicates after verifying Vercel routing).

## Phase 2: Security & Reliability Hardening
- Escape all dynamic values rendered via `innerHTML` (XSS prevention).
- Add static path traversal guard in `serveStatic()`.
- Restrict CORS origin configuration and sanitize 500 error responses.
- Add optional PIN/session lock for destructive actions (Settings, Restore, Delete Product) for multi-terminal/production use.
- Add automated integration test suite (Node `node:test`) covering DB, CRUD, checkout transactions, stock deduction, and reports.

## Phase 3: Core POS & Hardware Improvements
- Persist held carts in `localStorage` (survives page refresh).
- Wire `btnQuickAddProduct` in POS empty state.
- Fix `@media print` to support both **58mm** and **80mm** thermal receipts cleanly AND allow **A4/Letter Financial Report printing**.
- Respect `storeSettings.currency_symbol` across all tabs (remove hardcoded `$` and `RWF`).
- Replace external `api.qrserver.com` call in `qrcode.js` with a true offline SVG QR generator.

## Phase 4: Inventory & Financial Reporting Enhancements
- Fix `inventory.js` `updateKPIs()` so global counts don't corrupt when filtering.
- Add date-range (`from` / `to`) and payment-method filters to the Sales History UI.
- Add Inventory Valuation KPI card (Total Cost Value vs Retail Value) using existing `/api/reports/summary` data.
- Fix UTC vs localtime date comparison in daily/weekly/monthly SQL queries.

## Phase 5: Advanced Features (Requires Approval)
- Order void / refund workflow with stock restoration and audit trail.
- Multi-cashier login / shift close (Z-report / cash drawer reconciliation).
- Purchase orders & supplier restock history.
- Weighted / decimal quantities (`kg`) support in cart and stock.
