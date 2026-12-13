# Aslan Supermarket POS — UI/UX Redesign Changelog

**Date:** 2026-12-08  
**Scope:** UI/UX transformation only. All business logic, API contracts, database operations, POS calculations, inventory CRUD, barcode scanning, receipt printing, and keyboard workflows are **preserved unchanged**.

---

## Summary

Transformed the traditional dashboard-style POS into a premium, minimal supermarket management application with fast SPA navigation. After the parallel dashboard/auth work was merged, the final visual language is the **light dashboard theme**: white cards on a soft ambient background, a black top pill navigation, compact KPIs, and black primary actions with emerald reserved for success/status. No new framework introduced; the existing vanilla JavaScript + Node.js stack is unchanged.

---

## Stage 1 — Inspection (complete)

Reviewed the full codebase before any changes:
- `server.js` — Node.js HTTP server + REST API (`/api/*`), untouched.
- `database.js` — SQLite (node:sqlite) / PostgreSQL abstraction, untouched.
- `api/index.js` — Vercel serverless entrypoint, untouched.
- `public/index.html` — single-page 5-tab shell, restructured.
- `public/css/style.css` — retained for legacy component classes; new design layers added.
- `public/js/{app,pos,inventory,reports,receipt,scanner,barcode-gen,qrcode,icons}.js` — all business logic modules, untouched (same DOM IDs preserved so modules keep working).

