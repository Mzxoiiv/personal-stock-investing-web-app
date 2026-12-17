'use strict';
/*
 * بيانات فرز الشركات (السوق الأمريكي) من Finnhub.
 * - يجلب "البيانات المالية الأساسية" و"ملف الشركة" لكل شركة في القائمة.
 * - يحترم حد الخطة المجانية: طلب واحد كل 1.5 ثانية (40 في الدقيقة).
 * - يحفظ النتائج في مجلد data/ على جهازك حتى لا يعيد الجلب في كل مرة.
 * الترتيب والحسابات تتم في الواجهة حتى تستطيع تغيير الشروط وترى الأثر فوراً.
 */
const fs = require('fs');
const path = require('path');

// قائمة الشركات التي يتم فرزها: شركات أمريكية كبيرة من قطاعات مختلفة
const UNIVERSE_US = [
  'AAPL', 'MSFT', 'NVDA', 'AMZN', 'GOOGL', 'META', 'AVGO', 'TSLA', 'ORCL', 'ADBE',
  'CRM', 'AMD', 'INTC', 'CSCO', 'QCOM', 'TXN', 'AMAT', 'MU', 'KLAC', 'LRCX',
  'ANET', 'INTU', 'NOW', 'PANW', 'CRWD', 'FTNT', 'CDNS', 'SNPS', 'SNOW', 'SHOP',
  'NFLX', 'DIS', 'CMCSA', 'T', 'VZ', 'TMUS', 'UBER', 'ABNB', 'BKNG', 'MELI',
  'COST', 'WMT', 'HD', 'LOW', 'TGT', 'MCD', 'SBUX', 'NKE', 'PG', 'KO',
  'PEP', 'JPM', 'BAC', 'WFC', 'C', 'GS', 'MS', 'SCHW', 'BLK', 'AXP',
  'V', 'MA', 'PYPL', 'SPGI', 'CB', 'PGR', 'MMC', 'LLY', 'UNH', 'JNJ',
  'ABBV', 'MRK', 'PFE', 'AMGN', 'GILD', 'VRTX', 'REGN', 'BMY', 'TMO', 'DHR',
  'ABT', 'ISRG', 'CVS', 'CI', 'HCA', 'XOM', 'CVX', 'NEE', 'DUK', 'SO',
  'LIN', 'APD', 'SHW', 'NEM', 'FCX', 'CAT', 'DE', 'HON', 'GE', 'LMT',
  'RTX', 'BA', 'UPS', 'UNP', 'PLD', 'AMT', 'EQIX', 'O',
];

// اسم كل مقياس وأسماء الحقول المقابلة في Finnhub (نأخذ أول حقل متوفر)
const FIELDS = {
  rev3y: ['revenueGrowth3Y'],
  revTTM: ['revenueGrowthTTMYoy'],
  revQ: ['revenueGrowthQuarterlyYoy'],
  eps3y: ['epsGrowth3Y'],
  epsTTM: ['epsGrowthTTMYoy'],
  netMargin: ['netProfitMarginTTM', 'netProfitMarginAnnual'],
  de: ['totalDebt/totalEquityQuarterly', 'totalDebt/totalEquityAnnual'],
  pe: ['peTTM', 'peExclExtraTTM', 'peBasicExclExtraTTM', 'peNormalizedAnnual'],
  beta: ['beta'],
  mcap: ['marketCapitalization'],
};

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readJSON = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJSON = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, JSON.stringify(v)); };

function pickMetrics(metric) {
  const out = {};
  for (const [k, names] of Object.entries(FIELDS)) {
    for (const n of names) {
      const v = metric && metric[n];
      if (typeof v === 'number' && isFinite(v)) { out[k] = { v, field: n }; break; }
    }
  }
  return out;
}

function hash(s) { let h = 2166136261; for (const c of s) { h ^= c.charCodeAt(0); h = Math.imul(h, 16777619); } return Math.abs(h); }
const DEMO_SECTORS = ['Technology', 'Semiconductors', 'Banking', 'Pharmaceuticals', 'Retail', 'Energy', 'Utilities', 'Media'];
function demoRow(sym) {
  const h = hash(sym);
  const r = (i, lo, hi) => +(lo + ((h >> i) % 1000) / 1000 * (hi - lo)).toFixed(2);
  const metrics = {
    rev3y: r(1, -5, 40), revTTM: r(2, -10, 50), revQ: r(3, -10, 60), eps3y: r(4, -20, 60),
    epsTTM: r(5, -30, 80), netMargin: r(6, -8, 45), de: r(7, 0, 3), pe: r(8, 8, 70), beta: r(9, 0.5, 1.9), mcap: r(10, 20000, 3000000),
  };
  const m = {};
  for (const [k, v] of Object.entries(metrics)) m[k] = { v, field: FIELDS[k][0] };
  return { symbol: sym, name: 'شركة تجريبية ' + sym, sector: DEMO_SECTORS[h % DEMO_SECTORS.length], metrics: m, fetchedAt: Date.now() };
}

