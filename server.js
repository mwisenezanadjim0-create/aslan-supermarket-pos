// server.js - Fast, zero-dependency Node.js HTTP server with native SQLite API
const http = require('node:http');
const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { getDb } = require('./database');
const whatsapp = require('./lib/whatsapp');
const assistant = require('./lib/assistant');
const dailyReport = require('./lib/daily-report');

const PORT = process.env.PORT || 3000;
const REPORT_TIMEZONE = process.env.WHATSAPP_TIMEZONE || 'Africa/Kigali';
const PUBLIC_DIR = path.join(__dirname, 'public');

function getLocalIpAddresses() {
  const nets = os.networkInterfaces();
  const addresses = [];
  for (const name of Object.keys(nets)) {
    for (const net of nets[name]) {
      if (net.family === 'IPv4' && !net.internal) {
        addresses.push(net.address);
      }
    }
  }
  return addresses;
}

// MIME types for static assets
const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.svg': 'image/svg+xml',
  '.ico': 'image/x-icon',
  '.woff2': 'font/woff2'
};

function sendJson(res, statusCode, data) {
  res.writeHead(statusCode, {
    'Content-Type': 'application/json',
    'Access-Control-Allow-Origin': '*',
    'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
    'Access-Control-Allow-Headers': 'Content-Type'
  });
  res.end(JSON.stringify(data));
}

function parseJsonBody(req) {
  if (req.body) {
    if (typeof req.body === 'object') return Promise.resolve(req.body);
    try {
      return Promise.resolve(JSON.parse(req.body));
    } catch (e) {
      return Promise.reject(new Error('Invalid JSON format'));
    }
  }
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > 2 * 1024 * 1024) { // 2MB limit
        reject(new Error('Payload too large'));
      }
    });
    req.on('end', () => {
      try {
        resolve(body ? JSON.parse(body) : {});
      } catch (err) {
        reject(new Error('Invalid JSON format'));
      }
    });
    req.on('error', reject);
  });
}

function serveStatic(req, res, pathname) {
  const safePath = pathname === '/' ? '/index.html' : pathname;
  const normalizedRel = path.normalize(safePath).replace(/^(\.\.[/\\])+/, '');
  let filePath = path.resolve(PUBLIC_DIR, '.' + path.sep + normalizedRel);

  // Prevent path traversal outside PUBLIC_DIR / __dirname
  const resolvedPublic = path.resolve(PUBLIC_DIR);
  const resolvedRoot = path.resolve(__dirname);
  if (!filePath.startsWith(resolvedPublic)) {
    filePath = path.join(resolvedPublic, 'index.html');
  }

  // Check in public/ first, then in root directory
  if (!fs.existsSync(filePath) || !fs.statSync(filePath).isFile()) {
    const rootPath = path.resolve(resolvedRoot, '.' + path.sep + normalizedRel);
    if (rootPath.startsWith(resolvedRoot) && fs.existsSync(rootPath) && fs.statSync(rootPath).isFile()) {
      filePath = rootPath;
    } else {
      filePath = path.join(resolvedPublic, 'index.html');
      if (!fs.existsSync(filePath)) {
        filePath = path.join(resolvedRoot, 'index.html');
      }
    }
  }

  const ext = path.extname(filePath).toLowerCase();
  const contentType = MIME_TYPES[ext] || 'application/octet-stream';

  try {
    const content = fs.readFileSync(filePath);
    res.writeHead(200, {
      'Content-Type': contentType,
      'Content-Length': Buffer.byteLength(content)
    });
    res.end(content);
  } catch (readErr) {
    res.writeHead(404, { 'Content-Type': 'text/plain' });
    res.end('File not found');
  }
}

// ---------------------------------------------------------------------------
// AI PRODUCT RECOGNITION (NVIDIA NIM, OpenAI-compatible vision endpoint)
// ---------------------------------------------------------------------------
const NVIDIA_API_URL = process.env.NVIDIA_API_URL || 'https://integrate.api.nvidia.com/v1/chat/completions';
const PRODUCT_CATEGORIES = ['General', 'Beverages', 'Food & Groceries', 'Dairy', 'Bakery', 'Snacks', 'Produce', 'Household', 'Hygiene & Beauty'];
const PRODUCT_UNITS = ['pcs', 'bottle', 'pack', 'loaf', 'kg', 'can', 'box'];
const VISION_MODELS = [...new Set([
  process.env.NVIDIA_VISION_MODEL,
  'nvidia/nemotron-3.5-super-vl-120b-a12b',
  'google/gemma-3-12b-it',
  'meta/llama-3.2-11b-vision-instruct'
].filter(Boolean))];

function nvidiaApiKey() {
  return process.env.NVIDIA_API_KEY || process.env.NVIDIA_NIM_API_KEY || '';
}

