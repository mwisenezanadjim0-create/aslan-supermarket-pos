// lib/daily-report.js - Daily sales snapshot, WhatsApp text and PNG chart.
'use strict';

const { PngCanvas } = require('./chart-png');

const DAY_NAMES = ['SUN', 'MON', 'TUE', 'WED', 'THU', 'FRI', 'SAT'];

function pad2(n) {
  return String(n).padStart(2, '0');
}

function toDateString(date) {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

function todayString() {
  return toDateString(new Date());
}

function addDays(dateStr, offset) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  const date = new Date(y, (m || 1) - 1, d || 1, 12, 0, 0);
  date.setDate(date.getDate() + offset);
  return toDateString(date);
}

function dayLabel(dateStr) {
  const [y, m, d] = String(dateStr).split('-').map(Number);
  return DAY_NAMES[new Date(y, (m || 1) - 1, d || 1, 12, 0, 0).getDay()];
}

function normalizeDate(value) {
  if (!value) return '';
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  return String(value).slice(0, 10);
}

function money(value) {
  const n = Math.round(Number(value) || 0);
  return n.toLocaleString('en-US');
}

function compactMoney(value) {
  const n = Math.round(Number(value) || 0);
  if (Math.abs(n) >= 1000000) return `${(n / 1000000).toFixed(1)}M`;
  if (Math.abs(n) >= 1000) return `${(n / 1000).toFixed(1)}K`;
  return String(n);
}

function truncate(value, max) {
  const text = String(value || '');
  return text.length > max ? `${text.slice(0, Math.max(0, max - 3))}...` : text;
}

async function setting(db, key, fallback = '') {
  try {
    const row = await db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return row && row.value !== undefined && row.value !== null ? String(row.value) : fallback;
  } catch (e) {
    return fallback;
  }
}

async function getStoreName(db) {
  return setting(db, 'store_name', 'Aslan Supermarket');
}

