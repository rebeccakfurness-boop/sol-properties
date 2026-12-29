// Berryman Family — end-of-year accounts and IR3 / IR6 working papers for
// Mark, Elizabeth and the Berryman Family Trust.
import { app, P, cur, commit, rerender, go, uploadFile, deleteFile } from '../state.js';
import * as L from '../ledger.js';
import * as NZ from '../nztax.js';
import { esc, money, fdate, modal, confirmBox, options, toast, download, csv, progress } from '../ui.js';

const D = () => app.data;
const defaultYear = () => NZ.taxYearOf(L.todayISO()) - 1; // most recently finished tax year
const yearOptions = (d) => { const last = NZ.taxYearOf(L.todayISO()); const first = Math.min(last - 6, NZ.taxYearOf(d.createdAt || L.todayISO()) - 2); const out = []; for (let y = last; y >= first; y--) out.push({ id: String(y), name: `${y - 1}–${String(y).slice(2)} tax year` }); return out; };
const entities = () => D().entities || [];
const ent = id => L.byId(entities(), id);
const formName = e => e?.type === 'trust' ? 'IR6' : 'IR3';
const editYS = (eid, y, fn, msg) => commit(dd => { dd.yearEnd = dd.yearEnd || {}; const k = NZ.yearKey(eid, y); dd.yearEnd[k] = NZ.yearState(dd, eid, y); fn(dd.yearEnd[k], dd); }, msg);
const nz = n => money(n, cur());

// Owner picker used on bank accounts, statement lines, invoices/bills and journals
export function entityOptions(d, selected, { blank = '— not assigned —', joint = true } = {}) {
  const list = [...(d.entities || []).map(e => ({ id: e.id, name: e.name })), ...(joint ? [{ id: 'joint', name: 'Joint (Mark & Elizabeth)' }] : [])];
  return options(list, selected, { blank });
}
export const hasEntities = d => (d.entities || []).length > 0;

const tick = done => done ? '<span class="chk done">✓</span>' : '<span class="chk">○</span>';

