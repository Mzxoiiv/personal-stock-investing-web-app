'use strict';
/*
 * قسم «فرز شركات النمو ومخطط توزيع المبلغ».
 * للبحث فقط، وليس نصيحة استثمارية.
 * يستخدم أدوات app.js المشتركة: S و $ و esc و num و money ...
 */

// قطاعات أشهر الأسهم السعودية (يمكنك تعديل القطاع في المخطط)
const SA_SECTORS = {
  '2222': 'طاقة', '1120': 'بنوك', '2010': 'مواد أساسية', '7010': 'اتصالات', '1180': 'بنوك',
  '2082': 'مرافق', '1211': 'مواد أساسية', '2280': 'أغذية', '1150': 'بنوك', '4190': 'تجزئة',
};
const SECTOR_AR = {
  'Technology': 'تقنية', 'Semiconductors': 'أشباه الموصلات', 'Media': 'إعلام', 'Retail': 'تجزئة',
  'Banking': 'بنوك', 'Financial Services': 'خدمات مالية', 'Insurance': 'تأمين', 'Pharmaceuticals': 'أدوية',
  'Biotechnology': 'تقنية حيوية', 'Health Care': 'رعاية صحية', 'Life Sciences Tools & Services': 'أدوات علوم الحياة',
  'Energy': 'طاقة', 'Oil & Gas': 'نفط وغاز', 'Utilities': 'مرافق', 'Real Estate': 'عقار',
  'Telecommunication': 'اتصالات', 'Communications': 'اتصالات', 'Aerospace & Defense': 'طيران ودفاع',
  'Machinery': 'آلات ومعدات', 'Industrial Conglomerates': 'تكتلات صناعية', 'Logistics & Transportation': 'نقل وخدمات لوجستية',
  'Road & Rail': 'نقل بري', 'Airlines': 'طيران', 'Chemicals': 'كيماويات', 'Metals & Mining': 'تعدين',
  'Beverages': 'مشروبات', 'Food Products': 'أغذية', 'Consumer products': 'منتجات استهلاكية',
  'Hotels, Restaurants & Leisure': 'فنادق ومطاعم وترفيه', 'Textiles, Apparel & Luxury Goods': 'ملابس وسلع فاخرة',
  'Automobiles': 'سيارات', 'Commercial Services & Supplies': 'خدمات تجارية', 'Professional Services': 'خدمات مهنية',
  'Building': 'بناء', 'Construction': 'إنشاءات', 'Electrical Equipment': 'معدات كهربائية',
};
const sectorAr = (s) => SECTOR_AR[s] || s || 'غير معروف';

// المقاييس التي تدخل في «درجة النمو» وأوزانها (المجموع 100%)
const GROWTH = [
  { k: 'rev3y', label: 'نمو الإيرادات السنوي (آخر 3 سنوات)', short: 'الإيرادات<br>3 سنوات', w: 0.30 },
  { k: 'revTTM', label: 'نمو الإيرادات (آخر 4 أرباع مقابل الأربعة السابقة)', short: 'الإيرادات<br>آخر 4 أرباع', w: 0.30 },
  { k: 'eps3y', label: 'نمو ربحية السهم السنوي (آخر 3 سنوات)', short: 'ربحية السهم<br>3 سنوات', w: 0.20 },
  { k: 'epsTTM', label: 'نمو ربحية السهم (آخر 4 أرباع)', short: 'ربحية السهم<br>آخر 4 أرباع', w: 0.20 },
];
const SRC = 'Finnhub · Basic Financials';

const SC = {
  data: null,
  loading: false,
  poll: null,
  check: null,
  showAll: false,
  open: new Set(),
  settings: load('screenerSettings', { guard: true, sharia: false, maxDE: 2, peMult: 1.5 }),
  sharia: load('sharia', {}), // 'us:AAPL' -> true
  plan: load('plan', { sa: [], us: [] }), // [{symbol, name, sector}]
  planSettings: load('planSettings', { amount: 10000, maxPct: 20 }),
  result: { sa: null, us: null },
  msg: '',
};
const saveSC = () => { save('screenerSettings', SC.settings); save('sharia', SC.sharia); save('plan', SC.plan); save('planSettings', SC.planSettings); };

// ================= الحسابات =================
function median(arr) {
  const a = arr.filter((v) => v != null && isFinite(v)).sort((x, y) => x - y);
  if (!a.length) return null;
  const m = Math.floor(a.length / 2);
  return a.length % 2 ? a[m] : (a[m - 1] + a[m]) / 2;
}
function percentileFn(values) {
  const a = values.filter((v) => v != null && isFinite(v)).sort((x, y) => x - y);
  return (v) => {
    if (v == null || !a.length) return null;
    if (a.length === 1) return 50;
    const lo = a.indexOf(v), hi = a.lastIndexOf(v);
    return ((lo + hi) / 2 / (a.length - 1)) * 100;
  };
}
const mv = (r, k) => (r.metrics && r.metrics[k] ? r.metrics[k].v : null);

