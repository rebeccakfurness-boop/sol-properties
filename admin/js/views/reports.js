import { app, P, cur, rerender, go } from '../state.js';
import * as L from '../ledger.js';
import { esc, money, fdate, fmonth, periodPicker, periodPresets, accountOptions, download, csv, empty } from '../ui.js';

const D = () => app.data;
const REPORTS = {
  pl: 'Profit & loss', bs: 'Balance sheet', tb: 'Trial balance', ar: 'Aged receivables', ap: 'Aged payables', cash: 'Cash summary', gl: 'Account transactions',
};

export function periodState() {
  const fy = D().settings.fyStartMonth || 1;
  if (!app.ui.period) { const p = periodPresets(fy)['ytd']; app.ui.period = { preset: 'ytd', from: p.from, to: p.to }; }
  return app.ui.period;
}

export function handlePeriodChange(e) {
  const st = periodState();
  if (e.target.matches('[data-period]')) {
    st.preset = e.target.value;
    if (st.preset !== 'custom') Object.assign(st, periodPresets(D().settings.fyStartMonth || 1)[st.preset]);
    rerender(); return true;
  }
  if (e.target.matches('[data-from]')) { st.from = e.target.value; st.preset = 'custom'; rerender(); return true; }
  if (e.target.matches('[data-to]')) { st.to = e.target.value; st.preset = 'custom'; rerender(); return true; }
  return false;
}

let lastExport = null;

export default {
  title: 'Reports',
  render([which = 'pl']) {
    const d = D(), c = cur(), postings = P(), st = periodState();
    const rep = REPORTS[which] ? which : 'pl';
    const asOfOnly = rep === 'bs' || rep === 'tb' || rep === 'ar' || rep === 'ap';
    let body = '';
    lastExport = null;
    if (rep === 'pl') body = pl(d, postings, st, c);
    if (rep === 'bs') body = bs(d, postings, st.to, c);
    if (rep === 'tb') body = tb(d, postings, st.to, c);
    if (rep === 'ar' || rep === 'ap') body = aged(d, rep === 'ar' ? 'sale' : 'purchase', st.to, c);
    if (rep === 'cash') body = cash(d, postings, st, c);
    if (rep === 'gl') body = gl(d, postings, st, c);
    return `
      <div class="page-head no-print"><div><h1>Reports</h1></div><div class="actions"><button class="btn ghost" data-act="csv">Export CSV</button><button class="btn" data-act="print">Print / PDF</button></div></div>
      <div class="tabs wrap no-print">${Object.entries(REPORTS).map(([k, v]) => `<a class="${k === rep ? 'on' : ''}" href="#/${app.dash}/reports/${k}">${v}</a>`).join('')}</div>
      <div class="toolbar no-print">${asOfOnly ? `<div class="period"><span class="muted">As at</span> <input type="date" data-to value="${esc(st.to)}"></div>` : periodPicker(st, d.settings.fyStartMonth)}
        ${rep === 'pl' ? `<label class="check"><input type="checkbox" id="pl-monthly" ${app.ui.plMonthly ? 'checked' : ''}> Show by month</label>` : ''}
        ${rep === 'pl' && d.projects.length ? `<select id="pl-project"><option value="">All projects</option>${d.projects.map(p => `<option value="${p.id}"${app.ui.plProject === p.id ? ' selected' : ''}>${esc(p.name)}</option>`).join('')}</select>` : ''}
      </div>
      <div class="card report">
        <div class="report-head"><h2>${esc(REPORTS[rep])}</h2><p>${esc(d.settings.legalName || d.settings.name)}<br><span class="muted">${asOfOnly ? `As at ${fdate(st.to)}` : `${fdate(st.from)} – ${fdate(st.to)}`} · ${esc(c)}</span></p></div>
        ${body}
      </div>`;
  },
  actions: {
    print: () => window.print(),
    csv: () => { if (lastExport) download(lastExport.name, csv(lastExport.rows)); },
    gl: el => { app.ui.glAccount = el.dataset.id; go('reports/gl'); },
  },
  onChange(e) {
    if (handlePeriodChange(e)) return;
    if (e.target.id === 'pl-monthly') { app.ui.plMonthly = e.target.checked; rerender(); }
    if (e.target.id === 'pl-project') { app.ui.plProject = e.target.value; rerender(); }
    if (e.target.id === 'gl-account') { app.ui.glAccount = e.target.value; rerender(); }
  },
};