function normalizeProductName(value) {
  return String(value || '')
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

// Lightweight name matching so a recognised label can inherit the price of the
// same product already sold in this store.
function nameSimilarity(a, b) {
  const na = normalizeProductName(a);
  const nb = normalizeProductName(b);
  if (!na || !nb) return 0;
  if (na === nb) return 1;
  if (na.includes(nb) || nb.includes(na)) {
    const ratio = Math.min(na.length, nb.length) / Math.max(na.length, nb.length);
    return 0.78 + ratio * 0.2;
  }
  const ta = new Set(na.split(' ').filter(t => t.length > 1));
  const tb = new Set(nb.split(' ').filter(t => t.length > 1));
  let shared = 0;
  for (const token of ta) if (tb.has(token)) shared += 1;
  const union = new Set([...ta, ...tb]).size || 1;
  return Math.min(0.75, (shared / union) * 1.15);
}

function extractJsonObject(text) {
  if (!text) return null;
  const fenced = String(text).match(/```(?:json)?\s*([\s\S]*?)```/i);
  const source = fenced ? fenced[1] : String(text);
  const start = source.indexOf('{');
  const end = source.lastIndexOf('}');
  if (start !== -1 && end > start) {
    try {
      return JSON.parse(source.slice(start, end + 1));
    } catch (e) { /* try the more tolerant pass below */ }
  }

  // Reasoning models may wrap the answer in prose; accept the last flat JSON
  // object that parses cleanly.
  const candidates = source.match(/\{[^{}]*\}/g) || [];
  for (let i = candidates.length - 1; i >= 0; i -= 1) {
    try {
      return JSON.parse(candidates[i]);
    } catch (e) { /* keep looking */ }
  }
  return null;
}

function clampPrice(value) {
  const n = Math.round(Number(value) || 0);
  if (!Number.isFinite(n) || n < 0) return 0;
  return Math.min(n, 50000000);
}

function sanitizeCategory(value, fallback) {
  const raw = String(value || '').trim();
  if (!raw) return fallback || 'General';
  const known = PRODUCT_CATEGORIES.find(c => c.toLowerCase() === raw.toLowerCase());
  return known || raw.slice(0, 40);
}

function sanitizeUnit(value, fallback) {
  const raw = String(value || '').trim().toLowerCase();
  return PRODUCT_UNITS.includes(raw) ? raw : (fallback || 'pcs');
}

async function analyzeProductImage(imageDataUrl) {
  const key = nvidiaApiKey();
  if (!key) {
    const err = new Error('NVIDIA_API_KEY is not configured.');
    err.code = 'AI_NOT_CONFIGURED';
    throw err;
  }

  const image = String(imageDataUrl || '');
  const match = image.match(/^data:(image\/(?:jpeg|jpg|png|webp));base64,([A-Za-z0-9+/=\s]+)$/);
  if (!match) {
    const err = new Error('A camera photo is required.');
    err.code = 'INVALID_IMAGE';
    throw err;
  }
  const mediaType = match[1] === 'image/jpg' ? 'image/jpeg' : match[1];
  const dataUrl = `data:${mediaType};base64,${match[2].replace(/\s+/g, '')}`;

  const prompt = [
    'You are a product recognition assistant for a supermarket in Rwanda.',
    'Look at the photo and identify the single most prominent retail product.',
    'Reply with STRICT JSON only, exactly this shape:',
    '{"name":"Brand and product name with size or variant if visible","category":"one of General, Beverages, Food & Groceries, Dairy, Bakery, Snacks, Produce, Household, Hygiene & Beauty","unit":"pcs|bottle|pack|loaf|kg|can|box","estimated_price_rwf":0,"confidence":0.0}',
    'Rules: name must be a realistic shop label, never a marketing sentence. estimated_price_rwf is a typical Rwandan supermarket retail price in whole RWF, use 0 if you truly cannot estimate. confidence is between 0 and 1. Do not add explanations, markdown or extra keys.'
  ].join(' ');

  const messages = [{
    role: 'user',
    content: [
      { type: 'text', text: prompt },
      { type: 'image_url', image_url: { url: dataUrl } }
    ]
  }];

  let lastError = null;
  for (const model of VISION_MODELS) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 45000);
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
          max_tokens: 700,
          temperature: 0.2,
          top_p: 0.9,
          stream: false,
          // Nemotron vision reasons by default; the final JSON is all we need.
          chat_template_kwargs: { enable_thinking: false }
        }),
        signal: controller.signal
      });

      if (!response.ok) {
        const detail = await response.text().catch(() => '');
        const statusError = new Error(`NVIDIA API ${response.status}: ${detail.slice(0, 240)}`);
        statusError.status = response.status;
        lastError = statusError;
        console.warn(`AI vision model ${model} returned ${response.status}:`, detail.slice(0, 160));
        if (response.status === 401 || response.status === 403) throw statusError;
        if ([400, 404, 410, 422].includes(response.status)) continue;
        throw statusError;
      }

      const payload = await response.json();
      const message = payload?.choices?.[0]?.message || {};
      const content = message.content;
      const text = Array.isArray(content)
        ? content.map(part => part?.text || '').join(' ')
        : (content || message.reasoning_content || '');
      const parsed = extractJsonObject(text);
      if (!parsed) {
        lastError = new Error('The vision model returned an unreadable answer.');
        continue;
      }
      return { model, data: parsed };
    } catch (e) {
      lastError = e;
      console.warn(`AI vision model ${model} failed:`, e.name, e.message);
      if (e.code === 'AI_NOT_CONFIGURED' || e.code === 'INVALID_IMAGE') throw e;
      if (e.status === 401 || e.status === 403) throw e;
    } finally {
      clearTimeout(timeout);
    }
  }

  const error = lastError || new Error('NVIDIA vision model unavailable.');
  if (error.name === 'AbortError') error.message = 'The AI request timed out. Please try again.';
  throw error;
}

async function findSimilarProducts(db, name) {
  if (!name) return [];
  const rows = await db.prepare(`
    SELECT id, name, category, cost_price, selling_price, unit, stock, created_at
    FROM products
    ORDER BY id DESC
  `).all();

  return rows
    .map(row => ({ row, score: nameSimilarity(name, row.name) }))
    .filter(item => item.score >= 0.5)
    .sort((a, b) => b.score - a.score)
    .slice(0, 3)
    .map(item => ({ ...item.row, score: Math.round(item.score * 100) / 100 }));
}

function readRawBody(req, limit = 2 * 1024 * 1024) {
  if (req.body !== undefined && req.body !== null) {
    return Promise.resolve(typeof req.body === 'string' ? req.body : JSON.stringify(req.body));
  }
  return new Promise((resolve, reject) => {
    let body = '';
    req.on('data', chunk => {
      body += chunk;
      if (body.length > limit) reject(new Error('Payload too large'));
    });
    req.on('end', () => resolve(body));
    req.on('error', reject);
  });
}

function cronAuthorized(req, parsedUrl) {
  const secret = process.env.CRON_SECRET || '';
  if (secret) {
    const auth = String(req.headers.authorization || '');
    return auth === `Bearer ${secret}` || parsedUrl.query.secret === secret;
  }
  // With no CRON_SECRET set, only Vercel's own scheduler or the local machine
  // may trigger the send, so strangers cannot blast WhatsApp messages.
  if (req.headers['x-vercel-cron']) return true;
  const host = String(req.headers.host || '');
  return /^(localhost|127\.0\.0\.1|\[::1\])(:\d+)?$/.test(host);
}

