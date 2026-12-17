'use strict';
/*
 * خادم صغير يعمل على جهازك فقط (http://localhost:3000)
 * - يقرأ مفاتيح API من ملف .env ولا يرسلها أبداً إلى المتصفح.
 * - يجلب الأسعار من المصادر ويمرّرها للواجهة.
 * - لا يحتاج أي حِزَم إضافية: Node.js 22 أو أحدث فقط.
 */
const http = require('http');
const fs = require('fs');
const path = require('path');

// ---------- 1) قراءة ملف .env ----------
function loadEnv(file) {
  if (!fs.existsSync(file)) return;
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith('#')) continue;
    const m = line.match(/^([A-Za-z0-9_]+)\s*=\s*(.*)$/);
    if (!m) continue;
    let v = m[2].trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (!(m[1] in process.env)) process.env[m[1]] = v;
  }
}
loadEnv(path.join(__dirname, '.env'));

const PORT = Number(process.env.PORT) || 3000;
const FINNHUB_KEY = (process.env.FINNHUB_API_KEY || '').trim();
const ARGAAM_KEY = (process.env.ARGAAM_API_KEY || '').trim();
const DEMO = /^(1|true|yes)$/i.test((process.env.DEMO_MODE || '').trim());
const PUBLIC_DIR = path.join(__dirname, 'public');
const HOST = (process.env.HOST || '127.0.0.1').trim();
const APP_PASSWORD = (process.env.APP_PASSWORD || '').trim();
const IS_LOCAL = HOST === '127.0.0.1' || HOST === 'localhost' || HOST === '::1';
if (!IS_LOCAL && APP_PASSWORD.length < 8) {
  console.log('  ✗ APP_PASSWORD (8 characters or more) is required when the app is hosted online.');
  console.log('  ✗ كلمة المرور APP_PASSWORD مطلوبة (8 أحرف على الأقل) عند تشغيل التطبيق على الإنترنت.');
  process.exit(1);
}

// ---------- 2) أدوات مساعدة ----------
async function fetchJSON(url, headers = {}) {
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(10000) });
  if (!res.ok) {
    const err = new Error(`HTTP ${res.status}`);
    err.status = res.status;
    throw err;
  }
  return res.json();
}

const cache = new Map();
async function cached(key, ttlMs, fn) {
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < ttlMs) return hit.v;
  const v = await fn();
  cache.set(key, { t: Date.now(), v });
  return v;
}

const screener = require('./screener')({ fetchJSON, getKey: () => FINNHUB_KEY, demo: DEMO, dataDir: path.join(__dirname, 'data') });
let checkCache = null;

const SYMBOL_RE = { us: /^[A-Z][A-Z0-9.\-]{0,9}$/, sa: /^\d{4}$/ };

// ---------- 3) مصادر البيانات ----------
// Yahoo Finance (مجاني، بدون مفتاح، غير رسمي، قد يكون متأخراً)
async function yahooChart(ySym) {
  const url = `https://query1.finance.yahoo.com/v8/finance/chart/${encodeURIComponent(ySym)}?interval=5m&range=1d&includePrePost=false`;
  const j = await fetchJSON(url, { 'User-Agent': 'Mozilla/5.0 (personal portfolio app)' });
  const r = j && j.chart && j.chart.result && j.chart.result[0];
  if (!r || !r.meta || r.meta.regularMarketPrice == null) throw new Error('الرمز غير موجود');
  const m = r.meta;
  const ts = r.timestamp || [];
  const closes = (r.indicators && r.indicators.quote && r.indicators.quote[0] && r.indicators.quote[0].close) || [];
  const series = [];
  ts.forEach((t, i) => { if (closes[i] != null) series.push([t * 1000, closes[i]]); });
  return {
    name: m.longName || m.shortName || ySym,
    price: m.regularMarketPrice,
    prevClose: m.chartPreviousClose != null ? m.chartPreviousClose : m.previousClose,
    high: m.regularMarketDayHigh,
    low: m.regularMarketDayLow,
    volume: m.regularMarketVolume,
    currency: m.currency,
    priceTime: (m.regularMarketTime || 0) * 1000,
    series,
  };
}

// Finnhub REST (المفتاح في ترويسة الطلب، وليس في الرابط)
async function finnhubQuote(sym) {
  const j = await fetchJSON(`https://finnhub.io/api/v1/quote?symbol=${encodeURIComponent(sym)}`, { 'X-Finnhub-Token': FINNHUB_KEY });
  if (!j || !j.c) throw new Error('لا يوجد سعر من Finnhub');
  return { price: j.c, high: j.h, low: j.l, prevClose: j.pc, priceTime: j.t * 1000 };
}