const acctLink = (a) => a.id && !a.id.startsWith('_') ? `<a href="#" data-act="gl" data-id="${a.id}">${esc(a.name)}</a>` : esc(a.name);

function pl(d, postings, st, c) {
  const filter = app.ui.plProject ? p => p.projectId === app.ui.plProject : null;
  if (app.ui.plMonthly) {
    const cols = [];
    for (let s = L.monthStart(st.from); s <= st.to && cols.length < 24; s = L.addMonths(s, 1)) cols.push({ from: s < st.from ? st.from : s, to: L.monthEnd(s) > st.to ? st.to : L.monthEnd(s), label: fmonth(s) });
    const reps = cols.map(col => L.profitAndLoss(d, postings, col.from, col.to, filter));
    const total = L.profitAndLoss(d, postings, st.from, st.to, filter);
    const rows = [['Account', ...cols.map(x => x.label), 'Total']];
    const section = (key, title) => {
      const accts = total.sections[key].map(x => x.account);
      if (!accts.length) return '';
      let h = `<tr class="sec"><td colspan="${cols.length + 2}">${title}</td></tr>`;
      for (const a of accts) {
        const vals = reps.map(r => r.sections[key].find(x => x.account.id === a.id)?.amount || 0);
        const t = total.sections[key].find(x => x.account.id === a.id).amount;
        rows.push([a.name, ...vals, t]);
        h += `<tr><td>${acctLink(a)}</td>${vals.map(v => `<td class="num">${v ? money(v, c, { plain: true }) : ''}</td>`).join('')}<td class="num b">${money(t, c, { plain: true })}</td></tr>`;
      }
      return h;
    };
    const line = (label, key, cls = 'total') => { rows.push([label, ...reps.map(r => r[key]), total[key]]); return `<tr class="${cls}"><td>${label}</td>${reps.map(r => `<td class="num">${money(r[key], c, { plain: true })}</td>`).join('')}<td class="num">${money(total[key], c, { plain: true })}</td></tr>`; };
    lastExport = { name: 'profit-and-loss-monthly.csv', rows };
    return `<div class="scroll"><table class="t report-t wide"><thead><tr><th></th>${cols.map(x => `<th class="num">${x.label}</th>`).join('')}<th class="num">Total</th></tr></thead><tbody>
      ${section('revenue', 'Income')}${line('Total income', 'revenue', 'sub')}
      ${section('direct_cost', 'Less cost of sales')}${total.costOfSales ? line('Gross profit', 'grossProfit') : ''}
      ${section('other_income', 'Plus other income')}
      ${section('expense', app.dash === 'family' ? 'Spending' : 'Less operating expenses')}${line(app.dash === 'family' ? 'Total spending' : 'Total operating expenses', 'expenses', 'sub')}
      ${line(app.dash === 'family' ? 'Net savings' : 'Net profit', 'netProfit', 'grand')}</tbody></table></div>`;
  }
  const r = L.profitAndLoss(d, postings, st.from, st.to, filter);
  const rows = [['Account', 'Amount']];
  const sec = (key, title, totalLabel, total) => {
    const list = r.sections[key]; if (!list.length) return '';
    list.forEach(x => rows.push([x.account.name, x.amount]));
    if (totalLabel) rows.push([totalLabel, total]);
    return `<tr class="sec"><td colspan="2">${title}</td></tr>${list.map(x => `<tr><td>${acctLink(x.account)}</td><td class="num">${money(x.amount, c, { plain: true })}</td></tr>`).join('')}${totalLabel ? `<tr class="sub"><td>${totalLabel}</td><td class="num">${money(total, c, { plain: true })}</td></tr>` : ''}`;
  };
  rows.push(['Net profit', r.netProfit]);
  lastExport = { name: 'profit-and-loss.csv', rows };
  if (!r.revenue && !r.expenses && !r.costOfSales && !r.otherIncome) return empty('Nothing in this period', 'Reconcile bank lines or approve invoices and bills to see them here.');
  return `<table class="t report-t"><tbody>
    ${sec('revenue', app.dash === 'family' ? 'Income' : 'Trading income', 'Total income', r.revenue)}
    ${sec('direct_cost', 'Less cost of sales', 'Total cost of sales', r.costOfSales)}
    ${r.costOfSales ? `<tr class="total"><td>Gross profit</td><td class="num">${money(r.grossProfit, c, { plain: true })}</td></tr>` : ''}
    ${sec('other_income', 'Plus other income', 'Total other income', r.otherIncome)}
    ${sec('expense', app.dash === 'family' ? 'Spending' : 'Less operating expenses', app.dash === 'family' ? 'Total spending' : 'Total operating expenses', r.expenses)}
    <tr class="grand"><td>${app.dash === 'family' ? 'Net savings' : 'Net profit'}</td><td class="num">${money(r.netProfit, c, { plain: true })}</td></tr>
  </tbody></table>`;
}

