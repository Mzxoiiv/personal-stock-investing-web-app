'use strict';
/* واجهة التطبيق: تعمل كلها في المتصفح، ولا ترى أي مفتاح API. */

// ================= أدوات =================
const $ = (s) => document.querySelector(s);
const LOCALE = 'ar-SA-u-ca-gregory-nu-latn'; // تقويم ميلادي وأرقام لاتينية
const RIYADH = 'Asia/Riyadh';
const esc = (s) => String(s == null ? '' : s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const nf = (d) => new Intl.NumberFormat(LOCALE, { minimumFractionDigits: d, maximumFractionDigits: d });
const fmt2 = nf(2);
const fmt0 = nf(0);
const money = (v, d = 2) => (v == null || !isFinite(v) ? '—' : nf(d).format(v));
const signed = (v, d = 2) => (v == null || !isFinite(v) ? '—' : (v > 0 ? '+' : v < 0 ? '−' : '') + nf(d).format(Math.abs(v)));
const pct = (v) => (v == null || !isFinite(v) ? '—' : signed(v * 100) + '%');
const num = (html) => `<span class="num">${html}</span>`;
const cls = (v) => (v > 0 ? 'up' : v < 0 ? 'down' : '');
function compact(v) {
  if (v == null || !isFinite(v)) return '—';
  return new Intl.NumberFormat(LOCALE, { notation: 'compact', maximumFractionDigits: 1 }).format(v);
}
const timeFmt = new Intl.DateTimeFormat(LOCALE, { timeZone: RIYADH, hour: 'numeric', minute: '2-digit' });
const timeSecFmt = new Intl.DateTimeFormat(LOCALE, { timeZone: RIYADH, hour: 'numeric', minute: '2-digit', second: '2-digit' });
const dayTimeFmt = new Intl.DateTimeFormat(LOCALE, { timeZone: RIYADH, weekday: 'long', hour: 'numeric', minute: '2-digit' });
const dateFmt = new Intl.DateTimeFormat(LOCALE, { timeZone: RIYADH, year: 'numeric', month: 'short', day: 'numeric' });
function ago(ms) {
  const s = Math.max(0, Math.round((Date.now() - ms) / 1000));
  if (s < 60) return `منذ ${s} ث`;
  const m = Math.round(s / 60);
  if (m < 60) return `منذ ${m} د`;
  return `منذ ${Math.round(m / 60)} س`;
}

// أسماء عربية لأشهر الأسهم السعودية (للعرض فقط)
const SA_NAMES = {
  '2222': 'أرامكو السعودية', '1120': 'مصرف الراجحي', '2010': 'سابك', '7010': 'الاتصالات السعودية (STC)',
  '1180': 'البنك الأهلي السعودي', '2082': 'أكوا باور', '1211': 'معادن', '2280': 'المراعي',
  '1150': 'مصرف الإنماء', '4190': 'جرير',
};

// ================= ساعات التداول =================
function tzParts(tz, date) {
  const p = {};
  for (const x of new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', second: 'numeric', weekday: 'short' }).formatToParts(date)) p[x.type] = x.value;
  return { y: +p.year, m: +p.month, d: +p.day, h: +p.hour, mi: +p.minute, s: +p.second, wd: p.weekday };
}
function tzOffset(tz, t) {
  const p = tzParts(tz, new Date(t));
  return Date.UTC(p.y, p.m - 1, p.d, p.h, p.mi, p.s) - Math.floor(t / 1000) * 1000;
}
function zonedToUtc(y, m, d, h, mi, tz) {
  const guess = Date.UTC(y, m - 1, d, h, mi);
  const t = guess - tzOffset(tz, guess);
  return guess - tzOffset(tz, t);
}
const MARKETS = {
  sa: { tz: 'Asia/Riyadh', days: ['Sun', 'Mon', 'Tue', 'Wed', 'Thu'], open: [10, 0], close: [15, 0], name: 'تداول' },
  us: { tz: 'America/New_York', days: ['Mon', 'Tue', 'Wed', 'Thu', 'Fri'], open: [9, 30], close: [16, 0], name: 'الأسواق الأمريكية' },
};
// لا يشمل الإجازات الرسمية
function marketState(key, now = Date.now()) {
  const M = MARKETS[key];
  for (let i = 0; i < 9; i++) {
    const p = tzParts(M.tz, new Date(now + i * 86400000));
    if (!M.days.includes(p.wd)) continue;
    const openT = zonedToUtc(p.y, p.m, p.d, M.open[0], M.open[1], M.tz);
    const closeT = zonedToUtc(p.y, p.m, p.d, M.close[0], M.close[1], M.tz);
    if (now >= closeT) continue;
    return now >= openT ? { open: true, at: closeT } : { open: false, at: openT };
  }
  return { open: false, at: null };
}

// ================= الحالة والتخزين =================
const load = (k, d) => { try { const v = JSON.parse(localStorage.getItem(k)); return v == null ? d : v; } catch { return d; } };
const save = (k, v) => localStorage.setItem(k, JSON.stringify(v));

const S = {
  tab: load('tab', 'sa'),
  portfolio: load('portfolio', []), // {id, market, symbol, qty, avg, date, divs}
  watch: load('watch', { sa: ['2222', '1120', '2010'], us: ['AAPL', 'MSFT', 'NVDA'] }),
  quotes: {}, // 'sa:2222' -> data + {fetchedAt, liveAt, error}
  fetchedAt: { sa: 0, us: 0 },
  fx: { rate: 3.75, source: 'سعر الربط الرسمي', time: 0 },
  config: { demo: false, finnhub: false },
  stream: { open: false, upstream: false, es: null, symbols: '' },
};
const LIVE_WINDOW = 90 * 1000; // نعتبر السعر "مباشراً" فقط إذا وصلت صفقة خلال آخر 90 ثانية
const REFRESH = { us: 60 * 1000, sa: 2 * 60 * 1000 };

const symbolsFor = (m) => [...new Set([...S.portfolio.filter((h) => h.market === m).map((h) => h.symbol), ...(S.watch[m] || [])])];
const currency = (m) => (m === 'sa' ? 'ر.س' : '$');
const displayName = (m, sym, q) => (m === 'sa' && SA_NAMES[sym]) || (q && q.name) || '';

// ================= جلب البيانات =================
async function getJSON(url) {
  const r = await fetch(url, { cache: 'no-store' });
  if (!r.ok) throw new Error('HTTP ' + r.status);
  return r.json();
}
async function loadConfig() {
  try { S.config = await getJSON('/api/config'); } catch { /* الخادم لا يعمل */ }
  $('#demoBanner').hidden = !S.config.demo;
  $('#keyBanner').hidden = S.config.demo || S.config.finnhub;
}
async function loadFx() {
  try { S.fx = await getJSON('/api/fx'); } catch { /* نُبقي 3.75 */ }
  renderSummary();
}
async function loadQuotes(market) {
  const syms = symbolsFor(market);
  if (!syms.length) { S.fetchedAt[market] = Date.now(); return []; }
  let res;
  try { res = await getJSON(`/api/quotes?market=${market}&symbols=${encodeURIComponent(syms.join(','))}`); }
  catch { syms.forEach((s) => { const k = market + ':' + s; S.quotes[k] = { ...(S.quotes[k] || {}), error: 'الخادم لا يستجيب' }; }); render(); return []; }
  for (const r of res.results) {
    const k = market + ':' + r.symbol;
    const old = S.quotes[k] || {};
    if (!r.ok) { S.quotes[k] = { ...old, error: r.error }; continue; }
    const q = { ...r.data, fetchedAt: res.fetchedAt, liveAt: old.liveAt, error: null };
    // إذا كان لدينا سعر مباشر أحدث من البث، لا نستبدله بسعر الاستعلام الدوري
    if (old.liveAt && Date.now() - old.liveAt < LIVE_WINDOW && old.liveAt > (q.priceTime || 0)) {
      q.price = old.price;
      q.priceTime = old.priceTime;
    }
    S.quotes[k] = q;
  }
  S.fetchedAt[market] = res.fetchedAt;
  render();
  return res.results;
}

// ================= البث المباشر (السوق الأمريكي) =================
function connectStream() {
  if (!(S.config.finnhub || S.config.demo)) return;
  const syms = symbolsFor('us').slice(0, 50).join(',');
  if (S.stream.es && S.stream.symbols === syms) return;
  if (S.stream.es) S.stream.es.close();
  S.stream.symbols = syms;
  if (!syms) { S.stream.es = null; return; }
  const es = new EventSource('/api/stream?symbols=' + encodeURIComponent(syms));
  S.stream.es = es;
  es.onopen = () => { S.stream.open = true; };
  es.onerror = () => { S.stream.open = false; S.stream.upstream = false; };
  es.addEventListener('status', (e) => { const d = JSON.parse(e.data); S.stream.open = true; S.stream.upstream = !!d.upstream; tick(); });
  es.addEventListener('trades', (e) => {
    for (const t of JSON.parse(e.data)) {
      const k = 'us:' + t.s;
      const q = S.quotes[k];
      if (!q || q.price == null) continue;
      const dir = t.p > q.price ? 1 : t.p < q.price ? -1 : 0;
      q.price = t.p;
      q.priceTime = t.t;
      q.liveAt = Date.now();
      if (q.high == null || t.p > q.high) q.high = t.p;
      if (q.low == null || t.p < q.low) q.low = t.p;
      updateCard(k, dir);
    }
    scheduleTotals();
  });
}

// ================= العلامة: مباشر / متأخر =================
function labelFor(market, q) {
  if (S.config.demo) return { cls: 'tag-demo', text: 'تجريبي DEMO', note: 'أسعار وهمية' };
  if (!q || q.error) return { cls: 'tag-error', text: 'غير متاح', note: '' };
  if (market === 'us' && S.stream.open && S.stream.upstream && q.liveAt && Date.now() - q.liveAt < LIVE_WINDOW) {
    return { cls: 'tag-live', text: 'مباشر LIVE', note: 'بث لحظي من Finnhub' };
  }
  if (market === 'us') {
    return { cls: 'tag-delayed', text: 'متأخر DELAYED', note: S.config.finnhub ? 'يُحدَّث كل 60 ثانية' : 'بدون مفتاح Finnhub' };
  }
  return { cls: 'tag-delayed', text: 'متأخر DELAYED', note: 'يُحدَّث كل دقيقتين' };
}

// ================= الرسم البياني الصغير =================
function sparkGeom(series, prev) {
  const vals = series.map((p) => p[1]);
  if (prev != null) vals.push(prev);
  const min = Math.min(...vals), max = Math.max(...vals);
  const t0 = series[0][0], t1 = series[series.length - 1][0];
  const x = (t) => (t1 === t0 ? 50 : ((t - t0) / (t1 - t0)) * 100);
  const y = (v) => (max === min ? 50 : 6 + (1 - (v - min) / (max - min)) * 88);
  return { x, y };
}
function sparkline(key, q) {
  const s = q && q.series;
  if (!s || s.length < 2) return '<div class="spark-empty">لا توجد بيانات تداول اليوم بعد</div>';
  const { x, y } = sparkGeom(s, q.prevClose);
  const pts = s.map((p) => `${x(p[0]).toFixed(2)},${y(p[1]).toFixed(2)}`).join(' ');
  const last = s[s.length - 1][1];
  const color = q.prevClose != null && last < q.prevClose ? 'var(--down)' : 'var(--up)';
  const base = q.prevClose != null ? `<line class="base" x1="0" x2="100" y1="${y(q.prevClose)}" y2="${y(q.prevClose)}"/>` : '';
  return `<div class="spark-wrap" data-key="${esc(key)}" role="img" aria-label="رسم سعر اليوم، الخط المتقطع = إغلاق الأمس">
    <svg class="spark" viewBox="0 0 100 100" preserveAspectRatio="none">${base}<polyline class="line" stroke="${color}" points="${pts}"/></svg>
    <div class="spark-cursor"></div><div class="spark-dot" style="background:${color}"></div></div>`;
}
function onSparkMove(e) {
  const wrap = e.target.closest('.spark-wrap');
  const tip = $('#sparkTip');
  document.querySelectorAll('.spark-wrap').forEach((w) => { if (w !== wrap) { w.querySelector('.spark-cursor').style.display = 'none'; w.querySelector('.spark-dot').style.display = 'none'; } });
  if (!wrap) { tip.hidden = true; return; }
  const q = S.quotes[wrap.dataset.key];
  if (!q || !q.series || q.series.length < 2) return;
  const rect = wrap.getBoundingClientRect();
  const fx = Math.min(1, Math.max(0, (e.clientX - rect.left) / rect.width));
  const s = q.series;
  const tAt = s[0][0] + fx * (s[s.length - 1][0] - s[0][0]);
  let best = s[0];
  for (const p of s) if (Math.abs(p[0] - tAt) < Math.abs(best[0] - tAt)) best = p;
  const { x, y } = sparkGeom(s, q.prevClose);
  const cur = wrap.querySelector('.spark-cursor'), dot = wrap.querySelector('.spark-dot');
  cur.style.display = dot.style.display = 'block';
  cur.style.left = x(best[0]) + '%';
  dot.style.left = x(best[0]) + '%';
  dot.style.top = y(best[1]) + '%';
  tip.hidden = false;
  tip.innerHTML = `${esc(timeFmt.format(best[0]))} · ${num(fmt2.format(best[1]))}`;
  tip.style.left = Math.min(window.innerWidth - tip.offsetWidth - 8, Math.max(8, e.clientX - tip.offsetWidth / 2)) + 'px';
  tip.style.top = rect.bottom + 6 + 'px';
}
function onSparkLeave() {
  $('#sparkTip').hidden = true;
  document.querySelectorAll('.spark-cursor,.spark-dot').forEach((el) => (el.style.display = 'none'));
}

// ================= بطاقات الأسعار =================
function cardHTML(market, sym) {
  const key = market + ':' + sym;
  const q = S.quotes[key];
  const inWatch = (S.watch[market] || []).includes(sym);
  const inPort = S.portfolio.some((h) => h.market === market && h.symbol === sym);
  const remove = inWatch ? `<button class="btn btn-ghost btn-sm btn-danger" data-unwatch="${esc(sym)}" type="button" aria-label="إزالة ${esc(sym)} من المتابعة">إزالة</button>` : '';
  if (!q) {
    return `<article class="card" data-key="${esc(key)}"><div class="card-top"><div><div class="sym">${esc(sym)}</div><div class="name">${esc(displayName(market, sym))}</div></div></div><div class="spark-empty">جارٍ التحميل…</div></article>`;
  }
  if (q.error && q.price == null) {
    return `<article class="card" data-key="${esc(key)}"><div class="card-top"><div><div class="sym">${esc(sym)}</div><div class="name">${esc(displayName(market, sym, q))}</div></div><span class="tag tag-error">غير متاح</span></div><p class="muted small">${esc(q.error)}</p><div class="card-actions">${remove}</div></article>`;
  }
  return `<article class="card" data-key="${esc(key)}">
    <div class="card-top">
      <div><div class="sym">${esc(sym)} ${inPort ? '<span class="chip">في محفظتي</span>' : ''}</div><div class="name" title="${esc(q.name)}">${esc(displayName(market, sym, q))}</div></div>
      <span class="tag" data-f="tag"></span>
    </div>
    <div class="price-row"><span class="price num" data-f="price"></span><span class="chg" data-f="chg"></span></div>
    ${sparkline(key, q)}
    <div class="meta">
      <div><span>أعلى اليوم</span><span class="num" data-f="high"></span></div>
      <div><span>أدنى اليوم</span><span class="num" data-f="low"></span></div>
      <div><span>حجم التداول</span><span class="num">${esc(compact(q.volume))}</span></div>
    </div>
    <div class="updated"><span data-f="ptime"></span><span data-f="ftime"></span></div>
    <div class="updated"><span>المصدر: ${esc(q.sources && q.sources.price)}</span><span data-f="note"></span></div>
    <div class="card-actions">${remove}</div>
  </article>`;
}
function updateCard(key, dir) {
  const card = document.querySelector(`.card[data-key="${CSS.escape(key)}"]`);
  const q = S.quotes[key];
  if (!card || !q || q.price == null) return;
  const market = key.split(':')[0];
  const f = (n) => card.querySelector(`[data-f="${n}"]`);
  const chg = q.prevClose ? q.price - q.prevClose : null;
  const chgPct = q.prevClose ? chg / q.prevClose : null;
  const lab = labelFor(market, q);
  f('tag').className = 'tag ' + lab.cls;
  f('tag').textContent = lab.text;
  f('price').textContent = (market === 'us' ? '$' : '') + fmt2.format(q.price);
  f('chg').className = 'chg ' + cls(chg);
  f('chg').innerHTML = `${num(signed(chg))} (${num(pct(chgPct))})`;
  f('high').textContent = money(q.high);
  f('low').textContent = money(q.low);
  f('ptime').textContent = q.priceTime ? 'وقت السعر: ' + timeSecFmt.format(q.priceTime) : '';
  f('ftime').textContent = 'آخر تحديث: ' + timeFmt.format(q.liveAt && q.liveAt > q.fetchedAt ? q.liveAt : q.fetchedAt) + ` (${ago(q.liveAt && q.liveAt > q.fetchedAt ? q.liveAt : q.fetchedAt)})`;
  f('note').textContent = lab.note;
  if (dir) {
    const p = f('price');
    p.classList.remove('flash-up', 'flash-down');
    void p.offsetWidth;
    p.classList.add(dir > 0 ? 'flash-up' : 'flash-down');
    setTimeout(() => p.classList.remove('flash-up', 'flash-down'), 600);
  }
}
function renderCards() {
  const m = S.tab;
  const syms = symbolsFor(m);
  $('#cards').innerHTML = syms.length ? syms.map((s) => cardHTML(m, s)).join('') : '<p class="muted">أضف سهماً للمتابعة أو للمحفظة ليظهر سعره هنا.</p>';
  syms.forEach((s) => updateCard(m + ':' + s));
}

// ================= المحفظة =================
function holdingCalc(h) {
  const q = S.quotes[h.market + ':' + h.symbol];
  const price = q && q.price != null ? q.price : null;
  const rate = h.market === 'us' ? S.fx.rate : 1;
  const cost = h.qty * h.avg;
  const value = price != null ? h.qty * price : null;
  const pl = value != null ? value - cost : null;
  return { price, cost, value, pl, plPct: pl != null && cost ? pl / cost : null, divs: h.divs || 0, rate, valueSAR: value != null ? value * rate : null, costSAR: cost * rate };
}
function totals() {
  const t = { value: 0, cost: 0, divs: 0, missing: 0, perMarket: { sa: { value: 0, cost: 0, divs: 0 }, us: { value: 0, cost: 0, divs: 0 } } };
  for (const h of S.portfolio) {
    const c = holdingCalc(h);
    t.divs += c.divs * c.rate;
    t.perMarket[h.market].divs += c.divs;
    if (c.value == null) { t.missing++; continue; }
    t.value += c.valueSAR;
    t.cost += c.costSAR;
    t.perMarket[h.market].value += c.value;
    t.perMarket[h.market].cost += c.cost;
  }
  return t;
}
function renderSummary() {
  const t = totals();
  const pl = t.value - t.cost;
  const has = S.portfolio.length > 0;
  $('#summary').innerHTML = `
    <div class="stat"><div class="label">إجمالي قيمة المحفظة</div><div class="value">${num(has ? money(t.value) : '—')} <small>ر.س</small></div><div class="sub">${t.missing ? `${t.missing} سهم بدون سعر حالياً` : 'السوقان معاً، بالريال'}</div></div>
    <div class="stat"><div class="label">الربح / الخسارة</div><div class="value ${cls(pl)}">${num(has ? signed(pl) : '—')} <small>ر.س</small></div><div class="sub ${cls(pl)}">${num(has && t.cost ? pct(pl / t.cost) : '—')}</div></div>
    <div class="stat"><div class="label">توزيعات الأرباح المستلمة</div><div class="value">${num(money(t.divs))} <small>ر.س</small></div><div class="sub">العائد مع التوزيعات: ${num(has && t.cost ? pct((pl + t.divs) / t.cost) : '—')}</div></div>
    <div class="stat"><div class="label">سعر الدولار</div><div class="value">${num(fmt2.format(S.fx.rate))} <small>ر.س</small></div><div class="sub">المصدر: ${esc(S.fx.source)}</div></div>`;
}
function renderHoldings() {
  const m = S.tab;
  const rows = S.portfolio.filter((h) => h.market === m);
  const t = totals();
  const cur = currency(m);
  if (!rows.length) {
    $('#holdings').innerHTML = `<tbody><tr><td class="empty" colspan="11">لا توجد أسهم في محفظتك في هذا السوق بعد. أضف أول سهم من النموذج أعلاه.</td></tr></tbody>`;
    return;
  }
  const body = rows.map((h) => {
    const c = holdingCalc(h);
    const w = c.valueSAR != null && t.value ? c.valueSAR / t.value : null;
    return `<tr>
      <td data-label="السهم"><strong>${esc(h.symbol)}</strong> <span class="muted small">${esc(displayName(m, h.symbol, S.quotes[m + ':' + h.symbol]))}</span></td>
      <td data-label="الكمية">${num(fmt0.format(h.qty))}</td>
      <td data-label="متوسط الشراء">${num(money(h.avg))}</td>
      <td data-label="السعر الحالي">${num(money(c.price))}</td>
      <td data-label="القيمة الحالية">${num(money(c.value))}</td>
      <td data-label="الربح/الخسارة" class="${cls(c.pl)}">${num(signed(c.pl))}</td>
      <td data-label="النسبة" class="${cls(c.pl)}">${num(pct(c.plPct))}</td>
      <td data-label="الوزن من المحفظة"><div class="weight"><div class="weight-bar"><i style="width:${w ? (w * 100).toFixed(1) : 0}%"></i></div>${num(w != null ? fmt2.format(w * 100) + '%' : '—')}</div></td>
      <td data-label="التوزيعات">${num(money(c.divs))}</td>
      <td data-label="تاريخ الشراء">${h.date ? esc(dateFmt.format(new Date(h.date + 'T12:00:00'))) : '—'}</td>
      <td data-label="">
        <button class="btn btn-ghost btn-sm" type="button" data-edit="${esc(h.id)}">تعديل</button>
        <button class="btn btn-ghost btn-sm btn-danger" type="button" data-del="${esc(h.id)}">حذف</button>
      </td></tr>`;
  }).join('');
  const pm = t.perMarket[m];
  const pl = pm.value - pm.cost;
  const sar = m === 'us' ? `<div class="muted small">≈ ${num(money(pm.value * S.fx.rate))} ر.س</div>` : '';
  $('#holdings').innerHTML = `
    <thead><tr><th>السهم</th><th>الكمية</th><th>متوسط الشراء (${cur})</th><th>السعر الحالي</th><th>القيمة الحالية</th><th>الربح/الخسارة</th><th>النسبة</th><th>الوزن من المحفظة</th><th>التوزيعات</th><th>تاريخ الشراء</th><th></th></tr></thead>
    <tbody>${body}</tbody>
    <tfoot><tr>
      <td data-label="">الإجمالي (${cur})</td><td data-label=""></td><td data-label="التكلفة">${num(money(pm.cost))}</td><td data-label=""></td>
      <td data-label="القيمة">${num(money(pm.value))}${sar}</td>
      <td data-label="الربح/الخسارة" class="${cls(pl)}">${num(signed(pl))}</td>
      <td data-label="النسبة" class="${cls(pl)}">${num(pm.cost ? pct(pl / pm.cost) : '—')}</td>
      <td data-label=""></td><td data-label="التوزيعات">${num(money(pm.divs))}</td><td data-label=""></td><td data-label=""></td>
    </tr></tfoot>`;
}
let totalsTimer = null;
function scheduleTotals() {
  if (totalsTimer) return;
  totalsTimer = setTimeout(() => { totalsTimer = null; renderSummary(); renderHoldings(); }, 1500);
}

// ================= الرأس: الساعة وحالة السوق =================
function renderHeader() {
  $('#clock').textContent = 'الرياض ' + timeFmt.format(Date.now());
  for (const k of ['sa', 'us']) {
    const st = marketState(k);
    const when = st.at ? (st.open ? 'يغلق ' + timeFmt.format(st.at) : 'يفتح ' + dayTimeFmt.format(st.at)) : '';
    $('#status-' + k).innerHTML = `<span class="dot ${st.open ? 'open' : ''}"></span><strong>${MARKETS[k].name}:</strong> ${st.open ? 'مفتوح' : 'مغلق'} <span class="muted">· ${esc(when)}</span>`;
    $('#status-' + k).title = 'بتوقيت الرياض، لا يشمل الإجازات الرسمية';
  }
}

// ================= العرض الكامل =================
function render() {
  document.querySelectorAll('.tab').forEach((b) => b.setAttribute('aria-selected', String(b.dataset.tab === S.tab)));
  const m = S.tab;
  $('#watchInput').placeholder = m === 'sa' ? 'رمز السهم، مثال: 2222 (أرامكو)' : 'رمز السهم، مثال: AAPL';
  $('#hSymbol').placeholder = m === 'sa' ? '2222' : 'AAPL';
  $('#priceHint').textContent = m === 'sa'
    ? 'أسعار تداول متأخرة (الأسعار اللحظية مرخّصة ومدفوعة). تُحدَّث كل دقيقتين.'
    : (S.config.finnhub || S.config.demo ? 'أسعار لحظية عبر Finnhub أثناء ساعات التداول، وتحديث كل 60 ثانية إذا انقطع البث.' : 'بدون مفتاح Finnhub: أسعار متأخرة تُحدَّث كل 60 ثانية.');
  renderCards();
  renderHoldings();
  renderSummary();
}
function tick() {
  renderHeader();
  symbolsFor(S.tab).forEach((s) => updateCard(S.tab + ':' + s));
}

// ================= النماذج والأحداث =================
function normSymbol(m, raw) {
  const s = String(raw || '').trim().toUpperCase().replace(/\.SR$/, '');
  if (m === 'sa' && !/^\d{4}$/.test(s)) return { err: 'رمز السهم السعودي يتكون من 4 أرقام، مثل 2222' };
  if (m === 'us' && !/^[A-Z][A-Z0-9.\-]{0,9}$/.test(s)) return { err: 'رمز السهم الأمريكي بالأحرف الإنجليزية، مثل AAPL' };
  return { s };
}
function setMsg(el, text, ok) { el.textContent = text; el.classList.toggle('ok', !!ok); if (text) setTimeout(() => { if (el.textContent === text) el.textContent = ''; }, 5000); }

$('.tabs').addEventListener('click', (e) => {
  const b = e.target.closest('.tab');
  if (!b) return;
  S.tab = b.dataset.tab;
  save('tab', S.tab);
  resetForm();
  render();
});

$('#watchForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const m = S.tab;
  const { s, err } = normSymbol(m, $('#watchInput').value);
  const msg = $('#watchMsg');
  if (err) return setMsg(msg, err);
  if (S.watch[m].includes(s)) return setMsg(msg, 'هذا السهم موجود في قائمة المتابعة.');
  if (m === 'us' && symbolsFor('us').length >= 50) setMsg(msg, 'تنبيه: الخطة المجانية تبث 50 سهماً فقط مباشرة؛ الباقي سيُحدَّث كل 60 ثانية.');
  S.watch[m].push(s);
  save('watch', S.watch);
  $('#watchInput').value = '';
  render();
  const results = await loadQuotes(m);
  const r = results.find((x) => x.symbol === s);
  if (r && !r.ok && r.error === 'الرمز غير موجود') {
    S.watch[m] = S.watch[m].filter((x) => x !== s);
    save('watch', S.watch);
    delete S.quotes[m + ':' + s];
    render();
    setMsg(msg, `لم نجد السهم ${s}. تأكد من الرمز.`);
  } else if (r && r.ok) setMsg(msg, `تمت إضافة ${s}.`, true);
  connectStream();
});

$('#cards').addEventListener('click', (e) => {
  const b = e.target.closest('[data-unwatch]');
  if (!b) return;
  S.watch[S.tab] = S.watch[S.tab].filter((x) => x !== b.dataset.unwatch);
  save('watch', S.watch);
  render();
  connectStream();
});
$('#cards').addEventListener('pointermove', onSparkMove);
$('#cards').addEventListener('pointerleave', onSparkLeave);

function resetForm() {
  $('#holdingForm').reset();
  $('#hId').value = '';
  $('#hSubmit').textContent = 'إضافة للمحفظة';
  $('#hCancel').hidden = true;
}
$('#hCancel').addEventListener('click', resetForm);

$('#holdingForm').addEventListener('submit', async (e) => {
  e.preventDefault();
  const m = S.tab;
  const msg = $('#holdingMsg');
  const { s, err } = normSymbol(m, $('#hSymbol').value);
  if (err) return setMsg(msg, err);
  const qty = parseFloat($('#hQty').value), avg = parseFloat($('#hAvg').value), divs = parseFloat($('#hDiv').value) || 0;
  if (!(qty > 0)) return setMsg(msg, 'أدخل كمية أكبر من صفر.');
  if (!(avg > 0)) return setMsg(msg, 'أدخل متوسط سعر شراء أكبر من صفر.');
  const id = $('#hId').value;
  const rec = { id: id || String(Date.now()) + Math.random().toString(36).slice(2, 6), market: m, symbol: s, qty, avg, date: $('#hDate').value || '', divs };
  if (id) S.portfolio = S.portfolio.map((h) => (h.id === id ? rec : h));
  else S.portfolio.push(rec);
  save('portfolio', S.portfolio);
  resetForm();
  setMsg(msg, id ? 'تم حفظ التعديل.' : `تمت إضافة ${s} للمحفظة.`, true);
  render();
  const results = await loadQuotes(m);
  const r = results.find((x) => x.symbol === s);
  if (r && !r.ok) setMsg(msg, `تمت الإضافة، لكن تعذّر جلب سعر ${s}: ${r.error}`);
  connectStream();
});

$('#holdings').addEventListener('click', (e) => {
  const ed = e.target.closest('[data-edit]');
  const del = e.target.closest('[data-del]');
  if (ed) {
    const h = S.portfolio.find((x) => x.id === ed.dataset.edit);
    if (!h) return;
    $('#hId').value = h.id; $('#hSymbol').value = h.symbol; $('#hQty').value = h.qty; $('#hAvg').value = h.avg; $('#hDate').value = h.date; $('#hDiv').value = h.divs || '';
    $('#hSubmit').textContent = 'حفظ التعديل';
    $('#hCancel').hidden = false;
    $('#holdingForm').scrollIntoView({ behavior: 'smooth', block: 'center' });
  }
  if (del) {
    const h = S.portfolio.find((x) => x.id === del.dataset.del);
    if (h && confirm(`حذف ${h.symbol} من المحفظة؟`)) {
      S.portfolio = S.portfolio.filter((x) => x.id !== h.id);
      save('portfolio', S.portfolio);
      render();
      connectStream();
    }
  }
});

$('#exportBtn').addEventListener('click', () => {
  const blob = new Blob([JSON.stringify({ app: 'my-portfolio', version: 1, exportedAt: new Date().toISOString(), portfolio: S.portfolio, watch: S.watch }, null, 2)], { type: 'application/json' });
  const a = document.createElement('a');
  a.href = URL.createObjectURL(blob);
  a.download = 'portfolio-backup-' + new Date().toISOString().slice(0, 10) + '.json';
  a.click();
  URL.revokeObjectURL(a.href);
});
$('#importFile').addEventListener('change', async (e) => {
  const file = e.target.files[0];
  e.target.value = '';
  if (!file) return;
  try {
    const d = JSON.parse(await file.text());
    if (!Array.isArray(d.portfolio) || !d.watch) throw new Error();
    const clean = d.portfolio.filter((h) => (h.market === 'sa' || h.market === 'us') && typeof h.symbol === 'string' && !normSymbol(h.market, h.symbol).err && h.qty > 0 && h.avg > 0)
      .map((h) => ({ id: String(h.id || Date.now() + Math.random()), market: h.market, symbol: normSymbol(h.market, h.symbol).s, qty: +h.qty, avg: +h.avg, date: String(h.date || '').slice(0, 10), divs: +h.divs || 0 }));
    const watch = { sa: (d.watch.sa || []).filter((s) => !normSymbol('sa', s).err), us: (d.watch.us || []).filter((s) => !normSymbol('us', s).err) };
    if (!confirm(`استبدال بياناتك الحالية بـ ${clean.length} سهم من الملف؟`)) return;
    S.portfolio = clean; S.watch = watch;
    save('portfolio', S.portfolio); save('watch', S.watch);
    render();
    loadQuotes('sa'); loadQuotes('us'); connectStream();
  } catch { alert('الملف غير صالح.'); }
});

$('#themeBtn').addEventListener('click', () => {
  const t = document.documentElement.dataset.theme === 'dark' ? 'light' : 'dark';
  document.documentElement.dataset.theme = t;
  localStorage.setItem('theme', t);
});

// ================= التشغيل =================
(async function start() {
  renderHeader();
  render();
  await loadConfig();
  render();
  loadFx();
  await Promise.all([loadQuotes('sa'), loadQuotes('us')]);
  connectStream();
  setInterval(tick, 1000);
  setInterval(() => loadQuotes('us'), REFRESH.us);
  setInterval(() => loadQuotes('sa'), REFRESH.sa);
  setInterval(loadFx, 30 * 60 * 1000);
})();