// ---------- overview ----------
function overview(y) {
  const d = D(), postings = P();
  const R = NZ.rates(d);
  const { from, to } = NZ.taxYearRange(y);
  const un = NZ.unassigned(d, postings, from, to);
  const cards = entities().map(e => {
    const items = NZ.checklist(d, postings, e.id, y);
    const done = items.filter(i => i.done).length;
    const ws = NZ.worksheet(d, postings, e.id, y);
    const due = NZ.filingDates(y, !!e.agentExtension);
    return `<section class="card ye-entity">
      <div class="row-between"><div><h2>${esc(e.name)}</h2><p class="muted small">${formName(e)} ${e.type === 'trust' ? 'trust return' : 'individual return'}${e.ird ? ` · IRD ${esc(e.ird)}` : ' · IRD number not entered'}</p></div>
        <a class="btn primary" href="#/${app.dash}/yearend/${e.id}/${y}">Open</a></div>
      <div class="bar-row"><span>Ready</span>${progress(done / items.length * 100, { warn: 101, over: 101 })}<b>${done}/${items.length}</b></div>
      <table class="t compact"><tbody>
        <tr><td>Taxable income (estimate)</td><td class="num">${nz(ws.taxableIncome)}</td></tr>
        ${e.type === 'trust' ? `<tr><td>Beneficiary income allocated</td><td class="num">${nz(ws.beneficiaryIncome)}</td></tr>` : ''}
        <tr><td>${ws.residual >= 0 ? 'Estimated tax to pay' : 'Estimated refund'}</td><td class="num"><b class="${ws.residual > 0 ? 'neg' : 'pos'}">${nz(Math.abs(ws.residual))}</b></td></tr>
        <tr><td>Return due</td><td class="num">${fdate(due.returnDue)}${e.agentExtension ? ' <small class="muted">(tax agent)</small>' : ''}</td></tr>
      </tbody></table>
    </section>`;
  }).join('');
  return `
    <div class="page-head"><div><p class="eyebrow">New Zealand · year to 31 March</p><h1>End of year & IRD</h1>
      <p class="muted">Year-end accounts and IR3 / IR6 working papers to hand to your NZ accountant, built from the bank transactions in this dashboard.</p></div>
      <div class="actions"><select id="ye-year">${options(yearOptions(d), String(y))}</select><button class="btn ghost" data-act="people">People & trust details</button></div></div>
    ${un.count ? `<div class="banner warn">${un.count} transaction${un.count === 1 ? ' in this tax year isn\'t' : 's in this tax year aren\'t'} assigned to Mark, Elizabeth, Joint or the Trust, so they're left out of every return. <button class="btn small" data-act="assign" data-y="${y}">Assign them</button></div>` : ''}
    <div class="grid3">${cards}</div>
    <div class="grid2">
      <section class="card"><h2>How it works</h2>
        <ol class="steps">
          <li><b>Upload last year's accounts</b> from your accountant and enter the closing balances as this year's opening balances.</li>
          <li><b>Set who owns each bank account</b> (Mark, Elizabeth, Joint or the Trust). Joint items are split ${esc(d.jointSplit?.mark ?? 50)}% / ${esc(d.jointSplit?.liz ?? 50)}%. You can override any single transaction.</li>
          <li><b>Import and reconcile</b> every statement from 1 April to 31 March, then confirm the 31 March balances.</li>
          <li><b>Enter tax certificates</b> (RWT on interest, PAYE from myIR, dividends with imputation credits, overseas income and foreign tax).</li>
          <li><b>Trust:</b> record the trustees' decision on beneficiary income. It flows into Mark's and Elizabeth's IR3 automatically.</li>
          <li><b>Answer the accountant's questions</b>, then send the <b>accountant pack</b> (PDF) and ledger (CSV).</li>
        </ol>
      </section>
      <section class="card"><h2>Tax rates used</h2>
        <table class="t compact"><tbody>
          ${R.brackets.map((b, i) => `<tr><td>${i === 0 ? '$0' : '$' + (R.brackets[i - 1].upTo + 1).toLocaleString()} – ${b.upTo ? '$' + b.upTo.toLocaleString() : 'and over'}</td><td class="num">${b.rate}%</td></tr>`).join('')}
          <tr><td>Trustee income</td><td class="num">${R.trusteeRate}% <small class="muted">(${R.trusteeLowRate}% if $${R.trusteeThreshold.toLocaleString()} or less)</small></td></tr>
        </tbody></table>
        <p class="muted small">Individual rates from 1 April 2025. Estimates only: your accountant confirms the final figures and files the returns. <a href="#" data-act="rates">Edit rates</a></p>
      </section>
    </div>`;
}

// ---------- one entity ----------
const TABS = { checklist: 'Checklist', statements: 'Financial statements', worksheet: 'Tax worksheet', certs: 'Tax certificates', questions: 'Questions', documents: 'Documents' };

function entityPage(e, y) {
  const d = D(), postings = P();
  const tab = TABS[app.ui.yeTab] ? app.ui.yeTab : 'checklist';
  const ws = NZ.worksheet(d, postings, e.id, y);
  let body = '';
  if (tab === 'checklist') body = checklistTab(d, postings, e, y);
  if (tab === 'statements') body = statementsTab(d, postings, e, y);
  if (tab === 'worksheet') body = worksheetTab(d, ws, e, y);
  if (tab === 'certs') body = certsTab(d, ws, e, y);
  if (tab === 'questions') body = questionsTab(d, e, y);
  if (tab === 'documents') body = documentsTab(d, e, y);
  return `
    <div class="page-head"><div><p class="eyebrow"><a href="#/${app.dash}/yearend/all/${y}">End of year & IRD</a></p><h1>${esc(e.name)}</h1>
      <p class="muted">${formName(e)} · ${esc(NZ.taxYearLabel(y))}${e.ird ? ` · IRD ${esc(e.ird)}` : ''}</p></div>
      <div class="actions"><select id="ye-year">${options(yearOptions(d), String(y))}</select>
        <button class="btn ghost" data-act="gl-csv">Ledger CSV</button><button class="btn primary" data-act="pack">Accountant pack (PDF)</button></div></div>
    <div class="kpis">
      <div class="kpi"><small>Net income</small><b>${nz(ws.netIncome)}</b><span>${nz(ws.totalIncome)} income · ${nz(ws.totalDeductions)} deductions</span></div>
      <div class="kpi"><small>${e.type === 'trust' ? 'Trustee income' : 'Taxable income'}</small><b>${nz(ws.taxableIncome)}</b><span>${e.type === 'trust' ? `${ws.trusteeRate}% trustee rate` : `${nz(ws.lossesBf)} losses brought forward`}</span></div>
      <div class="kpi"><small>Tax on income</small><b>${nz(ws.tax)}</b><span>less ${nz(ws.totalCredits + ws.provisionalPaid)} credits & payments</span></div>
      <div class="kpi ${ws.residual > 0 ? '' : 'accent'}"><small>${ws.residual >= 0 ? 'Estimated tax to pay' : 'Estimated refund'}</small><b>${nz(Math.abs(ws.residual))}</b><span>estimate — your accountant confirms</span></div>
    </div>
    <div class="tabs wrap">${Object.entries(TABS).map(([k, v]) => `<a href="#" class="${k === tab ? 'on' : ''}" data-act="tab" data-tab="${k}">${v}</a>`).join('')}</div>
    ${body}`;
}

function checklistTab(d, postings, e, y) {
  const items = NZ.checklist(d, postings, e.id, y);
  const due = NZ.filingDates(y, !!e.agentExtension);
  const act = {
    prior: '<button class="btn small" data-act="tab" data-tab="documents">Upload</button>',
    opening: '<button class="btn small" data-act="opening">Enter opening balances</button>',
    banks: `<a class="btn small" href="#/${app.dash}/bank">Bank accounts</a>`,
    reconciled: `<a class="btn small" href="#/${app.dash}/reconcile">Reconcile</a> <a class="btn small ghost" href="#/${app.dash}/import">Import</a>`,
    closing: '<button class="btn small" data-act="closing">Check balances</button>',
    assigned: `<button class="btn small" data-act="assign" data-y="${y}">Assign</button>`,
    mapped: `<a class="btn small" href="#/${app.dash}/accounts">Chart of accounts</a>`,
    certs: '<button class="btn small" data-act="tab" data-tab="certs">Enter</button>',
    alloc: '<button class="btn small" data-act="tab" data-tab="worksheet">Beneficiary income</button>',
    questions: '<button class="btn small" data-act="tab" data-tab="questions">Answer</button>',
  };
  return `<div class="grid2">
    <section class="card"><h2>Before sending to the accountant</h2>
      <div class="checklist">${items.map(i => `<div class="check-row ${i.done ? 'done' : ''}">${tick(i.done)}<span>${esc(i.label)}${i.optional && !i.done ? ' <small class="muted">(if you have one)</small>' : ''}</span>${i.done ? '' : act[i.id] || ''}</div>`).join('')}</div>
    </section>
    <section class="card"><h2>Key dates for this year</h2>
      <table class="t compact"><tbody>
        <tr><td>Tax year</td><td class="num">${fdate(NZ.taxYearRange(y).from)} – ${fdate(NZ.taxYearRange(y).to)}</td></tr>
        <tr><td>${formName(e)} return due</td><td class="num">${fdate(due.returnDue)}</td></tr>
        <tr><td>Terminal tax due</td><td class="num">${fdate(due.terminalTax)}</td></tr>
        ${e.type === 'trust' ? `<tr><td>Beneficiary income must be paid or allocated by</td><td class="num">${fdate(`${y}-09-30`)}<br><small class="muted">and before the IR6 is filed</small></td></tr>` : ''}
      </tbody></table>
      <p class="muted small">Dates assume ${e.agentExtension ? 'your accountant is your tax agent (extension of time)' : 'no tax agent. With an accountant as tax agent the return is due 31 March the following year'}. <a href="#" data-act="people">Change</a></p>
      ${e.type === 'trust' ? `<h4>The trust's IR6 also needs</h4><ul class="small"><li>Financial statements (profit & loss and balance sheet). See the "Financial statements" tab.</li><li>Settlements made on the trust, distributions made, and details of settlors, beneficiaries and appointers.</li></ul>` : ''}
    </section></div>`;
}

function stmtTable(rows, prior, c) {
  return rows.map(r => `<tr><td>${esc(r.name)}</td><td class="num">${money(r.amount, c)}</td><td class="num muted">${prior ? money(r.prior || 0, c) : ''}</td></tr>`).join('');
}

function statementsData(d, postings, e, y) {
  const s = NZ.statements(d, postings, e.id, y);
  const merge = (cur, pri) => { const m = new Map(); cur.forEach(x => m.set(x.account.id, { name: x.account.name, amount: x.amount, prior: 0 })); pri.forEach(x => { const r = m.get(x.account.id) || { name: x.account.name, amount: 0 }; r.prior = x.amount; m.set(x.account.id, r); }); return [...m.values()]; };
  return {
    s,
    income: merge([...s.pl.sections.revenue, ...s.pl.sections.other_income], [...s.prior.sections.revenue, ...s.prior.sections.other_income]),
    expenses: merge([...s.pl.sections.direct_cost, ...s.pl.sections.expense], [...s.prior.sections.direct_cost, ...s.prior.sections.expense]),
    assets: merge(s.bs.rows.asset, s.priorBs.rows.asset),
    liabilities: merge(s.bs.rows.liability, s.priorBs.rows.liability),
    equity: merge(s.bs.rows.equity, s.priorBs.rows.equity),
  };
}

function statementsHTML(d, postings, e, y) {
  const c = cur(), x = statementsData(d, postings, e, y), s = x.s;
  const head = `<thead><tr><th></th><th class="num">${y - 1}–${String(y).slice(2)}</th><th class="num">${y - 2}–${String(y - 1).slice(2)}</th></tr></thead>`;
  return `
    <section class="card report"><div class="report-head"><h2>Statement of financial performance</h2><p>${esc(e.name)}<br><span class="muted">For the year ended ${fdate(s.to)} · ${esc(c)}</span></p></div>
      <table class="t">${head}<tbody>
        <tr class="sec"><td colspan="3">Income</td></tr>${stmtTable(x.income, true, c)}
        <tr class="total"><td>Total income</td><td class="num">${money(s.pl.revenue + s.pl.otherIncome, c)}</td><td class="num muted">${money(s.prior.revenue + s.prior.otherIncome, c)}</td></tr>
        <tr class="sec"><td colspan="3">Expenses</td></tr>${stmtTable(x.expenses, true, c)}
        <tr class="total"><td>Total expenses</td><td class="num">${money(s.pl.costOfSales + s.pl.expenses, c)}</td><td class="num muted">${money(s.prior.costOfSales + s.prior.expenses, c)}</td></tr>
        <tr class="grand"><td>Net surplus / (deficit) before tax</td><td class="num">${money(s.pl.netProfit, c)}</td><td class="num muted">${money(s.prior.netProfit, c)}</td></tr>
      </tbody></table>
      ${e.type === 'individual' ? '<p class="muted small">Includes private spending. Only the taxable items on the tax worksheet go on the IR3.</p>' : ''}
    </section>
    <section class="card report"><div class="report-head"><h2>Statement of financial position</h2><p>${esc(e.name)}<br><span class="muted">As at ${fdate(s.to)} · ${esc(c)}</span></p></div>
      <table class="t">${head.replace(`${y - 1}–${String(y).slice(2)}`, fdate(s.to)).replace(`${y - 2}–${String(y - 1).slice(2)}`, fdate(L.addDays(s.from, -1)))}<tbody>
        <tr class="sec"><td colspan="3">Assets</td></tr>${stmtTable(x.assets, true, c)}
        <tr class="total"><td>Total assets</td><td class="num">${money(s.bs.assets, c)}</td><td class="num muted">${money(s.priorBs.assets, c)}</td></tr>
        <tr class="sec"><td colspan="3">Liabilities</td></tr>${stmtTable(x.liabilities, true, c)}
        <tr class="total"><td>Total liabilities</td><td class="num">${money(s.bs.liabilities, c)}</td><td class="num muted">${money(s.priorBs.liabilities, c)}</td></tr>
        <tr class="grand"><td>Net assets</td><td class="num">${money(s.bs.netAssets, c)}</td><td class="num muted">${money(s.priorBs.netAssets, c)}</td></tr>
        <tr class="sec"><td colspan="3">${e.type === 'trust' ? 'Trust capital & accumulated funds' : 'Equity'}</td></tr>${stmtTable(x.equity, true, c)}
        <tr class="total"><td>Total</td><td class="num">${money(s.bs.equity, c)}</td><td class="num muted">${money(s.priorBs.equity, c)}</td></tr>
      </tbody></table>
      ${s.bs.balanced ? '' : '<p class="error-text">The statement doesn\'t balance. Check opening balances and transactions assigned across people.</p>'}
    </section>`;
}
const statementsTab = (d, postings, e, y) => `<div class="grid2">${statementsHTML(d, postings, e, y)}</div>`;

function worksheetHTML(ws, e, { editable = false } = {}) {
  const c = cur();
  const R = NZ.rates(D());
  return `
    <table class="t"><tbody>
      <tr class="sec"><td colspan="2">Income</td></tr>
      ${ws.income.length ? ws.income.map(i => `<tr><td>${esc(i.name)} <small class="muted">${i.source === 'certificates' ? '· from certificates' : i.source === 'trust' ? '· from trust allocation' : ''}</small></td><td class="num">${money(i.amount, c)}</td></tr>`).join('') : '<tr><td class="muted">No taxable income recorded</td><td></td></tr>'}
      <tr class="total"><td>Total income</td><td class="num">${money(ws.totalIncome, c)}</td></tr>
      ${ws.deductions.length ? `<tr class="sec"><td colspan="2">Deductions</td></tr>${ws.deductions.map(x => `<tr><td>${esc(x.name)}</td><td class="num">(${money(x.amount, c)})</td></tr>`).join('')}` : ''}
      <tr class="total"><td>Net income</td><td class="num">${money(ws.netIncome, c)}</td></tr>
      <tr><td>Losses brought forward ${editable ? `<input type="number" step="0.01" name="lossesBf" value="${esc(ws.state.lossesBf || '')}" class="inline-num">` : ''}</td><td class="num">(${money(ws.lossesBf, c)})</td></tr>
      ${e.type === 'trust' ? `
        <tr><td>Beneficiary income (taxed at each beneficiary's own rate)</td><td class="num">(${money(ws.beneficiaryIncome, c)})</td></tr>
        <tr class="total"><td>Trustee income</td><td class="num">${money(ws.trusteeIncome, c)}</td></tr>
        <tr><td>Tax at ${ws.trusteeRate}% ${ws.trusteeRate === R.trusteeLowRate ? `(trustee income $${R.trusteeThreshold.toLocaleString()} or less)` : ''}</td><td class="num">${money(ws.tax, c)}</td></tr>`
      : `
        <tr class="total"><td>Taxable income</td><td class="num">${money(ws.taxableIncome, c)}</td></tr>
        ${(ws.steps || []).map(s => `<tr class="sub"><td>${money(s.from, c)} – ${money(s.to, c)} at ${s.rate}%</td><td class="num">${money(s.tax, c)}</td></tr>`).join('')}
        <tr><td>Tax on taxable income</td><td class="num">${money(ws.tax, c)}</td></tr>`}
      ${ws.credits.map(x => `<tr><td>Less ${esc(x.label)}</td><td class="num">(${money(x.amount, c)})</td></tr>`).join('')}
      <tr><td>Less provisional tax already paid ${editable ? `<input type="number" step="0.01" name="provisionalPaid" value="${esc(ws.state.provisionalPaid || '')}" class="inline-num">` : ''}</td><td class="num">(${money(ws.provisionalPaid, c)})</td></tr>
      <tr class="grand"><td>${ws.residual >= 0 ? 'Estimated residual tax to pay' : 'Estimated refund'}</td><td class="num">${money(Math.abs(ws.residual), c)}</td></tr>
      ${ws.lossCf ? `<tr><td>Loss to carry forward</td><td class="num">${money(ws.lossCf, c)}</td></tr>` : ''}
      ${ws.rentalLossCf ? `<tr><td>Ring-fenced rental loss to carry forward</td><td class="num">${money(ws.rentalLossCf, c)}</td></tr>` : ''}
      ${ws.notDeductible ? `<tr class="sub"><td>Private / non-deductible spending (not on the return)</td><td class="num muted">${money(ws.notDeductible, c)}</td></tr>` : ''}
    </tbody></table>`;
}

function worksheetTab(d, ws, e, y) {
  const c = cur();
  const people = entities().filter(x => x.type === 'individual');
  const allocs = [...(ws.state.allocations || [])];
  const target = Math.max(3, allocs.length + 1);
  while (allocs.length < target) allocs.push({ beneficiaryId: '', name: '', amount: '', minor: false });
  return `<div class="grid2">
    <section class="card"><h2>${formName(e)} tax worksheet</h2>
      <form data-form="ws">${worksheetHTML(ws, e, { editable: true })}<div class="rec-foot"><span class="grow"></span><button class="btn small primary">Update</button></div></form>
      ${ws.warnings.length ? `<div class="notes">${ws.warnings.map(w => `<p class="warn-text">⚠ ${esc(w)}</p>`).join('')}</div>` : ''}
    </section>
    ${e.type === 'trust' ? `<section class="card"><h2>Beneficiary income</h2>
      <p class="muted small">Record what the trustees resolved to distribute (paid or credited to a beneficiary's current account) from this year's income. It is taxed at the beneficiary's own rate and flows into their IR3 automatically. It must be paid or allocated by 30 September and before the IR6 is filed. Net income available: <b>${money(Math.max(0, ws.netIncome - ws.lossesBf), c)}</b>.</p>
      <form data-form="alloc"><table class="t lines"><thead><tr><th>Beneficiary</th><th>Name (if not listed)</th><th class="num">Amount</th><th>Under 16</th></tr></thead><tbody>
        ${allocs.map((a, i) => `<tr><td><select name="ben${i}">${options(people, a.beneficiaryId, { blank: '— other —' })}</select></td><td><input name="name${i}" value="${esc(a.name || '')}"></td><td><input type="number" step="0.01" name="amt${i}" value="${esc(a.amount || '')}"></td><td><input type="checkbox" name="minor${i}" ${a.minor ? 'checked' : ''}></td></tr>`).join('')}
      </tbody></table>
      <label class="check"><input type="checkbox" name="noDistribution" ${ws.state.answers?.noDistribution ? 'checked' : ''}> The trustees decided not to distribute any income this year</label>
      <div class="rec-foot"><span class="grow"></span><button class="btn primary">Save beneficiary income</button></div></form>
      ${ws.allocations?.length ? `<table class="t compact"><thead><tr><th>Beneficiary</th><th class="num">Income</th><th class="num">Tax credits passed on</th></tr></thead><tbody>${ws.allocations.map(a => `<tr><td>${esc(a.name)}${a.trusteeIncome ? ' <small class="muted">(taxed as trustee income)</small>' : ''}</td><td class="num">${money(a.amount, c)}</td><td class="num">${money(a.credits, c)}</td></tr>`).join('')}</tbody></table>` : ''}
    </section>` : `<section class="card"><h2>Income by IRD category</h2>
      <table class="t compact"><tbody>${Object.entries(ws.cats).map(([k, v]) => `<tr class="sec"><td colspan="2">${esc(NZ.IRD_CATEGORIES.find(x => x.id === k)?.name || k)}</td></tr>${v.accounts.map(a => `<tr class="sub"><td>${esc(a.account.name)}</td><td class="num">${money(a.amount, c)}</td></tr>`).join('')}`).join('') || '<tr><td class="muted">Nothing recorded for this year yet.</td></tr>'}</tbody></table>
      <p class="muted small">Each account's IRD category is set in the chart of accounts. Joint items are included at ${esc(d.jointSplit?.[e.id] ?? 0)}%.</p>
    </section>`}
  </div>`;
}

function certsTab(d, ws, e, y) {
  const c = cur(), certs = ws.state.certs || [];
  return `<section class="card">
    <div class="row-between"><h2>Tax certificates & income summaries</h2><button class="btn primary" data-act="cert">Add certificate</button></div>
    <p class="muted small">Banks show interest <i>after</i> tax, so the return needs the gross amount and tax deducted. Enter figures from: the <b>myIR income summary</b> (salary, wages, pensions, PAYE), each bank's <b>annual RWT certificate</b>, <b>dividend statements</b> from the share registry (imputation credits and RWT), and statements of <b>overseas income</b> and foreign tax paid (e.g. Indonesian bukti potong). When certificates are entered for a category, they replace the bank figure.</p>
    ${certs.length ? `<table class="t"><thead><tr><th>Type</th><th>Payer</th><th class="num">Gross</th><th class="num">Tax deducted</th><th class="num">Imputation credits</th><th></th></tr></thead><tbody>
      ${certs.map(x => `<tr class="click" data-act="cert" data-id="${x.id}"><td>${esc(NZ.CERT_KINDS.find(k => k.id === x.kind)?.name || x.kind)}</td><td>${esc(x.payer || '')}</td><td class="num">${money(x.gross, c)}</td><td class="num">${money(x.taxPaid || 0, c)}</td><td class="num">${x.imputation ? money(x.imputation, c) : ''}</td><td class="muted small">${esc(x.notes || '')}</td></tr>`).join('')}
    </tbody></table>` : '<p class="muted">No certificates entered for this year yet.</p>'}
  </section>`;
}

function questionsTab(d, e, y) {
  const st = NZ.yearState(d, e.id, y);
  const qs = NZ.QUESTIONS[e.type] || [];
  return `<section class="card"><h2>Questions from the accountant</h2>
    <p class="muted small">Your accountant needs these answers to prepare the ${formName(e)}. Write "none" or "n/a" where something doesn't apply.</p>
    <form data-form="answers" class="qa">
      ${qs.map(q => `<label class="q"><b>${esc(q.text)}</b>${q.help ? `<small class="muted">${esc(q.help)}</small>` : ''}
        ${q.type === 'yesno' ? `<select name="${q.id}">${options([{ id: 'yes', name: 'Yes' }, { id: 'no', name: 'No' }, { id: 'unsure', name: 'Not sure — please advise' }], st.answers[q.id], { blank: '— choose —' })}</select>
          <input name="${q.id}_note" placeholder="Details (optional)" value="${esc(st.answers[`${q.id}_note`] || '')}">`
          : `<textarea name="${q.id}" rows="2">${esc(st.answers[q.id] || '')}</textarea>`}</label>`).join('')}
      <label class="q"><b>Anything else the accountant should know?</b><textarea name="notes" rows="3">${esc(st.notes || '')}</textarea></label>
      <div class="rec-foot"><span class="grow"></span><button class="btn primary">Save answers</button></div>
    </form></section>`;
}

const FILE_KINDS = [
  { id: 'prior', name: "Previous year's accounts / return from the accountant" },
  { id: 'cert', name: 'Tax certificate or income summary' },
  { id: 'statement', name: 'Bank or investment statement' },
  { id: 'resolution', name: "Trustees' resolution / minutes" },
  { id: 'deed', name: 'Trust deed or variation' },
  { id: 'property', name: 'Property documents (settlement, rates, valuation)' },
  { id: 'other', name: 'Other' },
];

function documentsTab(d, e, y) {
  const files = (d.files || []).filter(f => f.entityId === e.id).sort((a, b) => (b.year - a.year) || b.uploaded.localeCompare(a.uploaded));
  const local = app.storage === 'local';
  return `<div class="grid2">
    <section class="card"><h2>Upload a document</h2>
      ${local ? '<p class="warn-text">Documents need cloud storage, which isn\'t connected in this browser-only mode.</p>' : `
      <form data-form="upload">
        <div class="form-grid">
          <label class="span2">What is it?<select name="kind">${options(e.type === 'trust' ? FILE_KINDS : FILE_KINDS.filter(k => k.id !== 'resolution' && k.id !== 'deed'), 'prior')}</select></label>
          <label>For tax year<select name="year">${options(yearOptions(d), String(y - 1))}</select></label>
          <label>File (PDF, image, spreadsheet, max 3 MB)<input type="file" name="file" required accept=".pdf,.png,.jpg,.jpeg,.heic,.csv,.xlsx,.xls,.docx,.doc,.txt"></label>
        </div>
        <p class="muted small">For last year's accounts, choose the year they cover (${y - 2}–${String(y - 1).slice(2)} for this year's opening balances). Files are stored privately and only open when you're logged in to this dashboard.</p>
        <div class="rec-foot"><span class="grow"></span><button class="btn primary">Upload</button></div>
      </form>`}
    </section>
    <section class="card"><h2>Documents on file</h2>
      ${files.length ? `<table class="t compact"><thead><tr><th>Document</th><th>Tax year</th><th></th></tr></thead><tbody>
        ${files.map(f => `<tr><td><a href="/api/admin/files?d=${app.dash}&path=${encodeURIComponent(f.path)}" target="_blank" rel="noopener">${esc(f.name)}</a><br><small class="muted">${esc(FILE_KINDS.find(k => k.id === f.kind)?.name || '')} · ${Math.max(1, Math.round(f.size / 1024))} KB</small></td><td>${f.year - 1}–${String(f.year).slice(2)}</td>
          <td class="num"><button class="btn small ghost" data-act="del-file" data-id="${f.id}">Delete</button></td></tr>`).join('')}</tbody></table>` : '<p class="muted">Nothing uploaded yet.</p>'}
      ${files.some(f => f.kind === 'prior' && f.year === y - 1) ? '<button class="btn small" data-act="opening">Enter opening balances from these accounts</button>' : ''}
    </section></div>`;
}

// ---------- modals ----------
function openingModal(e, y) {
  const d = D();
  const { from } = NZ.taxYearRange(y);
  const date = L.addDays(from, -1);
  const existing = d.journals.find(j => j.kind === 'opening' && j.entityId === e.id && j.date === date && j.status !== 'void');
  const sys = new Set(['ar', 'ap', 'tax', 'transfer', 'retained', 'opening']);
  const accts = d.accounts.filter(a => !a.archived && a.type !== 'bank' && !sys.has(a.system) && ['asset', 'liability', 'equity'].includes(L.ACCOUNT_TYPES[a.type]?.group));
  const val = id => { const l = existing?.lines.find(x => x.accountId === id); if (!l) return ''; const g = L.ACCOUNT_TYPES[L.byId(d.accounts, id).type].group; return g === 'asset' ? (l.debit - l.credit) : (l.credit - l.debit); };
  const banks = NZ.entityBanks(d, e.id);
  const group = (g, title) => `<h4>${title}</h4><div class="form-grid">${accts.filter(a => L.ACCOUNT_TYPES[a.type].group === g).map(a => `<label>${esc(a.name)}<input type="number" step="0.01" name="o_${a.id}" value="${esc(val(a.id))}"></label>`).join('')}</div>`;
  modal({
    title: `Opening balances at ${fdate(date)} — ${e.name}`, wide: true,
    body: `<p class="muted small">Copy the closing figures from the accountant's statement of financial position for the year ended ${fdate(date)}. Enter every amount as a positive number. The difference becomes accumulated funds / retained earnings.</p>
      ${banks.length ? `<p class="small">Bank accounts take their opening balance from the bank account settings: ${banks.map(b => `${esc(b.name)} ${money(b.openingBalance || 0, b.currency)} on ${fdate(b.openingDate)}`).join(' · ')}. ${banks.some(b => b.openingDate !== date) ? `<b>Set those to the ${fdate(date)} statement balance and date</b> so they match the accountant's figures.` : ''}</p>` : ''}
      ${group('asset', 'Assets (other than bank accounts)')}${group('liability', 'Liabilities')}${group('equity', e.type === 'trust' ? 'Trust capital & settlements' : 'Equity')}`,
    danger: existing ? 'Remove' : null,
    onDanger: () => commit(dd => { dd.journals = dd.journals.filter(j => j.id !== existing.id); }, 'Opening balances removed'),
    onSubmit: v => {
      const lines = [];
      let net = 0;
      for (const a of accts) {
        const amt = L.r2(v[`o_${a.id}`]); if (!amt) continue;
        const g = L.ACCOUNT_TYPES[a.type].group;
        if (g === 'asset') { lines.push({ accountId: a.id, description: 'Opening balance', debit: amt > 0 ? amt : 0, credit: amt < 0 ? -amt : 0 }); net += amt; }
        else { lines.push({ accountId: a.id, description: 'Opening balance', debit: amt < 0 ? -amt : 0, credit: amt > 0 ? amt : 0 }); net -= amt; }
      }
      if (!lines.length) { toast('Enter at least one balance', 'warn'); return false; }
      net = L.r2(net);
      const ret = L.sysAccount(d, 'retained');
      if (net) lines.push({ accountId: ret.id, description: 'Accumulated funds (balancing figure)', debit: net < 0 ? -net : 0, credit: net > 0 ? net : 0 });
      const j = { date, narration: `Opening balances from ${y - 2}–${String(y - 1).slice(2)} accounts — ${e.name}`, lines, kind: 'opening', entityId: e.id };
      commit(dd => { if (existing) Object.assign(L.byId(dd.journals, existing.id), j); else dd.journals.push({ id: L.uid(), ...j }); }, 'Opening balances saved');
    },
  });
}

function closingModal(e, y) {
  const d = D(), postings = P();
  const { to } = NZ.taxYearRange(y);
  const st = NZ.yearState(d, e.id, y);
  const banks = NZ.entityBanks(d, e.id);
  if (!banks.length) { toast('Add a bank account for ' + e.name + ' first', 'warn'); return; }
  const books = b => { const base = postings.filter(p => p.accountId === b.ledgerAccountId && p.date <= to).reduce((s, p) => s + p.amount, 0); const unrec = d.bankTx.filter(t => t.bankAccountId === b.id && t.date <= to && t.status !== 'reconciled').reduce((s, t) => s + Number(t.amount || 0), 0); const r = L.fx(d, b.currency, null) || 1; return L.r2(base / r + unrec); };
  modal({
    title: `Bank balances at ${fdate(to)}`,
    body: `<p class="muted small">Enter the closing balance shown on each statement at ${fdate(to)}.</p>
      <table class="t"><thead><tr><th>Account</th><th class="num">In this dashboard</th><th>Statement balance</th></tr></thead><tbody>
      ${banks.map(b => `<tr><td>${esc(b.name)}${b.entityId === 'joint' ? ' <small class="muted">(joint)</small>' : ''}</td><td class="num">${money(books(b), b.currency)}</td><td><input type="number" step="0.01" name="b_${b.id}" value="${esc(st.closingBank?.[b.id] ?? '')}"></td></tr>`).join('')}
      </tbody></table>`,
    onSubmit: v => {
      const diffs = banks.filter(b => v[`b_${b.id}`] !== '' && Math.abs(Number(v[`b_${b.id}`]) - books(b)) > 0.5);
      editYS(e.id, y, s => { s.closingBank = Object.fromEntries(banks.map(b => [b.id, v[`b_${b.id}`] === '' ? '' : Number(v[`b_${b.id}`])])); }, diffs.length ? `Saved — ${diffs.map(b => b.name).join(', ')} doesn't match yet` : 'Balances agree');
    },
  });
}

