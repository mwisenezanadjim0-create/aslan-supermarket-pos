# 🛒 Aslan Supermarket POS & Inventory Management System

A complete, high-performance Point of Sale (POS) system designed specifically for supermarkets and retail grocery stores. Built with **Node.js** and **native SQLite** (`node:sqlite`), requiring **zero external npm dependencies** and offering instantaneous startup and 100% offline reliability.

---

## 🚀 Quick Start (One-Click Launch)

Open your terminal in this directory and run:

```bash
# Option 1: Direct launcher (automatically opens browser)
./start.sh

# Option 2: Standard npm command
npm start

# Option 3: Direct node command
node server.js
```

Then open your browser at **[http://localhost:3000](http://localhost:3000)**.

### Default Administrator Account

The pre-existing store data (products, sales, settings) belongs to the default administrator:

| Field | Value |
| --- | --- |
| Email | `aslansupermarket@admin.rw` |
| Password | `Aslan@2026` |

The account is created automatically on first run and skips the new-store setup wizard, so signing in lands directly on the existing dashboard. Override it before first launch with `DEFAULT_ADMIN_NAME`, `DEFAULT_ADMIN_EMAIL` and `DEFAULT_ADMIN_PASSWORD` environment variables.

### Vercel / hosted deployment

The hosted app uses the same store database as production. Set `DATABASE_URL` in the Vercel project (Settings → Environment Variables) and redeploy so the serverless function can reach PostgreSQL/Neon. If the variable is missing, the code falls back to the store's existing Neon database so the hosted site stays online; setting the variable explicitly is still recommended. Because that fallback credential has appeared in this repository's history, rotate the Neon password once the environment variable is configured.

### AI Camera Product Recognition (NVIDIA)

Go to **Inventory → AI Scan** (or **Add Product → Scan with camera**), show one product to the camera and capture it. The server sends the photo to NVIDIA NIM and the Add Product form is filled automatically:

- **Name, category and unit** come from the vision model.
- **Price is matched to your inventory:** if a product with a similar name already exists, its selling price (and cost price when known) is reused.
- Otherwise the AI estimate is filled and clearly labelled as an estimate.
- Every field stays editable before you save, and a barcode is generated automatically when the form is empty.

**Setup**

1. Create an API key at [build.nvidia.com](https://build.nvidia.com).
2. Add `NVIDIA_API_KEY=...` to `.env` locally, or to Vercel → Settings → Environment Variables, then restart/redeploy.
3. Optional: set `NVIDIA_VISION_MODEL` (defaults to `nvidia/nemotron-3.5-super-vl-120b-a12b`, the vision model currently available on NVIDIA NIM; the server falls back to other vision models automatically if one is unavailable).
4. Camera capture needs HTTPS or `localhost`. On plain LAN HTTP the **Upload photo** button works instead.

The API key stays on the server and is never sent to the browser.

### Scan & Sell (POS)

On the **POS** screen, **Scan & Sell** beside the search bar sells a product in three steps:

1. **Identify the product:** **Scan product name** with the camera — NVIDIA AI reads the name, category, unit and price.
2. **Scan the barcode:** use the USB barcode scanner machine. The scan is routed straight into the barcode field, even while another field has focus. A new barcode is kept for the product being created; a known barcode loads that product. **Generate** creates a numeric SKU only when the item genuinely has no barcode.
3. **Price and sell:** the selling price and quantity stay editable, the total updates live, and **Sell & print ticket** records the order, deducts stock and prints the receipt immediately.

The sale reuses an existing product when the barcode matches, then an exact product name; otherwise the item is added to inventory with the scanned details. Camera capture needs HTTPS or `localhost`; **Upload photo** is the fallback on plain LAN HTTP.

### WhatsApp Daily Report, Stock Alerts & AI Assistant

The POS can run the store from WhatsApp as well as from the browser:

- **Daily report at 20:30 (Kigali time)** with a generated sales graph, revenue, gross profit, orders, items sold, top products and stock health. It is sent to **every manager number** you save.
- **Out-of-stock alerts** right after a sale empties a product (fire-and-forget, so checkout is never slowed down).
- **AI chat in the app:** the floating **Ask AI** button opens Aslan AI, which answers from the live database.
- **AI chat on WhatsApp:** managers text the connected WhatsApp number and get answers about the supermarket — today's or yesterday's sales, this week/month, product price and stock, expiry, top products, recent orders. Typing **`report`** returns the full daily report with the graph.

Everything works immediately in **preview mode**: messages are written to **Settings → WhatsApp Reports & Alerts → Recent WhatsApp activity** instead of being sent, so you can review wording and the graph before connecting a real provider.

**Settings (saved in the database, remembered after restarts)**

- **Manager WhatsApp numbers** — comma-separated international numbers, e.g. `+250788123456, +250788999888`.
- **Daily report time** — 24-hour time, default `20:30`.
- **Out-of-stock alerts** — enable/disable.
- **Preview Report** shows the exact WhatsApp text and graph, **Send Test** and **Send Report Now** deliver immediately.

**Connect real WhatsApp (required to send actual messages)**

Pick one provider and add its credentials to `.env` (or Vercel → Environment Variables), then restart/redeploy:

1. **Green API — easiest with images.** Create an instance at [green-api.com](https://green-api.com), link your WhatsApp by QR code, then set:
   ```
   WHATSAPP_PROVIDER=greenapi
   GREENAPI_ID_INSTANCE=1101000000
   GREENAPI_TOKEN=your-token
   ```
2. **UltraMsg — also image-capable.** Create an instance at [ultramsg.com](https://ultramsg.com), link WhatsApp by QR, then set `WHATSAPP_PROVIDER=ultramsg`, `ULTRAMSG_INSTANCE_ID` and `ULTRAMSG_TOKEN`.
3. **Meta WhatsApp Cloud API — official/most durable.** Set `WHATSAPP_PROVIDER=meta`, `WHATSAPP_TOKEN`, `WHATSAPP_PHONE_NUMBER_ID`, plus `WHATSAPP_VERIFY_TOKEN` and `WHATSAPP_APP_SECRET` for the webhook. Scheduled reports and stock alerts are business-initiated, so outside the 24-hour window Meta requires an approved template: set `WHATSAPP_TEMPLATE_NAME` (and `WHATSAPP_TEMPLATE_LANG`, default `en`; the template should have one `{{1}}` body placeholder, or set `WHATSAPP_TEMPLATE_BODY_PARAM=false`).
4. **CallMeBot — text only.** Set `WHATSAPP_PROVIDER=callmebot`, `CALLMEBOT_APIKEY` and `CALLMEBOT_PHONE`. The graph is sent as a link instead of an image.

Optional shared settings: `WHATSAPP_RECIPIENTS` (fallback manager list), `WHATSAPP_TIMEZONE` (default `Africa/Kigali`), `WHATSAPP_DAILY_TIME`, `PUBLIC_BASE_URL` (public graph link), `NVIDIA_TEXT_MODEL` (assistant model override).

**Scheduling**

- Local/always-on server: a built-in timer checks the saved time in `Africa/Kigali` and sends once per day (it also catches up if the server was off at the scheduled minute). Any time you choose is honored.
- Vercel: `vercel.json` registers a daily cron at `30 18 * * *` (20:30 Kigali) calling `/api/cron/daily-report`. Protect it with `CRON_SECRET` (Vercel sends it as a Bearer token). The hosted cron time is fixed; change the cron expression if you need another hosted time.

**WhatsApp chat webhook**

Point your provider's incoming-message webhook to `https://your-host/api/whatsapp/webhook`:

- Meta: GET verification uses `WHATSAPP_VERIFY_TOKEN`; POST signatures are checked with `WHATSAPP_APP_SECRET` when set.
- Green API: enable `incomingMessageReceived` notifications.
- UltraMsg: enable the `message_received` webhook.

Only saved manager numbers can query the assistant (set `WHATSAPP_ALLOW_ANY=1` to open it up). Unknown senders are ignored and logged. The AI receives aggregated KPIs and product rows only — never database credentials.

---

## 🔌 Hardware Setup: USB Barcode Scanner & Epson Receipt Printer

### 1. 🔍 USB Barcode Scanner (Plug & Play)
- **Connection**: Plug any standard USB handheld barcode scanner (Honeywell, Zebra, Netum, Tera, Symcode, Datalogic, etc.) into your Mac or PC USB port.
- **How it works**:
  - The scanner acts as an **HID Keyboard Wedge**.
  - You do **not** need to click on the search bar before scanning. The system's hardware listener captures incoming rapid keystrokes from anywhere on screen.
  - An audio beep confirms the scan, and the product is automatically added to the active cart (or quantity incremented by `+1`).
  - If a cashier is in the middle of typing a customer name or tender amount, the engine detects the scanner's burst speed (< 45ms/char) and safely intercepts it so the barcode does not contaminate your input field.
  - Supports standard barcodes: EAN-13, UPC-A, Code 128, Code 39, QR code.
- **Hardware Diagnostics**:
  - Click the **🔌 Hardware Setup** button in the top navigation to test your USB scanner and see exact scan speed and live database matching.

### 2. 🖨️ Epson Thermal Receipt Printer (TM-T88 / TM-T20 / TM-m30 / TM-T70)
- **Paper Roll Sizing**:
  - Pre-calibrated for **80mm standard thermal rolls** (72mm active print width, 42-48 monospace characters per line) and **58mm compact rolls**.
  - Configurable in the **Settings** tab.
- **Auto-Cutter Margin**:
  - Includes an engineered 20mm bottom feed margin so the Epson auto-cutter cuts cleanly below the footer without clipping the barcode or return policy.
- **Instant Auto-Print on Checkout**:
  - When finishing a sale (<kbd>F9</kbd> or "Complete Sale"), the system automatically sends the formatted thermal receipt to your Epson printer.
- **⚡ Pro-Tip: Silent Kiosk Printing (No Print Dialog Popups)**:
  - In a supermarket checkout lane, you want the receipt to print immediately without clicking "Print" in the browser dialog.
  - Launch Chrome with the kiosk printing flag:
    ```bash
    # On macOS:
    open -a "Google Chrome" --args --kiosk-printing "http://localhost:3000"
    ```
  - Chrome will instantly route the receipt directly to your default Epson printer and cut the slip with zero popups!

---

## ✨ Full Feature Overview

### 1. 📅 Expiry Date Tracking & Warnings ("Product Day of Expired")
- Every product tracks its exact **Day of Expiry** (`YYYY-MM-DD`).
- **Real-Time Expiry Status Badges**:
  - 🟢 **Fresh**: More than 30 days remaining.
  - 🟡 **Expiring within Month**: 8 to 30 days remaining.
  - 🟠 **Expiring Soon**: 7 days or less countdown badge (e.g. `Expires in 3d`).
  - 🔴 **Expired**: Highlighted in red with days since expired (e.g. `EXPIRED (2d ago)`).
- **Cashier Checkout Alert**:
  - Prevents accidental sale of expired goods: if a cashier scans an expired item, a warning prompt appears before adding it to the cart.
- **Inventory Filter**:
  - One-click filter for `🔴 Expired` and `🟠 Expiring Soon` to pull expired goods from shelves.

### 2. 📦 Stock Remaining & Low-Stock Alerts ("How Much Remaining")
- **Live Stock Tracking**:
  - Real-time stock display on both POS register and Inventory table.
  - Live stock deduction upon finalizing checkout.
- **Low Stock Threshold Alert**:
  - Automatically flags items when remaining stock falls below threshold (e.g. `≤ 5 units`).
  - Visual notification badge in the header bell (`🔔`).
- **Quick Restock Modal**:
  - Add `+10`, `+50`, or custom units with an optional updated expiration date.

### 3. 🧾 Thermal Receipt Printing
- Itemized table with quantity, unit price, and item totals.
- Subtotal, discounts, tax (5% VAT configurable), and Grand Total.
- Tendered cash and calculated change due.
- Scannable Code 128 barcode of receipt number at the bottom.
- Custom return policy footer.
- Reprint any past receipt from the **Sales History** tab anytime.

### 4. 📊 Daily, Weekly, Monthly & Yearly Reports ("Money Made in a Day, Month, Year")
- **KPI Summary Cards**:
  - 📅 **Today's Revenue, Profit & Orders**
  - 📆 **This Week's Revenue, Profit & Orders**
  - 🗓️ **This Month's Revenue, Profit & Orders**
  - 📈 **This Year's Revenue, Profit & Orders**
- **Interactive High-DPI Canvas Chart**:
  - Toggle between **Daily** (last 7 days), **Weekly** (last 8 weeks), **Monthly** (Jan - Dec), and **Yearly**.
  - Dual-bar visualization: **Sales Revenue (Blue)** vs **Gross Profit (Green)**.
- **Top 10 Best-Selling Products** & **Category Breakdown** (Dairy, Bakery, Beverages, Snacks, Groceries, Produce, Household).
- One-click **Export to CSV** and **Print Report** buttons.

---

## ⌨️ Cashier Keyboard Shortcuts

| Shortcut | Action |
| :--- | :--- |
| <kbd>F1</kbd> | Switch to **POS Register** |
| <kbd>F2</kbd> | Switch to **Inventory & Stock** |
| <kbd>F3</kbd> | Switch to **Reports & Analytics** |
| <kbd>F4</kbd> | Switch to **Sales History** |
| <kbd>F5</kbd> | Switch to **Settings** |
| <kbd>F8</kbd> | **Hold Current Order** |
| <kbd>F9</kbd> or <kbd>Enter</kbd> | **Complete Sale & Auto-Print Receipt** |
| <kbd>Esc</kbd> | Clear Cart / Close Modal |
| <kbd>/</kbd> | Instant Focus Barcode Search Box |
