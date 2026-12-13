// lib/whatsapp.js - WhatsApp delivery for daily reports and stock alerts.
// Provider-agnostic: Meta Cloud API, Green API, UltraMsg, CallMeBot, or a safe
// preview mode that logs messages without sending until credentials are added.
'use strict';

const {
  buildDailySnapshot,
  buildReportMessage,
  buildReportPng,
  buildOutOfStockMessage,
  todayString
} = require('./daily-report');

const DEFAULT_REPORT_TIME = '20:30';
const MAX_LOG = 40;

function env(name, fallback = '') {
  const value = process.env[name];
  return value === undefined || value === null || value === '' ? fallback : String(value);
}

function digitsOnly(value) {
  return String(value || '').replace(/\D/g, '');
}

// Accept Rwandan local formats (078..., 7XXXXXXXX) and international numbers.
function normalizePhone(value) {
  let digits = digitsOnly(value);
  if (digits.startsWith('00')) digits = digits.slice(2);
  if (digits.length === 10 && digits.startsWith('0')) digits = `250${digits.slice(1)}`;
  else if (digits.length === 9 && digits.startsWith('7')) digits = `250${digits}`;
  return digits;
}

function formatPhone(value) {
  const digits = normalizePhone(value);
  return digits ? `+${digits}` : '';
}

function publicBaseUrl() {
  const explicit = env('PUBLIC_BASE_URL').replace(/\/+$/, '');
  if (explicit) return explicit;
  const production = env('VERCEL_PROJECT_PRODUCTION_URL');
  if (production) return `https://${production.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`;
  const vercel = env('VERCEL_URL');
  if (vercel) return `https://${vercel.replace(/^https?:\/\//, '').replace(/\/+$/, '')}`;
  return `http://localhost:${env('PORT', '3000')}`;
}

function providerSetup() {
  const requested = env('WHATSAPP_PROVIDER').toLowerCase();
  const has = {
    meta: Boolean(env('WHATSAPP_TOKEN') && env('WHATSAPP_PHONE_NUMBER_ID')),
    greenapi: Boolean(env('GREENAPI_ID_INSTANCE') && env('GREENAPI_TOKEN')),
    ultramsg: Boolean(env('ULTRAMSG_INSTANCE_ID') && env('ULTRAMSG_TOKEN')),
    callmebot: Boolean(env('CALLMEBOT_APIKEY'))
  };

  let provider = requested;
  if (!provider) {
    if (has.meta) provider = 'meta';
    else if (has.greenapi) provider = 'greenapi';
    else if (has.ultramsg) provider = 'ultramsg';
    else if (has.callmebot) provider = 'callmebot';
    else provider = 'preview';
  }

  if (!['meta', 'greenapi', 'ultramsg', 'callmebot', 'preview'].includes(provider)) {
    return { provider, configured: false, mode: 'preview', reason: `Unknown WHATSAPP_PROVIDER "${provider}".` };
  }
  if (provider === 'preview') {
    return {
      provider,
      configured: false,
      mode: 'preview',
      reason: 'No WhatsApp provider yet. Messages are previewed in the activity log.'
    };
  }
  if (!has[provider]) {
    return {
      provider,
      configured: false,
      mode: 'preview',
      reason: `Missing ${provider} credentials in the server environment.`
    };
  }
  return { provider, configured: true, mode: 'live', reason: '' };
}

async function readSetting(db, key, fallback = '') {
  try {
    const row = await db.prepare('SELECT value FROM settings WHERE key = ?').get(key);
    return row && row.value !== undefined && row.value !== null ? String(row.value) : fallback;
  } catch (e) {
    return fallback;
  }
}

async function writeSetting(db, key, value) {
  await db.prepare('INSERT OR REPLACE INTO settings (key, value) VALUES (?, ?)').run(key, String(value));
}

function parseRecipients(value) {
  const seen = new Set();
  return String(value || '')
    .split(/[\s,;]+/)
    .map(normalizePhone)
    .filter(Boolean)
    .filter(digits => {
      if (seen.has(digits)) return false;
      seen.add(digits);
      return true;
    });
}