function sourcesUnassigned(d, y) {
  const { from, to } = NZ.taxYearRange(y);
  const ids = new Set([...(d.entities || []).map(e => e.id), 'joint']);
  const banks = Object.fromEntries(d.bankAccounts.map(b => [b.id, b]));
  const out = [];
  for (const t of d.bankTx) if (t.date >= from && t.date <= to && t.status === 'reconciled' && t.recon?.kind === 'categorise' && !ids.has(t.recon.entityId || banks[t.bankAccountId]?.entityId)) out.push({ type: 'bank', id: t.id, date: t.date, desc: t.description, amount: t.amount, cur: banks[t.bankAccountId]?.currency, where: banks[t.bankAccountId]?.name });
  for (const x of d.invoices) if (x.status === 'approved' && x.date >= from && x.date <= to && !ids.has(x.entityId)) out.push({ type: 'doc', id: x.id, date: x.date, desc: `${x.type === 'sale' ? 'Invoice' : 'Bill'} ${x.number || ''} ${x.reference || ''}`, amount: L.docTotals(d, x).total * (x.type === 'sale' ? 1 : -1), cur: x.currency });
  for (const j of d.journals) if (j.status !== 'void' && j.date >= from && j.date <= to && !ids.has(j.entityId) && j.lines.every(l => !ids.has(l.entityId))) out.push({ type: 'journal', id: j.id, date: j.date, desc: `Journal: ${j.narration}`, amount: L.journalBalanced(j).debit, cur: cur() });
  return out.sort((a, b) => a.date.localeCompare(b.date));
}

