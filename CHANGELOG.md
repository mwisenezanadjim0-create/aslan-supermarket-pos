# Changelog

All notable changes to **Aslan Supermarket POS** will be documented in this file.

## [0.2.0] - 2026-12-08 (Stabilization & SVG Icon Upgrade)
### Security & Database
- Removed hardcoded Neon PostgreSQL credentials from `database.js` and added `.env.example`.
- Defaulted local execution to `node:sqlite` (`supermarket.db`) when `DATABASE_URL` is unset; removed silent `FallbackDb` masking in `getDb()`.
- Added `initPgSchema()` for PostgreSQL and fixed `translateToPg()` (`settings` upsert without `RETURNING id`, `LIKE` -> `ILIKE`, `Date` -> `YYYY-MM-DD`).
- Added `withTransaction()` to both `SqliteAsyncWrapper` and `NeonPgDb`.

### Backend & Checkout Integrity (`server.js`)
- Replaced deprecated `url.parse()` with `new URL()` and added path traversal protection in `serveStatic()`.
- Wrapped `POST /api/orders` in a database transaction with server-side price lookup, positive integer quantity validation, atomic stock deduction (`stock >= qty`), and monotonic receipt numbering.
- Sanitized 500 error responses.

### Frontend & UI (`public/`)
- Added `public/js/icons.js` with crisp inline SVG icons and `Icons.esc()` HTML-escaping helper; replaced emojis across `public/index.html`, `app.js`, `pos.js`, `inventory.js`, `scanner.js`, and `qrcode.js`.
- Fixed inconsistent tax rate defaults (`pos.js`), exported `window.POS.holdCart` (`F8`), wired `btnQuickAddProduct`, and fixed report printing (`@media print` in `style.css` + `reports.js`).
- Removed duplicate root frontend copies (`index.html`, `css/`, `js/`) so `public/` is the single source of truth.

### Tests
- Ran automated integration suite covering static assets, settings, product CRUD, barcode lookup, checkout price enforcement, atomic stock deduction, negative/over-stock rejection, and daily reports (`ALL_TESTS_PASSED`).

## [Baseline Audit] - 2026-12-08
### Added
- `PROJECT_AUDIT.md`: Full architecture, runtime baseline, database/SQL compatibility, and security audit.
- `FEATURE_STATUS.md`: Module-by-module verification matrix (`PASS` / `FAIL` / `PARTIAL`).
- `DEVELOPMENT_ROADMAP.md`: Prioritized stabilization and feature roadmap.
- `CHANGELOG.md`: Change tracking log initialized.

### Baseline Observations (No application code modified yet)
- Verified `npm ls --depth=0` fails with `UNMET DEPENDENCY pg@^8.23.1`.
- Verified `node server.js` crashes on first `/api/*` request due to missing `pg` module triggered by hardcoded `DATABASE_URL` in `database.js:20`.
- Verified `supermarket.db` contains 11 `settings` rows and 0 products/orders; `node:sqlite` (`v24.22.1`) schema and report queries execute cleanly in-memory.
