# Aslan Supermarket POS — Project Audit

**Audit Date:** 2026-12-08  
**Environment:** Windows, Node.js `v24.22.1` (`engines.node: >=20.x`)  
**Scope:** Complete codebase inspection, runtime baseline testing, database/SQL compatibility verification, and security review.

---

## 1. Architecture Overview

Aslan Supermarket POS is a lightweight, vanilla JavaScript + Node.js HTTP application with dual deployment targets:
1. **Local / LAN Terminal (`node server.js`):** Built-in `node:http` server listening on `0.0.0.0:3000`, intended for offline/local-network supermarket use with `node:sqlite` (`supermarket.db`).
2. **Vercel Serverless (`api/index.js` -> `server.js`):** Exports `handleRequest(req, res)` with `vercel.json` (`"version": 2`).

### Directory & File Inventory
- **Backend:**
  - `server.js` (788 lines): HTTP router, static file server, REST API (`/api/*`), LAN IP discovery.
  - `database.js` (466 lines): Multi-engine DB abstraction (`NeonPgDb`, `SqliteAsyncWrapper`, `FallbackDb`), SQLite-to-PostgreSQL regex translator (`translateToPg`), SQLite schema initializer (`initSqliteSchema`).
  - `api/index.js` (6 lines): Vercel serverless entrypoint delegating to `server.js`.
  - `package.json` / `package-lock.json`: Single dependency `pg@^8.23.1`.
  - `start.sh`: macOS bash launcher (`ipconfig getifaddr`, `open`).
- **Frontend (`public/` and duplicated in root):**
  - `public/index.html` (996 lines): Single-page 5-tab application (POS Register, Inventory & Stock, Reports & Analytics, Sales History, Settings) + 10 modals.
  - `public/css/style.css` (1,699 lines): Layout, POS grid/cart styles, thermal receipt `@media print` rules.
  - `public/js/app.js` (777 lines): App bootstrap, Web Audio API sound synthesizer, tab navigation, global shortcuts, modals, Sales History, Settings, Backup/Restore.
  - `public/js/pos.js` (720 lines): Product catalog, cart state, discount/tax/change calculations, checkout (`POST /api/orders`), in-memory held carts.
  - `public/js/inventory.js` (476 lines): Product CRUD, restock modal, expiry/stock KPIs, CSV export, barcode sticker printing, `localStorage` fallback sync.
  - `public/js/receipt.js` (210 lines): 80mm/58mm thermal receipt HTML formatter and `window.print()` trigger.
  - `public/js/reports.js` (353 lines): Financial KPIs, HTML5 `<canvas>` bar chart, top products, category breakdown, CSV export.
  - `public/js/scanner.js` (248 lines): USB HID keyboard-wedge burst listener (`<50ms` inter-key threshold) + `BarcodeDetector` camera scanner.
  - `public/js/barcode-gen.js` (119 lines): Zero-dependency Code 128B SVG generator.
  - `public/js/qrcode.js` (37 lines): Network pairing QR renderer (calls external `api.qrserver.com`).
- **Data & Backups:**
  - `supermarket.db` (61,440 bytes): Local SQLite DB containing 11 `settings` rows (`Kigali, Rwanda`, `RWF`, `18.0%` tax) and 0 products / 0 orders.
  - `backups/supermarket.db.initial-backup` (61,440 bytes): Initial SQLite backup.
  - `backups/aslan-backup-2026-11-15T10-11-56-857Z.json`: Empty catalog/orders snapshot with RWF settings.
  - `backups/aslan-sample-catalog-31-products.json`: 31 sample products (USD `$`, `5.0%` tax).

### Duplicate Files Identified
All 10 frontend files in `public/` (`index.html`, `css/style.css`, `js/*.js`) are **byte-for-byte identical** to the copies at the repository root (`index.html`, `css/style.css`, `js/*.js`). `server.js` (`serveStatic`) checks `public/` first and falls back to root. Having two identical copies is a maintenance hazard (edits to one can drift from the other).

---

## 2. Baseline Runtime & Test Results

- **Dependency Check (`npm ls --depth=0`):** **FAIL** — `node_modules/` is missing (`UNMET DEPENDENCY pg@^8.23.1`).
- **Server Startup (`node server.js` on port `3099`):** **FAIL on first API request** — HTTP server binds to `0.0.0.0:3099`, but `GET /api/settings` calls `getDb()` -> `new NeonPgDb(DATABASE_URL)` -> `require('pg')`, crashing the Node.js process with `Error: Cannot find module 'pg'`.
- **Node 24 Deprecation:** `server.js:110` uses `url.parse()`, emitting `[DEP0169] DeprecationWarning`.
- **SQLite In-Memory Verification:** Core `initSqliteSchema` tables and `reports/summary` SQL queries execute cleanly in `node:sqlite` (`v24.22.1`).

---

## 3. Critical Problems Discovered