function rankRows() {
  if (!SC.data || !SC.data.rows) return { rows: [], byKey: {} };
  const st = SC.settings;
  const rows = SC.data.rows.filter((r) => !r.error && r.metrics && Object.keys(r.metrics).length);
  // وسيط مكرر الربحية لكل قطاع (للشركات الرابحة فقط)
  const peAll = rows.map((r) => mv(r, 'pe')).filter((v) => v > 0);
  const overallPE = median(peAll);
  const sectorPE = {};
  for (const sec of new Set(rows.map((r) => r.sector))) {
    const vals = rows.filter((r) => r.sector === sec).map((r) => mv(r, 'pe')).filter((v) => v > 0);
    sectorPE[sec] = vals.length >= 3 ? { v: median(vals), n: vals.length, own: true } : { v: overallPE, n: peAll.length, own: false };
  }
  const pf = {};
  for (const g of GROWTH) pf[g.k] = percentileFn(rows.map((r) => mv(r, g.k)));

  const out = rows.map((r) => {
    const parts = GROWTH.map((g) => ({ ...g, value: mv(r, g.k), field: r.metrics[g.k] && r.metrics[g.k].field, pct: pf[g.k](mv(r, g.k)) }));
    const have = parts.filter((p) => p.pct != null);
    const wsum = have.reduce((s, p) => s + p.w, 0);
    const score = have.length >= 2 ? have.reduce((s, p) => s + p.pct * p.w, 0) / wsum : null;
    const pe = mv(r, 'pe'), de = mv(r, 'de'), margin = mv(r, 'netMargin'), beta = mv(r, 'beta');
    const sp = sectorPE[r.sector] || { v: overallPE, n: peAll.length, own: false };
    const guards = {
      profit: margin == null ? null : margin > 0,
      debt: de == null ? null : de <= st.maxDE,
      value: pe == null || !sp.v ? null : pe > 0 && pe <= sp.v * st.peMult,
    };
    const risks = [];
    if (pe != null && pe <= 0) risks.push('لا توجد أرباح، فمكرر الربحية بلا معنى');
    else if (pe != null && sp.v && pe > sp.v * st.peMult) risks.push(`تقييم مرتفع: مكرر ${fmt2.format(pe)} مقابل وسيط القطاع ${fmt2.format(sp.v)}`);
    else if (pe != null && pe > 40) risks.push('تقييم مرتفع: مكرر الربحية فوق 40');
    if (beta != null && beta > 1.3) risks.push(`تقلب أعلى من السوق (بيتا ${fmt2.format(beta)})`);
    if (de != null && de > 1.5) risks.push(`ديون مرتفعة (الدين/حقوق المساهمين ${fmt2.format(de)})`);
    if (margin != null && margin <= 0) risks.push('الشركة تخسر حالياً');
    if (mv(r, 'epsTTM') != null && mv(r, 'epsTTM') < 0) risks.push('ربحية السهم تراجعت في آخر 4 أرباع');
    if (have.length < GROWTH.length) risks.push('بعض بيانات النمو غير متوفرة');
    const passAll = guards.profit === true && guards.debt === true && guards.value === true;
    return { ...r, parts, score, guards, passAll, risks, sp, pe, de, margin, beta, sharia: !!SC.sharia['us:' + r.symbol] };
  }).filter((r) => r.score != null).sort((a, b) => b.score - a.score);
  const byKey = {};
  out.forEach((r, i) => { r.rank = i + 1; byKey[r.symbol] = r; });
  return { rows: out, byKey };
}

// ================= جلب البيانات =================
async function loadScreener() {
  if (S.tab !== 'us') return;
  SC.loading = true;
  try { SC.data = await getJSON('/api/screener?market=us'); } catch { SC.data = { available: false, reason: 'server' }; }
  SC.loading = false;
  clearTimeout(SC.poll);
  if (SC.data && SC.data.job && SC.data.job.running) SC.poll = setTimeout(loadScreener, 3000);
  renderScreener();
}
async function refreshScreener(force) {
  try { await fetch('/api/screener/refresh?market=us' + (force ? '&force=1' : ''), { method: 'POST' }); } catch { /* */ }
  setTimeout(loadScreener, 500);
}
async function runCheck() {
  SC.check = { loading: true };
  renderScreener();
  try { SC.check = await getJSON('/api/check?force=1'); } catch { SC.check = { failed: true }; }
  renderScreener();
}

// ================= العرض =================
const badge = (ok, label) => ok == null
  ? `<span class="badge unk">${label} ؟</span>`
  : `<span class="badge ${ok ? 'ok' : 'bad'}">${label} ${ok ? '✓' : '✗'}</span>`;
const pctCell = (v) => (v == null ? '<span class="muted">غير متاح</span>' : `<span class="${cls(v)}">${num(signed(v, 1) + '%')}</span>`);