function assignModal(y) {
  const d = D(), list = sourcesUnassigned(d, y).slice(0, 150);
  const unownedBanks = d.bankAccounts.filter(b => !b.archived && !b.entityId);
  modal({
    title: 'Assign transactions', wide: true,
    body: `${unownedBanks.length ? `<p class="small">Quickest fix: set an owner on these bank accounts and all their lines follow: <b>${unownedBanks.map(b => esc(b.name)).join(', ')}</b>. <a href="#/${app.dash}/bank">Bank accounts</a></p>` : ''}
      ${list.length ? `<table class="t compact"><thead><tr><th>Date</th><th>Transaction</th><th class="num">Amount</th><th>Belongs to</th></tr></thead><tbody>
      ${list.map((x, i) => `<tr><td>${fdate(x.date)}</td><td>${esc(x.desc)}${x.where ? `<br><small class="muted">${esc(x.where)}</small>` : ''}</td><td class="num">${money(x.amount, x.cur)}</td><td><select name="e${i}">${entityOptions(d, '', { blank: '—' })}</select></td></tr>`).join('')}
      </tbody></table>` : '<p class="muted">Everything in this year is assigned.</p>'}`,
    submit: list.length ? 'Save' : null, cancel: list.length ? 'Cancel' : 'Close',
    onSubmit: v => commit(dd => {
      list.forEach((x, i) => {
        const e = v[`e${i}`]; if (!e) return;
        if (x.type === 'bank') { const t = L.byId(dd.bankTx, x.id); t.recon = { ...t.recon, entityId: e }; }
        if (x.type === 'doc') L.byId(dd.invoices, x.id).entityId = e;
        if (x.type === 'journal') L.byId(dd.journals, x.id).entityId = e;
      });
    }, 'Assigned'),
  });
}

