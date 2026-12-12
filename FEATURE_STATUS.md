# Aslan Supermarket POS — Feature Status Matrix

**Baseline Verification Date:** 2026-12-08  
**Note:** Runtime server API tests failed at baseline because `node_modules/` is not installed (`pg` missing) and `database.js:20` defaults to `NeonPgDb`. SQLite queries were verified directly in `node:sqlite` (`:memory:`); frontend/API behavior is assessed from code inspection + runtime tests.

| Module | Feature | Status | Evidence & Notes |
| :--- | :--- | :--- | :--- |
| **Runtime & DB** | Dependency installation | **FAIL** | `npm ls --depth=0` reports `UNMET DEPENDENCY pg@^8.23.1`. |
| | Server startup & `/api/*` | **FAIL** | `node server.js` binds port, then crashes on first `/api/*` call (`Cannot find module 'pg'` at `database.js:80`). |
| | SQLite schema & queries | **PARTIAL** | `initSqliteSchema` + queries pass in `node:sqlite` `:memory:`, but `database.js:20` bypasses SQLite due to hardcoded `DATABASE_URL`. |
| | Neon PostgreSQL | **FAIL** | Missing `initPgSchema`, `translateToPg()` breaks `settings` upsert (`RETURNING id`), `ROUND(..., 2)` & `LIKE` issues, hardcoded credentials. |
| | FallbackDb | **PARTIAL** | Silent fallback hides DB failures; ignores `WHERE` clauses and report queries. |
| **Point of Sale** | Product search & categories | **PARTIAL** | Code exists (`pos.js:160-265`), blocked by API failure; `btnQuickAddProduct` has no listener (`index.html:109`). |
| | Barcode scanning (USB/Cam) | **PARTIAL** | HID burst capture & `BarcodeDetector` implemented (`scanner.js`); `app.js:414` hardcodes `$`. |
| | Cart add / qty / remove | **PARTIAL** | Implemented (`pos.js:309-393`); XSS risk via `innerHTML` on product names. |
| | Hold / Recall cart | **PARTIAL** | Button works (`pos.js:638-706`), but `F8` shortcut fails (`app.js:269` calls missing `window.POS.holdCart`); lost on refresh. |
| | Discounts & Tax calculation | **FAIL** | `pos.js` mixes `5.0%` (lines 58, 564) and `18.0%` (lines 477, 502) defaults; `0%` tax impossible. |
| | Cash payment & change due | **PARTIAL** | Implemented (`pos.js:508-552`); trusts client totals on `POST /api/orders`. |
| | Complete checkout & stock deduction | **FAIL** | Non-transactional (`server.js:336-441`); race conditions on stock & `receipt_no`; accepts negative quantities. |
| **Inventory** | Add / Edit / Delete / Restock | **PARTIAL** | Implemented (`inventory.js`, `server.js:249-333`), blocked by API crash; `FallbackDb` breaks barcode uniqueness on edit. |
| | Expiry & Low-stock alerts | **PARTIAL** | `updateKPIs()` (`inventory.js:140-167`) miscalculates counts when a filter tab is active; `FallbackDb` returns `0` for expiry counts. |
| | CSV Export & Sticker Label | **PARTIAL** | Implemented (`inventory.js:420-465`); sticker price hardcodes `RWF`. |
| **Barcode & QR** | Code 128B SVG generator | **PASS** | `barcode-gen.js` generates valid Code 128B SVG offline. |
| | Network QR code | **PARTIAL** | `qrcode.js:18` calls external `api.qrserver.com` despite claiming offline support; falls back to text box. |
| **Receipts** | 80mm / 58mm thermal receipt | **PARTIAL** | `receipt.js` formats both widths, but `style.css:1580-1615` forces `80mm` page/body in `@media print`. |
| | Reprint from Sales History | **PARTIAL** | Implemented (`app.js:616-628`), blocked by API crash. |
| **Reports** | Daily/Weekly/Monthly/Yearly | **PARTIAL** | SQLite queries pass in `:memory:`; UTC vs `localtime` mismatch near midnight; PG `Date` object breaks chart labels. |
| | Print Report | **FAIL** | `reports.js:64` calls `window.print()`, but `style.css:1598` sets `.app-main { display: none !important; }` in `@media print`. |
| | Sales History date filter | **PARTIAL** | Backend `GET /api/orders?from=&to=` exists (`server.js:444`), but UI has no date inputs. |
| **Settings** | Store config & persistence | **FAIL** | Blocked by API crash; `POST /api/settings` fails on PostgreSQL (`RETURNING id` on `settings` table). |
| | Backup & Restore | **PARTIAL** | JSON export/import implemented (`server.js:678-751`); settings restore fails on PG; no transaction wrapper. |