function methodHTML() {
  const st = SC.settings;
  return `<details class="method"><summary>كيف يتم الترتيب؟ (اضغط للتفاصيل)</summary>
    <ol>
      <li><strong>درجة النمو (0 إلى 100):</strong> لكل مقياس نحسب ترتيب الشركة بين كل الشركات في القائمة (100 = الأعلى نمواً). ثم نجمعها بهذه الأوزان:
        <ul>${GROWTH.map((g) => `<li>${g.label}: <strong>${num(g.w * 100 + '%')}</strong></li>`).join('')}</ul>
        إذا كان مقياس غير متوفر، تُوزَّع أوزانه على البقية، ويظهر ذلك في المخاطر.</li>
      <li><strong>شروط الأمان:</strong>
        <ul>
          <li>الربحية: هامش صافي الربح (آخر 4 أرباع) أكبر من صفر.</li>
          <li>الديون: نسبة الدين إلى حقوق المساهمين لا تتجاوز <strong>${num(fmt2.format(st.maxDE))}</strong>.</li>
          <li>التقييم: مكرر الربحية موجب ولا يتجاوز <strong>${num(fmt2.format(st.peMult))}×</strong> وسيط مكرر الربحية لشركات نفس القطاع في القائمة. إذا كان في القطاع أقل من 3 شركات، نقارن بوسيط كل الشركات.</li>
        </ul></li>
      <li><strong>المصدر:</strong> ${esc(SRC)} (/stock/metric) لأرقام النمو والربحية والديون والتقييم، و Finnhub · Company Profile 2 للقطاع. اسم الحقل الدقيق يظهر عند الضغط على «لماذا؟».</li>
      <li>القائمة: ${num(SC.data && SC.data.universeSize ? SC.data.universeSize : '~100')} شركة أمريكية كبيرة من قطاعات مختلفة، وليس كل السوق.</li>
    </ol></details>`;
}

function whyHTML(r) {
  return `<tr class="why-row"><td colspan="13">
    <table class="why"><thead><tr><th>المقياس</th><th>القيمة</th><th>الترتيب بين الشركات</th><th>الوزن</th><th>المساهمة في الدرجة</th><th>المصدر (اسم الحقل)</th></tr></thead><tbody>
    ${r.parts.map((p) => `<tr><td>${p.label}</td><td>${pctCell(p.value)}</td><td>${p.pct == null ? '—' : num(fmt0.format(p.pct) + ' / 100')}</td><td>${num(p.w * 100 + '%')}</td><td>${p.pct == null ? '—' : num(fmt2.format((p.pct * p.w) / r.parts.filter((x) => x.pct != null).reduce((s, x) => s + x.w, 0)))}</td><td class="src">${esc(SRC)}<br><code>${esc(p.field || '—')}</code></td></tr>`).join('')}
    <tr><td>نمو الإيرادات (آخر ربع مقابل نفس الربع العام الماضي) — للاطلاع فقط</td><td>${pctCell(mv(r, 'revQ'))}</td><td colspan="3" class="muted">لا يدخل في الدرجة</td><td class="src"><code>${esc((r.metrics.revQ && r.metrics.revQ.field) || '—')}</code></td></tr>
    <tr><td>هامش صافي الربح</td><td>${pctCell(r.margin)}</td><td colspan="3">${badge(r.guards.profit, 'شرط الربحية')}</td><td class="src"><code>${esc((r.metrics.netMargin && r.metrics.netMargin.field) || '—')}</code></td></tr>
    <tr><td>الدين / حقوق المساهمين</td><td>${num(money(r.de))}</td><td colspan="3">${badge(r.guards.debt, 'شرط الديون')} الحد: ${num(fmt2.format(SC.settings.maxDE))}</td><td class="src"><code>${esc((r.metrics.de && r.metrics.de.field) || '—')}</code></td></tr>
    <tr><td>مكرر الربحية</td><td>${num(money(r.pe))}</td><td colspan="3">${badge(r.guards.value, 'شرط التقييم')} وسيط ${r.sp.own ? 'القطاع' : 'كل الشركات'}: ${num(money(r.sp.v))} (${num(r.sp.n)} شركة) · الحد: ${num(money(r.sp.v ? r.sp.v * SC.settings.peMult : null))}</td><td class="src"><code>${esc((r.metrics.pe && r.metrics.pe.field) || '—')}</code></td></tr>
    <tr><td>بيتا (التقلب مقارنة بالسوق)</td><td>${num(money(r.beta))}</td><td colspan="3" class="muted">أكبر من 1 = أكثر تقلباً من السوق</td><td class="src"><code>${esc((r.metrics.beta && r.metrics.beta.field) || '—')}</code></td></tr>
    </tbody></table></td></tr>`;
}