async function buildDailySnapshot(db, targetDate = todayString()) {
  const date = /^\d{4}-\d{2}-\d{2}$/.test(String(targetDate)) ? String(targetDate) : todayString();
  const startDate = addDays(date, -6);
  const weekEndDate = addDays(date, 7);

  const storeName = await getStoreName(db);

  const today = await db.prepare(`
    SELECT
      COUNT(*) AS orders,
      COALESCE(SUM(total), 0) AS revenue,
      COALESCE(SUM(cost_total), 0) AS cost,
      COALESCE(SUM(total - cost_total), 0) AS profit
    FROM orders
    WHERE date(created_at) = date(?) AND status = 'completed'
  `).get(date);

  const itemsRow = await db.prepare(`
    SELECT COALESCE(SUM(quantity), 0) AS units
    FROM order_items
    WHERE order_id IN (
      SELECT id FROM orders WHERE date(created_at) = date(?) AND status = 'completed'
    )
  `).get(date);

  const weekRows = await db.prepare(`
    SELECT date(created_at) AS day, COALESCE(SUM(total), 0) AS revenue, COUNT(*) AS orders
    FROM orders
    WHERE date(created_at) >= date(?) AND date(created_at) <= date(?) AND status = 'completed'
    GROUP BY date(created_at)
  `).all(startDate, date);

  const byDate = new Map();
  for (const row of weekRows) {
    byDate.set(normalizeDate(row.day), {
      revenue: Number(row.revenue) || 0,
      orders: Number(row.orders) || 0
    });
  }

  const week = [];
  for (let i = -6; i <= 0; i += 1) {
    const day = addDays(date, i);
    const found = byDate.get(day) || { revenue: 0, orders: 0 };
    week.push({
      date: day,
      label: dayLabel(day),
      revenue: Math.round(found.revenue * 100) / 100,
      orders: found.orders
    });
  }

  const topProducts = await db.prepare(`
    SELECT product_name AS name,
      COALESCE(SUM(quantity), 0) AS units,
      COALESCE(SUM(total_price), 0) AS revenue
    FROM order_items
    WHERE order_id IN (
      SELECT id FROM orders WHERE date(created_at) = date(?) AND status = 'completed'
    )
    GROUP BY product_name
    ORDER BY units DESC, revenue DESC
    LIMIT 5
  `).all(date);

  const outOfStock = await db.prepare(`
    SELECT id, name, barcode, stock
    FROM products
    WHERE stock <= 0
    ORDER BY name ASC
    LIMIT 10
  `).all();

  const lowStock = await db.prepare(`
    SELECT id, name, barcode, stock, low_stock_threshold
    FROM products
    WHERE stock > 0 AND stock <= COALESCE(low_stock_threshold, 5)
    ORDER BY stock ASC, name ASC
    LIMIT 10
  `).all();

  const expiredRow = await db.prepare(`
    SELECT COUNT(*) AS n FROM products WHERE date(expiry_date) < date(?)
  `).get(date);

  const expiringRow = await db.prepare(`
    SELECT COUNT(*) AS n FROM products
    WHERE date(expiry_date) >= date(?) AND date(expiry_date) <= date(?)
  `).get(date, weekEndDate);

  const inventory = await db.prepare(`
    SELECT COUNT(*) AS products,
      COALESCE(SUM(stock), 0) AS units,
      COALESCE(SUM(stock * cost_price), 0) AS cost_value,
      COALESCE(SUM(stock * selling_price), 0) AS retail_value
    FROM products
  `).get();

  const revenue = Number(today && today.revenue) || 0;
  const cost = Number(today && today.cost) || 0;
  const profit = Number(today && today.profit) || 0;
  const orders = Number(today && today.orders) || 0;
  const units = Number(itemsRow && itemsRow.units) || 0;

  return {
    date,
    storeName,
    today: {
      revenue: Math.round(revenue * 100) / 100,
      cost: Math.round(cost * 100) / 100,
      profit: Math.round(profit * 100) / 100,
      orders,
      units,
      average_order: orders > 0 ? Math.round((revenue / orders) * 100) / 100 : 0
    },
    week,
    weekTotal: week.reduce((sum, day) => sum + day.revenue, 0),
    topProducts: topProducts.map(p => ({
      name: p.name,
      units: Number(p.units) || 0,
      revenue: Math.round((Number(p.revenue) || 0) * 100) / 100
    })),
    outOfStock: outOfStock.map(p => ({
      id: p.id,
      name: p.name,
      barcode: p.barcode,
      stock: Number(p.stock) || 0
    })),
    lowStock: lowStock.map(p => ({
      id: p.id,
      name: p.name,
      barcode: p.barcode,
      stock: Number(p.stock) || 0,
      threshold: Number(p.low_stock_threshold) || 5
    })),
    expired: Number(expiredRow && expiredRow.n) || 0,
    expiringSoon: Number(expiringRow && expiringRow.n) || 0,
    inventory: {
      products: Number(inventory && inventory.products) || 0,
      units: Number(inventory && inventory.units) || 0,
      costValue: Math.round((Number(inventory && inventory.cost_value) || 0) * 100) / 100,
      retailValue: Math.round((Number(inventory && inventory.retail_value) || 0) * 100) / 100
    }
  };
}