function peopleModal() {
  const d = D();
  const rows = [...entities(), { id: '', name: '', type: 'individual', ird: '' }];
  modal({
    title: 'People & trust details', wide: true,
    body: `<table class="t lines"><thead><tr><th>Name</th><th>Return</th><th>IRD number</th><th>Accountant / tax agent</th><th>Tax agent extension</th></tr></thead><tbody>
      ${rows.map((e, i) => `<tr><td><input name="name${i}" value="${esc(e.name)}" placeholder="${e.id ? '' : 'Add a person or trust…'}"><input type="hidden" name="id${i}" value="${esc(e.id)}"></td>
        <td><select name="type${i}" ${e.id ? 'disabled' : ''}>${options([{ id: 'individual', name: 'IR3 — individual' }, { id: 'trust', name: 'IR6 — trust' }], e.type)}</select></td>
        <td><input name="ird${i}" value="${esc(e.ird || '')}" placeholder="000-000-000"></td><td><input name="agent${i}" value="${esc(e.agent || '')}"></td>
        <td><input type="checkbox" name="ext${i}" ${e.agentExtension ? 'checked' : ''}></td></tr>`).join('')}
      </tbody></table>
      <h4>Joint accounts are shared</h4>
      <div class="form-grid">${entities().filter(e => e.type === 'individual').map(e => `<label>${esc(e.name)} %<input type="number" step="0.01" name="split_${e.id}" value="${esc(d.jointSplit?.[e.id] ?? 0)}"></label>`).join('')}</div>
      <p class="muted small">Usually 50 / 50 for jointly owned accounts and property. The trust's own accounts should be in the trust's name, not joint.</p>`,
    onSubmit: v => {
      const ppl = entities().filter(e => e.type === 'individual');
      const total = ppl.reduce((s, e) => s + (Number(v[`split_${e.id}`]) || 0), 0);
      if (ppl.length && Math.abs(total - 100) > 0.01) { toast('Joint shares must add up to 100%', 'warn'); return false; }
      commit(dd => {
        rows.forEach((e, i) => {
          const name = (v[`name${i}`] || '').trim();
          if (!e.id) { if (name) dd.entities.push({ id: L.uid(), name, type: v[`type${i}`] || 'individual', ird: v[`ird${i}`], agent: v[`agent${i}`], agentExtension: !!v[`ext${i}`] }); return; }
          Object.assign(L.byId(dd.entities, e.id), { name: name || e.name, ird: v[`ird${i}`], agent: v[`agent${i}`], agentExtension: !!v[`ext${i}`] });
        });
        dd.jointSplit = Object.fromEntries(ppl.map(e => [e.id, Number(v[`split_${e.id}`]) || 0]));
      }, 'Saved');
    },
  });
}