module.exports = function createScreener({ fetchJSON, getKey, demo, dataDir }) {
  const dataFile = path.join(dataDir, 'screener-us.json');
  const profFile = path.join(dataDir, 'profiles-us.json');
  const METRIC_TTL = 20 * 3600 * 1000; // البيانات المالية تتغير ربع سنوياً، يكفي التحديث يومياً
  const PROFILE_TTL = 7 * 24 * 3600 * 1000;
  const GAP = 1500; // 40 طلباً في الدقيقة، أقل من حد الخطة المجانية

  let data = readJSON(dataFile, { updatedAt: 0, rows: {} });
  let profiles = readJSON(profFile, {});
  const job = { running: false, done: 0, total: 0, error: null, startedAt: 0 };
  let last = 0;

  async function finnhub(pathQuery) {
    const wait = Math.max(0, last + GAP - Date.now());
    last = Date.now() + wait;
    if (wait) await sleep(wait);
    const url = 'https://finnhub.io/api/v1' + pathQuery;
    try {
      return await fetchJSON(url, { 'X-Finnhub-Token': getKey() });
    } catch (e) {
      if (e.status === 429) { // تجاوزنا الحد: ننتظر دقيقة ثم نعيد المحاولة مرة واحدة
        await sleep(61000);
        last = Date.now();
        return fetchJSON(url, { 'X-Finnhub-Token': getKey() });
      }
      throw e;
    }
  }

  async function run(force) {
    job.running = true; job.error = null; job.done = 0; job.startedAt = Date.now();
    job.total = UNIVERSE_US.length;
    try {
      for (const sym of UNIVERSE_US) {
        const now = Date.now();
        const old = data.rows[sym];
        if (!force && old && !old.error && now - old.fetchedAt < METRIC_TTL) { job.done++; continue; }
        try {
          const p = profiles[sym];
          if (!p || now - p.t > PROFILE_TTL) {
            try {
              const pr = await finnhub('/stock/profile2?symbol=' + encodeURIComponent(sym));
              profiles[sym] = { name: pr.name || sym, sector: pr.finnhubIndustry || '', t: now };
            } catch (e) {
              if (e.status === 401) throw e;
              profiles[sym] = { name: sym, sector: '', t: now - PROFILE_TTL + 3600000 };
            }
          }
          const m = await finnhub('/stock/metric?metric=all&symbol=' + encodeURIComponent(sym));
          data.rows[sym] = { symbol: sym, name: profiles[sym].name, sector: profiles[sym].sector, metrics: pickMetrics(m && m.metric), fetchedAt: Date.now() };
        } catch (e) {
          if (e.status === 401) { job.error = 'مفتاح Finnhub غير صحيح. راجع ملف .env'; break; }
          if (e.status === 403) { job.error = 'هذه البيانات غير متاحة في خطتك على Finnhub'; break; }
          data.rows[sym] = { symbol: sym, name: (profiles[sym] && profiles[sym].name) || sym, sector: (profiles[sym] && profiles[sym].sector) || '', metrics: {}, fetchedAt: Date.now(), error: 'تعذّر الجلب' };
        }
        job.done++;
        if (job.done % 10 === 0) { writeJSON(dataFile, data); writeJSON(profFile, profiles); }
      }
      data.updatedAt = Date.now();
      writeJSON(dataFile, data);
      writeJSON(profFile, profiles);
    } catch (e) {
      job.error = job.error || 'تعذّر جلب البيانات';
    } finally {
      job.running = false;
    }
  }

  return {
    get(market) {
      if (market !== 'us') {
        return { market, available: false, reason: 'argaam' };
      }
      if (demo) {
        return { market, available: true, demo: true, updatedAt: Date.now(), rows: UNIVERSE_US.map(demoRow), job, universeSize: UNIVERSE_US.length };
      }
      if (!getKey()) return { market, available: false, reason: 'nokey' };
      return { market, available: true, updatedAt: data.updatedAt, rows: Object.values(data.rows), job, universeSize: UNIVERSE_US.length };
    },
    refresh(market, force) {
      if (market !== 'us' || demo || !getKey()) return false;
      if (!job.running) run(force).catch(() => {});
      return true;
    },
    // فحص ما يتيحه مفتاحك: كل خدمة نحتاجها في الخطوات القادمة
    async check() {
      if (demo) return { demo: true, results: [] };
      if (!getKey()) return { nokey: true, results: [] };
      const today = new Date().toISOString().slice(0, 10);
      const weekAgo = new Date(Date.now() - 7 * 86400000).toISOString().slice(0, 10);
      const tests = [
        { id: 'quote', name: 'الأسعار (Quote)', step: 'الخطوة 1', path: '/quote?symbol=AAPL' },
        { id: 'metric', name: 'البيانات المالية الأساسية (Basic Financials)', step: 'الفرز', path: '/stock/metric?metric=all&symbol=AAPL' },
        { id: 'profile', name: 'ملف الشركة والقطاع (Company Profile 2)', step: 'الفرز', path: '/stock/profile2?symbol=AAPL' },
        { id: 'news', name: 'أخبار الشركات (Company News)', step: 'الأخبار', path: `/company-news?symbol=AAPL&from=${weekAgo}&to=${today}` },
        { id: 'reco', name: 'توصيات المحللين (Recommendation Trends)', step: 'آراء المحللين', path: '/stock/recommendation?symbol=AAPL' },
        { id: 'target', name: 'السعر المستهدف (Price Target)', step: 'آراء المحللين', path: '/stock/price-target?symbol=AAPL' },
      ];
      const results = [];
      for (const t of tests) {
        try {
          const j = await finnhub(t.path);
          const empty = j == null || (Array.isArray(j) && !j.length) || (typeof j === 'object' && !Array.isArray(j) && !Object.keys(j).length);
          const r = { id: t.id, name: t.name, step: t.step, status: empty ? 'empty' : 'ok' };
          if (t.id === 'metric') {
            const got = pickMetrics(j && j.metric);
            r.fields = Object.keys(FIELDS).map((k) => ({ key: k, field: got[k] ? got[k].field : FIELDS[k][0], found: !!got[k], sample: got[k] ? got[k].v : null }));
          }
          results.push(r);
        } catch (e) {
          results.push({ id: t.id, name: t.name, step: t.step, status: e.status === 403 ? 'premium' : e.status === 401 ? 'badkey' : 'error' });
        }
      }
      return { checkedAt: Date.now(), results };
    },
  };
};