function buildReportMessage(snapshot) {
  const lines = [];
  const t = snapshot.today;
  lines.push(`📊 *${snapshot.storeName} — Daily Report*`);
  lines.push(`🗓 ${snapshot.date}`);
  lines.push('');
  lines.push(`💰 Revenue: *${money(t.revenue)} RWF*`);
  lines.push(`📈 Gross profit: *${money(t.profit)} RWF*`);
  lines.push(`🧾 Orders: *${t.orders}* · 📦 Items sold: *${t.units}*`);
  lines.push(`🧮 Average order: *${money(t.average_order)} RWF*`);
  lines.push('');

  if (snapshot.topProducts.length) {
    lines.push('🏆 *Top products today*');
    snapshot.topProducts.slice(0, 4).forEach((p, i) => {
      lines.push(`${i + 1}. ${p.name} — ${p.units} sold`);
    });
  } else {
    lines.push('🏆 No sales recorded yet today.');
  }

  lines.push('');
  lines.push(`🚨 *Out of stock: ${snapshot.outOfStock.length}*`);
  if (snapshot.outOfStock.length) {
    snapshot.outOfStock.slice(0, 5).forEach(p => lines.push(`• ${p.name} (${p.barcode})`));
    if (snapshot.outOfStock.length > 5) lines.push(`• +${snapshot.outOfStock.length - 5} more`);
  }
  lines.push(`⚠️ *Low stock: ${snapshot.lowStock.length}*`);
  if (snapshot.lowStock.length) {
    snapshot.lowStock.slice(0, 5).forEach(p => lines.push(`• ${p.name} — ${p.stock} left`));
    if (snapshot.lowStock.length > 5) lines.push(`• +${snapshot.lowStock.length - 5} more`);
  }

  if (snapshot.expired > 0 || snapshot.expiringSoon > 0) {
    lines.push('');
    lines.push(`🗓 Expired: ${snapshot.expired} · Expiring in 7 days: ${snapshot.expiringSoon}`);
  }

  lines.push('');
  lines.push('_The sales graph is attached. Sent by Aslan POS._');
  return lines.join('\n');
}

function buildOutOfStockMessage(products) {
  if (!products || !products.length) return '';
  const lines = ['🚨 *Aslan Supermarket — Out of stock*', ''];
  products.forEach(p => {
    lines.push(`• *${p.name}*${p.barcode ? ` (${p.barcode})` : ''} — 0 left`);
  });
  lines.push('');
  lines.push('Please restock so the POS can keep selling this item.');
  return lines.join('\n');
}