async function handleRequest(req, res) {
  const parsedUrlObj = new URL(req.url, `http://${req.headers.host || 'localhost'}`);
  const queryParams = Object.fromEntries(parsedUrlObj.searchParams.entries());
  const parsedUrl = { pathname: parsedUrlObj.pathname, query: queryParams };
  let pathname = parsedUrl.pathname;

  // On Vercel Serverless rewrites, extract the original request path from headers if needed
  if (pathname === '/api' || pathname === '/api/index.js' || pathname === '/api/' || pathname === '/api/index') {
    const matched = req.headers['x-matched-path'] || req.headers['x-vercel-matched-path'] || req.headers['x-forwarded-uri'] || req.headers['x-original-url'];
    if (matched) {
      pathname = new URL(matched, 'http://localhost').pathname;
    }
  }

  const method = req.method;

  // CORS preflight
  if (method === 'OPTIONS') {
    res.writeHead(204, {
      'Access-Control-Allow-Origin': '*',
      'Access-Control-Allow-Methods': 'GET, POST, PUT, DELETE, OPTIONS',
      'Access-Control-Allow-Headers': 'Content-Type'
    });
    return res.end();
  }

  // --- API ROUTER ---
  if (pathname.startsWith('/api/')) {
    try {
      const db = getDb();

      // 0a. AI CAMERA RECOGNITION (NVIDIA NIM)
      if (pathname === '/api/ai/status' && method === 'GET') {
        return sendJson(res, 200, {
          success: true,
          configured: Boolean(nvidiaApiKey()),
          provider: 'NVIDIA NIM',
          model: VISION_MODELS[0] || null,
          categories: PRODUCT_CATEGORIES,
          units: PRODUCT_UNITS
        });
      }

      if (pathname === '/api/ai/product-scan' && method === 'POST') {
        const body = await parseJsonBody(req);
        let analysis;
        try {
          analysis = await analyzeProductImage(body.image);
        } catch (e) {
          if (e.code === 'AI_NOT_CONFIGURED') {
            return sendJson(res, 503, {
              success: false,
              configured: false,
              message: 'Camera AI is not configured. Add NVIDIA_API_KEY to the server environment and restart.'
            });
          }
          if (e.code === 'INVALID_IMAGE') {
            return sendJson(res, 400, { success: false, message: 'A valid camera photo is required (JPEG or PNG).' });
          }
          console.error('AI product scan failed:', e.message);
          return sendJson(res, 502, { success: false, message: `AI recognition failed. ${e.message}` });
        }

        const data = analysis.data || {};
        const aiName = String(data.name || '').trim().slice(0, 120);
        if (!aiName) {
          return sendJson(res, 422, {
            success: false,
            message: 'The AI could not recognise a product in that photo. Try again with the item filling the frame.'
          });
        }

        const matches = await findSimilarProducts(db, aiName);
        const best = matches[0] || null;
        const aiPrice = clampPrice(data.estimated_price_rwf);
        const matchPrice = best ? Number(best.selling_price) || 0 : 0;
        const confidence = Math.min(1, Math.max(0, Number(data.confidence) || 0));

        const product = {
          name: aiName,
          category: best ? sanitizeCategory(best.category, 'General') : sanitizeCategory(data.category, 'General'),
          unit: best ? sanitizeUnit(best.unit, 'pcs') : sanitizeUnit(data.unit, 'pcs'),
          selling_price: matchPrice > 0 ? matchPrice : aiPrice,
          cost_price: best && Number(best.cost_price) > 0 ? Number(best.cost_price) : 0,
          confidence: Math.round(confidence * 100) / 100,
          price_source: matchPrice > 0 ? 'existing' : (aiPrice > 0 ? 'ai' : 'none'),
          matched_product: best ? {
            id: best.id,
            name: best.name,
            selling_price: best.selling_price,
            cost_price: best.cost_price,
            unit: best.unit,
            category: best.category,
            similarity: best.score
          } : null,
          matches: matches.map(m => ({
            id: m.id,
            name: m.name,
            selling_price: m.selling_price,
            unit: m.unit,
            category: m.category,
            similarity: m.score
          }))
        };

        return sendJson(res, 200, { success: true, product, model: analysis.model });
      }
      // 0. AUTHENTICATION ENDPOINTS
      // POST /api/auth/register
      if (pathname === '/api/auth/register' && method === 'POST') {
        const body = await parseJsonBody(req);
        const name = String(body.name || '').trim();
        const email = String(body.email || '').trim().toLowerCase();
        const password = String(body.password || '');

        if (!name || !email || password.length < 4) {
          return sendJson(res, 400, { success: false, message: 'Name, valid email, and password (min 4 chars) are required.' });
        }

        const existing = await db.prepare('SELECT id FROM users WHERE email = ?').get(email);
        if (existing) {
          return sendJson(res, 409, { success: false, message: 'An account with this email already exists. Please sign in.' });
        }

        const salt = crypto.randomBytes(16).toString('hex');
        const hash = crypto.scryptSync(password, salt, 64).toString('hex');
        const passwordHash = `${salt}:${hash}`;

        const result = await db.prepare(`
          INSERT INTO users (name, email, password_hash, provider, role, is_new_user)
          VALUES (?, ?, ?, 'local', 'admin', 1)
        `).run(name, email, passwordHash);

        return sendJson(res, 201, {
          success: true,
          isNewUser: true,
          user: { id: result.lastInsertRowid, name, email, provider: 'local', role: 'admin', is_new_user: 1 }
        });
      }

      // POST /api/auth/login
      if (pathname === '/api/auth/login' && method === 'POST') {
        const body = await parseJsonBody(req);
        const email = String(body.email || '').trim().toLowerCase();
        const password = String(body.password || '');

        if (!email || !password) {
          return sendJson(res, 400, { success: false, message: 'Email and password are required.' });
        }

        const user = await db.prepare('SELECT * FROM users WHERE email = ?').get(email);
        if (!user || !user.password_hash) {
          return sendJson(res, 401, { success: false, message: 'Invalid email or password.' });
        }

        const [salt, storedHash] = String(user.password_hash).split(':');
        const testHash = crypto.scryptSync(password, salt, 64).toString('hex');
        if (!storedHash || !crypto.timingSafeEqual(Buffer.from(storedHash, 'hex'), Buffer.from(testHash, 'hex'))) {
          return sendJson(res, 401, { success: false, message: 'Invalid email or password.' });
        }

        return sendJson(res, 200, {
          success: true,
          isNewUser: Boolean(Number(user.is_new_user)),
          user: { id: user.id, name: user.name, email: user.email, provider: user.provider, role: user.role, is_new_user: Number(user.is_new_user) }
        });
      }

      // POST /api/auth/google
      if (pathname === '/api/auth/google' && method === 'POST') {
        const body = await parseJsonBody(req);
        const email = String(body.email || '').trim().toLowerCase();
        const name = String(body.name || email.split('@')[0] || 'Google User').trim();

        if (!email || !email.includes('@')) {
          return sendJson(res, 400, { success: false, message: 'Valid Google email is required.' });
        }

        let user = await db.prepare('SELECT * FROM users WHERE email = ?').get(email);
        if (!user) {
          const result = await db.prepare(`
            INSERT INTO users (name, email, password_hash, provider, role, is_new_user)
            VALUES (?, ?, '', 'google', 'admin', 1)
          `).run(name, email);
          user = { id: result.lastInsertRowid, name, email, provider: 'google', role: 'admin', is_new_user: 1 };
        }

        return sendJson(res, 200, {
          success: true,
          isNewUser: Boolean(Number(user.is_new_user)),
          user: { id: user.id, name: user.name, email: user.email, provider: user.provider, role: user.role, is_new_user: Number(user.is_new_user) }
        });
      }

      // POST /api/auth/complete-setup
      if (pathname === '/api/auth/complete-setup' && method === 'POST') {
        const body = await parseJsonBody(req);
        if (body.userId) {
          await db.prepare('UPDATE users SET is_new_user = 0 WHERE id = ?').run(Number(body.userId));
        } else if (body.email) {
          await db.prepare('UPDATE users SET is_new_user = 0 WHERE email = ?').run(String(body.email).trim().toLowerCase());
        }
        return sendJson(res, 200, { success: true });
      }

      // 1. GET /api/settings - Fetch store configuration
      if (pathname === '/api/settings' && method === 'GET') {
        const rows = await db.prepare('SELECT key, value FROM settings').all();
        const settings = {};
        for (const r of rows) settings[r.key] = r.value;
        return sendJson(res, 200, { success: true, settings });
      }

      // POST /api/settings - Update store configuration
      if (pathname === '/api/settings' && method === 'POST') {
        const body = await parseJsonBody(req);
        const updateStmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
        for (const [k, v] of Object.entries(body)) {
          await updateStmt.run(k, String(v));
        }
        return sendJson(res, 200, { success: true, message: 'Settings saved' });
      }

      // 2. GET /api/products - List products with search & filters
      if (pathname === '/api/products' && method === 'GET') {
        const search = parsedUrl.query.search ? parsedUrl.query.search.trim() : '';
        const category = parsedUrl.query.category || '';
        const filter = parsedUrl.query.filter || 'all'; // all, expiring_soon, expired, low_stock

        let query = 'SELECT * FROM products WHERE 1=1';
        const params = [];

        if (search) {
          query += ' AND (name LIKE ? OR barcode LIKE ? OR supplier LIKE ?)';
          const term = `%${search}%`;
          params.push(term, term, term);
        }

        if (category && category !== 'All') {
          query += ' AND category = ?';
          params.push(category);
        }

        const today = new Date().toISOString().split('T')[0];
        const next7Days = new Date();
        next7Days.setDate(next7Days.getDate() + 7);
        const next7DaysStr = next7Days.toISOString().split('T')[0];

        if (filter === 'expired') {
          query += ' AND expiry_date < ?';
          params.push(today);
        } else if (filter === 'expiring_soon') {
          query += ' AND expiry_date >= ? AND expiry_date <= ?';
          params.push(today, next7DaysStr);
        } else if (filter === 'low_stock') {
          query += ' AND stock <= low_stock_threshold';
        }

        query += ' ORDER BY name ASC';
        const products = await db.prepare(query).all(...params);

        // Add computed expiry & stock flags
        const enriched = products.map(p => {
          const expDate = new Date(p.expiry_date + 'T00:00:00');
          const todayDate = new Date(today + 'T00:00:00');
          const diffDays = Math.ceil((expDate - todayDate) / (1000 * 60 * 60 * 24));

          let expiryStatus = 'fresh'; // fresh, expiring_soon, expired
          if (diffDays < 0) expiryStatus = 'expired';
          else if (diffDays <= 7) expiryStatus = 'expiring_soon';
          else if (diffDays <= 30) expiryStatus = 'expiring_month';

          return {
            ...p,
            days_to_expiry: diffDays,
            expiry_status: expiryStatus,
            is_low_stock: p.stock <= p.low_stock_threshold,
            is_out_of_stock: p.stock <= 0
          };
        });

        return sendJson(res, 200, { success: true, count: enriched.length, products: enriched });
      }

      // 3. GET /api/products/lookup/:barcode - Barcode instant scanner lookup
      const barcodeLookupMatch = pathname.match(/^\/api\/products\/lookup\/(.+)$/);
      if (barcodeLookupMatch && method === 'GET') {
        const barcode = decodeURIComponent(barcodeLookupMatch[1]).trim();
        const product = await db.prepare('SELECT * FROM products WHERE barcode = ?').get(barcode);

        if (!product) {
          return sendJson(res, 404, { success: false, message: `Product with barcode "${barcode}" not found.` });
        }

        const today = new Date().toISOString().split('T')[0];
        const expDate = new Date(product.expiry_date + 'T00:00:00');
        const todayDate = new Date(today + 'T00:00:00');
        const diffDays = Math.ceil((expDate - todayDate) / (1000 * 60 * 60 * 24));

        let expiryStatus = 'fresh';
        if (diffDays < 0) expiryStatus = 'expired';
        else if (diffDays <= 7) expiryStatus = 'expiring_soon';

        return sendJson(res, 200, {
          success: true,
          product: {
            ...product,
            days_to_expiry: diffDays,
            expiry_status: expiryStatus,
            is_low_stock: product.stock <= product.low_stock_threshold,
            is_out_of_stock: product.stock <= 0
          }
        });
      }

      // 4. POST /api/products - Create a new product
      if (pathname === '/api/products' && method === 'POST') {
        const body = await parseJsonBody(req);
        const { barcode, name, category, cost_price, selling_price, stock, low_stock_threshold, unit, expiry_date, supplier } = body;

        if (!barcode || !name || selling_price === undefined || !expiry_date) {
          return sendJson(res, 400, { success: false, message: 'Missing required fields: barcode, name, selling_price, expiry_date' });
        }

        // Check duplicate barcode
        const existing = await db.prepare('SELECT id FROM products WHERE barcode = ?').get(barcode.trim());
        if (existing) {
          return sendJson(res, 409, { success: false, message: `A product with barcode "${barcode}" already exists!` });
        }

        const insertStmt = db.prepare(`
          INSERT INTO products (barcode, name, category, cost_price, selling_price, stock, low_stock_threshold, unit, expiry_date, supplier)
          VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        `);

        const result = await insertStmt.run(
          barcode.trim(),
          name.trim(),
          category || 'General',
          parseFloat(cost_price) || 0,
          parseFloat(selling_price) || 0,
          parseInt(stock, 10) || 0,
          parseInt(low_stock_threshold, 10) || 5,
          unit || 'pcs',
          expiry_date,
          supplier ? supplier.trim() : ''
        );

        return sendJson(res, 201, { success: true, id: result.lastInsertRowid, message: 'Product added successfully!' });
      }

      // 5. PUT /api/products/:id - Update product or restock
      const productUpdateMatch = pathname.match(/^\/api\/products\/(\d+)$/);
      if (productUpdateMatch && method === 'PUT') {
        const id = parseInt(productUpdateMatch[1], 10);
        const body = await parseJsonBody(req);

        const current = await db.prepare('SELECT * FROM products WHERE id = ?').get(id);
        if (!current) {
          return sendJson(res, 404, { success: false, message: 'Product not found' });
        }

        // Check barcode collision if barcode changed
        if (body.barcode && body.barcode !== current.barcode) {
          const dup = await db.prepare('SELECT id FROM products WHERE barcode = ? AND id != ?').get(body.barcode.trim(), id);
          if (dup) {
            return sendJson(res, 409, { success: false, message: 'Barcode is already assigned to another product' });
          }
        }

        const updateStmt = db.prepare(`
          UPDATE products
          SET barcode = ?, name = ?, category = ?, cost_price = ?, selling_price = ?,
              stock = ?, low_stock_threshold = ?, unit = ?, expiry_date = ?, supplier = ?,
              updated_at = CURRENT_TIMESTAMP
          WHERE id = ?
        `);

        await updateStmt.run(
          (body.barcode || current.barcode).trim(),
          (body.name || current.name).trim(),
          body.category || current.category,
          body.cost_price !== undefined ? parseFloat(body.cost_price) : current.cost_price,
          body.selling_price !== undefined ? parseFloat(body.selling_price) : current.selling_price,
          body.stock !== undefined ? parseInt(body.stock, 10) : current.stock,
          body.low_stock_threshold !== undefined ? parseInt(body.low_stock_threshold, 10) : current.low_stock_threshold,
          body.unit || current.unit,
          body.expiry_date || current.expiry_date,
          body.supplier !== undefined ? body.supplier.trim() : current.supplier,
          id
        );

        return sendJson(res, 200, { success: true, message: 'Product updated successfully' });
      }

      // 6. DELETE /api/products/:id - Delete product
      if (productUpdateMatch && method === 'DELETE') {
        const id = parseInt(productUpdateMatch[1], 10);
        await db.prepare('DELETE FROM products WHERE id = ?').run(id);
        return sendJson(res, 200, { success: true, message: 'Product deleted' });
      }

      // 7. POST /api/orders - Checkout / Process Sale (Transactional & Server-Validated)
      if (pathname === '/api/orders' && method === 'POST') {
        const body = await parseJsonBody(req);
        const { items, discount = 0, tax = 0, payment_method = 'Cash', amount_paid = 0, customer_name = 'Walk-in Customer', cashier_name = 'Cashier 1' } = body;

        if (!items || !Array.isArray(items) || items.length === 0) {
          return sendJson(res, 400, { success: false, message: 'Cart cannot be empty' });
        }

        // Validate quantities before entering transaction
        for (const item of items) {
          const qty = Number(item.quantity);
          if (!item.id || !Number.isInteger(qty) || qty <= 0) {
            return sendJson(res, 400, { success: false, message: `Invalid quantity for "${item.name || item.id}". Quantity must be a positive integer.` });
          }
        }

        const discInput = Number(discount);
        const taxInput = Number(tax);
        const paidInput = Number(amount_paid);
        if (!Number.isFinite(discInput) || discInput < 0 || !Number.isFinite(taxInput) || taxInput < 0 || !Number.isFinite(paidInput) || paidInput < 0) {
          return sendJson(res, 400, { success: false, message: 'Invalid discount, tax, or payment amount.' });
        }

        const created = await db.withTransaction(async (tx) => {
          const resolvedItems = [];
          let subtotal = 0;
          let costTotal = 0;

          // Fetch authoritative prices & atomically deduct stock
          for (const item of items) {
            const qty = Number(item.quantity);
            const prod = await tx.prepare('SELECT id, barcode, name, category, cost_price, selling_price, stock FROM products WHERE id = ?').get(item.id);
            if (!prod) {
              const err = new Error(`Product "${item.name || item.id}" no longer exists in inventory.`);
              err.statusCode = 400;
              throw err;
            }
            if (prod.stock < qty) {
              const err = new Error(`Insufficient stock for "${prod.name}". Only ${prod.stock} remaining!`);
              err.statusCode = 400;
              throw err;
            }

            const deductRes = await tx.prepare(`
              UPDATE products
              SET stock = stock - ?, updated_at = CURRENT_TIMESTAMP
              WHERE id = ? AND stock >= ?
            `).run(qty, prod.id, qty);

            if (!deductRes || deductRes.changes === 0) {
              const err = new Error(`Insufficient stock for "${prod.name}" (concurrent checkout).`);
              err.statusCode = 409;
              throw err;
            }

            const unitPrice = Number(prod.selling_price);
            const costPrice = Number(prod.cost_price) || 0;
            const itemTotal = Math.round(unitPrice * qty * 100) / 100;
            subtotal += unitPrice * qty;
            costTotal += costPrice * qty;

            resolvedItems.push({
              id: prod.id,
              barcode: prod.barcode,
              name: prod.name,
              category: prod.category || 'General',
              cost_price: costPrice,
              selling_price: unitPrice,
              quantity: qty,
              total_price: itemTotal
            });
          }

          subtotal = Math.round(subtotal * 100) / 100;
          costTotal = Math.round(costTotal * 100) / 100;
          const disc = Math.min(subtotal, Math.round(discInput * 100) / 100);
          const taxable = Math.max(0, subtotal - disc);
          const taxVal = Math.round(taxInput * 100) / 100;
          const total = Math.round((taxable + taxVal) * 100) / 100;

          const paid = Math.round(paidInput * 100) / 100;
          const changeDue = Math.max(0, Math.round((paid - total) * 100) / 100);

          // Generate monotonic receipt number REC-YYYYMMDD-XXXX
          const todayStr = new Date().toISOString().split('T')[0].replace(/-/g, '');
          const lastToday = await tx.prepare('SELECT MAX(receipt_no) as last_no FROM orders WHERE receipt_no LIKE ?').get(`REC-${todayStr}-%`);
          let seq = 1;
          if (lastToday && lastToday.last_no) {
            const parts = String(lastToday.last_no).split('-');
            const lastSeq = parseInt(parts[2], 10);
            if (!Number.isNaN(lastSeq)) seq = lastSeq + 1;
          }
          const receiptNo = `REC-${todayStr}-${String(seq).padStart(4, '0')}`;

          const orderResult = await tx.prepare(`
            INSERT INTO orders (receipt_no, cashier_name, customer_name, subtotal, discount, tax, total, cost_total, payment_method, amount_paid, change_due, status)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'completed')
          `).run(
            receiptNo,
            String(cashier_name || 'Cashier 1').slice(0, 64),
            String(customer_name || 'Walk-in Customer').slice(0, 100),
            subtotal,
            disc,
            taxVal,
            total,
            costTotal,
            String(payment_method || 'Cash').slice(0, 32),
            paid,
            changeDue
          );

          const orderId = orderResult.lastInsertRowid;

          const insertOrderItem = tx.prepare(`
            INSERT INTO order_items (order_id, product_id, barcode, product_name, category, cost_price, unit_price, quantity, total_price)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
          `);

          for (const item of resolvedItems) {
            await insertOrderItem.run(
              orderId,
              item.id,
              item.barcode,
              item.name,
              item.category,
              item.cost_price,
              item.selling_price,
              item.quantity,
              item.total_price
            );
          }

          const createdOrder = await tx.prepare('SELECT * FROM orders WHERE id = ?').get(orderId);
          const orderItems = await tx.prepare('SELECT * FROM order_items WHERE order_id = ?').all(orderId);
          return { ...createdOrder, items: orderItems };
        });

        // Notify managers when this sale emptied a product. Fire-and-forget so
        // checkout stays instant; failures are logged instead of failing the sale.
        try {
          const soldIds = [...new Set((created.items || []).map(i => Number(i.product_id)).filter(Boolean))];
          if (soldIds.length) {
            const placeholders = soldIds.map(() => '?').join(',');
            const emptied = await db.prepare(
              `SELECT id, name, barcode, stock FROM products WHERE id IN (${placeholders}) AND stock <= 0`
            ).all(...soldIds);
            if (emptied.length) {
              whatsapp.notifyOutOfStock(db, emptied).catch(err => {
                console.warn('Out-of-stock WhatsApp alert failed:', err.message);
              });
            }
          }
        } catch (alertErr) {
          console.warn('Out-of-stock check failed:', alertErr.message);
        }

        return sendJson(res, 201, {
          success: true,
          message: 'Sale completed successfully!',
          order: created
        });
      }

      // 8. GET /api/orders - List sales history
      if (pathname === '/api/orders' && method === 'GET') {
        const limit = parseInt(parsedUrl.query.limit, 10) || 50;
        const fromDate = parsedUrl.query.from;
        const toDate = parsedUrl.query.to;

        let query = `
          SELECT orders.*,
            COALESCE((SELECT SUM(quantity) FROM order_items WHERE order_id = orders.id), 0) as items_count
          FROM orders
          WHERE 1=1
        `;
        const params = [];

        if (fromDate) {
          query += ' AND date(created_at) >= date(?)';
          params.push(fromDate);
        }
        if (toDate) {
          query += ' AND date(created_at) <= date(?)';
          params.push(toDate);
        }

        query += ' ORDER BY created_at DESC LIMIT ?';
        params.push(limit);

        const orders = await db.prepare(query).all(...params);
        return sendJson(res, 200, { success: true, count: orders.length, orders });
      }

      // 9. GET /api/orders/:id - Get full order details & items for receipt reprinting
      const orderDetailsMatch = pathname.match(/^\/api\/orders\/(\d+)$/);
      if (orderDetailsMatch && method === 'GET') {
        const id = parseInt(orderDetailsMatch[1], 10);
        const order = await db.prepare('SELECT * FROM orders WHERE id = ?').get(id);
        if (!order) return sendJson(res, 404, { success: false, message: 'Order not found' });
        const items = await db.prepare('SELECT * FROM order_items WHERE order_id = ?').all(id);
        return sendJson(res, 200, { success: true, order: { ...order, items } });
      }

      // 10. GET /api/reports/summary - Key statistics for Day, Week, Month, Year
      if (pathname === '/api/reports/summary' && method === 'GET') {
        // Daily stats (Today)
        const daily = await db.prepare(`
          SELECT
            COUNT(*) as orders_count,
            COALESCE(SUM(total), 0) as total_sales,
            COALESCE(SUM(cost_total), 0) as total_cost,
            COALESCE(SUM(total - cost_total), 0) as gross_profit
          FROM orders
          WHERE date(created_at) = date('now', 'localtime') AND status = 'completed'
        `).get();

        // Weekly stats (Current Week: Monday to Sunday)
        const weekly = await db.prepare(`
          SELECT
            COUNT(*) as orders_count,
            COALESCE(SUM(total), 0) as total_sales,
            COALESCE(SUM(cost_total), 0) as total_cost,
            COALESCE(SUM(total - cost_total), 0) as gross_profit
          FROM orders
          WHERE strftime('%Y-%W', created_at, 'localtime') = strftime('%Y-%W', 'now', 'localtime')
            AND status = 'completed'
        `).get();

        // Monthly stats (Current Month)
        const monthly = await db.prepare(`
          SELECT
            COUNT(*) as orders_count,
            COALESCE(SUM(total), 0) as total_sales,
            COALESCE(SUM(cost_total), 0) as total_cost,
            COALESCE(SUM(total - cost_total), 0) as gross_profit
          FROM orders
          WHERE strftime('%Y-%m', created_at, 'localtime') = strftime('%Y-%m', 'now', 'localtime')
            AND status = 'completed'
        `).get();

        // Yearly stats (Current Year)
        const yearly = await db.prepare(`
          SELECT
            COUNT(*) as orders_count,
            COALESCE(SUM(total), 0) as total_sales,
            COALESCE(SUM(cost_total), 0) as total_cost,
            COALESCE(SUM(total - cost_total), 0) as gross_profit
          FROM orders
          WHERE strftime('%Y', created_at, 'localtime') = strftime('%Y', 'now', 'localtime')
            AND status = 'completed'
        `).get();

        // Inventory health stats
        const inventory = await db.prepare(`
          SELECT
            COUNT(*) as total_items,
            SUM(stock) as total_units,
            COALESCE(SUM(stock * cost_price), 0) as total_inventory_cost,
            COALESCE(SUM(stock * selling_price), 0) as total_retail_value,
            SUM(CASE WHEN stock <= low_stock_threshold THEN 1 ELSE 0 END) as low_stock_count,
            SUM(CASE WHEN stock <= 0 THEN 1 ELSE 0 END) as out_of_stock_count,
            SUM(CASE WHEN date(expiry_date) < date('now', 'localtime') THEN 1 ELSE 0 END) as expired_count,
            SUM(CASE WHEN date(expiry_date) >= date('now', 'localtime') AND date(expiry_date) <= date('now', 'localtime', '+7 days') THEN 1 ELSE 0 END) as expiring_soon_count
          FROM products
        `).get();

        return sendJson(res, 200, {
          success: true,
          summary: {
            daily,
            weekly,
            monthly,
            yearly,
            inventory
          }
        });
      }

      // 10b. GET /api/dashboard - Range-filtered KPIs and hourly sales breakdown
      if (pathname === '/api/dashboard' && method === 'GET') {
        const fromDate = parsedUrl.query.from || new Date().toISOString().split('T')[0];
        const toDate = parsedUrl.query.to || fromDate;

        const rangeOrders = await db.prepare(`
          SELECT id, receipt_no, customer_name, total, status, created_at
          FROM orders
          WHERE date(created_at) >= date(?) AND date(created_at) <= date(?)
        `).all(fromDate, toDate);

        const allTimeTotals = await db.prepare(`
          SELECT COUNT(*) as total_orders FROM orders
        `).get();

        let totalSales = 0;
        let completedCount = 0;
        let pendingCount = 0;
        let cancelledCount = 0;
        const customerSet = new Set();
        const hourly = Array.from({ length: 24 }, (_, h) => ({ hour: h, sales: 0, orders: 0 }));

        for (const o of rangeOrders) {
          const st = String(o.status || 'completed').toLowerCase();
          if (st === 'completed') {
            completedCount++;
            totalSales += Number(o.total) || 0;
            const dt = new Date(String(o.created_at).replace(' ', 'T'));
            const hr = Number.isNaN(dt.getTime()) ? 0 : dt.getHours();
            if (hourly[hr]) {
              hourly[hr].sales += Number(o.total) || 0;
              hourly[hr].orders += 1;
            }
          } else if (st === 'pending') {
            pendingCount++;
          } else {
            cancelledCount++;
          }
          const cust = (o.customer_name || '').trim();
          if (cust && cust.toLowerCase() !== 'walk-in customer') {
            customerSet.add(cust.toLowerCase());
          }
        }

        const totalRangeOrders = rangeOrders.length;
        const uniqueCustomers = customerSet.size || (totalRangeOrders > 0 ? 1 : 0);

        return sendJson(res, 200, {
          success: true,
          from: fromDate,
          to: toDate,
          kpis: {
            total_sales: Math.round(totalSales),
            total_orders: totalRangeOrders,
            completed_orders: completedCount,
            pending_orders: pendingCount,
            cancelled_orders: cancelledCount,
            all_time_orders: Number(allTimeTotals?.total_orders || 0),
            unique_customers: uniqueCustomers
          },
          hourly
        });
      }

      // 11. GET /api/reports/chart - Time series breakdown
      if (pathname === '/api/reports/chart' && method === 'GET') {
        const period = parsedUrl.query.period || 'daily'; // daily, weekly, monthly, yearly

        let rows = [];
        if (period === 'daily') {
          // Last 7 days breakdown
          rows = await db.prepare(`
            SELECT
              date(created_at, 'localtime') as period_label,
              COUNT(*) as order_count,
              ROUND(SUM(total), 2) as sales,
              ROUND(SUM(cost_total), 2) as cost,
              ROUND(SUM(total - cost_total), 2) as profit
            FROM orders
            WHERE date(created_at, 'localtime') >= date('now', 'localtime', '-6 days')
              AND status = 'completed'
            GROUP BY date(created_at, 'localtime')
            ORDER BY period_label ASC
          `).all();
        } else if (period === 'weekly') {
          // Last 8 weeks breakdown
          rows = await db.prepare(`
            SELECT
              strftime('%Y-W%W', created_at, 'localtime') as period_label,
              COUNT(*) as order_count,
              ROUND(SUM(total), 2) as sales,
              ROUND(SUM(cost_total), 2) as cost,
              ROUND(SUM(total - cost_total), 2) as profit
            FROM orders
            WHERE created_at >= date('now', 'localtime', '-56 days')
              AND status = 'completed'
            GROUP BY strftime('%Y-W%W', created_at, 'localtime')
            ORDER BY period_label ASC
          `).all();
        } else if (period === 'monthly') {
          // All 12 months for current year
          rows = await db.prepare(`
            SELECT
              strftime('%Y-%m', created_at, 'localtime') as period_label,
              COUNT(*) as order_count,
              ROUND(SUM(total), 2) as sales,
              ROUND(SUM(cost_total), 2) as cost,
              ROUND(SUM(total - cost_total), 2) as profit
            FROM orders
            WHERE strftime('%Y', created_at, 'localtime') = strftime('%Y', 'now', 'localtime')
              AND status = 'completed'
            GROUP BY strftime('%Y-%m', created_at, 'localtime')
            ORDER BY period_label ASC
          `).all();
        } else if (period === 'yearly') {
          // Year by year
          rows = await db.prepare(`
            SELECT
              strftime('%Y', created_at, 'localtime') as period_label,
              COUNT(*) as order_count,
              ROUND(SUM(total), 2) as sales,
              ROUND(SUM(cost_total), 2) as cost,
              ROUND(SUM(total - cost_total), 2) as profit
            FROM orders
            WHERE status = 'completed'
            GROUP BY strftime('%Y', created_at, 'localtime')
            ORDER BY period_label ASC
          `).all();
        }

        return sendJson(res, 200, { success: true, period, data: rows });
      }

      // 12. GET /api/reports/top-products
      if (pathname === '/api/reports/top-products' && method === 'GET') {
        const topProducts = await db.prepare(`
          SELECT
            product_name,
            barcode,
            category,
            SUM(quantity) as units_sold,
            ROUND(SUM(total_price), 2) as total_revenue,
            ROUND(SUM(total_price - (cost_price * quantity)), 2) as total_profit
          FROM order_items
          GROUP BY product_name, barcode, category
          ORDER BY units_sold DESC
          LIMIT 10
        `).all();

        return sendJson(res, 200, { success: true, topProducts });
      }

      // 13. GET /api/reports/categories
      if (pathname === '/api/reports/categories' && method === 'GET') {
        const categories = await db.prepare(`
          SELECT
            category,
            SUM(quantity) as units_sold,
            ROUND(SUM(total_price), 2) as total_revenue
          FROM order_items
          WHERE category IS NOT NULL AND category != ''
          GROUP BY category
          ORDER BY total_revenue DESC
        `).all();

        return sendJson(res, 200, { success: true, categories });
      }

      // 14. GET /api/categories - List distinct categories
      if (pathname === '/api/categories' && method === 'GET') {
        const cats = await db.prepare('SELECT DISTINCT category FROM products ORDER BY category ASC').all();
        return sendJson(res, 200, { success: true, categories: cats.map(c => c.category) });
      }

      // 15. GET /api/network-info - Network IP address & mobile access
      if (pathname === '/api/network-info' && method === 'GET') {
        const ips = getLocalIpAddresses();
        const primaryIp = ips[0] || 'localhost';
        return sendJson(res, 200, {
          success: true,
          port: PORT,
          primaryIp,
          allIps: ips,
          localUrl: `http://localhost:${PORT}`,
          networkUrl: `http://${primaryIp}:${PORT}`
        });
      }

      // 16. GET /api/backup - Download complete database snapshot (JSON)
      if (pathname === '/api/backup' && method === 'GET') {
        const settings = await db.prepare('SELECT key, value FROM settings').all();
        const products = await db.prepare('SELECT * FROM products').all();
        const orders = await db.prepare('SELECT * FROM orders').all();
        const orderItems = await db.prepare('SELECT * FROM order_items').all();

        const backupData = {
          version: '1.0',
          timestamp: new Date().toISOString(),
          store: 'Aslan Supermarket',
          settings,
          products,
          orders,
          orderItems
        };

        // Also save to local backups directory if on server
        try {
          const backupsDir = path.join(__dirname, 'backups');
          if (!fs.existsSync(backupsDir)) fs.mkdirSync(backupsDir, { recursive: true });
          const filename = `aslan-backup-${new Date().toISOString().replace(/[:.]/g, '-')}.json`;
          fs.writeFileSync(path.join(backupsDir, filename), JSON.stringify(backupData, null, 2));
        } catch (e) {}

        res.writeHead(200, {
          'Content-Type': 'application/json',
          'Content-Disposition': `attachment; filename="aslan-pos-backup-${new Date().toISOString().slice(0, 10)}.json"`
        });
        return res.end(JSON.stringify(backupData, null, 2));
      }

      // 17. POST /api/restore - Restore database from uploaded JSON backup
      if (pathname === '/api/restore' && method === 'POST') {
        const backup = await parseJsonBody(req);
        if (!backup || !backup.products) {
          return sendJson(res, 400, { success: false, message: 'Invalid backup file format' });
        }

        // Restore products
        let restoredCount = 0;
        for (const p of backup.products) {
          const existing = await db.prepare('SELECT id FROM products WHERE barcode = ?').get(p.barcode);
          if (existing) {
            await db.prepare(`
              UPDATE products
              SET name = ?, category = ?, cost_price = ?, selling_price = ?, stock = ?,
                  low_stock_threshold = ?, unit = ?, expiry_date = ?, supplier = ?
              WHERE barcode = ?
            `).run(p.name, p.category, p.cost_price, p.selling_price, p.stock,
                   p.low_stock_threshold || 5, p.unit || 'pcs', p.expiry_date, p.supplier || '', p.barcode);
          } else {
            await db.prepare(`
              INSERT INTO products (barcode, name, category, cost_price, selling_price, stock, low_stock_threshold, unit, expiry_date, supplier)
              VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            `).run(p.barcode, p.name, p.category, p.cost_price, p.selling_price, p.stock,
                   p.low_stock_threshold || 5, p.unit || 'pcs', p.expiry_date, p.supplier || '');
          }
          restoredCount++;
        }

        // Restore settings if present
        if (Array.isArray(backup.settings)) {
          const stmt = db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)');
          for (const s of backup.settings) {
            if (s.key && s.value) await stmt.run(s.key, s.value);
          }
        }

        return sendJson(res, 200, {
          success: true,
          message: `Successfully restored ${restoredCount} products!`,
          restoredCount
        });
      }

      // 18. GET /api/reports/daily - Today's live business snapshot
      if (pathname === '/api/reports/daily' && method === 'GET') {
        const snapshot = await dailyReport.buildDailySnapshot(db, parsedUrl.query.date);
        return sendJson(res, 200, {
          success: true,
          snapshot,
          whatsappText: dailyReport.buildReportMessage(snapshot),
          chartUrl: `/api/reports/daily.png?date=${encodeURIComponent(snapshot.date)}`
        });
      }

      // 18b. GET /api/reports/daily.png - Shareable sales graph for WhatsApp
      if (pathname === '/api/reports/daily.png' && method === 'GET') {
        const snapshot = await dailyReport.buildDailySnapshot(db, parsedUrl.query.date);
        const png = dailyReport.buildReportPng(snapshot);
        res.writeHead(200, {
          'Content-Type': 'image/png',
          'Content-Length': png.length,
          'Cache-Control': 'no-store',
          'Access-Control-Allow-Origin': '*'
        });
        return res.end(png);
      }

      // 19. POST /api/ai/assistant - Ask the live business assistant
      if (pathname === '/api/ai/assistant' && method === 'POST') {
        const body = await parseJsonBody(req);
        const question = body.message || body.question || '';
        const result = await assistant.answerQuestion(db, question, body.history || []);
        return sendJson(res, 200, { success: true, ...result });
      }

      // 20. GET /api/whatsapp/status - Provider, recipients and recent activity
      if (pathname === '/api/whatsapp/status' && method === 'GET') {
        const status = await whatsapp.whatsappStatus(db);
        return sendJson(res, 200, { success: true, status });
      }

      // 20b. POST /api/whatsapp/settings - Save manager numbers, time and alerts
      if (pathname === '/api/whatsapp/settings' && method === 'POST') {
        const body = await parseJsonBody(req);
        const rawList = Array.isArray(body.recipients)
          ? body.recipients.join(',')
          : String(body.recipients || '');
        const numbers = [...new Set(
          rawList.split(/[\s,;]+/).map(whatsapp.normalizePhone).filter(Boolean)
        )];
        const invalid = numbers.filter(n => n.length < 9 || n.length > 15);
        if (invalid.length) {
          return sendJson(res, 400, {
            success: false,
            message: `Invalid WhatsApp number(s): ${invalid.join(', ')}. Use international format, e.g. +250788123456.`
          });
        }

        const reportTime = String(body.reportTime || '').trim();
        if (reportTime && !/^([01]\d|2[0-3]):[0-5]\d$/.test(reportTime)) {
          return sendJson(res, 400, {
            success: false,
            message: 'Report time must be in 24-hour HH:MM format, e.g. 20:30.'
          });
        }

        const alertsEnabled = body.alertsEnabled === undefined
          ? await whatsapp.getAlertsEnabled(db)
          : Boolean(body.alertsEnabled === true || body.alertsEnabled === 'true' || body.alertsEnabled === 1 || body.alertsEnabled === '1');

        await db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
          .run('whatsapp_recipients', numbers.join(','));
        if (reportTime) {
          await db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
            .run('whatsapp_daily_time', reportTime);
        }
        await db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)')
          .run('whatsapp_alerts_enabled', alertsEnabled ? 'true' : 'false');

        const status = await whatsapp.whatsappStatus(db);
        return sendJson(res, 200, {
          success: true,
          message: numbers.length
            ? `Saved ${numbers.length} manager number${numbers.length === 1 ? '' : 's'}.`
            : 'Saved. Add at least one manager number to send reports.',
          status
        });
      }

      // 20c. POST /api/whatsapp/test - Send a test message
      if (pathname === '/api/whatsapp/test' && method === 'POST') {
        const body = await parseJsonBody(req);
        const storeName = await dailyReport.buildDailySnapshot(db).then(s => s.storeName).catch(() => 'Aslan Supermarket');
        const result = await whatsapp.sendText(
          db,
          `✅ *${storeName}* WhatsApp alerts are working.\nThis is a test message from Aslan POS.\n${new Date().toLocaleString('en-GB', { timeZone: REPORT_TIMEZONE })}`,
          { recipients: body.to ? [body.to] : undefined, kind: 'test' }
        );
        const mode = whatsapp.providerSetup().mode;
        return sendJson(res, 200, {
          success: true,
          mode,
          message: mode === 'preview'
            ? 'Test captured in preview mode. Add provider credentials to send it for real.'
            : 'Test message sent.',
          results: result.results || [],
          serverMessage: result.message
        });
      }

      // 20d. POST /api/whatsapp/send-report - Send today's report on demand
      if (pathname === '/api/whatsapp/send-report' && method === 'POST') {
        const body = await parseJsonBody(req);
        const result = await whatsapp.sendDailyReport(db, {
          date: body.date,
          force: body.force !== false
        });
        return sendJson(res, 200, { success: result.ok !== false, ...result });
      }

      // 21. GET /api/whatsapp/webhook - Meta Cloud API verification handshake
      if (pathname === '/api/whatsapp/webhook' && method === 'GET') {
        const mode = parsedUrl.query['hub.mode'];
        const token = parsedUrl.query['hub.verify_token'];
        const challenge = parsedUrl.query['hub.challenge'];
        const expected = process.env.WHATSAPP_VERIFY_TOKEN || '';
        if (mode === 'subscribe' && expected && token === expected) {
          res.writeHead(200, { 'Content-Type': 'text/plain' });
          return res.end(String(challenge || ''));
        }
        return sendJson(res, 403, {
          success: false,
          message: expected
            ? 'Webhook verification failed. Check WHATSAPP_VERIFY_TOKEN.'
            : 'Set WHATSAPP_VERIFY_TOKEN on the server to enable webhook verification.'
        });
      }

      // 21b. POST /api/whatsapp/webhook - Incoming WhatsApp chat message
      if (pathname === '/api/whatsapp/webhook' && method === 'POST') {
        const raw = await readRawBody(req);
        let payload = {};
        try {
          payload = raw ? JSON.parse(raw) : {};
        } catch (e) {
          return sendJson(res, 400, { success: false, message: 'Invalid JSON payload' });
        }

        const appSecret = process.env.WHATSAPP_APP_SECRET || '';
        if (appSecret) {
          const signature = String(req.headers['x-hub-signature-256'] || '');
          const expected = `sha256=${crypto.createHmac('sha256', appSecret).update(raw).digest('hex')}`;
          const sigBuf = Buffer.from(signature);
          const expBuf = Buffer.from(expected);
          if (sigBuf.length !== expBuf.length || !crypto.timingSafeEqual(sigBuf, expBuf)) {
            return sendJson(res, 401, { success: false, message: 'Invalid webhook signature' });
          }
        }

        const result = await whatsapp.handleIncoming(db, payload);
        return sendJson(res, 200, { success: true, ...result });
      }

      // 22. GET/POST /api/cron/daily-report - 20:30 report (Vercel Cron)
      if (pathname === '/api/cron/daily-report' && (method === 'GET' || method === 'POST')) {
        if (!cronAuthorized(req, parsedUrl)) {
          return sendJson(res, 401, { success: false, message: 'Unauthorized cron request' });
        }
        const result = await whatsapp.sendDailyReport(db, { force: false });
        return sendJson(res, 200, { success: result.ok !== false, ...result });
      }

      // Fallback for unmatched API routes
      return sendJson(res, 404, { success: false, message: 'API route not found' });
    } catch (err) {
      console.error('API Error:', err);
      const status = err.statusCode || 500;
      const safeMsg = status < 500 ? err.message : 'Internal server error. Please check server logs.';
      return sendJson(res, status, { success: false, message: safeMsg });
    }
  }

  // --- STATIC FILES ---
  serveStatic(req, res, pathname);
}