function bs(d, postings, asOf, c) {
  const r = L.balanceSheet(d, postings, asOf);
  const rows = [['Account', 'Amount']];
  const sec = (key, title, total) => {
    r.rows[key].forEach(x => rows.push([x.account.name, x.amount])); rows.push([`Total ${title.toLowerCase()}`, total]);
    return `<tr class="sec"><td colspan="2">${title}</td></tr>${r.rows[key].map(x => `<tr><td>${acctLink(x.account)}</td><td class="num">${money(x.amount, c, { plain: true })}</td></tr>`).join('')}<tr class="sub"><td>Total ${title.toLowerCase()}</td><td class="num">${money(total, c, { plain: true })}</td></tr>`;
  };
  lastExport = { name: 'balance-sheet.csv', rows };
  return `<table class="t report-t"><tbody>
    ${sec('asset', 'Assets', r.assets)}${sec('liability', 'Liabilities', r.liabilities)}
    <tr class="total"><td>Net assets</td><td class="num">${money(r.netAssets, c, { plain: true })}</td></tr>
    ${sec('equity', 'Equity', r.equity)}</tbody></table>
    ${r.balanced ? '' : '<p class="error-text">The balance sheet does not balance — please let your developer know.</p>'}
    ${app.dash === 'family' ? '<p class="muted small">Tip: the Net worth page also includes assets you value manually (house, car, investments).</p>' : ''}`;
}

function tb(d, postings, asOf, c) {
  const r = L.trialBalance(d, postings, asOf);
  lastExport = { name: 'trial-balance.csv', rows: [['Code', 'Account', 'Debit', 'Credit'], ...r.rows.map(x => [x.account.code, x.account.name, x.debit, x.credit]), ['', 'Total', r.debit, r.credit]] };
  return `<table class="t report-t"><thead><tr><th>Code</th><th>Account</th><th class="num">Debit</th><th class="num">Credit</th></tr></thead><tbody>
    ${r.rows.map(x => `<tr><td>${esc(x.account.code)}</td><td>${acctLink(x.account)}</td><td class="num">${x.debit ? money(x.debit, c, { plain: true }) : ''}</td><td class="num">${x.credit ? money(x.credit, c, { plain: true }) : ''}</td></tr>`).join('')}
    <tr class="grand"><td></td><td>Total</td><td class="num">${money(r.debit, c, { plain: true })}</td><td class="num">${money(r.credit, c, { plain: true })}</td></tr></tbody></table>`;
}

