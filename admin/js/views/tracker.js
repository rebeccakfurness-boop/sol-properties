// Berryman Family — budget tracker. The family's "Personal Budget" spreadsheet
// (annual budget per line, actual spending month by month), kept up to date from
// bank statements coded to each line. Lines are tied to accounts, and accounts to
// Mark / Elizabeth / Joint / the Trust, so the same coding feeds the IR3 / IR6.
import { app, P, cur, commit, rerender } from '../state.js';
import * as L from '../ledger.js';
import * as T from '../tracker.js';
import * as PL from '../plan.js';
import { readXlsx } from '../xlsx.js';
import { IRD_CATEGORIES } from '../nztax.js';
import { esc, money, fmonth, fdate, modal, confirmBox, options, accountOptions, toast, download, csv, progress, empty } from '../ui.js';
import { entityOptions } from './yearend.js';

const D = () => app.data;
const TR = () => D().tracker;
const whole = new Intl.NumberFormat('en-US', { maximumFractionDigits: 0 });
const w = n => { const v = Math.round(Number(n) || 0); return v === 0 ? '–' : (v < 0 ? `(${whole.format(-v)})` : whole.format(v)); };
const TABS = { overview: 'Budget vs actual', statements: 'Bank statements', coding: 'Lines & coding' };
const ENT = { mark: 'Mark', liz: 'Elizabeth', joint: 'Joint', trust: 'Trust' };
const thisMonth = () => L.todayISO().slice(0, 7);
const period = () => { const t = TR(); return t.periods.find(p => p.id === (app.ui.trPeriod || t.active)) || t.periods.find(p => p.id === t.active) || t.periods[0]; };
const acct = id => L.byId(D().accounts, id);
const owner = l => acct(l.accountId)?.entityId || 'joint';
const irdName = id => IRD_CATEGORIES.find(c => c.id === id)?.name || '';
const taxLine = l => { const a = acct(l.accountId); return a && a.ird && !['private', 'excluded'].includes(a.ird) ? a.ird : null; };