let schedulerTimer = null;
let lastScheduledKey = '';

async function runScheduledReport() {
  try {
    const db = await getDb();
    const now = new Date();
    const dateKey = new Intl.DateTimeFormat('en-CA', {
      timeZone: REPORT_TIMEZONE, year: 'numeric', month: '2-digit', day: '2-digit'
    }).format(now);
    const timeNow = new Intl.DateTimeFormat('en-GB', {
      timeZone: REPORT_TIMEZONE, hour: '2-digit', minute: '2-digit', hour12: false, hourCycle: 'h23'
    }).format(now);
    const target = await whatsapp.getReportTime(db);
    const key = `${dateKey} ${target}`;

    if (timeNow < target || lastScheduledKey === key) return;
    lastScheduledKey = key;

    const result = await whatsapp.sendDailyReport(db, { force: false });
    if (result.skipped) {
      console.log(`[WhatsApp] Daily report skipped: ${result.message || 'already sent'}`);
    } else if (result.ok) {
      console.log(`[WhatsApp] Daily report (${result.mode}) queued for ${result.recipients.length} manager(s).`);
    } else {
      console.warn(`[WhatsApp] Daily report failed: ${result.message || 'unknown error'}`);
    }
  } catch (err) {
    console.warn('[WhatsApp] Scheduled report failed:', err.message);
  }
}