// ---------- 4) وضع تجريبي (أسعار وهمية للتجربة فقط) ----------
function hash(s) { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return Math.abs(h); }
const demoPrices = new Map();
function demoBase(market, sym) {
  const h = hash(market + sym);
  return market === 'sa' ? 15 + (h % 120) : 40 + (h % 400);
}
function demoQuote(market, sym) {
  const base = demoBase(market, sym);
  const h = hash(sym);
  const now = Date.now();
  const series = [];
  let p = base;
  for (let i = 72; i >= 0; i--) {
    p = p * (1 + Math.sin((i + h) / 7) * 0.002 + (((h * (i + 3)) % 100) - 50) / 25000);
    series.push([now - i * 5 * 60000, +p.toFixed(2)]);
  }
  const price = demoPrices.get(market + ':' + sym) || series[series.length - 1][1];
  const closes = series.map((x) => x[1]);
  return {
    name: 'سهم تجريبي ' + sym,
    price,
    prevClose: base,
    high: Math.max(...closes, price),
    low: Math.min(...closes, price),
    volume: (h % 9000000) + 500000,
    currency: market === 'sa' ? 'SAR' : 'USD',
    priceTime: now,
    series,
  };
}

// ---------- 5) تجميع السعر لكل سهم ----------
async function getQuote(market, sym) {
  if (DEMO) {
    return { symbol: sym, market, demo: true, ...demoQuote(market, sym), sources: { price: 'بيانات تجريبية', chart: 'بيانات تجريبية' } };
  }
  if (market === 'sa') {
    const y = await cached('y:' + sym + '.SR', 60000, () => yahooChart(sym + '.SR'));
    return { symbol: sym, market, ...y, sources: { price: 'Yahoo Finance (متأخر)', chart: 'Yahoo Finance (متأخر)' } };
  }
  // السوق الأمريكي
  const [y, f] = await Promise.allSettled([
    cached('y:' + sym, 30000, () => yahooChart(sym)),
    FINNHUB_KEY ? cached('f:' + sym, 30000, () => finnhubQuote(sym)) : Promise.reject(new Error('no key')),
  ]);
  if (y.status !== 'fulfilled' && f.status !== 'fulfilled') throw y.reason || f.reason;
  const out = { symbol: sym, market, series: [], sources: {} };
  if (y.status === 'fulfilled') { Object.assign(out, y.value); out.sources.price = 'Yahoo Finance (متأخر)'; out.sources.chart = 'Yahoo Finance'; }
  if (f.status === 'fulfilled') { Object.assign(out, f.value); out.sources.price = 'Finnhub'; }
  if (!out.name) out.name = sym;
  return out;
}

async function getFx() {
  if (DEMO) return { rate: 3.75, source: 'سعر الربط الرسمي (وضع تجريبي)', time: Date.now() };
  try {
    return await cached('fx', 10 * 60000, async () => {
      const y = await yahooChart('SAR=X');
      if (!(y.price > 3.5 && y.price < 4)) throw new Error('bad fx');
      return { rate: y.price, source: 'Yahoo Finance', time: y.priceTime };
    });
  } catch {
    return { rate: 3.75, source: 'سعر الربط الرسمي للريال (3.75)', time: Date.now() };
  }
}

// ---------- 6) البث المباشر من Finnhub WebSocket ----------
// المتصفح يتصل بخادمنا (Server-Sent Events) والخادم وحده يتصل بـ Finnhub،
// لذلك لا يظهر المفتاح في المتصفح إطلاقاً.
const MAX_WS_SYMBOLS = 50; // حد الخطة المجانية
const streamClients = new Set();
let ws = null;
let wsConnected = false;
let wsSubscribed = new Set();
let wsBackoff = 2000;
const pendingTrades = new Map();

