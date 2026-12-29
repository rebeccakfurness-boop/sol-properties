import { app, P, cur, commit, rerender } from '../state.js';
import * as L from '../ledger.js';
import { CURRENCIES } from '../presets.js';
import { esc, money, fdate, fmonth, modal, lineChart, barChart, options, accountOptions, empty } from '../ui.js';

const D = () => app.data;
const FREQ = [{ id: 'weekly', name: 'Weekly' }, { id: 'fortnightly', name: 'Fortnightly' }, { id: 'monthly', name: 'Monthly' }, { id: 'quarterly', name: 'Quarterly' }, { id: 'annually', name: 'Annually' }, { id: 'once', name: 'One-off' }];

export default {
  title: 'Cash flow forecast',
  render() {
    const d = D(), c = cur();
    const ui = app.ui.fc = app.ui.fc || { horizon: 'm12' };
    const opts = { w13: { periods: 13, unit: 'week' }, m6: { periods: 6, unit: 'month' }, m12: { periods: 12, unit: 'month' }, m24: { periods: 24, unit: 'month' } }[ui.horizon];
    const f = L.forecast(d, P(), opts);
    const label = (r, i) => opts.unit === 'week' ? `W${i + 1}` : fmonth(r.start);
    return `
      <div class="page-head"><div><h1>Cash flow forecast</h1><p class="muted">Starts from today's cash on hand and adds money you expect in and out.</p></div>
        <div class="actions"><select id="fc-h">${options([{ id: 'w13', name: 'Next 13 weeks' }, { id: 'm6', name: 'Next 6 months' }, { id: 'm12', name: 'Next 12 months' }, { id: 'm24', name: 'Next 24 months' }], ui.horizon)}</select>
        <button class="btn primary" data-act="add">Add expected item</button></div></div>
      <div class="kpis">
        <div class="kpi"><small>Cash today</small><b>${money(f.opening, c)}</b></div>
        <div class="kpi"><small>Expected in</small><b class="pos">${money(f.rows.reduce((s, r) => s + r.in, 0), c)}</b></div>
        <div class="kpi"><small>Expected out</small><b class="neg">${money(f.rows.reduce((s, r) => s + r.out, 0), c)}</b></div>
        <div class="kpi"><small>Lowest point</small><b class="${f.lowest.closing < 0 ? 'neg' : ''}">${money(f.lowest.closing, c)}</b><span>${fdate(f.lowest.start)}</span></div>
      </div>
      ${f.lowest.closing < 0 ? `<div class="banner error">Cash is forecast to go negative around ${fdate(f.lowest.start)}. Chase invoices, move bills, or plan funding.</div>` : ''}
      <div class="grid2">
        <section class="card"><h2>Projected balance</h2>${lineChart([{ label: 'Now', value: f.opening }, ...f.rows.map((r, i) => ({ label: label(r, i), value: r.closing }))], { cur: c })}</section>
        <section class="card"><h2>In vs out</h2>${barChart(f.rows.map((r, i) => ({ ...r, label: label(r, i) })), { cur: c })}</section>
      </div>
      <section class="card flush"><div class="scroll"><table class="t report-t wide"><thead><tr><th></th>${f.rows.map((r, i) => `<th class="num">${label(r, i)}</th>`).join('')}</tr></thead><tbody>
        <tr><td>Opening</td>${f.rows.map(r => `<td class="num">${money(r.opening, c, { plain: true })}</td>`).join('')}</tr>
        <tr><td>Money in</td>${f.rows.map(r => `<td class="num pos">${r.in ? money(r.in, c, { plain: true }) : ''}</td>`).join('')}</tr>
        <tr><td>Money out</td>${f.rows.map(r => `<td class="num neg">${r.out ? money(r.out, c, { plain: true }) : ''}</td>`).join('')}</tr>
        <tr class="grand"><td>Closing</td>${f.rows.map(r => `<td class="num ${r.closing < 0 ? 'neg' : ''}">${money(r.closing, c, { plain: true })}</td>`).join('')}</tr>
      </tbody></table></div></section>

      <div class="grid2">
        <section class="card flush"><div class="card-head pad"><div><h2>Recurring & expected items</h2><p class="muted small">Wages, rent, loan repayments, school fees, expected sales…</p></div><button class="btn small" data-act="add">Add</button></div>
          ${d.recurring.length ? `<table class="t"><thead><tr><th>Item</th><th>How often</th><th>Next</th><th class="num">Amount</th></tr></thead><tbody>
            ${[...d.recurring].sort((a, b) => (a.nextDate || '').localeCompare(b.nextDate || '')).map(r => `<tr class="click" data-act="edit" data-id="${r.id}"><td>${esc(r.name)}</td><td>${esc(FREQ.find(x => x.id === r.frequency)?.name || '')}${r.endDate ? ` <small class="muted">until ${fdate(r.endDate)}</small>` : ''}</td><td class="nowrap">${fdate(r.nextDate)}</td><td class="num ${r.direction === 'in' ? 'pos' : 'neg'}">${r.direction === 'in' ? '+' : '−'}${money(r.amount, r.currency || c)}</td></tr>`).join('')}</tbody></table>`
          : '<p class="muted pad">Nothing yet. Add regular costs and expected income to make the forecast realistic.</p>'}</section>
        <section class="card flush"><div class="card-head pad"><h2>Everything in the forecast</h2></div>
          ${f.flows.length ? `<div class="scroll tall"><table class="t compact"><tbody>${f.flows.slice(0, 200).map(x => `<tr><td class="nowrap">${fdate(x.date)}${x.overdue ? ' <small class="tag warn">overdue</small>' : ''}</td><td>${esc(x.label)}</td><td class="num ${x.amount < 0 ? 'neg' : 'pos'}">${money(x.amount, c)}</td></tr>`).join('')}</tbody></table></div>`
          : '<p class="muted pad">No expected items yet.</p>'}</section>
      </div>`;
  },
  onChange(e) { if (e.target.id === 'fc-h') { app.ui.fc.horizon = e.target.value; rerender(); } },
  actions: { add: () => recurringModal(), edit: el => recurringModal(L.byId(D().recurring, el.dataset.id)) },
};

