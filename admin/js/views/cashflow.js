// Berryman Family — multi-year cashflow plan (Budget 1 vs Budget 2),
// imported from the family's forecast spreadsheet and tracked against
// actual bank transactions.
import { app, P, cur, commit, rerender, go } from '../state.js';
import * as L from '../ledger.js';
import * as PL from '../plan.js';
import { readXlsx } from '../xlsx.js';
import { esc, money, fmonth, modal, confirmBox, options, accountOptions, toast, download, csv, progress, multiLineChart, empty } from '../ui.js';

const D = () => app.data;
const plan = () => D().cashPlan;
const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const w = n => { const v = Math.round(Number(n) || 0); return v === 0 ? '–' : (v < 0 ? `(${whole.format(-v)})` : whole.format(v)); };
const sc = () => { const p = plan(); return p.scenarios.find(s => s.id === (app.ui.cfScenario || p.active)) || p.scenarios[0]; };
const other = () => plan().scenarios.find(s => s.id !== sc().id);
const thisMonth = () => L.todayISO().slice(0, 7);
const COLORS = ['#4e5236', '#b0894f', '#8a3b2e'];
const TABS = { overview: 'Overview', monthly: 'Month by month', track: 'Plan vs actual', assumptions: 'Assumptions & lines' };

// ---------- import ----------
async function importFile(file) {
  if (!/\.xlsx$/i.test(file.name)) { toast('Choose an Excel .xlsx file', 'warn'); return; }
  let res;
  try { res = PL.planFromWorkbook(await readXlsx(await file.arrayBuffer())); }
  catch (err) { console.error(err); toast(`Couldn't read that spreadsheet: ${err.message}`, 'error'); return; }
  const d = D(), p = res.plan;
  const verify = PL.verifyImport(p, res.check);
  // Keep links and recorded actuals from a previous import
  const prev = d.cashPlan;
  const sugg = PL.suggestAccounts(d, p).map(s => {
    const old = prev?.lines.find(l => l.name === s.line.name && l.accountIds?.length);
    return old ? { ...s, accountId: old.accountIds[0], create: null } : s;
  });
  const sum = (id, kind) => p.lines.filter(l => l.kind === kind).reduce((a, l) => a + (Number(l.amounts[id]) || 0), 0);
  modal({
    title: 'Import cashflow forecast', wide: true,
    body: `<p><b>${esc(p.name)}</b><br><span class="muted small">${esc(p.description)}</span></p>
      ${verify ? (verify.ok ? `<p class="pos">✓ Checked against the spreadsheet's own Summary: closing cash matches for every year (${verify.rows.map(r => `${p.scenarios.find(s => s.id === r.scenario).name} ${r.year}: ${money(r.ours, cur())}`).join(' · ')}).</p>`
        : `<p class="warn-text">⚠ Some totals differ from the spreadsheet's Summary: ${verify.rows.filter(r => !r.ok).map(r => `${r.year} ${r.scenario}: ours ${money(r.ours, cur())} vs ${money(r.theirs, cur())}`).join('; ')}</p>`) : ''}
      <div class="kpis three"><div class="kpi"><small>Plan</small><b>${fmonth(p.start + '-01')} – ${fmonth(PL.planMonths(p).at(-1) + '-01')}</b><span>${p.months} months</span></div>
        <div class="kpi"><small>Opening cash</small><b>${money(p.openingCash, cur())}</b><span>${esc(p.openingNote || '')}</span></div>
        <div class="kpi"><small>Growth</small><b>${(p.growth.general * 100).toFixed(1)}% / ${(p.growth.rates * 100).toFixed(1)}% / ${(p.growth.rental * 100).toFixed(1)}%</b><span>living / rates & insurance / rent</span></div></div>
      <h4>Link each line to an account so actual spending can be tracked against it</h4>
      <div class="scroll" style="max-height:46vh"><table class="t lines"><thead><tr><th>Line</th><th class="num">${esc(p.scenarios[0].name)}</th><th class="num">${esc(p.scenarios[1].name)}</th><th>Track against account</th></tr></thead><tbody>
        ${sugg.map((s, i) => `<tr><td>${esc(s.line.name)} <small class="muted">${s.line.kind === 'income' ? 'income' : ''}${s.line.start ? ` · from ${fmonth(s.line.start + '-01')}` : ''}</small></td><td class="num">${w(s.line.amounts.b1)}</td><td class="num">${w(s.line.amounts.b2)}</td>
          <td><select name="acc${i}"><option value="__new"${s.create ? ' selected' : ''}>+ New account "${esc(s.line.name)}"</option><option value="">— don't track —</option>${accountOptions(d, s.accountId, { blank: null })}</select></td></tr>`).join('')}
        <tr class="total"><td>Annual income / expenses (${p.baseYear} base)</td><td class="num">${w(sum('b1', 'income'))} / ${w(sum('b1', 'expense'))}</td><td class="num">${w(sum('b2', 'income'))} / ${w(sum('b2', 'expense'))}</td><td></td></tr>
      </tbody></table></div>
      <p class="muted small">Your figures are saved only in this dashboard's private storage, not in the website's code. ${prev ? '<b>This replaces the current plan.</b> Recorded actuals for capital flows are kept where the name and month match.' : ''} New accounts for interest and rent get an NZ tax category; check the others in the chart of accounts.</p>`,
    submit: 'Import plan',
    onSubmit: v => commit(dd => {
      p.lines.forEach((line, i) => {
        const choice = v[`acc${i}`];
        if (choice === '__new') {
          const c = sugg[i].create || { type: line.kind === 'income' ? 'revenue' : 'expense' };
          let acct = dd.accounts.find(a => a.name.toLowerCase() === line.name.toLowerCase() && !a.archived);
          if (!acct) { acct = { id: 'a' + L.uid(), code: PL.nextCode(dd, c.type), name: line.name, type: c.type, ...(c.ird ? { ird: c.ird } : {}) }; dd.accounts.push(acct); }
          line.accountIds = [acct.id];
        } else line.accountIds = choice ? [choice] : [];
      });
      dd.accounts.sort((a, b) => a.code.localeCompare(b.code));
      if (prev) for (const pr of p.projects) { const op = prev.projects?.find(x => x.name === pr.name); if (op) for (const f of pr.flows) { const of = op.flows.find(x => x.month === f.month); if (of && of.actual != null) Object.assign(f, { actual: of.actual, actualDate: of.actualDate }); } }
      p.fileName = file.name;
      dd.cashPlan = p;
    }, 'Cashflow plan imported'),
  });
}

function pickFile() {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = '.xlsx';
  inp.onchange = () => inp.files[0] && importFile(inp.files[0]);
  inp.click();
}

// ---------- shared ----------
function actualCashSeries(p, months) {
  const now = thisMonth(), d = D(), postings = P();
  if (!d.bankAccounts.length) return months.map(() => null);
  return months.map(m => m <= now ? PL.cashAt(d, postings, L.monthEnd(m + '-01')) : null);
}

function head(p) {
  return `<div class="page-head"><div><p class="eyebrow">Cashflow plan${p.fileName ? ` · from ${esc(p.fileName)}` : ''}</p><h1>${esc(p.name.replace(/\s*\(NZD\)\s*$/, ''))}</h1>${p.description ? `<p class="muted">${esc(p.description)}</p>` : ''}</div>
    <div class="actions"><div class="seg">${p.scenarios.map(s => `<button class="${s.id === sc().id ? 'on' : ''}" data-act="scenario" data-id="${s.id}">${esc(s.name)}</button>`).join('')}</div>
      <button class="btn ghost" data-act="csv">Export CSV</button><button class="btn" data-act="import">Re-import spreadsheet</button></div></div>
    <div class="tabs wrap">${Object.entries(TABS).map(([k, v]) => `<a href="#/${app.dash}/cashflow/${k}" class="${k === (app.ui.cfTab || 'overview') ? 'on' : ''}">${v}</a>`).join('')}</div>`;
}

// ---------- overview ----------
function overview(p) {
  const c = cur(), s = sc(), o = other();
  const A = PL.computePlan(p, s.id), B = PL.computePlan(p, o.id);
  const sumA = PL.annualSummary(p, s.id), sumB = PL.annualSummary(p, o.id);
  const low = A.closing.reduce((m, v, i) => v < m.v ? { v, i } : m, { v: Infinity, i: 0 });
  const now = thisMonth(), idx = A.months.indexOf(now);
  const actual = actualCashSeries(p, A.months);
  const actualNow = idx >= 0 ? actual[idx] : null;
  const labels = A.months.map(m => fmonth(m + '-01'));
  const rows = [['Total income', 'income'], ['Total expenses', 'expense'], ['Net cash from budget', 'net'], ['Capital & project cashflows', 'projects'], ['Net cash flow', 'netFlow'], ['Opening cash', 'opening'], ['Closing cash', 'closing']];
  const years = sumA.map(x => x.year);
  return `
    <div class="kpis">
      <div class="kpi accent"><small>${esc(s.name)} · cash at ${fmonth(A.months.at(-1) + '-01')}</small><b>${money(A.closing.at(-1), c)}</b><span>${esc(o.name)}: ${money(B.closing.at(-1), c)}</span></div>
      <div class="kpi"><small>Lowest month (${esc(s.name)})</small><b class="${low.v < 0 ? 'neg' : ''}">${money(low.v, c)}</b><span>${fmonth(A.months[low.i] + '-01')}${low.v < 5000 ? ' · tight' : ''}</span></div>
      <div class="kpi"><small>Net from budget ${years[0]}</small><b class="${sumA[0].net < 0 ? 'neg' : ''}">${money(sumA[0].net, c)}</b><span>${esc(o.name)}: ${money(sumB[0].net, c)}</span></div>
      <div class="kpi"><small>${idx >= 0 ? `Cash now vs plan (${fmonth(now + '-01')})` : idx < 0 && now < A.months[0] ? `Plan starts ${fmonth(A.months[0] + '-01')}` : 'Plan period ended'}</small>
        ${idx >= 0 && actualNow != null ? `<b class="${actualNow < A.closing[idx] ? 'neg' : 'pos'}">${money(actualNow - A.closing[idx], c)}</b><span>${money(actualNow, c)} in the bank · plan ${money(A.closing[idx], c)}</span>` : `<b>${money(p.openingCash, c)}</b><span>${esc(p.openingNote || 'opening cash in the plan')}</span>`}</div>
    </div>
    <section class="card"><div class="card-head"><h2>Cash balance month by month</h2><span class="muted small">closing bank balance at each month end</span></div>
      ${multiLineChart(labels, [{ name: p.scenarios[0].name, color: COLORS[0], values: PL.computePlan(p, p.scenarios[0].id).closing }, { name: p.scenarios[1].name, color: COLORS[1], values: PL.computePlan(p, p.scenarios[1].id).closing }, ...(actual.some(v => v != null) ? [{ name: 'Actual (bank accounts)', color: COLORS[2], values: actual }] : [])], { cur: c, height: 240 })}
    </section>
    <section class="card flush"><div class="card-head pad"><h2>Annual summary</h2><span class="muted small">NZD · whole dollars</span></div>
        <div class="scroll"><table class="t summary"><thead><tr><th></th>${p.scenarios.map(x => `<th class="num" colspan="${years.length}">${esc(x.name)}</th>`).join('')}</tr>
          <tr><th></th>${p.scenarios.map(() => years.map(y => `<th class="num">${y}</th>`).join('')).join('')}</tr></thead><tbody>
          ${rows.map(([label, k]) => `<tr class="${k === 'net' || k === 'netFlow' ? 'total' : k === 'closing' ? 'grand' : ''}"><td>${label}</td>${p.scenarios.map(x => PL.annualSummary(p, x.id).map(a => `<td class="num ${a[k] < 0 ? 'neg' : ''}">${w(a[k])}</td>`).join('')).join('')}</tr>`).join('')}
        </tbody></table></div></section>
    <section class="card"><div class="card-head"><h2>Capital & project cashflows</h2><span class="muted small">same in both budgets</span></div>
      ${projectList(p)}</section>`;
}

function projectList(p) {
  const c = cur();
  const flows = p.projects.flatMap(pr => pr.flows.map(f => ({ pr, f }))).sort((a, b) => a.f.month.localeCompare(b.f.month));
  if (!flows.length) return '<p class="muted">No one-off flows in the plan.</p>';
  return `<div class="scroll"><table class="t compact"><thead><tr><th>Month</th><th>Item</th><th class="num">Planned</th><th class="num">Actual</th><th></th></tr></thead><tbody>
    ${flows.map(({ pr, f }) => { const done = f.actual != null && f.actual !== ''; const late = !done && f.month < thisMonth(); return `<tr><td>${fmonth(f.month + '-01')}</td><td>${esc(pr.name)}</td><td class="num ${f.amount < 0 ? 'neg' : ''}">${money(f.amount, c)}</td>
      <td class="num">${done ? `${money(f.actual, c)}${Math.abs(f.actual - f.amount) > 1 ? ` <small class="${f.actual < f.amount ? 'neg' : 'pos'}">${money(f.actual - f.amount, c)}</small>` : ' ✓'}` : late ? '<small class="warn-text">overdue?</small>' : '<small class="muted">expected</small>'}</td>
      <td class="num"><button class="btn small ghost" data-act="flow" data-p="${pr.id}" data-f="${f.id}">${done ? 'Edit' : 'Record'}</button></td></tr>`; }).join('')}
    <tr class="total"><td colspan="2">Total</td><td class="num">${money(flows.reduce((s, x) => s + Number(x.f.amount), 0), c)}</td><td class="num">${money(flows.reduce((s, x) => s + Number(x.f.actual || 0), 0), c)}</td><td></td></tr></tbody></table></div>
    <p class="muted small">Record what actually happened (amount and date) as each sale, payment or investment settles.</p>`;
}

// ---------- monthly ----------
function monthly(p) {
  const s = sc(), M = PL.computePlan(p, s.id);
  const years = PL.planYears(p);
  const y = years.includes(Number(app.ui.cfYear)) ? Number(app.ui.cfYear) : years.find(x => String(x) === thisMonth().slice(0, 4)) || years[0];
  const idx = M.months.map((m, i) => m.startsWith(String(y)) ? i : -1).filter(i => i >= 0);
  const actual = actualCashSeries(p, M.months);
  const row = (label, arr, cls = '', total = true) => `<tr class="${cls}"><td>${label}</td>${idx.map(i => `<td class="num ${arr[i] < 0 ? 'neg' : ''}">${w(arr[i])}</td>`).join('')}<td class="num"><b>${total ? w(idx.reduce((a, i) => a + arr[i], 0)) : ''}</b></td></tr>`;
  return `
    <div class="toolbar">${years.map(x => `<button class="btn small ${x === y ? 'primary' : 'ghost'}" data-act="year" data-y="${x}">${x}</button>`).join('')}<span class="muted small">${esc(s.name)} · NZD · whole dollars</span></div>
    <section class="card flush"><div class="scroll"><table class="t monthly">
      <thead><tr><th>${y}</th>${idx.map(i => `<th class="num">${fmonth(M.months[i] + '-01').split(' ')[0]}</th>`).join('')}<th class="num">Year</th></tr></thead><tbody>
      <tr class="sec"><td colspan="${idx.length + 2}">Income</td></tr>
      ${M.lines.filter(l => l.line.kind === 'income' && l.values.some(v => v)).map(l => row(esc(l.line.name), l.values)).join('')}
      ${row('Total income', M.income, 'total')}
      <tr class="sec"><td colspan="${idx.length + 2}">Expenses</td></tr>
      ${M.lines.filter(l => l.line.kind === 'expense' && l.values.some(v => v)).map(l => row(esc(l.line.name), l.values)).join('')}
      ${row('Total expenses', M.expense, 'total')}
      ${row('Net cash from budget', M.net, 'total')}
      <tr class="sec"><td colspan="${idx.length + 2}">Capital & project cashflows</td></tr>
      ${M.projects.filter(x => x.values.some(v => v)).map(x => row(esc(x.project.name), x.values)).join('')}
      ${row('Net cash flow', M.netFlow, 'total')}
      ${row('Opening cash', M.opening, '', false)}
      ${row('Closing cash', M.closing, 'grand', false)}
      ${actual.some((v, i) => v != null && idx.includes(i)) ? `<tr class="actual"><td>Actual bank balance</td>${idx.map(i => `<td class="num">${actual[i] == null ? '' : w(actual[i])}</td>`).join('')}<td></td></tr>
        <tr class="sub"><td>Difference</td>${idx.map(i => `<td class="num ${actual[i] != null && actual[i] < M.closing[i] ? 'neg' : 'pos'}">${actual[i] == null ? '' : w(actual[i] - M.closing[i])}</td>`).join('')}<td></td></tr>` : ''}
    </tbody></table></div></section>`;
}

// ---------- plan vs actual ----------
function track(p) {
  const c = cur(), s = sc(), months = PL.planMonths(p);
  const now = thisMonth();
  const def = months.includes(now) ? now : now < months[0] ? months[0] : months.at(-1);
  const m = months.includes(app.ui.cfMonth) ? app.ui.cfMonth : def;
  const period = app.ui.cfPeriod || 'month';
  const yearStart = months.find(x => x.startsWith(m.slice(0, 4)));
  const rows = period === 'month' ? PL.trackMonth(p, D(), P(), s.id, m) : PL.trackRange(p, D(), P(), s.id, period === 'ytd' ? yearStart : months[0], m);
  const startOf = period === 'month' ? m : period === 'ytd' ? yearStart : months[0];
  const future = startOf > now;
  if (future) rows.forEach(r => { r.actual = null; });
  const label = period === 'month' ? fmonth(m + '-01') : period === 'ytd' ? `${fmonth(yearStart + '-01')} – ${fmonth(m + '-01')}` : `${fmonth(months[0] + '-01')} – ${fmonth(m + '-01')}`;
  const acctName = id => { const a = L.byId(D().accounts, id); return a ? a.name : '?'; };
  const section = kind => {
    const list = rows.filter(r => r.group.kind === kind && (r.planned || r.actual));
    const tp = list.reduce((a, r) => a + r.planned, 0), ta = list.reduce((a, r) => a + (r.actual || 0), 0);
    return `<tr class="sec"><td colspan="5">${kind === 'income' ? 'Income' : 'Spending'}</td></tr>
      ${list.map(r => { const diff = r.actual == null ? null : (kind === 'income' ? r.actual - r.planned : r.planned - r.actual); const pctUsed = r.planned ? (r.actual || 0) / r.planned * 100 : 0;
        return `<tr><td>${esc(r.group.lines.map(l => l.name).join(' + '))}<br><small class="muted">${r.group.accountIds.length ? esc(r.group.accountIds.map(acctName).join(', ')) : `<a href="#" data-act="link" data-line="${r.group.lines[0].id}">Link an account to track this</a>`}</small></td>
          <td class="num">${money(r.planned, c)}</td><td class="num">${r.actual == null ? '<span class="muted">—</span>' : money(r.actual, c)}</td>
          <td class="num ${diff == null ? '' : diff < 0 ? 'neg' : 'pos'}">${diff == null ? '' : money(diff, c)}</td><td style="width:140px">${r.actual == null ? '' : progress(pctUsed, kind === 'income' ? { warn: 1000, over: 1000 } : {})}</td></tr>`; }).join('')}
      <tr class="total"><td>Total ${kind === 'income' ? 'income' : 'spending'}</td><td class="num">${money(tp, c)}</td><td class="num">${money(ta, c)}</td><td class="num ${(kind === 'income' ? ta - tp : tp - ta) < 0 ? 'neg' : 'pos'}">${money(kind === 'income' ? ta - tp : tp - ta, c)}</td><td></td></tr>`;
  };
  const unlinked = rows.filter(r => !r.group.accountIds.length && r.planned).length;
  return `
    <div class="toolbar"><select id="cf-month">${options(months.map(x => ({ id: x, name: fmonth(x + '-01') })), m)}</select>
      <div class="seg">${[['month', 'Month'], ['ytd', 'Year to date'], ['all', 'Plan to date']].map(([k, v]) => `<button class="${k === period ? 'on' : ''}" data-act="period" data-p="${k}">${v}</button>`).join('')}</div>
      <span class="grow"></span><button class="btn small" data-act="to-budgets">Use ${esc(s.name)} as monthly budgets</button></div>
    ${future ? `<div class="banner">${fmonth(startOf + '-01')} hasn't happened yet, so this shows the plan only. Actuals appear here as you import and reconcile bank statements.</div>` : ''}
    ${unlinked ? `<div class="banner warn">${unlinked} plan line${unlinked === 1 ? ' isn\'t' : 's aren\'t'} linked to an account yet, so there's nothing to compare them with.</div>` : ''}
    <section class="card flush"><div class="card-head pad"><h2>${esc(s.name)} vs actual · ${label}</h2><span class="muted small">Actuals come from reconciled bank transactions, bills and journals</span></div>
      <table class="t"><thead><tr><th>Plan line</th><th class="num">Planned</th><th class="num">Actual</th><th class="num">Better / (worse)</th><th></th></tr></thead><tbody>
      ${section('income')}${section('expense')}</tbody></table></section>`;
}

// ---------- assumptions ----------
function assumptions(p) {
  const d = D();
  return `
    <form data-form="plan-settings" class="card"><h2>Assumptions</h2>
      <div class="form-grid four">
        <label>Opening cash<input type="number" step="0.01" name="openingCash" value="${esc(p.openingCash)}"></label>
        <label>Plan starts<input type="month" name="start" value="${esc(p.start)}"></label>
        <label>Months<input type="number" name="months" min="1" max="120" value="${esc(p.months)}"></label>
        <label>Base year for amounts<input type="number" name="baseYear" value="${esc(p.baseYear)}"></label>
        <label>General inflation %<input type="number" step="0.1" name="g_general" value="${esc(+(p.growth.general * 100).toFixed(4))}"></label>
        <label>Rates & insurance increase %<input type="number" step="0.1" name="g_rates" value="${esc(+(p.growth.rates * 100).toFixed(4))}"></label>
        <label>Rental income growth %<input type="number" step="0.1" name="g_rental" value="${esc(+(p.growth.rental * 100).toFixed(4))}"></label>
        <label>Note on opening cash<input name="openingNote" value="${esc(p.openingNote || '')}"></label>
        ${p.scenarios.map((s, i) => `<label>Scenario ${i + 1} name<input name="sc_${s.id}" value="${esc(s.name)}"></label>`).join('')}
      </div><div class="rec-foot"><span class="muted small">Monthly amount = annual base × (1 + growth)<sup>year − ${esc(p.baseYear)}</sup> ÷ 12, from each line's start month.</span><span class="grow"></span><button class="btn primary">Save assumptions</button></div></form>
    <section class="card flush"><div class="card-head pad"><h2>Budget lines</h2><button class="btn small primary" data-act="line">Add line</button></div>
      <div class="scroll"><table class="t"><thead><tr><th>Line</th><th class="num">${esc(p.scenarios[0].name)} (annual)</th><th class="num">${esc(p.scenarios[1].name)} (annual)</th><th>Growth</th><th>Starts</th><th>Tracked against</th></tr></thead><tbody>
      ${['income', 'expense'].map(k => `<tr class="sec"><td colspan="6">${k === 'income' ? 'Income' : 'Expenses'}</td></tr>${p.lines.filter(l => l.kind === k).map(l => `<tr class="click" data-act="line" data-id="${l.id}"><td>${esc(l.name)}</td><td class="num">${w(l.amounts.b1)}</td><td class="num">${w(l.amounts.b2)}</td><td class="muted">${typeof l.growth === 'number' ? `${(l.growth * 100).toFixed(1)}%` : esc(PL.GROWTH.find(g => g.id === l.growth)?.name || 'Held flat')}</td><td class="muted">${l.start ? fmonth(l.start + '-01') : ''}</td><td class="muted">${esc((l.accountIds || []).map(id => L.byId(d.accounts, id)?.name).filter(Boolean).join(', ') || '—')}</td></tr>`).join('')}`).join('')}
      </tbody></table></div></section>
    <section class="card"><div class="card-head"><h2>Capital & project cashflows</h2><button class="btn small primary" data-act="flow-new">Add flow</button></div>${projectList(p)}</section>
    <section class="card"><h2>Remove plan</h2><p class="muted small">Deletes the plan from this dashboard (your bank transactions and accounts stay). You can import the spreadsheet again at any time.</p><button class="btn small danger" data-act="remove">Remove plan</button></section>`;
}

function lineModal(line) {
  const p = plan(), d = D();
  modal({
    title: line ? 'Edit budget line' : 'Add budget line',
    body: `<div class="form-grid">
      <label class="span2">Name<input name="name" required value="${esc(line?.name || '')}"></label>
      <label>Type<select name="kind">${options([{ id: 'income', name: 'Income' }, { id: 'expense', name: 'Expense' }], line?.kind || 'expense')}</select></label>
      <label>Growth<select name="growth">${options(PL.GROWTH, typeof line?.growth === 'string' ? line.growth : 'flat')}</select></label>
      ${p.scenarios.map(s => `<label>${esc(s.name)} — annual amount (${esc(p.baseYear)} base)<input type="number" step="0.01" name="amt_${s.id}" value="${esc(line?.amounts?.[s.id] ?? 0)}"></label>`).join('')}
      <label>Starts (optional)<input type="month" name="start" value="${esc(line?.start || '')}"></label>
      <label>Track against account<select name="accountId">${accountOptions(d, line?.accountIds?.[0], { blank: "— don't track —" })}</select></label></div>`,
    danger: line ? 'Delete' : null,
    onDanger: () => commit(dd => { dd.cashPlan.lines = dd.cashPlan.lines.filter(l => l.id !== line.id); }, 'Line deleted'),
    onSubmit: v => commit(dd => {
      const o = { name: v.name, kind: v.kind, growth: v.growth, start: v.start || null, amounts: Object.fromEntries(p.scenarios.map(s => [s.id, Number(v[`amt_${s.id}`]) || 0])), accountIds: v.accountId ? [v.accountId] : [] };
      if (line) Object.assign(dd.cashPlan.lines.find(l => l.id === line.id), o); else dd.cashPlan.lines.push({ id: L.uid(), ...o });
    }, 'Saved'),
  });
}

function flowModal(prId, fId) {
  const p = plan();
  const pr = p.projects.find(x => x.id === prId), f = pr?.flows.find(x => x.id === fId);
  modal({
    title: f ? `${pr.name} · ${fmonth(f.month + '-01')}` : 'Add capital / project flow',
    body: `<div class="form-grid">
      ${f ? '' : `<label class="span2">Item<input name="name" list="cf-projects" required placeholder="e.g. Property sale"><datalist id="cf-projects">${p.projects.map(x => `<option value="${esc(x.name)}">`).join('')}</datalist></label>`}
      <label>Planned month<input type="month" name="month" required value="${esc(f?.month || thisMonth())}"></label>
      <label>Planned amount (+ in, − out)<input type="number" step="0.01" name="amount" required value="${esc(f?.amount ?? '')}"></label>
      <label>Actual amount<input type="number" step="0.01" name="actual" value="${esc(f?.actual ?? '')}" placeholder="when it happens"></label>
      <label>Actual date<input type="date" name="actualDate" value="${esc(f?.actualDate || '')}"></label>
      <label class="span2">Notes<input name="note" value="${esc(f?.note || '')}"></label></div>`,
    danger: f ? 'Delete' : null,
    onDanger: () => commit(dd => { const x = dd.cashPlan.projects.find(y => y.id === prId); x.flows = x.flows.filter(y => y.id !== fId); }, 'Deleted'),
    onSubmit: v => commit(dd => {
      const o = { month: v.month, amount: Number(v.amount) || 0, actual: v.actual === '' ? null : Number(v.actual), actualDate: v.actualDate || null, note: v.note };
      if (f) { Object.assign(dd.cashPlan.projects.find(y => y.id === prId).flows.find(y => y.id === fId), o); return; }
      let x = dd.cashPlan.projects.find(y => y.name.toLowerCase() === v.name.trim().toLowerCase());
      if (!x) { x = { id: L.uid(), name: v.name.trim(), flows: [] }; dd.cashPlan.projects.push(x); }
      x.flows.push({ id: L.uid(), ...o });
    }, 'Saved'),
  });
}

// ---------- view ----------
export default {
  title: 'Cashflow plan',
  render([tab]) {
    const p = plan();
    if (!p) return `<div class="page-head"><div><h1>Cashflow plan</h1><p class="muted">A multi-year plan with scenarios (for example "Budget 1" vs "Budget 2"), tracked month by month against the bank.</p></div></div>
      ${empty('Import your cashflow forecast', 'Upload the Excel workbook (.xlsx) with the Assumptions and Project Cashflows sheets. It is read in your browser and saved only in this dashboard\'s private storage.', '<button class="btn primary" data-act="import">Import spreadsheet</button> <button class="btn ghost" data-act="blank">Start a blank plan</button>')}`;
    app.ui.cfTab = TABS[tab] ? tab : 'overview';
    const body = { overview, monthly, track, assumptions }[app.ui.cfTab](p);
    return head(p) + body;
  },
  actions: {
    import: () => pickFile(),
    blank: () => commit(dd => { const y = Number(L.todayISO().slice(0, 4)); dd.cashPlan = { id: L.uid(), name: 'Cashflow plan', description: '', baseYear: y, start: `${y + 1}-01`, months: 36, openingCash: 0, growth: { general: 0.03, rates: 0.05, rental: 0.03 }, scenarios: [{ id: 'b1', name: 'Budget 1' }, { id: 'b2', name: 'Budget 2' }], active: 'b1', lines: [], projects: [] }; }, 'Plan created'),
    scenario: el => { app.ui.cfScenario = el.dataset.id; rerender(); },
    year: el => { app.ui.cfYear = Number(el.dataset.y); rerender(); },
    period: el => { app.ui.cfPeriod = el.dataset.p; rerender(); },
    line: el => lineModal(el.dataset.id ? plan().lines.find(l => l.id === el.dataset.id) : null),
    link: el => lineModal(plan().lines.find(l => l.id === el.dataset.line)),
    flow: el => flowModal(el.dataset.p, el.dataset.f),
    'flow-new': () => flowModal(),
    remove: async () => { if (await confirmBox('Remove the cashflow plan from this dashboard?', { danger: true, ok: 'Remove' })) commit(dd => { delete dd.cashPlan; }, 'Plan removed'); },
    'to-budgets': async () => {
      const p = plan(), s = sc();
      const m = PL.planMonths(p).includes(thisMonth()) ? thisMonth() : p.start;
      const per = {};
      for (const l of p.lines) { const a = l.accountIds?.[0]; if (!a) continue; const acct = L.byId(D().accounts, a); if (!acct || !L.ACCOUNT_TYPES[acct.type]?.pl) continue; per[a] = (per[a] || 0) + PL.lineMonth(p, l, s.id, m); }
      if (!await confirmBox(`Replace your monthly budgets with ${s.name} amounts for ${fmonth(m + '-01')} (${Object.keys(per).length} categories)?`, { ok: 'Replace budgets' })) return;
      commit(dd => { dd.budgets = Object.entries(per).filter(([, v]) => v).map(([accountId, v]) => ({ accountId, monthly: L.r2(v) })); }, 'Budgets updated');
    },
    csv: () => {
      const p = plan(), s = sc(), M = PL.computePlan(p, s.id);
      const rows = [['Line', ...M.months]];
      const add = (name, arr) => rows.push([name, ...arr.map(v => L.r2(v))]);
      M.lines.forEach(l => add(`${l.line.kind === 'income' ? 'Income' : 'Expense'}: ${l.line.name}`, l.values));
      add('Total income', M.income); add('Total expenses', M.expense); add('Net cash from budget', M.net);
      M.projects.forEach(x => add(`Capital: ${x.project.name}`, x.values));
      add('Net cash flow', M.netFlow); add('Opening cash', M.opening); add('Closing cash', M.closing);
      download(`cashflow-${s.name.replace(/\W+/g, '-').toLowerCase()}.csv`, csv(rows));
    },
  },
  forms: {
    'plan-settings': f => {
      const v = Object.fromEntries(new FormData(f));
      commit(dd => {
        const p = dd.cashPlan;
        Object.assign(p, { openingCash: Number(v.openingCash) || 0, start: v.start || p.start, months: Math.max(1, Math.min(120, Number(v.months) || p.months)), baseYear: Number(v.baseYear) || p.baseYear, openingNote: v.openingNote,
          growth: { general: (Number(v.g_general) || 0) / 100, rates: (Number(v.g_rates) || 0) / 100, rental: (Number(v.g_rental) || 0) / 100 } });
        p.scenarios.forEach(s => { if (v[`sc_${s.id}`]) s.name = v[`sc_${s.id}`]; });
      }, 'Assumptions saved');
    },
  },
  onChange(e) { if (e.target.id === 'cf-month') { app.ui.cfMonth = e.target.value; rerender(); } },
};

// Small card for the family dashboard
export function dashboardCard() {
  const p = plan(); if (!p) return '';
  const c = cur(), s = sc(), M = PL.computePlan(p, s.id), now = thisMonth(), i = M.months.indexOf(now);
  const t = i >= 0 ? PL.trackMonth(p, D(), P(), s.id, now) : [];
  const spendP = t.filter(r => r.group.kind === 'expense').reduce((a, r) => a + r.planned, 0), spendA = t.filter(r => r.group.kind === 'expense').reduce((a, r) => a + (r.actual || 0), 0);
  return `<section class="card"><div class="card-head"><h2>Cashflow plan · ${esc(s.name)}</h2><a class="link" href="#/${app.dash}/cashflow">Open</a></div>
    ${multiLineChart(M.months.map(m => fmonth(m + '-01')), p.scenarios.map((x, j) => ({ name: x.name, color: COLORS[j], values: PL.computePlan(p, x.id).closing })), { cur: c, height: 160 })}
    <table class="t compact"><tbody>
      <tr><td>Cash at ${fmonth(M.months.at(-1) + '-01')}</td><td class="num">${money(M.closing.at(-1), c)}</td></tr>
      ${i >= 0 ? `<tr><td>Planned cash at end of ${fmonth(now + '-01')}</td><td class="num">${money(M.closing[i], c)}</td></tr><tr><td>Spending this month vs plan</td><td class="num ${spendA > spendP ? 'neg' : ''}">${money(spendA, c)} / ${money(spendP, c)}</td></tr>` : `<tr><td>Plan starts</td><td class="num">${fmonth(M.months[0] + '-01')}</td></tr>`}
    </tbody></table></section>`;
}