function certModal(e, y, cert) {
  modal({
    title: cert ? 'Edit certificate' : 'Add tax certificate',
    body: `<div class="form-grid">
      <label class="span2">Type<select name="kind">${options(NZ.CERT_KINDS, cert?.kind || 'interest')}</select></label>
      <label class="span2">Payer (bank, employer, company, country)<input name="payer" value="${esc(cert?.payer || '')}" required></label>
      <label>Gross income (before tax)<input type="number" step="0.01" name="gross" value="${esc(cert?.gross ?? '')}" required></label>
      <label>Tax deducted (RWT / PAYE / foreign tax)<input type="number" step="0.01" name="taxPaid" value="${esc(cert?.taxPaid ?? '')}"></label>
      <label>Imputation credits (dividends)<input type="number" step="0.01" name="imputation" value="${esc(cert?.imputation ?? '')}"></label>
      <label>Notes<input name="notes" value="${esc(cert?.notes || '')}"></label></div>
      <p class="muted small">Amounts in ${esc(cur())}. For dividends, "gross" includes imputation credits and RWT. For joint accounts, enter this person's share.</p>`,
    danger: cert ? 'Delete' : null,
    onDanger: () => editYS(e.id, y, s => { s.certs = s.certs.filter(x => x.id !== cert.id); }, 'Deleted'),
    onSubmit: v => editYS(e.id, y, s => {
      const o = { kind: v.kind, payer: v.payer, gross: Number(v.gross) || 0, taxPaid: Number(v.taxPaid) || 0, imputation: Number(v.imputation) || 0, notes: v.notes };
      if (cert) Object.assign(s.certs.find(x => x.id === cert.id), o); else s.certs.push({ id: L.uid(), ...o });
    }, 'Certificate saved'),
  });
}