function buildReportPng(snapshot) {
  const W = 1080;
  const H = 720;
  const canvas = new PngCanvas(W, H, '#FFFFFF');
  const green = '#127A4B';
  const dark = '#151515';
  const muted = '#8B8B96';
  const border = '#EEEEF2';
  const soft = '#F7F8FA';
  const lightGreen = '#BFE6D2';

  // Top accent and header
  canvas.fillRect(0, 0, W, 10, green);
  canvas.text(snapshot.storeName || 'ASLAN SUPERMARKET', 36, 44, { scale: 2, color: green });
  canvas.text('DAILY SALES REPORT', 36, 72, { scale: 3, color: dark });
  canvas.text(snapshot.date, W - 36, 44, { scale: 2, color: muted, align: 'right' });
  canvas.text('GENERATED BY ASLAN POS', W - 36, 72, { scale: 1, color: muted, align: 'right' });

  // KPI cards
  const cards = [
    { label: 'REVENUE (RWF)', value: money(snapshot.today.revenue) },
    { label: 'GROSS PROFIT (RWF)', value: money(snapshot.today.profit) },
    { label: 'ORDERS', value: String(snapshot.today.orders) },
    { label: 'ITEMS SOLD', value: String(snapshot.today.units) }
  ];
  const cardX = 36;
  const cardY = 130;
  const cardW = 243;
  const cardH = 120;
  const gap = 12;
  cards.forEach((card, i) => {
    const x = cardX + i * (cardW + gap);
    canvas.fillRect(x, cardY, cardW, cardH, soft);
    canvas.strokeRect(x, cardY, cardW, cardH, border, 1);
    canvas.fillRect(x, cardY, cardW, 4, green);
    canvas.text(card.label, x + 16, cardY + 26, { scale: 2, color: muted });
    const valueScale = canvas.textWidth(card.value, 3, 1) > cardW - 32 ? 2 : 3;
    canvas.text(card.value, x + 16, cardY + 58, { scale: valueScale, color: dark });
  });

  // Chart panel
  const chartX = 36;
  const chartY = 278;
  const chartW = W - 72;
  const chartH = 250;
  canvas.fillRect(chartX, chartY, chartW, chartH, '#FFFFFF');
  canvas.strokeRect(chartX, chartY, chartW, chartH, border, 1);
  canvas.text('LAST 7 DAYS', chartX + 18, chartY + 18, { scale: 2, color: muted });
  canvas.text(`7-DAY TOTAL ${money(snapshot.weekTotal)} RWF`, chartX + chartW - 18, chartY + 18, {
    scale: 2, color: green, align: 'right'
  });

  const plotLeft = chartX + 36;
  const plotRight = chartX + chartW - 36;
  const plotTop = chartY + 62;
  const baseline = chartY + 190;
  const plotW = plotRight - plotLeft;
  const maxValue = Math.max(1, ...snapshot.week.map(d => d.revenue));

  // Horizontal grid lines
  for (let i = 0; i <= 3; i += 1) {
    const y = baseline - Math.round((baseline - plotTop) * (i / 3));
    canvas.fillRect(plotLeft, y, plotW, 1, i === 0 ? '#D9D9E0' : border);
  }

  const slot = plotW / snapshot.week.length;
  const barW = Math.min(64, Math.round(slot * 0.52));
  snapshot.week.forEach((day, i) => {
    const center = plotLeft + slot * i + slot / 2;
    const barH = day.revenue > 0 ? Math.max(4, Math.round((baseline - plotTop) * (day.revenue / maxValue))) : 0;
    const isToday = day.date === snapshot.date;
    if (barH > 0) {
      canvas.fillRect(center - barW / 2, baseline - barH, barW, barH, isToday ? green : lightGreen);
      canvas.text(compactMoney(day.revenue), center, baseline - barH - 18, {
        scale: 2, color: isToday ? dark : muted, align: 'center'
      });
    } else {
      canvas.text('0', center, baseline - 18, { scale: 2, color: muted, align: 'center' });
    }
    canvas.text(day.label, center, baseline + 14, { scale: 2, color: isToday ? green : muted, align: 'center' });
    canvas.text(day.date.slice(5), center, baseline + 32, { scale: 1, color: muted, align: 'center' });
  });

  // Bottom: top products + stock health
  const bottomY = 548;
  canvas.fillRect(36, bottomY, W - 72, 1, border);
  canvas.text('TOP PRODUCTS TODAY', 36, bottomY + 20, { scale: 2, color: muted });

  if (snapshot.topProducts.length) {
    snapshot.topProducts.slice(0, 3).forEach((p, i) => {
      const y = bottomY + 46 + i * 20;
      canvas.text(truncate(p.name, 28), 36, y, { scale: 2, color: dark });
      canvas.text(`${p.units} SOLD`, W / 2 - 60, y, { scale: 2, color: green, align: 'right' });
    });
  } else {
    canvas.text('NO SALES RECORDED YET TODAY', 36, bottomY + 46, { scale: 2, color: muted });
  }

  canvas.text('STOCK HEALTH', W / 2 + 40, bottomY + 20, { scale: 2, color: muted });
  const stockLines = [
    { label: 'OUT OF STOCK', value: snapshot.outOfStock.length, color: snapshot.outOfStock.length ? '#C0392B' : green },
    { label: 'LOW STOCK', value: snapshot.lowStock.length, color: snapshot.lowStock.length ? '#B7791F' : green },
    { label: 'EXPIRING IN 7 DAYS', value: snapshot.expiringSoon, color: snapshot.expiringSoon ? '#B7791F' : green },
    { label: 'TOTAL PRODUCTS', value: snapshot.inventory.products, color: dark }
  ];
  stockLines.forEach((line, i) => {
    const y = bottomY + 46 + i * 20;
    canvas.text(line.label, W / 2 + 40, y, { scale: 2, color: muted });
    canvas.text(String(line.value), W - 36, y, { scale: 2, color: line.color, align: 'right' });
  });

  // Footer
  canvas.fillRect(36, H - 42, W - 72, 1, border);
  canvas.text('ASLAN POS - DAILY SALES REPORT', 36, H - 28, { scale: 1, color: muted });
  canvas.text(snapshot.date, W - 36, H - 28, { scale: 1, color: muted, align: 'right' });

  return canvas.toBuffer();
}

module.exports = {
  buildDailySnapshot,
  buildReportMessage,
  buildReportPng,
  buildOutOfStockMessage,
  todayString,
  addDays,
  dayLabel
};