function wantedSymbols() {
  const all = new Set();
  for (const c of streamClients) for (const s of c.symbols) all.add(s);
  return new Set([...all].slice(0, MAX_WS_SYMBOLS));
}
function syncSubscriptions() {
  if (!wsConnected || !ws) return;
  const want = wantedSymbols();
  for (const s of wsSubscribed) if (!want.has(s)) ws.send(JSON.stringify({ type: 'unsubscribe', symbol: s }));
  for (const s of want) if (!wsSubscribed.has(s)) ws.send(JSON.stringify({ type: 'subscribe', symbol: s }));
  wsSubscribed = want;
}
function sendEvent(res, event, data) { res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); }
function broadcastStatus() {
  for (const c of streamClients) sendEvent(c.res, 'status', { upstream: wsConnected || DEMO, demo: DEMO });
}
function connectWS() {
  if (DEMO || !FINNHUB_KEY || ws || !streamClients.size) return;
  try {
    ws = new WebSocket('wss://ws.finnhub.io?token=' + encodeURIComponent(FINNHUB_KEY));
  } catch {
    ws = null;
    return;
  }
  ws.onopen = () => {
    wsConnected = true;
    wsBackoff = 2000;
    wsSubscribed = new Set();
    syncSubscriptions();
    broadcastStatus();
    console.log('✓ متصل بالبث المباشر من Finnhub');
  };
  ws.onmessage = (e) => {
    let msg;
    try { msg = JSON.parse(e.data); } catch { return; }
    if (msg.type === 'trade' && Array.isArray(msg.data)) {
      for (const t of msg.data) pendingTrades.set(t.s, { s: t.s, p: t.p, t: t.t });
    }
  };
  ws.onerror = () => { /* لا نطبع التفاصيل لأن الرابط يحتوي على المفتاح */ };
  ws.onclose = () => {
    const was = wsConnected;
    ws = null;
    wsConnected = false;
    if (was) console.log('✗ انقطع البث المباشر، سيعاد الاتصال تلقائياً (والأسعار تُحدَّث كل 60 ثانية حتى يعود)');
    broadcastStatus();
    if (streamClients.size) setTimeout(connectWS, wsBackoff);
    wsBackoff = Math.min(wsBackoff * 2, 60000);
  };
}
// نرسل آخر صفقة لكل سهم مرة في الثانية كحد أقصى
setInterval(() => {
  if (DEMO) {
    for (const c of streamClients) for (const s of c.symbols) {
      const key = 'us:' + s;
      const cur = demoPrices.get(key) || demoQuote('us', s).price;
      const next = +(cur * (1 + (Math.random() - 0.5) * 0.002)).toFixed(2);
      demoPrices.set(key, next);
      pendingTrades.set(s, { s, p: next, t: Date.now() });
    }
  }
  if (!pendingTrades.size) return;
  for (const c of streamClients) {
    const batch = [];
    for (const s of c.symbols) if (pendingTrades.has(s)) batch.push(pendingTrades.get(s));
    if (batch.length) sendEvent(c.res, 'trades', batch);
  }
  pendingTrades.clear();
}, 1000);
setInterval(() => { for (const c of streamClients) c.res.write(': ping\n\n'); }, 20000);

// ---------- 7) الخادم ----------
const MIME = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.css': 'text/css; charset=utf-8', '.svg': 'image/svg+xml', '.json': 'application/json' };