export function recurringModal(r) {
  const d = D();
  modal({
    title: r ? 'Edit expected item' : 'Add expected item',
    body: `<div class="form-grid">
      <label class="span2">Name<input name="name" required value="${esc(r?.name || '')}" placeholder="e.g. Staff wages, Villa electricity, School fees"></label>
      <label>Money<select name="direction">${options([{ id: 'out', name: 'Going out' }, { id: 'in', name: 'Coming in' }], r?.direction || 'out')}</select></label>
      <label>Amount<input type="number" step="0.01" min="0" name="amount" required value="${esc(r?.amount ?? '')}"></label>
      <label>Currency<select name="currency">${options(CURRENCIES.map(x => ({ id: x, name: x })), r?.currency || d.settings.baseCurrency)}</select></label>
      <label>How often<select name="frequency">${options(FREQ, r?.frequency || 'monthly')}</select></label>
      <label>Next date<input type="date" name="nextDate" required value="${esc(r?.nextDate || L.todayISO())}"></label>
      <label>End date (optional)<input type="date" name="endDate" value="${esc(r?.endDate || '')}"></label>
      <label class="span2">Account (for reference)<select name="accountId">${accountOptions(d, r?.accountId, { blank: '— optional —' })}</select></label>
    </div>`,
    danger: r ? 'Delete' : null,
    onDanger: () => commit(dd => { dd.recurring = dd.recurring.filter(x => x.id !== r.id); }, 'Deleted'),
    onSubmit: v => commit(dd => {
      const obj = { name: v.name, direction: v.direction, amount: Number(v.amount) || 0, currency: v.currency, frequency: v.frequency, nextDate: v.nextDate, endDate: v.endDate || null, accountId: v.accountId || null };
      if (r) Object.assign(L.byId(dd.recurring, r.id), obj); else dd.recurring.push({ id: L.uid(), ...obj });
    }, 'Saved'),
  });
}
