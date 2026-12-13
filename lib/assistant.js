// lib/assistant.js - Live business assistant powered by NVIDIA NIM.
// The model receives a fresh snapshot of the store database on every question,
// both for the in-app panel and for WhatsApp replies. When NVIDIA is
// unavailable the same questions are answered locally from that snapshot.
'use strict';

const { buildDailySnapshot, todayString, addDays } = require('./daily-report');

const NVIDIA_API_URL = process.env.NVIDIA_API_URL || 'https://integrate.api.nvidia.com/v1/chat/completions';
const ASSISTANT_TIMEZONE = process.env.WHATSAPP_TIMEZONE || 'Africa/Kigali';
const MAX_PRODUCTS_IN_CONTEXT = 100;

const TEXT_MODELS = [...new Set([
  process.env.NVIDIA_TEXT_MODEL,
  'nvidia/nemotron-3.5-lightning-30b-a3b',
  'mistralai/mistral-large-4-1t-a52b',
  'nvidia/nemotron-3-ultra-550b-a55b',
  'nvidia/nemotron-3.5-bolt-e4b'
].filter(Boolean))];

function apiKey() {
  return process.env.NVIDIA_API_KEY || process.env.NVIDIA_NIM_API_KEY || '';
}

function money(value) {
  return `${Math.round(Number(value) || 0).toLocaleString('en-US')} RWF`;
}

function num(value) {
  return Math.round((Number(value) || 0) * 100) / 100;
}

function localTimeLabel() {
  try {
    return new Date().toLocaleString('en-GB', {
      timeZone: ASSISTANT_TIMEZONE,
      weekday: 'long',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false
    });
  } catch (e) {
    return new Date().toISOString();
  }
}

async function totalsFor(db, fromDate, toDate) {
  const row = await db.prepare(`
    SELECT COUNT(*) AS orders,
      COALESCE(SUM(total), 0) AS revenue,
      COALESCE(SUM(cost_total), 0) AS cost,
      COALESCE(SUM(total - cost_total), 0) AS profit
    FROM orders
    WHERE status = 'completed'
      AND date(created_at) >= date(?) AND date(created_at) <= date(?)
  `).get(fromDate, toDate || fromDate);
  return {
    orders: Number(row && row.orders) || 0,
    revenue: num(row && row.revenue),
    profit: num(row && row.profit)
  };
}