function screenerUS() {
  const d = SC.data;
  if (!d || SC.loading && !d) return '<p class="muted">جارٍ التحميل…</p>';
  if (!d.available) {
    if (d.reason === 'nokey') return '<div class="notice">أضف مفتاح Finnhub في ملف <code>.env</code> ثم أعد تشغيل التطبيق لتفعيل الفرز.</div>';
    return '<div class="notice">تعذّر الاتصال بالخادم.</div>';
  }
  const st = SC.settings;
  const job = d.job || {};
  const progress = job.running
    ? `<div class="progress"><div class="progress-bar"><i style="width:${job.total ? (job.done / job.total) * 100 : 0}%"></i></div><span>جارٍ جلب البيانات: ${num(job.done)} من ${num(job.total)} شركة. يستغرق بضع دقائق أول مرة بسبب حد الخطة المجانية. يمكنك متابعة استخدام التطبيق.</span></div>`
    : '';
  const err = job.error ? `<div class="notice bad">${esc(job.error)}</div>` : '';
  const head = `<div class="sc-controls">
      <label class="toggle"><input type="checkbox" data-set="guard" ${st.guard ? 'checked' : ''}> عرض الشركات التي تحقق كل شروط الأمان فقط</label>
      <label class="toggle"><input type="checkbox" data-set="sharia" ${st.sharia ? 'checked' : ''}> المتوافقة مع الشريعة فقط <span class="muted small">(حسب تصنيفك أنت)</span></label>
      <label class="mini">أقصى دين/حقوق<input type="number" step="0.1" min="0" data-set="maxDE" value="${esc(st.maxDE)}"></label>
      <label class="mini">أقصى مكرر (× وسيط القطاع)<input type="number" step="0.1" min="0.5" data-set="peMult" value="${esc(st.peMult)}"></label>
      <div class="sc-refresh">
        <span class="muted small">${d.demo ? 'بيانات تجريبية' : d.updatedAt ? 'آخر تحديث للبيانات: ' + esc(dateFmt.format(d.updatedAt)) + ' ' + esc(timeFmt.format(d.updatedAt)) : 'لم تُجلب البيانات بعد'}</span>
        <button class="btn ${d.updatedAt ? 'btn-ghost' : ''}" type="button" data-act="refresh" ${job.running || d.demo ? 'disabled' : ''}>${d.updatedAt ? 'تحديث البيانات' : 'جلب البيانات الآن'}</button>
      </div>
    </div>`;
  if (!d.rows || !d.rows.length) return head + progress + err + methodHTML() + (job.running ? '' : '<p class="muted">اضغط «جلب البيانات الآن» لتحميل البيانات المالية لأول مرة (حوالي 5 دقائق).</p>');

  const { rows } = rankRows();
  let shown = rows;
  if (st.guard) shown = shown.filter((r) => r.passAll);
  if (st.sharia) shown = shown.filter((r) => r.sharia);
  const total = shown.length;
  if (!SC.showAll) shown = shown.slice(0, 25);
  const inPlan = new Set(SC.plan.us.map((p) => p.symbol));
  const body = shown.map((r) => `<tr>
      <td data-label="الترتيب">${num(r.rank)}</td>
      <td data-label="الشركة"><strong>${esc(r.symbol)}</strong> <button class="link" type="button" data-why="${esc(r.symbol)}">${SC.open.has(r.symbol) ? 'إخفاء' : 'لماذا؟'}</button><div class="muted small ellip">${esc(r.name)}</div></td>
      <td data-label="القطاع">${esc(sectorAr(r.sector))}</td>
      <td data-label="درجة النمو"><div class="score"><div class="score-bar"><i style="width:${r.score.toFixed(0)}%"></i></div>${num(fmt0.format(r.score))}</div></td>
      ${r.parts.map((p) => `<td data-label="${p.label}">${pctCell(p.value)}</td>`).join('')}
      <td data-label="هامش الربح">${pctCell(r.margin)}</td>
      <td data-label="الدين/حقوق المساهمين">${num(money(r.de))}</td>
      <td data-label="مكرر الربحية (وسيط القطاع)">${num(money(r.pe))} <span class="muted small">(${num(money(r.sp.v))})</span></td>
      <td data-label="شروط الأمان"><div class="badges">${badge(r.guards.profit, 'ربحية')}${badge(r.guards.debt, 'ديون')}${badge(r.guards.value, 'تقييم')}</div></td>
      <td data-label="المخاطر">${r.risks.length ? `<ul class="risks">${r.risks.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : '<span class="muted small">لا مخاطر بارزة في هذه المقاييس</span>'}</td>
      <td data-label="شرعي؟ (تصنيفك)"><input type="checkbox" data-sharia="us:${esc(r.symbol)}" ${r.sharia ? 'checked' : ''} aria-label="متوافق مع الشريعة حسب تصنيفك"></td>
      <td data-label="">${inPlan.has(r.symbol) ? '<span class="muted small">في الخطة ✓</span>' : `<button class="btn btn-ghost btn-sm" type="button" data-plan-add="${esc(r.symbol)}">+ للخطة</button>`}</td>
    </tr>${SC.open.has(r.symbol) ? whyHTML(r) : ''}`).join('');
  return head + progress + err + methodHTML() + `
    <p class="muted small">${num(total)} شركة تطابق الفلاتر من أصل ${num(rows.length)}. ${st.sharia && !Object.values(SC.sharia).some(Boolean) ? 'لم تصنّف أي شركة كمتوافقة بعد: ضع علامة في عمود «شرعي؟» بعد إيقاف هذا الفلتر.' : ''}</p>
    <div class="table-wrap"><table class="screen">
      <thead><tr><th>#</th><th>الشركة</th><th>القطاع</th><th>درجة النمو</th>${GROWTH.map((g) => `<th>${g.short}</th>`).join('')}<th>هامش<br>الربح</th><th>الدين /<br>حقوق المساهمين</th><th>مكرر الربحية<br>(وسيط القطاع)</th><th>شروط الأمان</th><th>المخاطر</th><th>شرعي؟</th><th></th></tr></thead>
      <tbody>${body || '<tr><td class="empty" colspan="15">لا توجد شركات تطابق الفلاتر الحالية.</td></tr>'}</tbody>
    </table></div>
    ${total > 25 ? `<button class="btn btn-ghost" type="button" data-act="showall">${SC.showAll ? 'عرض أول 25 فقط' : `عرض الكل (${num(total)})`}</button>` : ''}`;
}

function screenerSA() {
  return `<div class="notice">
    <strong>فرز الشركات السعودية غير مفعّل بعد.</strong><br>
    يحتاج الفرز إلى بيانات مالية موثوقة (الإيرادات وربحية السهم والديون) لكل شركة. لا يوجد مصدر رسمي مجاني لهذه البيانات.
    المصدر المقترح هو <strong>Argaam Fundamentals API</strong> (مدفوع، والسعر حسب العرض).
    ${S.config.argaam ? '<br>وجدنا مفتاح أرقام في ملف .env، لكن ربطه يحتاج وثائق حسابك. أخبرني عند الاشتراك وسأربطه.' : ''}
    <br>حالياً يمكنك استخدام <strong>مخطط توزيع المبلغ</strong> أدناه مع الأسهم السعودية التي تختارها بنفسك.
  </div>`;
}

function plannerHTML() {
  const m = S.tab;
  const ps = SC.planSettings;
  const list = SC.plan[m];
  const ranked = m === 'us' ? rankRows().byKey : {};
  const items = list.map((p) => `<li>
      <strong>${esc(p.symbol)}</strong> <span class="muted small ellip">${esc(displayName(m, p.symbol, S.quotes[m + ':' + p.symbol]) || p.name || '')}</span>
      <label class="mini">القطاع<input data-plan-sector="${esc(p.symbol)}" value="${esc(p.sector || '')}" placeholder="اكتب القطاع"></label>
      ${SC.sharia[m + ':' + p.symbol] ? '<span class="badge ok">شرعي ✓ (تصنيفك)</span>' : ''}
      <button class="btn btn-ghost btn-sm btn-danger" type="button" data-plan-del="${esc(p.symbol)}" aria-label="إزالة ${esc(p.symbol)}">إزالة</button>
    </li>`).join('');
  const quick = symbolsFor(m).filter((s) => !list.some((p) => p.symbol === s));
  return `<div class="planner">
    <h3>مخطط توزيع المبلغ</h3>
    <div class="plan-form">
      <label>المبلغ الذي تريد استثماره (ريال)<input type="number" min="0" step="100" data-ps="amount" value="${esc(ps.amount)}" inputmode="decimal"></label>
      <label>الحد الأقصى لكل سهم (%)<input type="number" min="1" max="100" step="1" data-ps="maxPct" value="${esc(ps.maxPct)}" inputmode="decimal"></label>
      <label>السوق<input value="${m === 'sa' ? 'السوق السعودي' : 'السوق الأمريكي'}" disabled></label>
    </div>
    <p class="muted small">الشركات المختارة (${num(list.length)}). القاعدة: 3 قطاعات مختلفة على الأقل.</p>
    <ul class="plan-list">${items || '<li class="muted">لم تختر أي شركة بعد. ' + (m === 'us' ? 'اضغط «+ للخطة» في جدول الفرز، أو ' : '') + 'أضف من قائمتك أدناه.</li>'}</ul>
    <form class="inline-form" data-form="plan-add" autocomplete="off">
      <input name="sym" placeholder="${m === 'sa' ? 'رمز السهم، مثال: 2222' : 'رمز السهم، مثال: AAPL'}" aria-label="رمز السهم">
      <button class="btn btn-ghost" type="submit">+ أضف</button>
    </form>
    ${quick.length ? `<div class="quick">من أسهمك: ${quick.map((s) => `<button class="chip-btn" type="button" data-plan-add="${esc(s)}">+ ${esc(s)}</button>`).join('')}</div>` : ''}
    <p class="form-msg" role="status">${esc(SC.msg)}</p>
    <button class="btn" type="button" data-act="compute" ${list.length ? '' : 'disabled'}>احسب التوزيع بالأسعار الحالية</button>
    ${resultHTML(ranked)}
  </div>`;
}

function resultHTML(ranked) {
  const m = S.tab;
  const R = SC.result[m];
  if (!R) return '';
  const cur = m === 'us' ? '$' : 'ر.س';
  const checks = [];
  checks.push(R.sectors >= 3
    ? `<li class="ok">✓ الشركات موزعة على ${num(R.sectors)} قطاعات (المطلوب 3 على الأقل).</li>`
    : `<li class="bad">✗ الشركات من ${num(R.sectors)} قطاع فقط. المطلوب 3 قطاعات على الأقل: أضف شركات من قطاعات أخرى أو صحّح القطاع.</li>`);
  checks.push(`<li class="ok">✓ لا يتجاوز أي سهم ${num(R.maxPct + '%')} من المبلغ.</li>`);
  if (R.rows.length * R.maxPct < 100) checks.push(`<li class="warn">! بحد ${num(R.maxPct + '%')} لكل سهم تحتاج ${num(Math.ceil(100 / R.maxPct))} شركات على الأقل لتوزيع كامل المبلغ؛ الباقي يبقى نقداً.</li>`);
  if (R.rows.length * R.maxPct >= 100 && R.left / R.budget > 0.05) checks.push(`<li class="warn">! بقي ${num(fmt2.format((R.left / R.budget) * 100) + '%')} من المبلغ نقداً: لا يمكن شراء جزء من سهم، وشراء سهم إضافي كان سيتجاوز الحد الأقصى. جرّب رفع الحد أو إضافة شركات.</li>`);
  R.rows.filter((r) => r.shares === 0 && r.price).forEach((r) => checks.push(`<li class="warn">! سعر سهم ${esc(r.symbol)} أعلى من حصته، فلم يُشترَ منه شيء.</li>`));
  R.rows.filter((r) => !r.price).forEach((r) => checks.push(`<li class="bad">✗ لا يوجد سعر حالي لسهم ${esc(r.symbol)}.</li>`));
  if (SC.settings.sharia) R.rows.filter((r) => !SC.sharia[m + ':' + r.symbol]).forEach((r) => checks.push(`<li class="warn">! ${esc(r.symbol)} غير مصنّف كمتوافق مع الشريعة في تصنيفك.</li>`));
  const body = R.rows.map((r) => {
    const rk = ranked[r.symbol];
    return `<tr>
      <td data-label="السهم"><strong>${esc(r.symbol)}</strong></td>
      <td data-label="القطاع">${esc(r.sector || '—')}</td>
      <td data-label="السعر">${num(money(r.price))} <span class="tag ${r.label.cls}">${esc(r.label.text)}</span></td>
      <td data-label="عدد الأسهم"><strong>${num(fmt0.format(r.shares))}</strong></td>
      <td data-label="التكلفة">${num(money(r.cost))} ${cur}${m === 'us' ? `<div class="muted small">≈ ${num(money(r.cost * R.fx))} ر.س</div>` : ''}</td>
      <td data-label="النسبة الفعلية">${num(fmt2.format(r.pctActual) + '%')}</td>
      <td data-label="المخاطر">${rk && rk.risks.length ? `<ul class="risks">${rk.risks.map((x) => `<li>${esc(x)}</li>`).join('')}</ul>` : m === 'sa' ? '<span class="muted small">غير متاح بدون بيانات مالية</span>' : '<span class="muted small">—</span>'}</td>
    </tr>`;
  }).join('');
  return `<div class="plan-result">
    <ul class="checks">${checks.join('')}</ul>
    <div class="table-wrap"><table class="holdings">
      <thead><tr><th>السهم</th><th>القطاع</th><th>السعر</th><th>عدد الأسهم</th><th>التكلفة</th><th>النسبة الفعلية</th><th>المخاطر</th></tr></thead>
      <tbody>${body}</tbody>
      <tfoot><tr><td data-label="">الإجمالي</td><td data-label=""></td><td data-label=""></td><td data-label=""></td>
        <td data-label="المستثمر">${num(money(R.spent))} ${cur}${m === 'us' ? `<div class="muted small">≈ ${num(money(R.spent * R.fx))} ر.س</div>` : ''}</td>
        <td data-label="النسبة">${num(fmt2.format((R.spent / R.budget) * 100) + '%')}</td>
        <td data-label="يبقى نقداً">${num(money(R.left))} ${cur}${m === 'us' ? ` (≈ ${num(money(R.left * R.fx))} ر.س)` : ''}</td></tr></tfoot>
    </table></div>
    <p class="muted small">حُسب في ${esc(timeFmt.format(R.at))} بتوقيت الرياض${m === 'us' ? ` · سعر الدولار ${num(fmt2.format(R.fx))} ريال` : ''}. لا يشمل عمولات التداول. الأسعار تتغير، والعدد الفعلي قد يختلف عند التنفيذ.</p>
  </div>`;
}

function checkHTML() {
  const c = SC.check;
  const label = { ok: ['ok', 'متاح ✓'], empty: ['unk', 'متاح، لكن بدون بيانات حالياً'], premium: ['bad', 'يحتاج اشتراكاً مدفوعاً'], badkey: ['bad', 'المفتاح غير صحيح'], error: ['unk', 'تعذّر الاتصال'] };
  let body = '<p class="muted small">يجرّب التطبيق كل خدمة نحتاجها مع مفتاحك ويخبرك أيها مجاني. لا يظهر المفتاح نفسه.</p>';
  if (c && c.loading) body += '<p class="muted">جارٍ الفحص… (حوالي 10 ثوانٍ)</p>';
  else if (c && c.demo) body += '<p class="muted">غير متاح في الوضع التجريبي.</p>';
  else if (c && c.nokey) body += '<p class="muted">لا يوجد مفتاح Finnhub في ملف .env.</p>';
  else if (c && c.failed) body += '<p class="muted">تعذّر الفحص.</p>';
  else if (c && c.results) {
    body += `<table class="holdings"><thead><tr><th>الخدمة</th><th>تُستخدم في</th><th>الحالة مع مفتاحك</th></tr></thead><tbody>${c.results.map((r) => `<tr>
      <td data-label="الخدمة">${esc(r.name)}${r.fields ? `<div class="fields">${r.fields.map((f) => `<span class="badge ${f.found ? 'ok' : 'unk'}"><code>${esc(f.field)}</code> ${f.found ? '= ' + esc(String(+f.sample.toFixed(2))) : 'غير موجود'}</span>`).join(' ')}</div>` : ''}</td>
      <td data-label="تُستخدم في">${esc(r.step)}</td>
      <td data-label="الحالة"><span class="badge ${label[r.status][0]}">${label[r.status][1]}</span></td></tr>`).join('')}</tbody></table>
      <p class="muted small">تم الفحص ${esc(timeFmt.format(c.checkedAt))} باستخدام سهم AAPL.</p>`;
  }
  return `<details class="method" ${c ? 'open' : ''}><summary>فحص ما يتيحه مفتاح Finnhub</summary>${body}
    <button class="btn btn-ghost" type="button" data-act="check" ${c && c.loading ? 'disabled' : ''}>افحص الآن</button></details>`;
}

function renderScreener() {
  const el = $('#screenerPanel');
  if (!el) return;
  const m = S.tab;
  const keep = document.activeElement && el.contains(document.activeElement) ? document.activeElement.getAttribute('data-ps') || document.activeElement.getAttribute('data-set') : null;
  el.innerHTML = `
    <div class="panel-head"><h2>فرز شركات النمو ومخطط توزيع المبلغ</h2></div>
    <div class="disclaimer" role="note"><strong>للبحث فقط، وليس نصيحة استثمارية.</strong> الترتيب يعتمد على أرقام تاريخية من مصدر خارجي قد تكون ناقصة أو متأخرة. النمو السابق لا يضمن النمو القادم. تحقق بنفسك قبل أي قرار.</div>
    ${m === 'us' ? screenerUS() : screenerSA()}
    ${plannerHTML()}
    ${m === 'us' ? checkHTML() : ''}`;
  if (keep) { const k = el.querySelector(`[data-ps="${keep}"],[data-set="${keep}"]`); if (k) k.focus(); }
}

// ================= مخطط التوزيع =================
function allocate(items, budget, maxPct) {
  const cap = (budget * maxPct) / 100;
  const target = Math.min(maxPct, 100 / items.length);
  const rows = items.map((it) => {
    const shares = it.price > 0 ? Math.floor((budget * target) / 100 / it.price) : 0;
    return { ...it, shares, cost: shares * it.price || 0 };
  });
  let left = budget - rows.reduce((s, r) => s + r.cost, 0);
  // نوزع المتبقي سهماً سهماً (الأرخص أولاً) دون تجاوز الحد الأقصى لأي سهم
  let changed = true;
  while (changed) {
    changed = false;
    for (const r of [...rows].sort((a, b) => a.price - b.price)) {
      if (r.price > 0 && r.price <= left + 1e-9 && r.cost + r.price <= cap + 1e-9) {
        r.shares++; r.cost += r.price; left -= r.price; changed = true;
      }
    }
  }
  rows.forEach((r) => { r.pctActual = budget ? (r.cost / budget) * 100 : 0; });
  return { rows, spent: budget - left, left };
}

async function computePlan() {
  const m = S.tab;
  const list = SC.plan[m];
  const amount = +SC.planSettings.amount, maxPct = +SC.planSettings.maxPct;
  if (!(amount > 0)) { SC.msg = 'أدخل مبلغاً أكبر من صفر.'; return renderScreener(); }
  if (!(maxPct > 0 && maxPct <= 100)) { SC.msg = 'الحد الأقصى لكل سهم يجب أن يكون بين 1 و 100.'; return renderScreener(); }
  SC.msg = 'جارٍ جلب الأسعار الحالية…';
  renderScreener();
  try {
    const res = await getJSON(`/api/quotes?market=${m}&symbols=${encodeURIComponent(list.map((p) => p.symbol).join(','))}`);
    for (const r of res.results) {
      const k = m + ':' + r.symbol;
      const old = S.quotes[k] || {};
      if (r.ok && !(old.liveAt && Date.now() - old.liveAt < LIVE_WINDOW)) S.quotes[k] = { ...r.data, fetchedAt: res.fetchedAt, liveAt: old.liveAt };
    }
  } catch { SC.msg = 'تعذّر جلب الأسعار.'; return renderScreener(); }
  const fx = S.fx.rate || 3.75;
  const budget = m === 'us' ? amount / fx : amount;
  const items = list.map((p) => {
    const q = S.quotes[m + ':' + p.symbol];
    return { symbol: p.symbol, sector: (p.sector || '').trim(), price: q && q.price, label: labelFor(m, q) };
  });
  const out = allocate(items, budget, maxPct);
  SC.result[m] = { ...out, budget, maxPct, fx, at: Date.now(), sectors: new Set(items.map((i) => i.sector).filter(Boolean)).size };
  SC.msg = '';
  renderScreener();
}

function addToPlan(m, sym) {
  if (SC.plan[m].some((p) => p.symbol === sym)) return;
  const rk = m === 'us' && SC.data && SC.data.rows ? SC.data.rows.find((r) => r.symbol === sym) : null;
  SC.plan[m].push({ symbol: sym, name: rk ? rk.name : '', sector: m === 'sa' ? SA_SECTORS[sym] || '' : rk ? sectorAr(rk.sector) : '' });
  SC.result[m] = null;
  saveSC();
}

// ================= الأحداث =================
const panel = $('#screenerPanel');
panel.addEventListener('click', (e) => {
  const t = e.target.closest('button');
  if (!t) return;
  const m = S.tab;
  if (t.dataset.why) { SC.open.has(t.dataset.why) ? SC.open.delete(t.dataset.why) : SC.open.add(t.dataset.why); return renderScreener(); }
  if (t.dataset.planAdd) { addToPlan(m, t.dataset.planAdd); return renderScreener(); }
  if (t.dataset.planDel) { SC.plan[m] = SC.plan[m].filter((p) => p.symbol !== t.dataset.planDel); SC.result[m] = null; saveSC(); return renderScreener(); }
  const act = t.dataset.act;
  if (act === 'refresh') refreshScreener(false);
  if (act === 'showall') { SC.showAll = !SC.showAll; renderScreener(); }
  if (act === 'compute') computePlan();
  if (act === 'check') runCheck();
});
panel.addEventListener('change', (e) => {
  const t = e.target;
  if (t.dataset.set) {
    const k = t.dataset.set;
    SC.settings[k] = t.type === 'checkbox' ? t.checked : Math.max(0, parseFloat(t.value) || 0);
    saveSC();
    return renderScreener();
  }
  if (t.dataset.sharia) { SC.sharia[t.dataset.sharia] = t.checked; if (!t.checked) delete SC.sharia[t.dataset.sharia]; saveSC(); return renderScreener(); }
  if (t.dataset.ps) { SC.planSettings[t.dataset.ps] = parseFloat(t.value) || 0; SC.result[S.tab] = null; saveSC(); return renderScreener(); }
  if (t.dataset.planSector) {
    const p = SC.plan[S.tab].find((x) => x.symbol === t.dataset.planSector);
    if (p) { p.sector = t.value.trim(); SC.result[S.tab] = null; saveSC(); renderScreener(); }
  }
});
panel.addEventListener('submit', (e) => {
  const f = e.target.closest('[data-form="plan-add"]');
  if (!f) return;
  e.preventDefault();
  const { s, err } = normSymbol(S.tab, f.sym.value);
  if (err) { SC.msg = err; return renderScreener(); }
  SC.msg = '';
  addToPlan(S.tab, s);
  renderScreener();
});
$('.tabs').addEventListener('click', (e) => { if (e.target.closest('.tab')) { renderScreener(); loadScreener(); } });

// التشغيل: بعد أن يحمّل app.js الإعدادات
(async function startScreener() {
  renderScreener();
  for (let i = 0; i < 50 && !S.config.demo && !S.config.finnhub && !S.fetchedAt.us; i++) await new Promise((r) => setTimeout(r, 200));
  loadScreener();
})();