function aged(d, type, asOf, c) {
  const r = L.aged(d, type, asOf);
  lastExport = { name: `aged-${type === 'sale' ? 'receivables' : 'payables'}.csv`, rows: [['Contact', ...r.buckets, 'Total'], ...r.rows.map(x => [L.byId(d.contacts, x.contactId)?.name || '—', ...x.b, x.total]), ['Total', ...r.totals, r.total]] };
  if (!r.rows.length) return empty('Nothing outstanding', `No unpaid ${type === 'sale' ? 'invoices' : 'bills'} at this date.`);
  return `<div class="scroll"><table class="t report-t"><thead><tr><th>Contact</th>${r.buckets.map(b => `<th class="num">${b}</th>`).join('')}<th class="num">Total</th></tr></thead><tbody>
    ${r.rows.map(x => `<tr><td><a href="#/${app.dash}/contacts/${x.contactId}">${esc(L.byId(d.contacts, x.contactId)?.name || '—')}</a></td>${x.b.map((v, i) => `<td class="num ${i >= 2 && v ? 'neg' : ''}">${v ? money(v, c, { plain: true }) : ''}</td>`).join('')}<td class="num b">${money(x.total, c, { plain: true })}</td></tr>`).join('')}
    <tr class="grand"><td>Total</td>${r.totals.map(v => `<td class="num">${money(v, c, { plain: true })}</td>`).join('')}<td class="num">${money(r.total, c, { plain: true })}</td></tr></tbody></table></div>`;
}

function cash(d, postings, st, c) {
  const months = [];
  for (let s = L.monthStart(st.from); s <= st.to && months.length < 24; s = L.addMonths(s, 1)) months.push(s);
  const bankIds = new Set(d.bankAccounts.map(b => b.ledgerAccountId));
  // For each bank posting, find the "other side" accounts of the same source document
  const bySrc = {};
  for (const p of postings) (bySrc[p.src + p.srcId + (p.payId || '')] = bySrc[p.src + p.srcId + (p.payId || '')] || []).push(p);
  const table = {}; // accountId -> month -> amount (positive = cash in)
  for (const group of Object.values(bySrc)) {
    const bankSide = group.filter(p => bankIds.has(p.accountId));
    if (!bankSide.length || group[0].date < st.from || group[0].date > st.to || group[0].src === 'opening') continue;
    const m = L.monthStart(group[0].date);
    for (const p of group) {
      if (bankIds.has(p.accountId)) continue;
      table[p.accountId] = table[p.accountId] || {};
      table[p.accountId][m] = (table[p.accountId][m] || 0) - p.amount;
    }
  }
  const sumM = m => L.r2(Object.values(table).reduce((s, x) => s + (x[m] || 0), 0));
  const rowsOf = filterFn => Object.entries(table).filter(([id]) => filterFn(L.byId(d.accounts, id))).map(([id, v]) => ({ a: L.byId(d.accounts, id) || { name: id }, v }));
  const income = rowsOf(a => a && (a.type === 'revenue' || a.type === 'other_income'));
  const spend = rowsOf(a => a && (a.type === 'direct_cost' || a.type === 'expense'));
  const other = rowsOf(a => !a || !L.ACCOUNT_TYPES[a.type]?.pl);
  const rows = [['', ...months.map(fmonth), 'Total']];
  const tr = r => { const vals = months.map(m => L.r2(r.v[m] || 0)); const t = L.r2(vals.reduce((a, b) => a + b, 0)); rows.push([r.a.name, ...vals, t]); return `<tr><td>${esc(r.a.name)}</td>${vals.map(v => `<td class="num">${v ? money(v, c, { plain: true }) : ''}</td>`).join('')}<td class="num b">${money(t, c, { plain: true })}</td></tr>`; };
  const opening = m => { let s = 0; for (const p of postings) if (bankIds.has(p.accountId) && p.date < m) s += p.amount; return L.r2(s); };
  lastExport = { name: 'cash-summary.csv', rows };
  return `<div class="scroll"><table class="t report-t wide"><thead><tr><th></th>${months.map(m => `<th class="num">${fmonth(m)}</th>`).join('')}<th class="num">Total</th></tr></thead><tbody>
    <tr class="sub"><td>Opening bank balance (in books)</td>${months.map(m => `<td class="num">${money(opening(m), c, { plain: true })}</td>`).join('')}<td></td></tr>
    ${income.length ? `<tr class="sec"><td colspan="${months.length + 2}">Income</td></tr>${income.map(tr).join('')}` : ''}
    ${spend.length ? `<tr class="sec"><td colspan="${months.length + 2}">Spending</td></tr>${spend.map(tr).join('')}` : ''}
    ${other.length ? `<tr class="sec"><td colspan="${months.length + 2}">Other movements (payments, tax, transfers, loans, owner funds)</td></tr>${other.map(tr).join('')}` : ''}
    <tr class="total"><td>Net cash movement</td>${months.map(m => `<td class="num">${money(sumM(m), c, { plain: true })}</td>`).join('')}<td class="num">${money(months.reduce((s, m) => s + sumM(m), 0), c, { plain: true })}</td></tr>
    <tr class="grand"><td>Closing bank balance (in books)</td>${months.map(m => `<td class="num">${money(opening(L.addDays(L.monthEnd(m), 1)), c, { plain: true })}</td>`).join('')}<td></td></tr>
  </tbody></table></div><p class="muted small">Only reconciled transactions and recorded payments are included. Unreconciled statement lines are not.</p>`;
}