async function getRecipients(db, override) {
  if (override) return parseRecipients(Array.isArray(override) ? override.join(',') : override);
  const stored = await readSetting(db, 'whatsapp_recipients', '');
  const fromSetting = parseRecipients(stored);
  if (fromSetting.length) return fromSetting;
  return parseRecipients(env('WHATSAPP_RECIPIENTS'));
}

async function getReportTime(db) {
  const value = (await readSetting(db, 'whatsapp_daily_time', '') || env('WHATSAPP_DAILY_TIME', DEFAULT_REPORT_TIME)).trim();
  return /^([01]\d|2[0-3]):[0-5]\d$/.test(value) ? value : DEFAULT_REPORT_TIME;
}

async function getAlertsEnabled(db) {
  const value = await readSetting(db, 'whatsapp_alerts_enabled', '');
  if (value === '') return true;
  return value === 'true' || value === '1';
}

async function readLog(db) {
  const raw = await readSetting(db, 'whatsapp_log', '[]');
  try {
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed : [];
  } catch (e) {
    return [];
  }
}

async function appendLog(db, entry) {
  const log = await readLog(db);
  log.unshift({ at: new Date().toISOString(), ...entry });
  await writeSetting(db, 'whatsapp_log', JSON.stringify(log.slice(0, MAX_LOG)));
}

function isTextOnly(provider) {
  return provider === 'callmebot';
}

async function postJson(url, body, headers = {}) {
  const response = await fetch(url, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', ...headers },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(12000)
  });
  const text = await response.text().catch(() => '');
  if (!response.ok) {
    throw new Error(`HTTP ${response.status}: ${text.slice(0, 240)}`);
  }
  return text ? JSON.parse(text) : {};
}

async function sendMeta(phone, { text, imageBuffer, caption }) {
  const token = env('WHATSAPP_TOKEN');
  const phoneId = env('WHATSAPP_PHONE_NUMBER_ID');
  const version = env('WHATSAPP_API_VERSION', 'v21.0');
  const base = `https://graph.facebook.com/${version}/${phoneId}`;

  if (imageBuffer) {
    const form = new FormData();
    form.append('messaging_product', 'whatsapp');
    form.append('type', 'image/png');
    form.append('file', new Blob([imageBuffer], { type: 'image/png' }), 'daily-report.png');
    const upload = await fetch(`${base}/media`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: form,
      signal: AbortSignal.timeout(20000)
    });
    const uploadText = await upload.text().catch(() => '');
    if (!upload.ok) throw new Error(`Media upload ${upload.status}: ${uploadText.slice(0, 200)}`);
    const media = uploadText ? JSON.parse(uploadText) : {};
    if (!media.id) throw new Error('Meta did not return a media id.');
    return postJson(`${base}/messages`, {
      messaging_product: 'whatsapp',
      recipient_type: 'individual',
      to: phone,
      type: 'image',
      image: { id: media.id, caption: caption || '' }
    }, { Authorization: `Bearer ${token}` });
  }

  return postJson(`${base}/messages`, {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: phone,
    type: 'text',
    text: { preview_url: false, body: text }
  }, { Authorization: `Bearer ${token}` });
}

async function sendGreenApi(phone, { text, imageBuffer, caption }) {
  const id = env('GREENAPI_ID_INSTANCE');
  const token = env('GREENAPI_TOKEN');
  const base = env('GREENAPI_API_URL', 'https://api.green-api.com').replace(/\/+$/, '');
  const chatId = `${phone}@c.us`;

  if (imageBuffer) {
    const form = new FormData();
    form.append('chatId', chatId);
    form.append('caption', caption || '');
    form.append('fileName', 'daily-report.png');
    form.append('file', new Blob([imageBuffer], { type: 'image/png' }), 'daily-report.png');
    const response = await fetch(`${base}/waInstance${id}/sendFileByUpload/${token}`, {
      method: 'POST',
      body: form,
      signal: AbortSignal.timeout(20000)
    });
    const body = await response.text().catch(() => '');
    if (!response.ok) throw new Error(`Green API ${response.status}: ${body.slice(0, 240)}`);
    return body ? JSON.parse(body) : {};
  }

  return postJson(`${base}/waInstance${id}/sendMessage/${token}`, { chatId, message: text });
}