function json(res, code, obj) {
  res.writeHead(code, { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' });
  res.end(JSON.stringify(obj));
}
function parseSymbols(market, str) {
  return [...new Set(String(str || '').split(',').map((s) => s.trim().toUpperCase()).filter((s) => SYMBOL_RE[market] && SYMBOL_RE[market].test(s)))].slice(0, 60);
}

// كلمة مرور بسيطة عند الاستضافة على الإنترنت (اسم المستخدم أي شيء)
const crypto = require('crypto');
function authorized(req) {
  if (!APP_PASSWORD) return true;
  const m = /^Basic (.+)$/.exec(req.headers.authorization || '');
  if (!m) return false;
  const pass = Buffer.from(m[1], 'base64').toString('utf8').split(':').slice(1).join(':');
  const a = crypto.createHash('sha256').update(pass).digest();
  const b = crypto.createHash('sha256').update(APP_PASSWORD).digest();
  return crypto.timingSafeEqual(a, b);
}

const server = http.createServer(async (req, res) => {
  if (req.url === '/healthz') { res.writeHead(200); return res.end('ok'); }
  if (!authorized(req)) {
    res.writeHead(401, { 'WWW-Authenticate': 'Basic realm="My Portfolio", charset="UTF-8"', 'Content-Type': 'text/plain; charset=utf-8' });
    return res.end('كلمة المرور مطلوبة / Password required');
  }
  const url = new URL(req.url, 'http://localhost');
  const p = url.pathname;
  try {
    if (p === '/api/config') {
      // نرسل فقط "هل المفتاح موجود؟" وليس المفتاح نفسه
      return json(res, 200, { demo: DEMO, finnhub: !!FINNHUB_KEY, argaam: !!ARGAAM_KEY });
    }
    if (p === '/api/quotes') {
      const market = url.searchParams.get('market');
      if (!SYMBOL_RE[market]) return json(res, 400, { error: 'سوق غير معروف' });
      const syms = parseSymbols(market, url.searchParams.get('symbols'));
      const results = await Promise.all(syms.map(async (s) => {
        try { return { symbol: s, ok: true, data: await getQuote(market, s) }; }
        catch (e) { return { symbol: s, ok: false, error: e.status === 404 ? 'الرمز غير موجود' : 'تعذّر جلب السعر' }; }
      }));
      return json(res, 200, { fetchedAt: Date.now(), results });
    }
    if (p === '/api/fx') return json(res, 200, await getFx());
    if (p === '/api/screener') return json(res, 200, screener.get(url.searchParams.get('market')));
    if (p === '/api/screener/refresh' && req.method === 'POST') {
      const ok = screener.refresh(url.searchParams.get('market'), url.searchParams.get('force') === '1');
      return json(res, ok ? 202 : 400, { started: ok });
    }
    if (p === '/api/check') {
      if (!checkCache || Date.now() - checkCache.t > 10 * 60000 || url.searchParams.get('force') === '1') checkCache = { t: Date.now(), v: await screener.check() };
      return json(res, 200, checkCache.v);
    }
    if (p === '/api/stream') {
      const symbols = parseSymbols('us', url.searchParams.get('symbols')).slice(0, MAX_WS_SYMBOLS);
      res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive' });
      const client = { res, symbols };
      streamClients.add(client);
      sendEvent(res, 'status', { upstream: wsConnected || DEMO, demo: DEMO, enabled: DEMO || !!FINNHUB_KEY });
      connectWS();
      syncSubscriptions();
      req.on('close', () => {
        streamClients.delete(client);
        syncSubscriptions();
        if (!streamClients.size && ws) ws.close();
      });
      return;
    }
    // ملفات الواجهة
    const file = path.normalize(path.join(PUBLIC_DIR, p === '/' ? 'index.html' : p));
    if (!file.startsWith(PUBLIC_DIR + path.sep)) { res.writeHead(403); return res.end(); }
    fs.readFile(file, (err, buf) => {
      if (err) { res.writeHead(404); return res.end('Not found'); }
      res.writeHead(200, { 'Content-Type': MIME[path.extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(buf);
    });
  } catch (e) {
    json(res, 500, { error: 'خطأ في الخادم' });
  }
});

// يعمل على جهازك فقط (127.0.0.1 و ::1) ولا يمكن لأحد على الشبكة الوصول إليه
server.on('error', (e) => {
  console.log('');
  if (e.code === 'EADDRINUSE') {
    console.log(`  ✗ المنفذ ${PORT} مستخدم: التطبيق يعمل غالباً في نافذة أخرى. أغلقها أو افتح http://127.0.0.1:${PORT}`);
    console.log(`  ✗ Port ${PORT} is already in use: the app is probably already running in another window.`);
  } else {
    console.log('  ✗ تعذّر تشغيل التطبيق / Could not start the app:', e.code || e.message);
  }
  setTimeout(() => process.exit(1), 100);
});
server.listen(PORT, HOST, () => {
  // بعض أجهزة ويندوز تفتح localhost عبر IPv6، لذلك نستمع عليه أيضاً إن توفر
  if (HOST === '127.0.0.1') http.createServer((req, res) => server.emit('request', req, res)).on('error', () => {}).listen(PORT, '::1');
  if (!IS_LOCAL) { console.log(`  ✓ App is running on port ${PORT} (password protected)`); return; }
  console.log('');
  console.log('  ✓ التطبيق يعمل الآن. افتح هذا الرابط في المتصفح:');
  console.log(`    http://127.0.0.1:${PORT}`);
  console.log('');
  console.log(`  مفتاح Finnhub: ${FINNHUB_KEY ? 'موجود ✓' : 'غير موجود (الأسعار الأمريكية ستكون متأخرة)'}`);
  if (DEMO) console.log('  ⚠ الوضع التجريبي مفعّل: الأسعار وهمية للتجربة فقط');
  console.log('  للإيقاف: اضغط Ctrl + C');
  console.log('');
});