function gl(d, postings, st, c) {
  const id = app.ui.glAccount || d.accounts.find(a => a.type === 'bank')?.id || d.accounts[0].id;
  const a = L.byId(d.accounts, id);
  const opening = L.r2(postings.filter(p => p.accountId === id && p.date < st.from).reduce((s, p) => s + p.amount, 0));
  const list = postings.filter(p => p.accountId === id && p.date >= st.from && p.date <= st.to).sort((x, y) => x.date.localeCompare(y.date));
  let run = opening;
  const rows = [['Date', 'Description', 'Source', 'Debit', 'Credit', 'Balance']];
  const html = list.map(p => {
    run = L.r2(run + p.amount);
    const contact = p.contactId ? L.byId(d.contacts, p.contactId)?.name : '';
    rows.push([p.date, p.desc, p.src, p.amount > 0 ? p.amount : '', p.amount < 0 ? -p.amount : '', run]);
    const link = p.src === 'sale' || p.src === 'purchase' || p.src === 'payment' ? `#/${app.dash}/invoice/${p.srcId}` : p.src === 'bank' ? `#/${app.dash}/account/${L.byId(d.bankTx, p.srcId)?.bankAccountId}` : p.src === 'journal' ? `#/${app.dash}/journals` : '';
    return `<tr><td class="nowrap">${fdate(p.date)}</td><td>${link ? `<a href="${link}">${esc(p.desc)}</a>` : esc(p.desc)}${contact ? ` <small class="muted">· ${esc(contact)}</small>` : ''}</td><td class="muted">${esc(p.src)}</td><td class="num">${p.amount > 0 ? money(p.amount, c, { plain: true }) : ''}</td><td class="num">${p.amount < 0 ? money(-p.amount, c, { plain: true }) : ''}</td><td class="num">${money(run, c, { plain: true })}</td></tr>`;
  }).join('');
  lastExport = { name: `account-${a?.code || ''}.csv`, rows };
  return `<label class="inline no-print">Account <select id="gl-account">${accountOptions(d, id, { blank: null, includeBank: true }).replace('<optgroup', `<option value="${L.sysAccount(d, 'ar')?.id}"${id === L.sysAccount(d, 'ar')?.id ? ' selected' : ''}>Accounts Receivable</option><option value="${L.sysAccount(d, 'ap')?.id}"${id === L.sysAccount(d, 'ap')?.id ? ' selected' : ''}>Accounts Payable</option><optgroup`)}</select></label>
    <h3>${esc(a?.code || '')} ${esc(a?.name || '')}</h3>
    <table class="t report-t"><thead><tr><th>Date</th><th>Description</th><th>Source</th><th class="num">Debit</th><th class="num">Credit</th><th class="num">Balance</th></tr></thead><tbody>
    <tr class="sub"><td colspan="5">Opening balance</td><td class="num">${money(opening, c, { plain: true })}</td></tr>${html}
    <tr class="grand"><td colspan="5">Closing balance</td><td class="num">${money(run, c, { plain: true })}</td></tr></tbody></table>`;
}