async function sendUltraMsg(phone, { text, imageUrl, caption }) {
  const instance = env('ULTRAMSG_INSTANCE_ID');
  const token = env('ULTRAMSG_TOKEN');
  const base = `https://api.ultramsg.com/${instance}`;
  const to = `+${phone}`;

  if (imageUrl) {
    return postJson(`${base}/messages/image`, { token, to, image: imageUrl, caption: caption || '' });
  }
  return postJson(`${base}/messages/chat`, { token, to, body: text });
}

async function sendMetaTemplate(phone, text) {
  const token = env('WHATSAPP_TOKEN');
  const phoneId = env('WHATSAPP_PHONE_NUMBER_ID');
  const version = env('WHATSAPP_API_VERSION', 'v21.0');
  const name = env('WHATSAPP_TEMPLATE_NAME');
  const lang = env('WHATSAPP_TEMPLATE_LANG', 'en');
  const withBodyParam = env('WHATSAPP_TEMPLATE_BODY_PARAM', 'true') !== 'false';

  const template = { name, language: { code: lang } };
  if (withBodyParam) {
    // Approved templates with one {{1}} body placeholder carry the report text.
    template.components = [{
      type: 'body',
      parameters: [{ type: 'text', text: String(text || '').replace(/\*/g, '').slice(0, 900) }]
    }];
  }

  return postJson(`https://graph.facebook.com/${version}/${phoneId}/messages`, {
    messaging_product: 'whatsapp',
    recipient_type: 'individual',
    to: phone,
    type: 'template',
    template
  }, { Authorization: `Bearer ${token}` });
}

async function sendCallMeBot(phone, { text }) {
  const apiKey = env('CALLMEBOT_APIKEY');
  const target = env('CALLMEBOT_PHONE') ? normalizePhone(env('CALLMEBOT_PHONE')) : phone;
  const url = `https://api.callmebot.com/whatsapp.php?phone=%2B${target}&text=${encodeURIComponent(text)}&apikey=${encodeURIComponent(apiKey)}`;
  const response = await fetch(url, { signal: AbortSignal.timeout(12000) });
  const body = await response.text().catch(() => '');
  if (!response.ok) throw new Error(`CallMeBot ${response.status}: ${body.slice(0, 200)}`);
  return { ok: true };
}