function ratesModal() {
  const R = NZ.rates(D());
  modal({
    title: 'NZ tax rates',
    body: `<p class="muted small">Check these against ird.govt.nz each year. Leave the last bracket's limit empty.</p>
      <table class="t lines"><thead><tr><th>Income up to</th><th>Rate %</th></tr></thead><tbody>
      ${R.brackets.map((b, i) => `<tr><td><input type="number" name="up${i}" value="${esc(b.upTo ?? '')}"></td><td><input type="number" step="0.01" name="rate${i}" value="${esc(b.rate)}"></td></tr>`).join('')}</tbody></table>
      <div class="form-grid"><label>Trustee rate %<input type="number" step="0.01" name="trusteeRate" value="${R.trusteeRate}"></label><label>Lower trustee rate %<input type="number" step="0.01" name="trusteeLowRate" value="${R.trusteeLowRate}"></label>
      <label>Lower rate applies up to $<input type="number" name="trusteeThreshold" value="${R.trusteeThreshold}"></label></div>`,
    danger: 'Reset to defaults',
    onDanger: () => commit(dd => { delete dd.settings.nzTax; }, 'Rates reset'),
    onSubmit: v => commit(dd => {
      dd.settings.nzTax = {
        brackets: R.brackets.map((b, i) => ({ upTo: v[`up${i}`] === '' ? null : Number(v[`up${i}`]), rate: Number(v[`rate${i}`]) || 0 })),
        trusteeRate: Number(v.trusteeRate), trusteeLowRate: Number(v.trusteeLowRate), trusteeThreshold: Number(v.trusteeThreshold),
      };
    }, 'Rates saved'),
  });
}