// ---------- import ----------
async function importFile(file) {
  if (!/\.xlsx$/i.test(file.name)) { toast('Choose an Excel .xlsx file', 'warn'); return; }
  let wb, periods, position;
  try { wb = await readXlsx(await file.arrayBuffer()); periods = T.periodsFromWorkbook(wb); position = T.positionFromWorkbook(wb); }
  catch (err) { console.error(err); toast(`Couldn't read that spreadsheet: ${err.message}`, 'error'); return; }
  if (!periods.length) { toast('No "Personal Budget" sheet with month columns found in that workbook', 'warn'); return; }
  const d = D(), c = cur();
  const active = periods[0], history = periods.slice(1);
  const prevLines = (d.tracker?.periods || []).flatMap(p => p.lines);
  const sugg = T.suggestCoding(d, active.lines).map(s => {
    const old = prevLines.find(l => T.norm(l.name) === T.norm(s.line.name) && l.accountId && acct(l.accountId));
    return old ? { ...s, accountId: old.accountId, create: null, entityId: acct(old.accountId).entityId || s.entityId } : s;
  });
  const banks = active.checks.map(ch => ({ ...T.guessBank(ch.name), months: ch.months, existing: d.bankAccounts.find(b => T.norm(b.name) === T.norm(ch.name)) }));
  const nw = (position?.items || []).map(x => ({ ...x, existing: d.assets.some(a => T.norm(a.name) === T.norm(x.name)) }));
  const rulesN = sugg.filter(s => s.rule || s.amount).length;
  const ver = periods.map(p => ({ p, v: T.verifyPeriod(p) }));
  const filledTotal = l => Object.values(l.actual).reduce((s, x) => s + x.v, 0);
  const CUR = ['NZD', 'IDR', 'AUD', 'USD'];
  modal({
    title: 'Import budget spreadsheet', wide: true,
    body: `
      <p>Found ${periods.length} budget sheet${periods.length === 1 ? '' : 's'}. ${ver.map(({ p, v }) => `<br><b>${esc(p.sheet.trim())}</b> — ${p.lines.length} lines, ${fmonth(p.start + '-01')} to ${fmonth(T.monthsOf(p).at(-1) + '-01')}${v.rows.length ? (v.ok ? ` <span class="pos">✓ every month's income and expense totals match the sheet</span>` : ` <span class="warn-text">⚠ ${v.rows.filter(r => !r.ok).length} monthly totals differ from the sheet</span>`) : ''}`).join('')}</p>
      <h4>${esc(active.name)}: code each line to an account</h4>
      <p class="muted small">Bank lines you code to these accounts fill in the budget automatically, and the owner decides whose tax return they go on.</p>
      <div class="scroll" style="max-height:42vh"><table class="t lines"><thead><tr><th>Line</th><th class="num">Annual budget</th><th class="num">Actual so far</th><th>Account</th><th>Owner (for tax)</th></tr></thead><tbody>
        ${sugg.map((s, i) => `<tr><td>${esc(s.line.name)}${s.line.note ? `<br><small class="muted">${esc(s.line.note)}</small>` : ''}${s.check.length ? `<br><small class="warn-text">${esc(s.check[0])}</small>` : ''}</td>
          <td class="num">${w(s.line.annual)}</td><td class="num">${w(filledTotal(s.line))}</td>
          <td><select name="acc${i}">${s.create ? `<option value="__new" selected>+ New: ${esc(s.create.name)}</option>` : ''}<option value="">— don't track —</option>${accountOptions(d, s.accountId, { blank: null, types: ['revenue', 'other_income', 'expense', 'direct_cost', 'liability', 'current_liability', 'current_asset', 'fixed_asset'] })}</select></td>
          <td><select name="ent${i}">${entityOptions(d, s.entityId, { blank: null })}</select></td></tr>`).join('')}
      </tbody></table></div>
      ${banks.length ? `<h4>Bank accounts, cards and cash (from the "To accountant" list)</h4><table class="t compact"><tbody>
        ${banks.map((b, i) => b.existing ? `<tr><td colspan="4">✓ ${esc(b.name)} <small class="muted">already set up</small></td></tr>` : `<tr><td><label class="chk-inline"><input type="checkbox" name="bk${i}" checked> ${esc(b.name)}</label></td>
          <td><select name="bkcur${i}">${options(CUR.map(x => ({ id: x, name: x })), b.currency)}</select></td><td><select name="bkent${i}">${entityOptions(d, b.entityId, { blank: null })}</select></td><td class="muted small">${b.months.length} month${b.months.length === 1 ? '' : 's'} marked sent</td></tr>`).join('')}</tbody></table>
        <p class="muted small">Opening balances start at 0 — enter each account's balance at 31 March 2026 (start of the NZ tax year) on the Bank accounts page.</p>` : ''}
      ${nw.length ? `<h4>Net worth (${esc(position.sheet)} at ${fdate(position.asOf)})</h4><table class="t compact"><tbody>
        ${nw.map((x, i) => `<tr><td><label class="chk-inline"><input type="checkbox" name="nw${i}" ${x.existing ? '' : 'checked'}> ${esc(x.name)}</label>${x.notes ? ` <small class="muted">${esc(x.notes)}</small>` : ''}${x.existing ? ' <small class="muted">(already listed)</small>' : ''}</td><td class="num ${x.kind === 'liability' ? 'neg' : ''}">${x.kind === 'liability' ? '−' : ''}${money(x.value, c)}</td></tr>`).join('')}</tbody></table>
        <p class="muted small">Cash isn't added here — it comes from your bank accounts.</p>` : ''}
      <h4>Options</h4>
      ${rulesN ? `<label class="chk-inline"><input type="checkbox" name="rules" checked> Add ${rulesN} bank rules so common shops and payees code themselves (Countdown, Pepito, Grab, Pertamina, Spotify${sugg.some(x => x.amount) ? `, rent at ${sugg.filter(x => x.amount).map(x => money(x.amount, c)).join(' / ')}` : ''}…)</label><br>` : ''}
      ${history.length ? `<label class="chk-inline"><input type="checkbox" name="hist" checked> Also bring in ${history.map(p => esc(p.sheet.trim())).join(', ')} so you can compare with earlier years</label><br>` : ''}
      <label class="chk-inline"><input type="checkbox" name="budgets" checked> Set the monthly Budgets page from these annual budgets</label>
      <p class="muted small">Your figures are saved only in this dashboard's private storage, not in the website's code.${d.tracker ? ' <b>Re-importing replaces the spreadsheet figures</b>; your account coding and month settings are kept.' : ''}</p>`,
    submit: 'Import',
    onSubmit: v => commit(dd => {
      const taken = new Set();
      // accounts for each line
      sugg.forEach((s, i) => {
        const choice = v[`acc${i}`], ent = v[`ent${i}`] || 'joint';
        let id = choice || null;
        if (choice === '__new') {
          const code = T.nextCode(dd, s.create.type, taken); taken.add(code);
          id = 'a' + L.uid();
          dd.accounts.push({ id, code, name: s.create.name, type: s.create.type, ...(s.create.ird ? { ird: s.create.ird } : {}) });
        }
        s.line.accountId = id;
        const a = id && L.byId(dd.accounts, id);
        if (a && a.type !== 'bank') {
          if (ent && ent !== 'joint') a.entityId = ent; else delete a.entityId;
          // an existing account with no tax category picks up the standard one (e.g. mortgage interest → rental expense)
          if (s.ird && s.ird !== 'private' && (!a.ird || a.ird === 'private') && L.ACCOUNT_TYPES[a.type]?.pl) a.ird = s.ird;
        }
      });
      dd.accounts.sort((a, b) => a.code.localeCompare(b.code));
      // history lines borrow the coding of same-named current lines
      const keep = v.hist ? history : [];
      for (const p of keep) for (const l of p.lines) {
        const same = active.lines.find(x => T.norm(x.name) === T.norm(l.name) || T.norm(x.name).replace(/s$/, '') === T.norm(l.name).replace(/s$/, ''));
        l.accountId = same?.accountId || null;
      }
      // bank accounts
      dd.statementLog = dd.statementLog || {};
      banks.forEach((b, i) => {
        let bank = b.existing && L.byId(dd.bankAccounts, b.existing.id);
        if (!bank && v[`bk${i}`]) {
          const id = L.uid(), ledgerId = 'bk' + id;
          let n = 90; while (dd.accounts.some(a => a.code === String(n).padStart(3, '0'))) n++;
          dd.accounts.push({ id: ledgerId, code: String(n).padStart(3, '0'), name: b.name, type: 'bank' });
          bank = { id, ledgerAccountId: ledgerId, name: b.name, institution: b.institution, currency: v[`bkcur${i}`] || b.currency, kind: b.kind, openingBalance: 0, openingDate: '2026-03-31', entityId: v[`bkent${i}`] || b.entityId };
          dd.bankAccounts.push(bank);
        }
        if (bank) for (const m of b.months) (dd.statementLog[bank.id] = dd.statementLog[bank.id] || {})[m] = { ...(dd.statementLog[bank.id]?.[m] || {}), sent: true };
      });
      dd.accounts.sort((a, b) => a.code.localeCompare(b.code));
      // net worth
      nw.forEach((x, i) => { if (v[`nw${i}`]) dd.assets.push({ id: L.uid(), kind: x.kind, name: x.name, value: x.value, asOf: position.asOf, notes: x.notes }); });
      // bank rules
      if (v.rules) for (const s of sugg) {
        if (!s.line.accountId) continue;
        const exists = dd.rules.some(r => r.accountId === s.line.accountId && (r.match || '') === (s.rule || '') && (r.amount ?? null) === (s.amount ?? null));
        if (exists) continue;
        if (s.amount) dd.rules.push({ id: L.uid(), match: '', amount: s.amount, direction: 'in', accountId: s.line.accountId, taxRateId: 'none', contactId: null, lineName: s.line.name });
        else if (s.rule) dd.rules.push({ id: L.uid(), match: s.rule, direction: s.line.kind === 'income' ? 'in' : 'out', accountId: s.line.accountId, taxRateId: 'none', contactId: null, lineName: s.line.name });
      }
      // periods (replace those from the same sheets)
      const tr = dd.tracker || { periods: [], monthSource: {} };
      const incoming = [active, ...keep].map(p => { const old = tr.periods.find(x => x.sheet === p.sheet); return old ? { ...p, id: old.id } : p; });
      tr.periods = [...tr.periods.filter(x => !incoming.some(p => p.sheet === x.sheet)), ...incoming].sort((a, b) => b.start.localeCompare(a.start));
      tr.active = incoming[0].id;
      tr.fileName = file.name;
      dd.tracker = tr;
      app.ui.trPeriod = tr.active;
      if (v.budgets) setMonthlyBudgets(dd, incoming[0]);
    }, 'Budget imported'),
  });
}

function setMonthlyBudgets(dd, p) {
  const per = {};
  for (const l of p.lines) { const a = l.accountId && L.byId(dd.accounts, l.accountId); if (!a || !L.ACCOUNT_TYPES[a.type]?.pl || !l.annual) continue; per[a.id] = (per[a.id] || 0) + l.annual / 12; }
  dd.budgets = Object.entries(per).map(([accountId, v]) => ({ accountId, monthly: L.r2(v) }));
}

function pickFile() {
  const inp = document.createElement('input');
  inp.type = 'file'; inp.accept = '.xlsx';
  inp.onchange = () => inp.files[0] && importFile(inp.files[0]);
  inp.click();
}

// ---------- header ----------
function head(p) {
  const t = TR();
  return `<div class="page-head"><div><p class="eyebrow">Budget tracker${t.fileName ? ` · from ${esc(t.fileName)}` : ''}</p><h1>${esc(p.name)}</h1>
      <p class="muted">Annual budget per line, with actual money in and out each month — from your coded bank statements, or the spreadsheet figures for months before statements were loaded.</p></div>
    <div class="actions">${t.periods.length > 1 ? `<select id="tr-period">${options(t.periods.map(x => ({ id: x.id, name: `${x.sheet?.trim() || x.name} (${fmonth(x.start + '-01')}–${fmonth(T.monthsOf(x).at(-1) + '-01')})` })), p.id)}</select>` : ''}
      <button class="btn ghost" data-act="csv">Export CSV</button><button class="btn" data-act="import">Re-import spreadsheet</button></div></div>
    <div class="tabs wrap">${Object.entries(TABS).map(([k, v]) => `<a href="#/${app.dash}/tracker/${k}" class="${k === app.ui.trTab ? 'on' : ''}">${v}</a>`).join('')}</div>`;
}

// ---------- routine: the weekly / monthly update ----------
function routine(p) {
  const d = D(), postings = P();
  const banks = d.bankAccounts.filter(b => !b.archived);
  const unrec = d.bankTx.filter(t => t.status !== 'reconciled');
  const ruleable = unrec.filter(t => L.matchRule(d, t)).length;
  const last = b => d.bankTx.filter(t => t.bankAccountId === b.id).reduce((m, t) => t.date > m ? t.date : m, '');
  const stale = banks.filter(b => { const l = last(b); return !l || L.daysBetween(l, L.todayISO()) > 10; });
  const m = thisMonth(), prev = L.addMonths(m + '-01', -1).slice(0, 7);
  const unsent = banks.filter(b => !d.statementLog?.[b.id]?.[prev]?.sent);
  const week = T.recentByLine(d, postings, p, 7).filter(x => x.line.kind === 'expense').sort((a, b) => b.amount - a.amount);
  const step = (done, title, body) => `<li class="${done ? 'done' : ''}"><span class="chk ${done ? 'done' : ''}">${done ? '✓' : '○'}</span><div><b>${title}</b><br><span class="muted small">${body}</span></div></li>`;
  return `<section class="card"><div class="card-head"><h2>Weekly / monthly update</h2><span class="muted small">About 15 minutes a week keeps the budget, forecast and tax figures right</span></div>
    <ol class="routine">
      ${step(banks.length && !stale.length, '1. Import the latest statements', banks.length ? (stale.length ? `Not updated in the last 10 days: ${stale.map(b => `${esc(b.name)}${last(b) ? ` (to ${fdate(last(b))})` : ' (nothing yet)'}`).join(', ')}. <a href="#/${app.dash}/import">Import a statement</a>` : 'All accounts are up to date.') : `<a href="#/${app.dash}/bank">Add your bank accounts</a> first.`)}
      ${step(!unrec.length, '2. Code every line to a budget line', unrec.length ? `${unrec.length} line${unrec.length === 1 ? '' : 's'} to code${ruleable ? ` — <a href="#" data-act="apply-rules">code ${ruleable} automatically with bank rules</a>, then` : ''} <a href="#/${app.dash}/reconcile">code the rest</a>. Pick the owner (Mark, Elizabeth, Joint or Trust) when it isn't the usual one.` : 'Everything imported is coded.')}
      ${step(false, '3. Check the budget below', `Lines over budget are red. ${week.length ? `This week: ${week.slice(0, 4).map(x => `${esc(x.line.name)} ${money(x.amount, cur())}`).join(' · ')}` : ''}`)}
      ${step(banks.length && !unsent.length, `4. Send ${fmonth(prev + '-01')} statements to the accountant`, banks.length ? (unsent.length ? `Not yet ticked: ${unsent.map(b => esc(b.name)).join(', ')}. <a href="#/${app.dash}/tracker/statements">Tick them off</a>` : 'All ticked.') : '')}
    </ol></section>`;
}

// ---------- budget vs actual grid ----------
function overview(p) {
  const d = D(), c = cur(), postings = P();
  const G = T.grid(d, postings, TR(), p);
  const linked = new Set(p.lines.map(l => l.accountId).filter(Boolean));
  // spending coded to accounts that aren't on the budget (books months only)
  const other = G.months.map(m => {
    if (G.src[m] !== 'books') return 0;
    const pl = L.profitAndLoss(d, postings, m + '-01', L.monthEnd(m + '-01'));
    return L.r2([...pl.sections.expense, ...pl.sections.direct_cost].filter(x => !linked.has(x.account.id)).reduce((s, x) => s + x.amount, 0));
  });
  const otherIn = G.months.map(m => {
    if (G.src[m] !== 'books') return 0;
    const pl = L.profitAndLoss(d, postings, m + '-01', L.monthEnd(m + '-01'));
    return L.r2([...pl.sections.revenue, ...pl.sections.other_income].filter(x => !linked.has(x.account.id)).reduce((s, x) => s + x.amount, 0));
  });
  const now = G.through;
  const oTD = other.reduce((s, v, i) => s + (G.months[i] <= now ? v : 0), 0), oiTD = otherIn.reduce((s, v, i) => s + (G.months[i] <= now ? v : 0), 0);
  const t = G.totals;
  const incTD = t.incomeToDate + oiTD, expTD = t.expenseToDate + oTD;
  const cur0 = G.months.indexOf(now);
  const curSrc = cur0 >= 0 ? G.src[now] : null;
  const row = r => {
    const l = r.line, tl = taxLine(l), o = owner(l);
    const bad = r.variance < -1;
    return `<tr><td class="ln"><a href="#" data-act="line" data-id="${l.id}">${esc(l.name)}</a>${o !== 'joint' ? ` <span class="tag ${o}">${ENT[o] || o}</span>` : ''}${tl ? ` <span class="tag tax" title="${esc(irdName(tl))}">tax</span>` : ''}${!l.accountId ? ' <span class="tag warn" title="Not linked to an account, so bank lines can\'t fill it in">not coded</span>' : ''}</td>
      <td class="num">${w(l.annual)}</td><td class="num muted">${w(r.monthly)}</td><td class="num">${w(r.budgetToDate)}</td><td class="num"><b>${w(r.toDate)}</b></td>
      <td class="num ${bad ? 'neg' : r.variance > 1 ? 'pos' : ''}">${w(r.variance)}</td>
      ${r.values.map((v, i) => `<td class="num cell ${G.src[G.months[i]]} ${G.months[i] > now ? 'future' : ''}" data-act="cell" data-line="${l.id}" data-m="${G.months[i]}">${w(v)}</td>`).join('')}</tr>`;
  };
  const totalRow = (label, kind, annual, bud, td, vals, cls) => `<tr class="${cls}"><td>${label}</td><td class="num">${w(annual)}</td><td class="num muted">${w(annual / 12)}</td><td class="num">${w(bud)}</td><td class="num"><b>${w(td)}</b></td><td class="num ${(kind === 'income' ? td - bud : bud - td) < -1 ? 'neg' : 'pos'}">${w(kind === 'income' ? td - bud : bud - td)}</td>${vals.map(v => `<td class="num">${w(v)}</td>`).join('')}</tr>`;
  const inc = G.income.map((v, i) => v + otherIn[i]), exp = G.expense.map((v, i) => v + other[i]);
  return `
    ${routine(p)}
    <div class="kpis">
      <div class="kpi"><small>Income to date</small><b>${money(incTD, c)}</b><span>budget ${money(t.incomeBudgetToDate, c)}</span></div>
      <div class="kpi"><small>Spending to date</small><b class="${expTD > t.expenseBudgetToDate ? 'neg' : ''}">${money(expTD, c)}</b><span>budget ${money(t.expenseBudgetToDate, c)}</span></div>
      <div class="kpi accent"><small>Net to date</small><b>${money(incTD - expTD, c)}</b><span>budget ${money(t.incomeBudgetToDate - t.expenseBudgetToDate, c)} · full year ${money(t.annualIncome - t.annualExpense, c)}</span></div>
      <div class="kpi"><small>${cur0 >= 0 ? `${fmonth(now + '-01')} so far` : 'Months'}</small>${cur0 >= 0 ? `<b class="${exp[cur0] > t.annualExpense / 12 ? 'neg' : ''}">${money(exp[cur0], c)}</b><span>spent of ${money(t.annualExpense / 12, c)} monthly budget · ${curSrc === 'books' ? 'from bank' : 'from spreadsheet'}</span>` : `<b>${G.months.length}</b><span>${fmonth(G.months[0] + '-01')} – ${fmonth(G.months.at(-1) + '-01')}</span>`}</div>
    </div>
    <section class="card flush"><div class="card-head pad"><h2>Budget vs actual</h2><span class="muted small">NZD · whole dollars · (brackets) = over budget. Click a month heading to switch between <span class="srcdot books"></span> bank and <span class="srcdot manual"></span> spreadsheet figures; click a figure to see or change it.</span></div>
      <div class="scroll"><table class="t monthly tracker">
        <thead><tr><th></th><th class="num">Annual</th><th class="num">Monthly</th><th class="num">Budget to date</th><th class="num">Actual to date</th><th class="num">Better / (worse)</th>
          ${G.months.map(m => `<th class="num src ${G.src[m]}" data-act="src" data-m="${m}" title="${G.src[m] === 'books' ? 'From coded bank lines — click to use the spreadsheet figures' : 'From the spreadsheet — click to use coded bank lines'}">${fmonth(m + '-01')}<br><small>${G.src[m] === 'books' ? 'bank' : 'sheet'}</small></th>`).join('')}</tr></thead>
        <tbody>
          <tr class="sec"><td colspan="${G.months.length + 6}">Income</td></tr>
          ${G.rows.filter(r => r.line.kind === 'income').map(row).join('')}
          ${otherIn.some(v => v) ? `<tr class="sub"><td>Other income coded (not on the budget)</td><td></td><td></td><td></td><td class="num">${w(oiTD)}</td><td></td>${otherIn.map(v => `<td class="num">${w(v)}</td>`).join('')}</tr>` : ''}
          ${totalRow('Total income', 'income', t.annualIncome, t.incomeBudgetToDate, incTD, inc, 'total')}
          <tr class="sec"><td colspan="${G.months.length + 6}">Expenses</td></tr>
          ${G.rows.filter(r => r.line.kind === 'expense').map(row).join('')}
          ${other.some(v => v) ? `<tr class="sub"><td><a href="#" data-act="unbudgeted">Coded to accounts not on the budget</a></td><td></td><td></td><td></td><td class="num">${w(oTD)}</td><td></td>${other.map(v => `<td class="num">${w(v)}</td>`).join('')}</tr>` : ''}
          ${totalRow('Total expenses', 'expense', t.annualExpense, t.expenseBudgetToDate, expTD, exp, 'total')}
          <tr class="grand"><td>Net cash</td><td class="num">${w(t.annualIncome - t.annualExpense)}</td><td class="num muted">${w((t.annualIncome - t.annualExpense) / 12)}</td><td class="num">${w(t.incomeBudgetToDate - t.expenseBudgetToDate)}</td><td class="num"><b>${w(incTD - expTD)}</b></td><td></td>${inc.map((v, i) => `<td class="num ${v - exp[i] < 0 ? 'neg' : ''}">${w(v - exp[i])}</td>`).join('')}</tr>
        </tbody></table></div></section>
    <p class="muted small">Budget to date = annual ÷ 12 × ${G.elapsed} month${G.elapsed === 1 ? '' : 's'} (to ${fmonth(now + '-01')}). <span class="tag trust">Trust</span> <span class="tag mark">Mark</span> <span class="tag liz">Elizabeth</span> lines go on that return; <span class="tag tax">tax</span> lines appear on the IR3 / IR6 — those need coded bank lines (spreadsheet figures aren't in the year-end accounts).</p>`;
}

function cellModal(lineId, m) {
  const p = period(), l = p.lines.find(x => x.id === lineId), c = cur();
  const src = T.monthSource(TR(), D(), p, m);
  if (src === 'manual') {
    const cell = l.actual?.[m];
    return modal({
      title: `${l.name} · ${fmonth(m + '-01')}`,
      body: `<label>Amount (NZD)<input name="amt" value="${esc(cell?.f || cell?.v || '')}" placeholder="e.g. 25+17+7" inputmode="decimal"></label>
        <p class="muted small">You can type a sum like the spreadsheet (25+17+7). This month uses spreadsheet figures; once its bank statements are imported and coded, click the month heading to switch it to bank figures.</p>`,
      danger: cell ? 'Clear' : null,
      onDanger: () => commit(dd => { delete periodIn(dd).lines.find(x => x.id === lineId).actual[m]; }, 'Cleared'),
      onSubmit: v => {
        const n = T.evalSum(v.amt);
        if (Number.isNaN(n)) { toast('Use numbers with + − × ÷ only', 'warn'); return false; }
        commit(dd => { const x = periodIn(dd).lines.find(y => y.id === lineId); x.actual = x.actual || {}; if (n === null || n === 0) delete x.actual[m]; else x.actual[m] = /[+\-*/]/.test(String(v.amt).replace(/^-/, '')) ? { v: n, f: String(v.amt).replace(/\s/g, '') } : { v: n }; }, 'Saved');
      },
    });
  }
  const postings = P().filter(x => x.accountId === l.accountId && x.date.startsWith(m) && !x.interEntity);
  const income = l.kind === 'income';
  modal({
    title: `${l.name} · ${fmonth(m + '-01')}`, submit: null, cancel: 'Close', wide: true,
    body: l.accountId ? `<p class="muted small">Coded to <b>${esc(acct(l.accountId)?.name || '')}</b>. To move a line to a different budget line, open it in Reconcile / the bank account and change its account.</p>
      ${postings.length ? `<table class="t compact"><thead><tr><th>Date</th><th>Description</th><th>Owner</th><th class="num">Amount</th></tr></thead><tbody>
        ${postings.sort((a, b) => a.date.localeCompare(b.date)).map(x => `<tr><td>${fdate(x.date)}</td><td>${esc(x.desc || '')}</td><td class="muted">${esc(ENT[x.entityId] || x.entityId || '—')}</td><td class="num">${money(income ? -x.amount : x.amount, c)}</td></tr>`).join('')}
        <tr class="total"><td colspan="3">Total</td><td class="num">${money(postings.reduce((s, x) => s + (income ? -x.amount : x.amount), 0), c)}</td></tr></tbody></table>` : '<p class="muted">Nothing coded here this month.</p>'}
      ${l.actual?.[m] ? `<p class="muted small">The spreadsheet had ${money(l.actual[m].v, c)} for this month.</p>` : ''}`
      : '<p>This line isn\'t linked to an account yet. Open <b>Lines & coding</b> to link it.</p>',
  });
}
const periodIn = dd => dd.tracker.periods.find(x => x.id === period().id);

// ---------- statements ----------
function statements(p) {
  const d = D();
  const months = T.monthsOf(p).filter(m => m <= thisMonth());
  const rows = T.statementStatus(d, months);
  if (!rows.length) return empty('No bank accounts yet', 'Add each bank account, card and cash wallet so statements can be imported and ticked off.', `<a class="btn primary" href="#/${app.dash}/bank">Add bank account</a>`);
  const cell = (b, s) => {
    const st = s.imported ? (s.uncoded ? 'part' : 'ok') : 'none';
    const label = s.imported ? (s.uncoded ? `${s.uncoded} to code` : `${s.imported} coded`) : 'not imported';
    return `<td class="stm ${st}"><span title="${esc(label)}">${st === 'ok' ? '●' : st === 'part' ? '◐' : '○'}</span><button type="button" class="sent ${s.sent ? 'on' : ''}" data-act="sent" data-b="${b.id}" data-m="${s.month}" title="${s.sent ? 'Sent to the accountant — click to undo' : 'Tick when sent to the accountant'}">${s.sent ? '✓ sent' : 'send'}</button></td>`;
  };
  return `<section class="card flush"><div class="card-head pad"><h2>Statements by month</h2><span class="muted small">● imported & coded · ◐ imported, some lines still to code · ○ not imported yet</span></div>
    <div class="scroll"><table class="t statements"><thead><tr><th>Account</th><th>Owner</th>${months.map(m => `<th class="num">${fmonth(m + '-01')}</th>`).join('')}</tr></thead><tbody>
      ${rows.map(r => `<tr><td><a href="#/${app.dash}/account/${r.bank.id}">${esc(r.bank.name)}</a> <small class="muted">${esc(r.bank.currency)}</small></td><td class="muted">${esc(ENT[r.bank.entityId] || '—')}</td>${r.months.map(s => cell(r.bank, s)).join('')}</tr>`).join('')}
    </tbody></table></div></section>
    <div class="grid2">
      <section class="card"><h2>Importing statements</h2><p class="muted small">Download each month's statement as CSV, OFX or QIF (BNZ, ASB, Wise and CIMB all offer CSV) and use <a href="#/${app.dash}/import">Import statement</a>. Duplicates are skipped, so overlapping weeks are fine. For cash, add the spending as money-out lines on the cash account.</p></section>
      <section class="card"><h2>Why it matters for tax</h2><p class="muted small">The year-end accounts and IR3 / IR6 figures come only from coded bank lines. Every month from April 2026 (the start of the 2026–27 NZ tax year) needs its statements imported and coded for the rent, mortgage interest, rates, insurance and interest income to be complete.</p></section>
    </div>`;
}

// ---------- lines & coding ----------
function coding(p) {
  const d = D();
  const rulesFor = l => d.rules.filter(r => l.accountId && r.accountId === l.accountId);
  return `<div class="toolbar"><button class="btn small primary" data-act="line">Add line</button><button class="btn small" data-act="to-budgets">Copy annual budgets to the monthly Budgets page</button><button class="btn small" data-act="next">Start the next budget year</button><span class="grow"></span><a class="btn small ghost" href="#/${app.dash}/rules">Bank rules</a></div>
    <section class="card flush"><div class="scroll"><table class="t"><thead><tr><th>Budget line</th><th class="num">Annual</th><th>Account</th><th>Owner</th><th>Tax return</th><th>Bank rules</th></tr></thead><tbody>
      ${['income', 'expense'].map(k => `<tr class="sec"><td colspan="6">${k === 'income' ? 'Income' : 'Expenses'}</td></tr>${p.lines.filter(l => l.kind === k).map(l => { const a = acct(l.accountId); const rs = rulesFor(l); return `<tr class="click" data-act="line" data-id="${l.id}"><td>${esc(l.name)}${l.note ? `<br><small class="muted">${esc(l.note)}</small>` : ''}</td><td class="num">${w(l.annual)}</td>
        <td>${a ? `${esc(a.code)} · ${esc(a.name)}` : '<span class="warn-text">not coded</span>'}</td><td>${a ? esc(ENT[a.entityId || 'joint'] || a.entityId) : ''}</td><td class="muted">${a ? (a.type === 'liability' ? 'Loan (balance sheet)' : esc(irdName(a.ird) || '—')) : ''}</td>
        <td class="muted small">${rs.length ? rs.map(r => esc(r.match ? r.match.split('|').slice(0, 3).join(', ') + (r.match.split('|').length > 3 ? '…' : '') : `amount ${r.amount}`)).join('; ') : '—'}</td></tr>`; }).join('')}`).join('')}
    </tbody></table></div></section>
    <p class="muted small">The owner and tax category belong to the account, so every bank line coded to it is treated the same way at year end. You can still change the owner on a single bank line when reconciling.</p>`;
}

function lineModal(line) {
  const d = D(), p = period();
  const a = line && acct(line.accountId);
  const rule = line && d.rules.find(r => r.accountId === line.accountId && r.match);
  modal({
    title: line ? line.name : 'Add budget line',
    body: `<div class="form-grid">
      <label class="span2">Name<input name="name" required value="${esc(line?.name || '')}"></label>
      <label>Type<select name="kind">${options([{ id: 'income', name: 'Income' }, { id: 'expense', name: 'Expense' }], line?.kind || 'expense')}</select></label>
      <label>Annual budget (NZD)<input name="annual" value="${esc(line?.annual ?? '')}" placeholder="e.g. 300*52" inputmode="decimal"></label>
      <label class="span2">Note<input name="note" value="${esc(line?.note || '')}"></label>
      <label class="span2">Code bank lines to account<select name="accountId"><option value="__new"${line ? '' : ' selected'}>+ New account named after this line</option><option value=""${line && !line.accountId ? ' selected' : ''}>— don't track —</option>${accountOptions(d, line?.accountId, { blank: null, types: ['revenue', 'other_income', 'expense', 'direct_cost', 'liability', 'current_liability', 'current_asset', 'fixed_asset'] })}</select></label>
      <label>Owner (for tax)<select name="entityId">${entityOptions(d, a?.entityId || 'joint', { blank: null })}</select></label>
      <label>Tax return category<select name="ird">${options(IRD_CATEGORIES, a?.ird || '', { blank: '— not on the return —' })}</select></label>
      <label class="span2">Bank rule — code lines containing<input name="rule" value="${esc(rule?.match || '')}" placeholder="e.g. COUNTDOWN|NEW WORLD|PEPITO"></label>
    </div><p class="muted small">Owner and tax category are saved on the account, so they apply to every line coded there.</p>`,
    danger: line ? 'Delete line' : null,
    onDanger: () => commit(dd => { const pp = periodIn(dd); pp.lines = pp.lines.filter(x => x.id !== line.id); }, 'Line deleted'),
    onSubmit: v => {
      const annual = T.evalSum(v.annual);
      if (Number.isNaN(annual)) { toast('Annual budget: numbers with + − × ÷ only', 'warn'); return false; }
      commit(dd => {
        const pp = periodIn(dd);
        let id = v.accountId || null;
        if (id === '__new') {
          const type = v.kind === 'income' ? 'revenue' : 'expense';
          id = 'a' + L.uid();
          dd.accounts.push({ id, code: T.nextCode(dd, type), name: v.name, type, ...(v.ird ? { ird: v.ird } : {}) });
          dd.accounts.sort((x, y) => x.code.localeCompare(y.code));
        }
        const ac = id && L.byId(dd.accounts, id);
        if (ac && ac.type !== 'bank') { if (v.entityId && v.entityId !== 'joint') ac.entityId = v.entityId; else delete ac.entityId; ac.ird = v.ird || undefined; }
        const o = { name: v.name, kind: v.kind, annual: annual || 0, note: v.note || undefined, accountId: id };
        if (line) Object.assign(pp.lines.find(x => x.id === line.id), o); else pp.lines.push({ id: L.uid(), actual: {}, ...o });
        if (id) {
          const ex = dd.rules.find(r => r.accountId === id && r.match && (!rule || r.id === rule.id));
          if (v.rule) { if (ex) ex.match = v.rule; else dd.rules.push({ id: L.uid(), match: v.rule, direction: v.kind === 'income' ? 'in' : 'out', accountId: id, taxRateId: 'none', contactId: null, lineName: v.name }); }
          else if (ex && rule) dd.rules = dd.rules.filter(r => r.id !== ex.id);
        }
      }, 'Saved');
    },
  });
}

function nextYearModal() {
  const d = D(), p = period();
  const start = L.addMonths(T.monthsOf(p).at(-1) + '-01', 1).slice(0, 7);
  const y = Number(start.slice(0, 4));
  const plan = d.cashPlan;
  modal({
    title: `Start the ${y} budget`,
    body: `<p>Creates a 12-month budget from ${fmonth(start + '-01')} with the same lines and account coding.</p>
      <label>Annual budgets from<select name="from">${options([{ id: 'same', name: `Same as ${p.sheet?.trim() || p.name}` }, ...(plan ? plan.scenarios.map(s => ({ id: s.id, name: `Cashflow plan — ${s.name} (${y})` })) : [])], 'same')}</select></label>
      ${plan ? '<p class="muted small">From the cashflow plan, each line takes that year\'s total of the plan lines coded to the same account.</p>' : ''}`,
    submit: 'Create',
    onSubmit: v => commit(dd => {
      let amounts = null;
      if (v.from !== 'same' && dd.cashPlan) {
        const M = PL.computePlan(dd.cashPlan, v.from);
        amounts = {};
        M.lines.forEach(x => { for (const a of x.line.accountIds || []) amounts[a] = (amounts[a] || 0) + x.values.reduce((s, val, i) => s + (M.months[i].startsWith(String(y)) ? val : 0), 0); });
      }
      const np = { id: L.uid(), name: `Personal Budget ${y}`, sheet: String(y), start, months: 12, checks: [], totals: {}, filled: [],
        lines: p.lines.map(l => ({ id: L.uid(), name: l.name, kind: l.kind, note: l.note, accountId: l.accountId, actual: {}, annual: L.r2(amounts ? (amounts[l.accountId] || 0) : l.annual) })) };
      dd.tracker.periods = [np, ...dd.tracker.periods].sort((a, b) => b.start.localeCompare(a.start));
      dd.tracker.active = np.id; app.ui.trPeriod = np.id;
    }, `${y} budget created`),
  });
}

// ---------- view ----------
export default {
  title: 'Budget tracker',
  render([tab]) {
    if (!TR()?.periods?.length) return `<div class="page-head"><div><h1>Budget tracker</h1><p class="muted">Your personal budget spreadsheet — annual budget per line, actual money in and out each month — kept up to date from coded bank statements.</p></div></div>
      ${empty('Import your budget spreadsheet', 'Upload the Excel workbook (.xlsx) with your "Personal Budget" sheet. It is read in your browser and saved only in this dashboard\'s private storage. Bank accounts from the "To accountant" list and the statement of position can come across too.', '<button class="btn primary" data-act="import">Import spreadsheet</button>')}`;
    app.ui.trTab = TABS[tab] ? tab : 'overview';
    const p = period();
    return head(p) + ({ overview, statements, coding }[app.ui.trTab])(p);
  },
  actions: {
    import: () => pickFile(),
    cell: el => cellModal(el.dataset.line, el.dataset.m),
    line: el => lineModal(el.dataset.id ? period().lines.find(l => l.id === el.dataset.id) : null),
    next: () => nextYearModal(),
    src: el => {
      const m = el.dataset.m, p = period();
      const now = T.monthSource(TR(), D(), p, m);
      commit(dd => { dd.tracker.monthSource = dd.tracker.monthSource || {}; dd.tracker.monthSource[m] = now === 'books' ? 'manual' : 'books'; }, `${fmonth(m + '-01')} now uses ${now === 'books' ? 'spreadsheet' : 'bank'} figures`);
    },
    sent: el => commit(dd => { const log = dd.statementLog = dd.statementLog || {}; const b = log[el.dataset.b] = log[el.dataset.b] || {}; const x = b[el.dataset.m] = b[el.dataset.m] || {}; x.sent = !x.sent; if (x.sent) x.sentOn = L.todayISO(); }, null),
    'apply-rules': () => commit(dd => {
      let n = 0;
      for (const t of dd.bankTx) { if (t.status === 'reconciled') continue; const r = L.matchRule(dd, t); if (!r) continue; t.status = 'reconciled'; t.recon = { kind: 'categorise', accountId: r.accountId, taxRateId: r.taxRateId, contactId: r.contactId || null, entityId: r.entityId || null, rule: r.id }; n++; }
      toast(`${n} line${n === 1 ? '' : 's'} coded by rules`);
    }, null),
    'to-budgets': async () => { const p = period(); if (!await confirmBox(`Replace the monthly Budgets page with ${p.sheet?.trim() || p.name} annual budgets ÷ 12?`, { ok: 'Replace' })) return; commit(dd => setMonthlyBudgets(dd, periodIn(dd)), 'Budgets updated'); },
    unbudgeted: () => {
      const d = D(), p = period(), linked = new Set(p.lines.map(l => l.accountId)), ms = T.monthsOf(p);
      const pl = L.profitAndLoss(d, P(), ms[0] + '-01', L.monthEnd(ms.at(-1) + '-01'));
      const list = [...pl.sections.expense, ...pl.sections.direct_cost].filter(x => !linked.has(x.account.id));
      modal({ title: 'Coded to accounts not on the budget', submit: null, cancel: 'Close', body: `<table class="t compact"><tbody>${list.map(x => `<tr><td>${esc(x.account.name)}</td><td class="num">${money(x.amount, cur())}</td></tr>`).join('')}</tbody></table><p class="muted small">Add a budget line for these on the Lines & coding tab, or recode the bank lines to an existing budget line's account.</p>` });
    },
    csv: () => {
      const p = period(), G = T.grid(D(), P(), TR(), p);
      const rows = [['Line', 'Type', 'Account', 'Owner', 'Annual budget', 'Budget to date', 'Actual to date', ...G.months]];
      G.rows.forEach(r => rows.push([r.line.name, r.line.kind, acct(r.line.accountId)?.name || '', ENT[owner(r.line)] || '', r.line.annual, r.budgetToDate, r.toDate, ...r.values]));
      rows.push(['Total income', '', '', '', G.totals.annualIncome, G.totals.incomeBudgetToDate, G.totals.incomeToDate, ...G.income]);
      rows.push(['Total expenses', '', '', '', G.totals.annualExpense, G.totals.expenseBudgetToDate, G.totals.expenseToDate, ...G.expense]);
      rows.push(['Source', '', '', '', '', '', '', ...G.months.map(m => G.src[m] === 'books' ? 'bank' : 'spreadsheet')]);
      download(`budget-${(p.sheet || p.name).trim().replace(/\W+/g, '-').toLowerCase()}.csv`, csv(rows));
    },
  },
  onChange(e) { if (e.target.id === 'tr-period') { app.ui.trPeriod = e.target.value; rerender(); } },
};

// Card for the family dashboard
export function dashboardCard() {
  const t = TR(); if (!t?.periods?.length) return '';
  const d = D(), c = cur(), p = t.periods.find(x => x.id === t.active) || t.periods[0];
  const G = T.grid(d, P(), t, p);
  const i = G.months.indexOf(G.through);
  const top = G.rows.filter(r => r.line.kind === 'expense' && r.line.annual).map(r => ({ r, pct: r.budgetToDate ? r.toDate / r.budgetToDate * 100 : 0 })).sort((a, b) => b.pct - a.pct).slice(0, 6);
  return `<section class="card"><div class="card-head"><h2>Budget · ${esc(p.sheet?.trim() || p.name)}</h2><a class="link" href="#/${app.dash}/tracker">Open</a></div>
    <div class="mini-stats"><div><small>Spent to date</small><b class="${G.totals.expenseToDate > G.totals.expenseBudgetToDate ? 'neg' : ''}">${money(G.totals.expenseToDate, c)}</b></div><div><small>Budget to date</small><b>${money(G.totals.expenseBudgetToDate, c)}</b></div>${i >= 0 ? `<div><small>This month</small><b>${money(G.expense[i], c)}</b></div>` : ''}</div>
    <h4>Furthest over budget</h4>${top.map(({ r, pct }) => `<div class="bar-row"><span>${esc(r.line.name)}</span>${progress(pct)}<b class="${pct > 100 ? 'neg' : ''}">${money(r.toDate, c)} <small class="muted">/ ${money(r.budgetToDate, c)}</small></b></div>`).join('')}
  </section>`;
}