async function sendOne(db, phone, payload, kind) {
  const setup = providerSetup();
  const to = formatPhone(phone);
  if (!to) {
    return { ok: false, to: '', status: 'failed', detail: 'Invalid phone number.' };
  }

  if (setup.mode !== 'live') {
    await appendLog(db, {
      kind,
      to,
      provider: setup.provider,
      status: 'preview',
      detail: setup.reason || 'Preview mode'
    });
    return { ok: true, to, status: 'preview', provider: setup.provider, detail: setup.reason };
  }

  let imageBuffer = payload.imageBuffer || null;
  let imageUrl = payload.imageUrl || '';
  let text = payload.text || '';
  const caption = payload.caption || text;

  // Meta business-initiated messages (reports, alerts) need an approved
  // template outside the 24-hour window. Chat replies stay free-form.
  const useTemplate = setup.provider === 'meta'
    && Boolean(env('WHATSAPP_TEMPLATE_NAME'))
    && kind !== 'chat-reply';
  if (useTemplate) {
    if (imageUrl && text && !text.includes(imageUrl)) text = `${text}\n\nGraph: ${imageUrl}`;
    imageBuffer = null;
    imageUrl = '';
  }

  // CallMeBot is text-only: include the chart link when one is available.
  if (isTextOnly(setup.provider)) {
    if (!text && caption) text = caption;
    if (imageUrl && !text.includes(imageUrl)) text = `${text}\n\nGraph: ${imageUrl}`;
    imageBuffer = null;
    imageUrl = '';
  }

  try {
    if (useTemplate) {
      await sendMetaTemplate(phone, text);
    } else if (setup.provider === 'meta') {
      await sendMeta(phone, { text, imageBuffer, caption });
    } else if (setup.provider === 'greenapi') {
      await sendGreenApi(phone, { text, imageBuffer, caption });
    } else if (setup.provider === 'ultramsg') {
      await sendUltraMsg(phone, { text, imageUrl, caption });
    } else if (setup.provider === 'callmebot') {
      await sendCallMeBot(phone, { text });
    } else {
      throw new Error(`Unsupported provider ${setup.provider}`);
    }

    await appendLog(db, { kind, to, provider: setup.provider, status: 'sent', detail: '' });
    return { ok: true, to, status: 'sent', provider: setup.provider };
  } catch (err) {
    // If an image send fails, retry once as plain text so the report still lands.
    if ((imageBuffer || imageUrl) && text) {
      try {
        if (setup.provider === 'meta') await sendMeta(phone, { text });
        else if (setup.provider === 'greenapi') await sendGreenApi(phone, { text });
        else if (setup.provider === 'ultramsg') await sendUltraMsg(phone, { text });
        else await sendCallMeBot(phone, { text });
        await appendLog(db, {
          kind,
          to,
          provider: setup.provider,
          status: 'sent',
          detail: `Image failed (${err.message.slice(0, 120)}); sent text instead.`
        });
        return { ok: true, to, status: 'sent-text', provider: setup.provider, detail: err.message };
      } catch (fallbackErr) {
        // Fall through to the failure log below.
        err.message = `${err.message} | Text retry: ${fallbackErr.message}`;
      }
    }
    await appendLog(db, {
      kind,
      to,
      provider: setup.provider,
      status: 'failed',
      detail: err.message.slice(0, 300)
    });
    return { ok: false, to, status: 'failed', provider: setup.provider, detail: err.message };
  }
}

async function sendToRecipients(db, recipients, payload, kind) {
  const list = recipients && recipients.length ? recipients : await getRecipients(db);
  if (!list.length) {
    return { ok: false, message: 'No WhatsApp recipients configured. Add manager numbers in Settings.', results: [] };
  }
  const results = [];
  for (const phone of list) {
    results.push(await sendOne(db, phone, payload, kind));
  }
  return { ok: results.some(r => r.ok), results };
}

async function sendText(db, text, options = {}) {
  const recipients = await getRecipients(db, options.recipients);
  return sendToRecipients(db, recipients, { text }, options.kind || 'text');
}

async function sendDailyReport(db, options = {}) {
  const date = options.date || todayString();
  const force = Boolean(options.force);
  const lastDate = await readSetting(db, 'whatsapp_last_report_date', '');
  if (!force && lastDate === date) {
    return { ok: true, skipped: true, date, message: `Today's report was already sent (${date}).` };
  }

  const recipients = await getRecipients(db, options.recipients);
  if (!recipients.length) {
    return { ok: false, skipped: true, date, message: 'No WhatsApp recipients configured. Add manager numbers in Settings.' };
  }

  const snapshot = await buildDailySnapshot(db, date);
  const message = buildReportMessage(snapshot);
  const png = buildReportPng(snapshot);
  const chartUrl = options.chartUrl || `${publicBaseUrl()}/api/reports/daily.png?date=${encodeURIComponent(date)}`;

  const result = await sendToRecipients(db, recipients, {
    text: message,
    caption: message,
    imageBuffer: png,
    imageUrl: chartUrl
  }, 'daily-report');

  if (result.ok) {
    await writeSetting(db, 'whatsapp_last_report_date', date);
  }

  return {
    ok: result.ok,
    date,
    mode: providerSetup().mode,
    provider: providerSetup().provider,
    recipients: recipients.map(formatPhone),
    chartUrl,
    results: result.results,
    snapshot: {
      revenue: snapshot.today.revenue,
      profit: snapshot.today.profit,
      orders: snapshot.today.orders,
      units: snapshot.today.units,
      outOfStock: snapshot.outOfStock.length,
      lowStock: snapshot.lowStock.length
    },
    message: result.message
  };
}