function startDailyScheduler() {
  if (process.env.VERCEL) return; // Vercel Cron calls /api/cron/daily-report instead.
  if (schedulerTimer) return;
  schedulerTimer = setInterval(() => { runScheduledReport(); }, 45000);
  if (schedulerTimer.unref) schedulerTimer.unref();
  const kick = setTimeout(() => { runScheduledReport(); }, 8000);
  if (kick.unref) kick.unref();
  console.log(`[WhatsApp] Daily report scheduler active (${REPORT_TIMEZONE}).`);
}

let server = null;

if (require.main === module) {
  server = http.createServer(handleRequest);
  // Explicitly bind to '0.0.0.0' so it is available across the entire local Wi-Fi / LAN network
  server.listen(PORT, '0.0.0.0', () => {
    const ips = getLocalIpAddresses();
    const primaryIp = ips[0] || 'localhost';

    console.log(`====================================================`);
    console.log(`  🛒 ASLAN SUPERMARKET POS SYSTEM ONLINE ON NETWORK!`);
    console.log(`  Local Terminal:   http://localhost:${PORT}`);
    if (primaryIp !== 'localhost') {
      console.log(`  Wi-Fi / LAN URL:  http://${primaryIp}:${PORT}`);
    }
    console.log(`  Other devices on the same Wi-Fi can connect directly!`);
    console.log(`====================================================`);
  });

  startDailyScheduler();
}

// Export handleRequest as a function so Vercel can invoke server.js directly as the root entrypoint
module.exports = handleRequest;
module.exports.handleRequest = handleRequest;
module.exports.server = server;