// ---------- accountant pack ----------
function pack(e, y) {
  const d = D(), postings = P(), c = cur();
  const ws = NZ.worksheet(d, postings, e.id, y);
  const items = NZ.checklist(d, postings, e.id, y);
  const st = ws.state;
  const qs = NZ.QUESTIONS[e.type] || [];
  const ans = q => q.type === 'yesno' ? `${({ yes: 'Yes', no: 'No', unsure: 'Not sure — please advise' })[st.answers[q.id]] || '—'}${st.answers[`${q.id}_note`] ? ` — ${esc(st.answers[`${q.id}_note`])}` : ''}` : esc(st.answers[q.id] || '—');
  const files = (d.files || []).filter(f => f.entityId === e.id && (f.year === y || f.year === y - 1));
  const w = window.open('', '_blank');
  if (!w) { toast('Allow pop-ups to open the accountant pack', 'warn'); return; }
  w.document.write(`<!DOCTYPE html><html><head><meta charset="utf-8"><title>${esc(e.name)} — ${y - 1}-${String(y).slice(2)} year-end pack</title>
    <link rel="stylesheet" href="/admin/admin.css"><style>body{background:#fff;padding:32px;max-width:900px;margin:auto}.card{box-shadow:none;border:1px solid #e6dfd2;break-inside:avoid;margin:0 0 18px}h1{margin:0}.cover{border-bottom:2px solid #363925;margin-bottom:24px;padding-bottom:12px}@media print{body{padding:0}.no-print{display:none}}</style></head><body>
    <div class="cover"><p class="eyebrow">Year-end information for the accountant</p><h1>${esc(e.name)}</h1>
      <p>${formName(e)} · ${esc(NZ.taxYearLabel(y))}<br>IRD number: ${esc(e.ird || 'not entered')}${e.agent ? ` · Accountant: ${esc(e.agent)}` : ''}<br><span class="muted">Prepared ${fdate(L.todayISO())} from the Berryman Family accounts. All figures in ${esc(c)}; tax figures are estimates for the accountant to confirm.</span></p>
      <button class="btn primary no-print" onclick="print()">Print / save as PDF</button></div>
    <section class="card"><h2>Checklist</h2>${items.map(i => `<div class="check-row">${tick(i.done)}<span>${esc(i.label)}</span></div>`).join('')}</section>
    ${statementsHTML(d, postings, e, y)}
    <section class="card report"><h2>${formName(e)} tax worksheet</h2>${worksheetHTML(ws, e)}
      ${ws.warnings.length ? `<h4>Points to check</h4><ul>${ws.warnings.map(x => `<li>${esc(x)}</li>`).join('')}</ul>` : ''}</section>
    ${e.type === 'trust' && ws.allocations?.length ? `<section class="card"><h2>Beneficiary income (trustees' resolution)</h2><table class="t"><thead><tr><th>Beneficiary</th><th class="num">Income</th><th class="num">Tax credits</th></tr></thead><tbody>${ws.allocations.map(a => `<tr><td>${esc(a.name)}${a.minor ? ' (under 16)' : ''}</td><td class="num">${money(a.amount, c)}</td><td class="num">${money(a.credits, c)}</td></tr>`).join('')}</tbody></table></section>` : ''}
    <section class="card"><h2>Tax certificates</h2>${st.certs.length ? `<table class="t"><thead><tr><th>Type</th><th>Payer</th><th class="num">Gross</th><th class="num">Tax deducted</th><th class="num">Imputation</th></tr></thead><tbody>${st.certs.map(x => `<tr><td>${esc(NZ.CERT_KINDS.find(k => k.id === x.kind)?.name || '')}</td><td>${esc(x.payer)}</td><td class="num">${money(x.gross, c)}</td><td class="num">${money(x.taxPaid, c)}</td><td class="num">${x.imputation ? money(x.imputation, c) : ''}</td></tr>`).join('')}</tbody></table>` : '<p class="muted">None entered.</p>'}</section>
    <section class="card"><h2>Answers to your questions</h2><table class="t"><tbody>${qs.map(q => `<tr><td style="width:55%">${esc(q.text)}</td><td>${ans(q)}</td></tr>`).join('')}${st.notes ? `<tr><td>Other notes</td><td>${esc(st.notes)}</td></tr>` : ''}</tbody></table></section>
    <section class="card"><h2>Documents on file</h2>${files.length ? `<ul>${files.map(f => `<li>${esc(f.name)} — ${esc(FILE_KINDS.find(k => k.id === f.kind)?.name || '')} (${f.year - 1}–${String(f.year).slice(2)})</li>`).join('')}</ul><p class="muted small">Download these from the dashboard and attach them when you email the accountant.</p>` : '<p class="muted">None uploaded.</p>'}</section>
    </body></html>`);
  w.document.close();
}

// ---------- view ----------
export default {
  title: ([eid]) => eid && ent(eid) ? `${ent(eid).name} — end of year` : 'End of year & IRD',
  render([eid, ys]) {
    const d = D();
    if (!hasEntities(d)) return '<div class="card"><h2>End of year</h2><p class="muted">This feature is for the Berryman Family dashboard.</p></div>';
    const y = Number(ys) || app.ui.yeYear || defaultYear();
    app.ui.yeYear = y;
    const e = ent(eid);
    app.ui.yeCurrent = e?.id || null;
    if (!e) return overview(y);
    if (app.ui.yeEntity !== e.id) { app.ui.yeEntity = e.id; app.ui.yeTab = 'checklist'; }
    return entityPage(e, y);
  },
  actions: {
    tab: el => { app.ui.yeTab = el.dataset.tab; rerender(); },
    people: () => peopleModal(),
    rates: () => ratesModal(),
    assign: el => assignModal(Number(el.dataset.y) || app.ui.yeYear),
    opening: () => openingModal(ent(app.ui.yeEntity), app.ui.yeYear),
    closing: () => closingModal(ent(app.ui.yeEntity), app.ui.yeYear),
    cert: el => { const e = ent(app.ui.yeEntity), y = app.ui.yeYear; certModal(e, y, el.dataset.id ? NZ.yearState(D(), e.id, y).certs.find(x => x.id === el.dataset.id) : null); },
    pack: () => pack(ent(app.ui.yeEntity), app.ui.yeYear),
    'gl-csv': () => {
      const e = ent(app.ui.yeEntity), y = app.ui.yeYear;
      const rows = NZ.ledgerRows(D(), P(), e.id, y);
      download(`${e.name.replace(/\W+/g, '-')}-ledger-${y - 1}-${String(y).slice(2)}.csv`, csv([['Date', 'Code', 'Account', 'IRD category', 'Description', 'Debit', 'Credit', 'Note'], ...rows.map(r => [r.date, r.code, r.account, r.ird, r.description, r.debit, r.credit, r.share])]));
    },
    'del-file': async el => {
      const f = L.byId(D().files, el.dataset.id);
      if (!await confirmBox(`Delete ${f.name}?`, { danger: true, ok: 'Delete' })) return;
      const r = await deleteFile(f.path);
      if (!r.ok && r.status !== 404) { toast(r.json.error || 'Could not delete', 'error'); return; }
      commit(dd => { dd.files = dd.files.filter(x => x.id !== f.id); }, 'Deleted');
    },
  },
  forms: {
    ws: f => { const v = Object.fromEntries(new FormData(f)); editYS(app.ui.yeEntity, app.ui.yeYear, s => { s.lossesBf = Number(v.lossesBf) || 0; s.provisionalPaid = Number(v.provisionalPaid) || 0; }, 'Updated'); },
    alloc: f => {
      const fd = new FormData(f), out = [];
      for (let i = 0; fd.has(`amt${i}`); i++) {
        const amount = Number(fd.get(`amt${i}`)) || 0; if (!amount) continue;
        const ben = fd.get(`ben${i}`), name = fd.get(`name${i}`);
        if (!ben && !name) { toast(`Choose or name the beneficiary on row ${i + 1}`, 'warn'); return; }
        out.push({ beneficiaryId: ben || null, name, amount, minor: fd.get(`minor${i}`) === 'on' });
      }
      editYS(app.ui.yeEntity, app.ui.yeYear, s => { s.allocations = out; s.answers = { ...s.answers, noDistribution: fd.get('noDistribution') === 'on' }; }, 'Beneficiary income saved');
    },
    answers: f => {
      const v = Object.fromEntries(new FormData(f));
      const notes = v.notes; delete v.notes;
      editYS(app.ui.yeEntity, app.ui.yeYear, s => { s.answers = { ...s.answers, ...v }; s.notes = notes; }, 'Answers saved');
    },
    upload: async f => {
      const file = f.file.files[0]; if (!file) return;
      if (file.size > 3 * 1024 * 1024) { toast('Files must be 3 MB or smaller. Try "Reduce file size" when saving the PDF.', 'warn'); return; }
      const btn = f.querySelector('button'); btn.disabled = true; btn.textContent = 'Uploading…';
      const r = await uploadFile(file);
      btn.disabled = false; btn.textContent = 'Upload';
      if (!r.ok) { toast(r.json.error || 'Upload failed', 'error'); return; }
      const kind = f.kind.value, year = Number(f.year.value);
      commit(dd => { dd.files = dd.files || []; dd.files.push({ id: L.uid(), entityId: app.ui.yeEntity, kind, year, name: r.json.name, path: r.json.path, size: r.json.size, type: r.json.type, uploaded: new Date().toISOString() }); }, 'Uploaded');
    },
  },
  onChange(e) {
    if (e.target.id === 'ye-year') { const y = e.target.value; app.ui.yeYear = Number(y); go(`yearend/${app.ui.yeCurrent || 'all'}/${y}`); }
  },
};