### A. Database & Persistence (`database.js`, `server.js`)
1. **Hardcoded Neon PostgreSQL Credentials:** `database.js:20` hardcodes a live `postgresql://neondb_owner:...@ep-cold-union-be8sop7o-pooler.c-9.us-east-2.aws.neon.tech/neondb?sslmode=require` fallback string.
2. **Silent Fallback to Ephemeral Storage:** When `pg` or `node:sqlite` fails, `FallbackDb` (`database.js:158`) silently activates, writing to `aslan-pos-data.json` (or `/tmp/aslan-pos-data.json` on Vercel). On Vercel, `/tmp/` is ephemeral and wiped across cold starts.
3. **Missing PostgreSQL Schema Initializer:** `database.js` defines `initSqliteSchema(db)` but has **no `initPgSchema`** for PostgreSQL.
4. **Broken `translateToPg()` SQL Translator (`database.js:24-56`):**
   - Appends `RETURNING id` to *every* `INSERT`, including `INSERT INTO settings (key, value) ...` — `settings` has no `id` column, causing `POST /api/settings` and `POST /api/restore` to fail on PostgreSQL.
   - Does not translate `LIKE` to `ILIKE` (product searches become case-sensitive in PG).
   - `ROUND(SUM(...), 2)` fails in PostgreSQL if monetary columns are `REAL`/`DOUBLE PRECISION` instead of `NUMERIC`.
   - `created_at::date` returns a JS `Date` object in `pg`, breaking `reports.js:240` (`label.length > 10`).
5. **Broken `FallbackDb` (`database.js:158-376`):** Ignores `WHERE` clauses on `products` and `orders`, ignores `barcode != ?` uniqueness checks on update, and returns `null`/`[]` for all report endpoints.
6. **No Database Transactions on Checkout:** `POST /api/orders` (`server.js:336-441`) runs `INSERT INTO orders`, `INSERT INTO order_items`, and `UPDATE products` as separate queries with no `BEGIN`/`COMMIT`/`ROLLBACK`.
7. **Race Conditions on Stock & Receipt Numbers:**
   - Stock check (`SELECT stock`) and deduction (`UPDATE products SET stock = stock - ?`) are non-atomic; concurrent checkouts can drive stock negative.
   - Receipt numbers (`REC-YYYYMMDD-XXXX`) use `COUNT(*) + 1`, which collides on concurrent checkouts or after order deletion.
8. **Timezone Mismatch in Reports:** `CURRENT_TIMESTAMP` in SQLite stores UTC, while `server.js:488` compares `date(created_at)` (UTC) against `date('now', 'localtime')` (local time).

### B. POS, Inventory, Receipts & Reports Bugs
1. **Inconsistent Tax Rate Defaults (`pos.js`):** Lines `58` and `564` default to `5.0%`, while lines `477` and `502` default to `18.0%`. Using `parseFloat(storeSettings.tax_rate) || 18.0` also makes `0%` tax impossible.
2. **Broken `F8` Shortcut (`app.js:269` vs `pos.js:708`):** `app.js` calls `window.POS.holdCart()`, but `pos.js` defines `holdCurrentCart` and does not export `holdCart`.
3. **Server Trusts Client Prices & Quantities (`server.js:336-441`):** `POST /api/orders` uses `item.selling_price`, `item.cost_price`, `tax`, and `discount` from the client payload without server-side lookup or `quantity > 0` validation (negative quantity would *add* stock).
4. **Report Printing Prints Blank Page (`reports.js:64`, `style.css:1596-1602`):** `@media print` hides `.app-main` and forces `width: 80mm` for thermal receipts, breaking `btnPrintReport`.
5. **Inventory KPIs Corrupt When Filtered (`inventory.js:140-167`):** `updateKPIs()` computes global totals and filter badge counts from the currently filtered `products` array.
6. **Hardcoded Currency Strings:** `app.js:414` hardcodes `$`; `inventory.js`, `reports.js`, and `app.js:605-607` hardcode `RWF` instead of `storeSettings.currency_symbol`.
7. **Missing UI Wiring:** `btnQuickAddProduct` (`index.html:109`) has no event listener; Sales History has no date-range filter UI despite backend support (`?from=&to=`); `qrcode.js` relies on external `api.qrserver.com` despite claiming offline support.

---

## 4. Security Findings

1. **Exposed Database Credentials (CRITICAL):** Live Neon PostgreSQL connection string with password committed in `database.js:20`.
2. **Disabled TLS Certificate Verification:** `NeonPgDb` (`database.js:83`) uses `ssl: { rejectUnauthorized: false }`.
3. **Stored / Reflected XSS:** Unescaped product names, barcodes, suppliers, customer names, and store settings are interpolated directly into `innerHTML` in `pos.js`, `inventory.js`, `app.js`, `receipt.js`, and `reports.js`.
4. **Zero Authentication / Access Control:** Destructive endpoints (`DELETE /api/products/:id`, `POST /api/restore`, `POST /api/settings`, `GET /api/backup`) are unauthenticated. Suitable only for trusted isolated LANs unless auth/PIN protection is added.
5. **Wildcard CORS:** `Access-Control-Allow-Origin: *` (`server.js:41, 126`) allows any website to make requests to a local POS terminal.
6. **Static Path Traversal Hardening Needed:** `serveStatic` (`server.js:76-91`) joins `pathname` without verifying the resolved path remains inside `PUBLIC_DIR` or `__dirname`.
7. **Verbose 500 Errors:** `server.js:757` returns raw `err.message` to clients.
8. **Unconfirmed Destructive APIs:** `DELETE /api/products/:id` and `POST /api/restore` rely only on frontend `confirm()`.