function normalize(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function findProduct(question, products) {
  const digits = String(question || '').replace(/\D/g, '');
  if (digits.length >= 6) {
    const byBarcode = products.find(p => String(p.barcode) === digits);
    if (byBarcode) return byBarcode;
  }

  const q = normalize(question);
  if (!q) return null;
  const qTokens = new Set(q.split(' ').filter(t => t.length >= 4));
  let best = null;
  let bestScore = 0;

  for (const p of products) {
    const name = normalize(p.name);
    if (!name) continue;
    let score = 0;
    if (q.includes(name)) score = name.length + 20;
    else {
      for (const token of name.split(' ')) {
        if (token.length >= 4 && qTokens.has(token)) score = Math.max(score, token.length);
      }
    }
    if (score > bestScore) {
      bestScore = score;
      best = p;
    }
  }
  return bestScore >= 4 ? best : null;
}

// Everything a manager may ask about, gathered live for each question.
async function buildAssistantContext(db) {
  const snapshot = await buildDailySnapshot(db, todayString());
  const yesterdayDate = addDays(snapshot.date, -1);
  const monthStart = `${snapshot.date.slice(0, 8)}01`;

  const [yesterday, monthToDate, allTime] = await Promise.all([
    totalsFor(db, yesterdayDate, yesterdayDate),
    totalsFor(db, monthStart, snapshot.date),
    totalsFor(db, '1970-01-01', snapshot.date)
  ]);

  const productRows = await db.prepare(`
    SELECT id, name, barcode, category, stock, selling_price, cost_price, unit,
      expiry_date, low_stock_threshold
    FROM products
    ORDER BY name ASC
    LIMIT ?
  `).all(MAX_PRODUCTS_IN_CONTEXT + 1);

  const products = productRows.slice(0, MAX_PRODUCTS_IN_CONTEXT).map(p => ({
    id: p.id,
    name: p.name,
    barcode: p.barcode,
    category: p.category,
    stock: Number(p.stock) || 0,
    threshold: Number(p.low_stock_threshold) || 5,
    price: num(p.selling_price),
    cost: num(p.cost_price),
    unit: p.unit || 'pcs',
    expiry: String(p.expiry_date || '').slice(0, 10)
  }));

  const recentOrders = await db.prepare(`
    SELECT receipt_no, total, payment_method, cashier_name, customer_name, created_at
    FROM orders
    WHERE status = 'completed'
    ORDER BY id DESC
    LIMIT 6
  `).all();

  const topWeek = await db.prepare(`
    SELECT product_name AS name,
      COALESCE(SUM(quantity), 0) AS units,
      COALESCE(SUM(total_price), 0) AS revenue
    FROM order_items
    WHERE order_id IN (
      SELECT id FROM orders
      WHERE status = 'completed'
        AND date(created_at) >= date(?) AND date(created_at) <= date(?)
    )
    GROUP BY product_name
    ORDER BY units DESC, revenue DESC
    LIMIT 5
  `).all(addDays(snapshot.date, -6), snapshot.date);

  return {
    store: snapshot.storeName,
    date: snapshot.date,
    localTime: localTimeLabel(),
    timezone: ASSISTANT_TIMEZONE,
    today: snapshot.today,
    yesterday,
    last7Days: snapshot.week,
    last7DaysRevenue: num(snapshot.weekTotal),
    monthToDate,
    allTime,
    topProductsToday: snapshot.topProducts,
    topProductsLast7Days: topWeek.map(p => ({ name: p.name, units: Number(p.units) || 0, revenue: num(p.revenue) })),
    recentOrders: recentOrders.map(o => ({
      receipt: o.receipt_no,
      total: num(o.total),
      payment: o.payment_method,
      cashier: o.cashier_name,
      customer: o.customer_name,
      at: String(o.created_at || '').slice(0, 16)
    })),
    outOfStock: snapshot.outOfStock,
    lowStock: snapshot.lowStock,
    expired: snapshot.expired,
    expiringIn7Days: snapshot.expiringSoon,
    inventory: snapshot.inventory,
    productCount: productRows.length > MAX_PRODUCTS_IN_CONTEXT ? productRows.length - 1 : productRows.length,
    productsTruncated: productRows.length > MAX_PRODUCTS_IN_CONTEXT,
    products
  };
}

// Response payload for the browser: no need to ship the whole inventory back.
function publicSnapshot(context) {
  const { products, ...rest } = context;
  return { ...rest, productCount: context.productCount };
}

function localAnswer(context, question) {
  const text = String(question || '').toLowerCase();
  const t = context.today;
  const lines = [];

  if (/^(hi|hello|hey|help|muraho|mwaramutse|amakuru|menu)\b/.test(text.trim()) || /what can you do/.test(text)) {
    return [
      `I am ${context.store}'s assistant. I answer from the live POS database.`,
      'You can ask me things like:',
      '• How is business today?',
      '• How much did we sell yesterday / this week / this month?',
      '• What is out of stock or running low?',
      '• What is the price or stock of a product (name or barcode)?',
      '• Which products expire soon?',
      '• Show the last sales.',
      '• Send today\'s report (type "report").'
    ].join('\n');
  }

  const product = findProduct(question, context.products || []);
  if (product && /price|stock|left|cost|how much|barcode|expir|have|ibiciro|igiciro|ububiko|product/.test(text)) {
    lines.push(`${product.name}`);
    lines.push(`• Barcode: ${product.barcode}`);
    lines.push(`• Selling price: ${money(product.price)} per ${product.unit}`);
    if (product.cost) lines.push(`• Cost price: ${money(product.cost)}`);
    lines.push(`• Stock: ${product.stock} ${product.unit}${product.stock <= 0 ? ' (OUT OF STOCK)' : product.stock <= product.threshold ? ' (low stock)' : ''}`);
    lines.push(`• Category: ${product.category}`);
    if (product.expiry) lines.push(`• Expiry date: ${product.expiry}`);
    return lines.join('\n');
  }

  if (/yesterday|hashize/.test(text)) {
    return [
      `Yesterday (${addDays(context.date, -1)}):`,
      `• Revenue: ${money(context.yesterday.revenue)}`,
      `• Orders: ${context.yesterday.orders}`,
      `• Gross profit: ${money(context.yesterday.profit)}`
    ].join('\n');
  }

  if (/this month|month so far|month to date|ukwezi/.test(text)) {
    return [
      `This month so far (up to ${context.date}):`,
      `• Revenue: ${money(context.monthToDate.revenue)}`,
      `• Orders: ${context.monthToDate.orders}`,
      `• Gross profit: ${money(context.monthToDate.profit)}`
    ].join('\n');
  }

  if (/all time|since|total ever|overall/.test(text)) {
    return [
      `All recorded sales up to ${context.date}:`,
      `• Revenue: ${money(context.allTime.revenue)}`,
      `• Orders: ${context.allTime.orders}`,
      `• Gross profit: ${money(context.allTime.profit)}`
    ].join('\n');
  }

  if (/last sale|recent sale|recent order|last order|latest/.test(text)) {
    if (!context.recentOrders.length) return 'No completed sales are recorded yet.';
    lines.push('Most recent sales:');
    context.recentOrders.slice(0, 5).forEach(o => {
      lines.push(`• ${o.receipt} — ${money(o.total)} (${o.payment})`);
    });
    return lines.join('\n');
  }

  if (/stock|restock|out of|low|inventory|stok|ububiko/.test(text)) {
    lines.push(`Stock health for ${context.date}:`);
    lines.push(`• Out of stock: ${context.outOfStock.length}`);
    context.outOfStock.slice(0, 6).forEach(p => lines.push(`  - ${p.name} (${p.barcode})`));
    lines.push(`• Low stock: ${context.lowStock.length}`);
    context.lowStock.slice(0, 6).forEach(p => lines.push(`  - ${p.name}: ${p.stock} left`));
    if (!context.outOfStock.length && !context.lowStock.length) {
      lines.push('Everything is above its stock threshold right now.');
    }
    lines.push(`• Inventory value at retail: ${money(context.inventory.retailValue)}`);
    return lines.join('\n');
  }

  if (/week|7 days|icyumweru/.test(text) && /sale|revenue|business|total|sell|how/.test(text)) {
    return [
      `Last 7 days up to ${context.date}:`,
      `• Revenue: ${money(context.last7DaysRevenue)}`,
      ...context.last7Days.map(d => `• ${d.date}: ${money(d.revenue)} (${d.orders} orders)`)
    ].join('\n');
  }

  if (/top|best|sell|product|ibicuruzwa/.test(text) && !/how|report|today/.test(text)) {
    if (!context.topProductsToday.length) {
      return `No products have been sold yet today (${context.date}).`;
    }
    lines.push(`Top products today (${context.date}):`);
    context.topProductsToday.slice(0, 5).forEach((p, i) => {
      lines.push(`${i + 1}. ${p.name} — ${p.units} sold (${money(p.revenue)})`);
    });
    return lines.join('\n');
  }

  if (/expir|fresh|date/.test(text)) {
    return [
      `Expiry watch for ${context.date}:`,
      `• Expired: ${context.expired}`,
      `• Expiring in the next 7 days: ${context.expiringSoon}`,
      context.expired || context.expiringSoon
        ? 'Please review the Expiry Alerts panel and remove or discount affected items.'
        : 'No expired or near-expiry products recorded.'
    ].join('\n');
  }

  lines.push(`${context.store} — ${context.date}`);
  lines.push(`• Revenue today: ${money(t.revenue)}`);
  lines.push(`• Gross profit: ${money(t.profit)}`);
  lines.push(`• Orders: ${t.orders} · Items sold: ${t.units}`);
  lines.push(`• Average order: ${money(t.average_order)}`);
  lines.push(`• Last 7 days: ${money(context.last7DaysRevenue)}`);
  lines.push(`• This month: ${money(context.monthToDate.revenue)}`);
  lines.push(`• Out of stock: ${context.outOfStock.length} · Low stock: ${context.lowStock.length}`);
  if (context.topProductsToday[0]) {
    lines.push(`• Best seller today: ${context.topProductsToday[0].name} (${context.topProductsToday[0].units} sold)`);
  }
  if (!t.orders) {
    lines.push('No sales have been recorded yet today.');
  } else if (context.outOfStock.length) {
    lines.push('Priority: restock the out-of-stock items before the next rush.');
  }
  return lines.join('\n');
}

async function callNvidia(message, history, context) {
  const key = apiKey();
  if (!key) return null;

  const system = [
    `You are Aslan AI, the business assistant of ${context.store}, a supermarket POS in Kigali, Rwanda.`,
    'You answer questions from owners and managers, in the app and on WhatsApp.',
    '',
    'RULES',
    '- Use ONLY the live store data below for every number, name, price or date. Never invent data.',
    '- Answer in the same language the user writes in (English or Kinyarwanda).',
    '- Format for a phone chat: short lines, each item on its own line starting with "- " or "• ".',
    '- NEVER use markdown asterisks, headings, tables or code blocks.',
    '- Always write money as whole RWF with thousands separators, e.g. 5,778 RWF (no decimals).',
    '- Be concise: usually 4 to 10 lines. Suggest one practical next action when useful.',
    '- If the data does not contain the answer, say so and explain what to check in the POS.',
    '',
    `CURRENT LOCAL TIME: ${context.localTime} (${context.timezone})`,
    'LIVE STORE DATA (JSON):',
    JSON.stringify(context)
  ].join('\n');

  const safeHistory = (Array.isArray(history) ? history : [])
    .filter(m => m && (m.role === 'user' || m.role === 'assistant') && typeof m.content === 'string')
    .slice(-6)
    .map(m => ({ role: m.role, content: m.content.slice(0, 1500) }));

  const messages = [
    { role: 'system', content: system },
    ...safeHistory,
    { role: 'user', content: message }
  ];

  let lastError = null;
  for (const model of TEXT_MODELS) {
    try {
      const response = await fetch(NVIDIA_API_URL, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
          Authorization: `Bearer ${key}`
        },
        body: JSON.stringify({
          model,
          messages,
          max_tokens: 500,
          temperature: 0.2,
          top_p: 0.9,
          stream: false,
          chat_template_kwargs: { enable_thinking: false }
        }),
        signal: AbortSignal.timeout(25000)
      });

      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        const error = new Error(`NVIDIA API ${response.status}: ${detail.slice(0, 200)}`);
        error.status = response.status;
        lastError = error;
        if (response.status === 401 || response.status === 403) throw error;
        if ([400, 404, 410, 422].includes(response.status)) continue;
        throw error;
      }

      const payload = await response.json();
      const content = payload?.choices?.[0]?.message?.content;
      const answer = Array.isArray(content)
        ? content.map(part => part?.text || '').join(' ').trim()
        : String(content || '').trim();
      if (!answer) {
        lastError = new Error('The AI returned an empty answer.');
        continue;
      }
      return { answer, model };
    } catch (err) {
      lastError = err;
      if (err.status === 401 || err.status === 403) break;
      console.warn(`AI assistant model ${model} failed:`, err.message.slice(0, 160));
    }
  }

  if (lastError) {
    console.warn('AI assistant unavailable, using local summary:', lastError.message.slice(0, 200));
  }
  return null;
}

async function answerQuestion(db, message, history = []) {
  const question = String(message || '').trim().slice(0, 600);
  if (!question) {
    return { answer: 'Ask me about today\'s sales, stock, top products, or expiring items.', source: 'local', snapshot: null };
  }

  const context = await buildAssistantContext(db);
  const remote = await callNvidia(question, history, context);
  if (remote && remote.answer) {
    return {
      // Guard against occasional model typos in the currency code.
      answer: String(remote.answer).replace(/\bRFL\b/g, 'RWF'),
      source: 'nvidia',
      model: remote.model,
      snapshot: publicSnapshot(context)
    };
  }

  return {
    answer: localAnswer(context, question),
    source: 'local',
    model: null,
    snapshot: publicSnapshot(context)
  };
}

module.exports = {
  answerQuestion,
  localAnswer,
  buildAssistantContext,
  compactSnapshot: publicSnapshot
};