async function notifyOutOfStock(db, products) {
  const candidates = (products || []).filter(p => p && p.id && Number(p.stock) <= 0);
  if (!candidates.length) return { ok: true, skipped: true, message: 'No out-of-stock products.' };
  if (!(await getAlertsEnabled(db))) return { ok: true, skipped: true, message: 'Stock alerts are disabled.' };

  const recipients = await getRecipients(db);
  if (!recipients.length) return { ok: true, skipped: true, message: 'No WhatsApp recipients configured.' };

  const today = todayString();
  let sentMap = {};
  try {
    sentMap = JSON.parse(await readSetting(db, 'whatsapp_alerts_sent', '{}')) || {};
  } catch (e) {
    sentMap = {};
  }
  const sentIds = new Set(Array.isArray(sentMap[today]) ? sentMap[today].map(Number) : []);
  const fresh = candidates.filter(p => !sentIds.has(Number(p.id)));
  if (!fresh.length) return { ok: true, skipped: true, message: 'Alerts already sent for these products today.' };

  const message = buildOutOfStockMessage(fresh);
  const result = await sendToRecipients(db, recipients, { text: message }, 'out-of-stock');

  if (result.ok) {
    fresh.forEach(p => sentIds.add(Number(p.id)));
    sentMap[today] = [...sentIds].slice(-200);
    // Keep only the last 14 days of alert history.
    const cutoff = new Date();
    cutoff.setDate(cutoff.getDate() - 14);
    const cutoffKey = cutoff.toISOString().slice(0, 10);
    for (const key of Object.keys(sentMap)) {
      if (key < cutoffKey) delete sentMap[key];
    }
    await writeSetting(db, 'whatsapp_alerts_sent', JSON.stringify(sentMap));
  }

  return { ok: result.ok, products: fresh.map(p => p.name), results: result.results };
}

async function whatsappStatus(db) {
  const setup = providerSetup();
  const recipients = await getRecipients(db);
  const reportTime = await getReportTime(db);
  const alertsEnabled = await getAlertsEnabled(db);
  const lastReportDate = await readSetting(db, 'whatsapp_last_report_date', '');
  const log = await readLog(db);

  return {
    provider: setup.provider,
    providerLabel: {
      meta: 'Meta WhatsApp Cloud API',
      greenapi: 'Green API',
      ultramsg: 'UltraMsg',
      callmebot: 'CallMeBot',
      preview: 'Preview mode'
    }[setup.provider] || setup.provider,
    configured: setup.configured,
    mode: setup.mode,
    reason: setup.reason,
    recipients: recipients.map(formatPhone),
    reportTime,
    alertsEnabled,
    lastReportDate,
    publicBaseUrl: publicBaseUrl(),
    log: log.slice(0, 15),
    setupHints: {
      meta: ['WHATSAPP_PROVIDER=meta', 'WHATSAPP_TOKEN', 'WHATSAPP_PHONE_NUMBER_ID', 'WHATSAPP_VERIFY_TOKEN', 'WHATSAPP_APP_SECRET', 'WHATSAPP_TEMPLATE_NAME'],
      greenapi: ['WHATSAPP_PROVIDER=greenapi', 'GREENAPI_ID_INSTANCE', 'GREENAPI_TOKEN'],
      ultramsg: ['WHATSAPP_PROVIDER=ultramsg', 'ULTRAMSG_INSTANCE_ID', 'ULTRAMSG_TOKEN'],
      callmebot: ['WHATSAPP_PROVIDER=callmebot', 'CALLMEBOT_APIKEY', 'CALLMEBOT_PHONE']
    }[setup.provider] || []
  };
}