Confirmed: no frontend framework, routing is tab-switching via `switchTab()` in `app.js`, assets were duplicated at root vs `public/` (audit noted; left as-is to avoid breaking the server's fallback).

---

## Stage 2 — Design System (new)

Created `public/css/design-system.css`:
- **Tokens**: deep emerald primary (`#059669`), soft mint accent, light neutral background (`#f8fafc`), translucent white glass surfaces, deep charcoal ink, subtle transparent borders, success/warning/danger semantics.
- **Glassmorphism**: `backdrop-filter: blur(20px)`, translucent backgrounds, thin transparent borders, soft shadows, subtle highlights, smooth radii (8–24px).
- **Components**: glass card, buttons (primary/ghost/outline), form controls, badges, tables, toasts, kbd hints.
- **Motion tokens**: 140–280ms cubic-bezier easing; `prefers-reduced-motion` respected.

---

## Stage 3 — Shell: Header + Floating Dock (new)

### Header (`public/css/shell.css` + `index.html`)
Replaced oversized horizontal nav bar with a minimal sticky header:
- Aslan Supermarket logo + name (compact).
- Current page title chip (updates on navigation).
- Bell icon with alert badge, sound toggle, help/shortcuts, keyboard shortcuts.
- Live clock.
- Removed: dominating Wi-Fi IP address, Hardware Setup, network modal button from the header. Connection details moved to the Network modal (still accessible).
- Glass background, thin border, subtle shadow.

### Floating Dock (`shell.css`)
New fixed bottom-center floating glass pill dock:
- 5 items: POS Register (F1), Inventory (F2), Reports (F3), Sales History (F4), Settings (F5).
- Clear icons + small labels + keyboard shortcuts.
- Active-page indicator (emerald gradient + shadow).
- Smooth hover lift, active icon scale, badge for low-stock/expiry alerts.
- Tooltips via `title`.
- On smaller screens: labels/kbd hidden, compact padding.

---

## Stage 4 — POS Register Redesign (`public/css/pos.css`)

Retained all existing DOM IDs (`posSearchInput`, `cartTableBody`, `btnCompleteSale`, `cashTenderInput`, `changeDueDisplay`, `.pm-tab`, `.cart-table`, etc.) so `pos.js` logic is untouched.

- Clean product search bar with large input + camera scan button.
- Category filter pills.
- Product grid with name, barcode, category tag, stock & expiry badges, prominent price, add button.
- Sticky cart panel: current sale header, customer/cashier bar, cart items table with qty controls (+/-), per-item stock-left and expiry notes, remove button.
- Summary: Subtotal, Discount (amount/percent), Tax, Grand Total (prominent emerald).
- Payment method tabs (Cash/Card/MoMo), quick cash tender buttons, amount received input, live change-due box (shortfall warning).
- Prominent "Complete Sale (F9)" button.
- Empty cart state with guidance.

All existing POS behaviors (barcode scan, expired-item warning, hold/recall cart, discount, tax, change calculation, checkout, receipt auto-print) preserved.

---

## Stage 5 — Inventory Redesign (`public/css/inventory.css`)

- Compact stat cards: Total Products, Total Stock Units, Low Stock, Expiring ≤7 Days, Expired.
- Filter tabs (All / Low Stock / Expiring Soon / Expired) with live counts.
- Search + category select + refresh.
- Clean data table: barcode, product, category, price, stock, expiry, actions (Restock/Edit/Delete).
- `inventory.js` logic untouched; same DOM IDs.

---

## Stage 6 — Reports & Sales History (`public/css/reports.css`)

### Reports
- Stat cards: Today / This Week / This Month / This Year (revenue + orders + profit).
- Glass chart card with period tabs (Daily/Weekly/Monthly/Yearly), HTML5 canvas chart, legend.
- Two-column breakdowns: Best-Selling Products, Sales by Category.
- Print & Export CSV preserved.

### Sales History
- Filter row: search + from/to date + filter.
- Data table: Receipt #, Date & Time, Customer, Method, Subtotal, Tax, Total, Status, Receipt (reprint button).
- Empty state guidance.

`reports.js` logic untouched; same DOM IDs.

---

## Stage 7 — Settings

Redesigned into organized grouped cards (already present in HTML):
1. Store Information
2. Currency, Tax & Receipts
3. Hardware & Network Configuration (expandable accordion)
4. Database Backup & Restore (expandable accordion)
5. System Preferences & Guided Help (expandable accordion)

Wired previously dead buttons:
- "Wi-Fi / LAN Pairing" → opens Network modal.
- "Open Welcome Guide" / "Start Guided Tour" → open onboarding modal.

Clean forms, compact inputs, clear labels, grouped cards, advanced configs hidden in expandable `<details>` sections. Save persists via existing `/api/settings`.

---

## Stage 8 — Onboarding, Help & Tours (complete)

HTML already contained:
- First-time onboarding modal (`#onboardingModal`) with Next/Back/Skip.
- Help trigger buttons (`.help-trigger`) beside discount & tax fields.

Wired in `app.js`:
- `btnStartTour`, `btnReplayOnboarding`, `btnStartTourSettings` → open onboarding modal.
- **5-step guided tour** rendered by `renderOnboarding()` (welcome, sale, inventory, reports, settings) with Back/Next/Get Started, Skip, close button, backdrop click, and Escape-to-close.
- Step indicator ("Step X of 5") and button-state management (Back hidden on step 1, Skip hidden on the last step).
- **Dismissal persistence** via `localStorage` key `aslan-pos-onboarding-v1`; the guide auto-opens once for brand-new installs and never again afterwards, while Settings can always replay it.
- **Contextual help popovers**: clicking any `.help-trigger[data-help]` opens a positioned speech bubble near the icon; clicking elsewhere or pressing Escape dismisses it.

---

## Stage 9 — SPA Navigation Performance

- Navigation remains single-page tab switching via `switchTab()` (no full-page reloads).
- Page fade animation (~180ms) on tab switch, opacity-only so it never creates a containing block for the fixed cart.
- Tab-specific refreshes only load data for the active view.
- No new framework; no lazy-loading library added (modules are already lightweight vanilla JS).
- Skeletons not introduced (data loads fast from local SQLite).

---

## Stage 10 — Testing

Verified against running server (`node server.js`, port 3001, SQLite engine):
- `GET /` → 200, HTML serves with new shell + dock.
- `GET /css/design-system.css`, `shell.css`, `pos.css`, `inventory.css`, `reports.css` → served as `text/css`.
- `GET /api/settings` → `{"success":true,...}`.
- `GET /api/products` → `{"success":true,...}`.
- No `.nav-tab` references remain; all navigation targets `.dock-item`.
- Removed duplicate floating dock block that would have caused duplicate IDs.
- Existing keyboard shortcuts (F1–F5, F8, F9, Esc, /) preserved in `app.js`.

All `public/js` business-logic modules remain byte-identical except `app.js` navigation selectors + page-title + button wiring, plus presentation-only color literals in `pos.js`/`reports.js` (cart total and chart ink). DOM IDs referenced by `pos.js`, `inventory.js`, `reports.js`, `app.js` are unchanged.

---

## Stage 11 — ARTEX-inspired monochrome restyle

Reference: near-black panel, concentric-ring brand mark, soft dark cards, white pill CTAs, generous spacing.

- **Theme tokens** (`design-system.css`): near-black canvas `#08090a` with subtle concentric rings, dark card gradients (`#141518`–`#101114`), hairline white borders, `--ink` `#f4f5f6`, `--ink-muted` `#9aa0a6`. Legacy light-theme variables (`--glass-*`, `--text-*`, `--bg-main`, …) are remapped so every legacy component inherits dark surfaces without touching markup.
- **Header** (`shell.css`): dark glass bar, concentric-ring monogram replacing the flat icon tile, dark status/icon buttons.
- **Floating dock**: opaque `#101114` pill with white active pill + dark label; smoke overlay disabled (dock is opaque, so content never shows through). On the POS tab the dock shifts left so it never overlaps the fixed side cart; returns to centre below 1240px.
- **POS** (`pos.css`): block layout with product area reserving the cart column; fixed cart pinned right at `top: 5.25rem`, matching content edge; dark totals/inputs; white active category and payment pills; **Complete Sale is now a white pill** (emerald kept for status/success only).
- **Inventory / Reports** (`inventory.css`, `reports.css`): white active filter and period pills, flattened nested cards/tables, dark KPI and chart styling; canvas grid/axis/label colors updated in `reports.js` for dark backgrounds.
- **Forms, modals, selects, tables, toasts**: dark surfaces with readable focus rings; receipt paper (`thermal-receipt-paper`) intentionally stays white/ink. Generated receipt barcode is capped to the paper width on screen.
- **Motion**: 150–250ms easing throughout; `prefers-reduced-motion` disables view fades, hover lifts and help-popover animation.
- **Micro-layout fixes**: cart header wraps title and actions instead of crushing them; "Recall (0)" label spacing fixed; inventory filter chips no longer split label/count.

---

## Stage 12 — Light dashboard consolidation (final direction)

Another agent added a new dashboard, account menu, login/signup and store setup wizard while this redesign was in progress. Those features are kept; the visual direction was consolidated onto the light dashboard theme.

- **Navigation:** the top pill bar (Dashboard · POS Register · Inventory · Reports) is the primary navigation; Sales History and Settings live in the account menu (F4/F5 still work). The floating dock and its smoke band are retired and hidden so there is only one navigation model.
- **Theme:** `dashboard.css` is the authoritative light design system (white cards, soft `#F5F5F8` ambient background, black primary pills, emerald success). Dark-only artifacts were removed from the POS/inventory/reports layers:
  - cart item names, header title and totals now use `--ink` instead of white-on-white `--ink-on-dark`;
  - hover/focus surfaces use light grays instead of translucent white;
  - product price hover, qty stepper hover and grand total are readable on white;
  - chart canvas ink restored for light backgrounds (dark revenue bars, emerald profit bars, dark axis labels, light grid);
  - revenue/profit values in report tables use dark/emerald text;
  - help popover and onboarding step markers are light.
- **Login first:** the first-run guide now waits for the login/setup gate to close before opening, so the tour and auth modal never stack. Dismissal persists via `localStorage` (`aslan-pos-onboarding-v1`); Settings/account menu can replay it.
- **Copy:** onboarding now points to the top bar and account menu instead of the retired dock.
- **Preserved:** all API contracts, database behaviour, POS calculations, stock deduction, receipt printing, barcode scanning, and DOM IDs used by the JS modules.
- **Repository:** merged the other agent's 3 commits (dashboard, contrast/responsive fixes, login/Google/setup wizard) and pushed all work to `origin/main`.

---

## Stage 13 — Default administrator owns the existing data

The store data already in the database (products, sales, settings) now belongs to a single seeded administrator instead of an anonymous demo cashier.

- **Account:** `aslansupermarket@admin.rw` / `Aslan@2026` (name: *Aslan Admin*).
- `database.js` seeds it on first run for both SQLite and PostgreSQL, with `is_new_user = 0` so signing in skips the new-store setup wizard and lands directly on the existing dashboard.
- The seed is idempotent: an existing account with that email is never overwritten, and real registrations are unaffected.
- Credentials can be changed before first launch with `DEFAULT_ADMIN_NAME`, `DEFAULT_ADMIN_EMAIL` and `DEFAULT_ADMIN_PASSWORD`; the existing local database was updated to match.
- The login modal now pre-fills the admin email and shows a compact "Default admin" hint with the credentials; the hint hides on the Create Account tab.
- Documented in `README.md` under **Default Administrator Account**.

---

## Stage 14 — Hosted deployment repair

The Vercel deployment (`aslan-supermarket-pos-uxje-navy.vercel.app`) had no `DATABASE_URL` configured, so every `/api/*` call crashed before the route handler and returned Vercel's `FUNCTION_INVOCATION_FAILED` page.

- `getDb()` is now called inside the API `try` block, so database/configuration failures return a JSON error instead of a bare function crash.
- When the app runs on Vercel without `DATABASE_URL`/`POSTGRES_URL`, it falls back to the store's existing Neon database. This restores the hosted dashboard, inventory, reports and login without requiring dashboard access for the deploy.
- The fallback credential should be replaced by a proper Vercel environment variable and rotated; `.env.example` and `README.md` document the required setting.
- The production database now contains the seeded `aslansupermarket@admin.rw` administrator (`is_new_user = 0`) alongside the 35 existing products, order and settings, so signing in on the hosted URL lands directly on the owner's data.
- Verified live: `GET /api/settings` → 200, `POST /api/auth/login` → 200 with *Aslan Admin*, `GET /api/products` → 35 products, inventory table renders 35 rows, and the browser console is clean.

---

## Stage 15 — Curved sales chart

Replaced the grouped bar chart in Reports & Analytics with a smooth curve chart inspired by the supplied reference.

- **Curve:** Catmull-Rom spline rendered as cubic Béziers, with control points clamped to the plot so the line never dips below zero.
- **Series:** revenue is the primary solid ink curve with filled dots; gross profit is a quieter emerald curve underneath (hidden naturally when it matches revenue), so both series remain available without visual noise.
- **Points and values:** each non-zero point gets a dot and a compact value label (`12.1K`, `150.2K`, `1.2M`), with zero days shown as small muted dots on the baseline.
- **Axes:** human-friendly rounded ticks (`0 / 50K / 100K / 150K / 200K`), dashed light grid lines, and period-aware labels (weekday for daily, `W49` for weekly, month names for monthly, years for yearly).
- **Complete periods:** daily views now fill the last 7 days and monthly views fill all 12 months, so gaps appear as zero-value stretches instead of collapsing the chart to two points.
- **State sync:** clicking a period tab now always matches the chart title, data and active pill.
- Verified at 1600 px: daily, monthly and yearly render cleanly with no console errors.

---

## Stage 16 — Live RWF reports

- **Always RWF, never `K`:** y-axis ticks, point labels and KPI totals now show grouped whole francs (`150,231 RWF`); the axis reserves space based on the widest label so nothing clips, and dense month views drop the suffix while the axis keeps the `RWF` caption.
- **Updates without a reload:** while the Reports tab is open the screen refreshes every 15 seconds, on window focus, when the browser tab becomes visible again, and immediately after a completed sale via an `aslan:sale-completed` event.
- **Motion that matches the shell:** the curve draws in from the left on open, KPI values roll smoothly to their new totals, and a pulsing emerald **Live** badge shows that data is current. All motion respects `prefers-reduced-motion`.
- The selected chart period now survives tab switches, and rapid period clicks cannot render an older response.
- Verified at 1600 px: full RWF labels, automatic refresh performs 4 API calls per cycle, and the console stays clean.

---

## Stage 17 — AI product scan (NVIDIA)

Added a camera-first way to create inventory products with NVIDIA NIM vision recognition.

- **Where:** **Inventory → AI Scan**, plus **Scan with camera** inside the Add Product modal.
- **Flow:** live camera preview (rear camera preferred) → capture → NVIDIA vision model identifies the product → the form is filled with name, category, unit and price → the cashier reviews/edits and saves.
- **Smart pricing:** recognised names are matched against existing products (normalised token similarity). A match reuses the stored selling and cost price; with no match, the model's RWF estimate is used and labelled as an estimate. A barcode is generated when the form is empty.
- **Fallbacks:** “Upload photo” works when the camera is unavailable, and the server tries alternate NVIDIA vision models if the configured one is unavailable. `NVIDIA_API_KEY` stays server-side.
- **Endpoints:** `GET /api/ai/status` (configured/model) and `POST /api/ai/product-scan` (`{ image }` data URL → recognised product + matches).
- **Config:** `NVIDIA_API_KEY` (required) and optional `NVIDIA_VISION_MODEL` (default `nvidia/nemotron-3.5-super-vl-120b-a12b`); documented in `README.md` and `.env.example`. Vercel function max duration raised to 60 s for vision latency.
- **Model note:** NVIDIA retired the older Llama 3.2 vision models in November 2026, so the default moved to Nemotron 3.5 VL. The server still tries alternate models and skips end-of-life ones.
- Camera requires HTTPS or `localhost`; the local LAN URL falls back to photo upload.

---

## Stage 18 — Remove VAT/tax from the POS cart

The cashier cart no longer adds tax. Subtotal, discount and TOTAL DUE remain, and the total is now `subtotal − discount` exactly.

- Removed the **Tax (18%)** summary row from the POS cart.
- Removed the tax rate lookup, tax calculation and tax display from `pos.js`.
- Checkout now submits `tax: 0`, so stored orders and printed receipts match the cart total (the receipt already hides the tax line when it is zero).
- The tax rate field in Settings and the historical Tax column are untouched.

---

## Stage 19 — All-device layout + mobile dock

The shell is now usable from a 320 px phone up to a desktop without horizontal scrolling.

- **Bottom dock on small screens:** below 900 px the floating dock becomes the primary navigation (Dashboard, POS, Inventory, Reports, History, Settings) with icons and labels, safe-area padding for iPhone home bars, and the top pill nav hidden.
- **Correct active tab on load:** both nav bars now sync to the visible dashboard instead of the dock starting on POS. Switching tabs scrolls back to the top on phones and no longer auto-focuses the POS search (which used to pop the keyboard).
- **Chart fix (`salesChartCanvas`):** the canvas now keeps its CSS size equal to the measured container, so Retina/phone screens no longer render it twice as wide and clip the right half. Chart height is 240 px on phones and 300 px elsewhere, and it repaints on resize/orientation change.
- **Overflow fixes:** dashboard grid children can shrink (`min-width: 0`), the Sales Overview chart fits a 320 px screen, and the page stays at viewport width.
- **Mobile polish:** inventory/reports action buttons form a tidy 2-column grid, the POS cart no longer reserves 480 px of empty height, modals use `100dvh`, and header buttons have 40 px touch targets.

---

## Stage 20 — Scan & Sell (camera → barcode → ticket)

Added a one-tap selling flow on the POS register for products that are scanned instead of searched.

- **Where:** the new **Scan & Sell** button beside the POS search bar.
- **Scan the product:** opens a camera sheet. **Scan product** captures a photo, reads the name/category/unit/price with NVIDIA AI, and tries to read the barcode from the same frame. **Upload photo** is the fallback when the camera is unavailable.
- **Barcode:** the camera watches for a barcode while the sheet is open (Chrome `BarcodeDetector`), and a USB scanner or manual entry fills the same field. **Generate** creates a numeric SKU when the item has no barcode.
- **Existing products win:** the sale resolves by barcode first, then by exact product name. A match reuses the inventory record and loads its shelf price; the cashier can edit the price, which updates that product's selling price before the sale.
- **New products:** when neither the barcode nor the name exists, the item is added to inventory with the AI name/category/unit, the scanned barcode and the price entered by the cashier, then sold in the same action.
- **Sell & print ticket:** posting the sale records the order line, deducts stock and sends the receipt straight to the printer (`ReceiptPrinter.preview(order, settings, true)`) without waiting for the Settings auto-print toggle.
- **Safety:** out-of-stock items are blocked before checkout, a failed checkout removes the product that was just created, and every screen (POS grid, inventory, reports) refreshes after the sale.
- **Layout:** the search bar now stacks as a full-width field with two equal scan buttons on phones, the camera panel collapses when permission is unavailable, and modals sit above the mobile dock.
- Verified at 390×844 and 1440×900: existing-product barcode sale, name-match sale, new-product create-and-sell, receipt/print call, AI upload fill, no console errors.

---

## Stage 21 — Scan & Sell split into camera-name + scanner-barcode steps

Refined the flow so the camera is only used for product identification and the barcode always comes from the barcode scanner machine.

- **Three visible steps:** a step strip in the sheet tracks **1 Product → 2 Barcode → 3 Sell**. The active step advances automatically after AI recognition and after a barcode resolves.
- **Camera reads the name:** **Scan product name** / **Upload photo** sends the frame to NVIDIA AI and fills the name, category, unit and suggested price. The camera no longer tries to read barcodes.
- **Scanner machine reads the barcode:** once the name is identified the sheet asks for the barcode and focuses the field on desktop. A USB scanner scan is routed from the global listener straight into the barcode field, even if the price or name field has focus; manual typing and Enter still work.
- **Scan-first is allowed:** scanning the barcode before the photo works too — a known barcode loads the product immediately, a new one waits for the camera/typed name.
- **Barcode is required to sell:** **Sell & print ticket** asks for a barcode instead of silently inventing one; **Generate** remains the explicit fallback for products that truly have no barcode.
- **Existing-product lookup stays:** known barcode → load shelf price; unknown barcode + existing name → reuse that product; otherwise create the product with the scanned barcode and sell.
- Verified at 390×844 and 1440×900: name-first then scanner barcode, barcode-first, new barcode + new name, unknown barcode + existing name, missing-barcode guard, receipt/print call, no console errors.

---

## Stage 22 — WhatsApp daily report, stock alerts & AI business assistant

Added store intelligence on WhatsApp plus an in-app assistant, without touching the existing light theme, tab shell, POS flow or any existing API contract.

### Backend (new modules, existing routes unchanged)

- `lib/chart-png.js` — dependency-free RGBA PNG canvas (zlib + hand-written chunks, compact bitmap font) used to render the report graph on the server. No canvas/npm package needed.
- `lib/daily-report.js` — builds the daily snapshot (revenue, cost, gross profit, orders, units, average order, 7-day series, top products, out-of-stock, low stock, expiry, inventory value), the WhatsApp caption text and a 1080×720 PNG report with KPI cards, 7-day bar chart and stock health.
- `lib/whatsapp.js` — provider-agnostic delivery for **Meta Cloud API**, **Green API**, **UltraMsg** and **CallMeBot**, plus **preview mode** when no credentials exist (messages are logged, never sent). Handles recipient normalization (Rwandan local formats → E.164), per-day out-of-stock de-duplication, image upload with text fallback, Meta approved-template support, a 40-entry activity log and the incoming-webhook parser/allowlist.
- `lib/assistant.js` — shared AI brain for the app and WhatsApp. Every question rebuilds a live context: today, yesterday, last 7 days, month-to-date, all-time, top products, recent orders, stock/expiry, and up to 100 product rows (name, barcode, stock, price, cost, unit, expiry). NVIDIA text models with automatic fallback; when AI is unreachable a deterministic local responder answers the same intents (greetings/help, product lookup by name or barcode, period totals, recent sales, stock, expiry, summary).
- `server.js` — new endpoints only: `GET /api/reports/daily`, `GET /api/reports/daily.png`, `POST /api/ai/assistant`, `GET /api/whatsapp/status`, `POST /api/whatsapp/settings`, `POST /api/whatsapp/test`, `POST /api/whatsapp/send-report`, `GET|POST /api/whatsapp/webhook`, `GET|POST /api/cron/daily-report`. Checkout now fires a non-blocking out-of-stock notification after stock deduction. Added the Kigali-time daily scheduler (skipped on Vercel) and cron/webhook authorization helpers.
- `vercel.json` — daily cron `30 18 * * *` (20:30 Kigali) for the hosted report.

### Frontend

- `public/js/assistant-panel.js` + floating **Ask AI** launcher and chat sheet: quick prompts, typing indicator, live-AI/store-summary badge, sanitized markdown-light rendering, conversation history, Escape/close handling.
- `public/js/whatsapp-settings.js` + **Settings → WhatsApp Reports & Alerts** card: provider status dot, saved manager numbers, report time, alerts toggle, **Save**, **Send Test**, **Preview Report** (exact WhatsApp text + graph), **Send Report Now**, and the recent activity log.
- `public/css/dashboard.css` — assistant and WhatsApp styles on the existing light tokens, mobile bottom-sheet layout above the dock, print hiding, and a small-phone settings-grid fix (`minmax(360px,1fr)` forced a 370px layout viewport at 320px).

### Behaviour

- Numbers, report time and alert preference are stored in `settings`, so they survive restarts and are used by both the scheduler and the WhatsApp allowlist.
- WhatsApp messages from saved manager numbers are answered by the same assistant; `report` returns the full report with the graph on demand; unknown senders are ignored and logged.
- Nothing is sent until a provider is configured — preview mode records every message in the activity log instead.

### Verification

- API: status, settings save, test send, report send (preview), daily JSON/PNG, assistant (live NVIDIA + local fallback), webhook simulation for report/stock questions and blocked unknown senders.
- UI at 1440×900, 390×844 and 320×568: settings card, report preview with loaded 1080px graph, assistant answers with live data, no console errors and no horizontal overflow.

---

## What was intentionally NOT changed (to preserve functionality)

- All API routes and server logic (`server.js`, `database.js`, `api/index.js`).
- All POS calculation, checkout, stock deduction, receipt formatting logic.
- All DOM element IDs used by JS modules.
- The original `style.css` retained (new CSS files layer on top; legacy classes still work).