function parseIncoming(payload) {
  if (!payload || typeof payload !== 'object') return null;

  // Meta WhatsApp Cloud API
  const metaMessage = payload.entry?.[0]?.changes?.[0]?.value?.messages?.[0];
  if (metaMessage && metaMessage.from) {
    const text = metaMessage.text?.body
      || metaMessage.button?.text
      || metaMessage.interactive?.button_reply?.title
      || metaMessage.interactive?.list_reply?.title
      || '';
    return { provider: 'meta', from: metaMessage.from, text: String(text || '') };
  }

  // Green API
  if (payload.typeWebhook === 'incomingMessageReceived') {
    const from = payload.senderData?.sender || payload.senderData?.chatId || '';
    const text = payload.messageData?.textMessageData?.textMessage
      || payload.messageData?.extendedTextMessageData?.text
      || payload.messageData?.fileMessageData?.caption
      || '';
    return { provider: 'greenapi', from, text: String(text || '') };
  }

  // UltraMsg
  if (payload.event_type === 'message_received' || payload.event_type === 'message') {
    const from = payload.data?.from || payload.data?.author || '';
    const text = payload.data?.body || payload.data?.text?.body || '';
    return { provider: 'ultramsg', from, text: String(text || '') };
  }

  // Generic webhook shape
  if (payload.from && (payload.text || payload.message)) {
    return {
      provider: payload.provider || 'generic',
      from: payload.from,
      text: String(typeof payload.text === 'object' ? payload.text.body : (payload.text || payload.message))
    };
  }

  return null;
}

async function isAllowedSender(db, from) {
  if (env('WHATSAPP_ALLOW_ANY') === '1') return true;
  const sender = normalizePhone(from);
  if (!sender) return false;
  const recipients = await getRecipients(db);
  return recipients.includes(sender);
}

async function handleIncoming(db, payload) {
  const incoming = parseIncoming(payload);
  if (!incoming) return { ok: true, ignored: true, reason: 'Unrecognized payload.' };
  if (!incoming.text.trim()) return { ok: true, ignored: true, reason: 'Empty message.' };
  if (!(await isAllowedSender(db, incoming.from))) {
    await appendLog(db, {
      kind: 'incoming',
      to: formatPhone(incoming.from),
      provider: incoming.provider,
      status: 'ignored',
      detail: 'Sender is not in the manager list.'
    });
    return { ok: true, ignored: true, reason: 'Sender is not allowed.' };
  }

  // "report" returns today's full report with the sales graph, on demand.
  const normalized = incoming.text.trim().toLowerCase();
  if (/^(report|daily report|sales report|send report|send daily report|rapport|raporo)\b/.test(normalized)) {
    const snapshot = await buildDailySnapshot(db, todayString());
    const message = buildReportMessage(snapshot);
    const png = buildReportPng(snapshot);
    const chartUrl = `${publicBaseUrl()}/api/reports/daily.png?date=${encodeURIComponent(snapshot.date)}`;
    const reply = await sendOne(db, incoming.from, {
      text: message,
      caption: message,
      imageBuffer: png,
      imageUrl: chartUrl
    }, 'chat-reply');
    return {
      ok: reply.ok,
      answer: { answer: message, source: 'report' },
      reply
    };
  }

  const { answerQuestion } = require('./assistant');
  const answer = await answerQuestion(db, incoming.text, []);
  const reply = await sendOne(db, incoming.from, { text: answer.answer }, 'chat-reply');
  return { ok: reply.ok, answer, reply };
}

module.exports = {
  providerSetup,
  publicBaseUrl,
  normalizePhone,
  formatPhone,
  getRecipients,
  getReportTime,
  getAlertsEnabled,
  whatsappStatus,
  sendText,
  sendDailyReport,
  notifyOutOfStock,
  parseIncoming,
  isAllowedSender,
  handleIncoming,
  readLog
};
