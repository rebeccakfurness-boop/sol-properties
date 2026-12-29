import { app, P, cur, commit } from '../state.js';
import * as L from '../ledger.js';
import { esc, money, fdate, modal, confirmBox, periodPicker, statusPill, options, accountOptions, monthName } from '../ui.js';
import { periodState, handlePeriodChange } from './reports.js';

const D = () => app.data;

export default {
  title: 'Tax',
  render() {
    const d = D(), c = cur(), st = periodState(), postings = P(), today = L.todayISO();
    const r = L.taxReport(d, postings, st.from, st.to);
    const up = [];
    for (const ob of d.taxObligations) for (const p of L.obligationPeriods(ob, today, 4)) if (!d.createdAt || p.due >= d.createdAt) up.push({ ob, ...p, filing: d.filings.find(f => f.obligationId === ob.id && f.period === p.period) });
    up.sort((a, b) => a.due.localeCompare(b.due));
    return `
      <div class="page-head"><div><h1>Tax centre</h1><p class="muted">Tax collected and paid, estimated turnover taxes, and your filing calendar. Rates are starting points — confirm them with your accountant.</p></div></div>
      <div class="toolbar">${periodPicker(st, d.settings.fyStartMonth)}</div>

      <div class="grid2">
        <section class="card">
          <div class="card-head"><h2>Sales tax summary</h2></div>
          <p class="muted small">From approved invoices and bills, and bank lines coded with a tax rate.</p>
          ${r.rows.length ? `<table class="t compact"><thead><tr><th>Rate</th><th class="num">Sales (net)</th><th class="num">Tax on sales</th><th class="num">Purchases (net)</th><th class="num">Tax on purchases</th></tr></thead><tbody>
            ${r.rows.map(x => `<tr><td>${esc(L.byId(d.taxRates, x.taxRateId)?.name || x.taxRateId)}</td><td class="num">${money(x.salesNet, c)}</td><td class="num">${money(x.salesTax, c)}</td><td class="num">${money(x.purchasesNet, c)}</td><td class="num">${money(x.purchasesTax, c)}</td></tr>`).join('')}
            <tr class="total"><td>Total</td><td></td><td class="num">${money(r.collected, c)}</td><td></td><td class="num">${money(r.paid, c)}</td></tr></tbody></table>
            <p class="big">${r.net >= 0 ? 'Net tax to pay' : 'Net tax refundable'}: <b>${money(Math.abs(r.net), c)}</b></p>
            <p class="muted small">PB1/PBJT hotel tax can't be offset against purchases — pay the full "tax on sales" amount for PB1. PPN input tax is only creditable if you're PKP-registered with valid e-Faktur.</p>`
          : '<p class="muted">No taxed transactions in this period.</p>'}
        </section>

        <section class="card">
          <div class="card-head"><h2>Turnover taxes (estimates)</h2><button class="btn small" data-act="add-tt">Add</button></div>
          ${r.turnover.length ? `<table class="t compact"><thead><tr><th>Tax</th><th class="num">Rate</th><th class="num">Turnover</th><th class="num">Estimate</th><th></th></tr></thead><tbody>
            ${r.turnover.map(t => `<tr><td>${esc(t.name)}${t.note ? `<br><small class="muted">${esc(t.note)}</small>` : ''}</td><td class="num">${esc(t.rate)}%</td><td class="num">${money(t.base, c)}</td><td class="num b">${money(t.estimate, c)}</td><td><button class="icon-btn" data-act="edit-tt" data-id="${t.id}">✎</button></td></tr>`).join('')}</tbody></table>`
          : `<p class="muted">None set up. Add taxes charged on gross turnover, such as PPh Final 0.5% (UMKM) or PPh Final for construction services.</p>`}
        </section>
      </div>

      <section class="card flush">
        <div class="card-head pad"><div><h2>Filing & payment calendar</h2><p class="muted small">Mark each period as filed and paid to keep track.</p></div><button class="btn small" data-act="add-ob">Add obligation</button></div>
        ${up.length ? `<table class="t"><thead><tr><th>Obligation</th><th>Period</th><th>Due</th><th>Status</th><th class="num">Amount paid</th><th></th></tr></thead><tbody>
          ${up.map(x => { const s = x.filing?.status || (x.due < today ? 'overdue' : 'due'); return `<tr><td>${esc(x.ob.name)}${x.ob.notes ? `<br><small class="muted">${esc(x.ob.notes)}</small>` : ''}</td><td>${esc(x.period)}</td><td class="nowrap ${s === 'overdue' ? 'neg' : ''}">${fdate(x.due)}</td><td>${statusPill(s)}</td><td class="num">${x.filing?.amount ? money(x.filing.amount, c) : ''}</td>
            <td class="nowrap"><button class="btn small" data-act="file" data-ob="${x.ob.id}" data-period="${esc(x.period)}">${x.filing ? 'Update' : 'Mark done'}</button> <button class="icon-btn" data-act="edit-ob" data-id="${x.ob.id}" title="Edit obligation">✎</button></td></tr>`; }).join('')}</tbody></table>`
          : '<p class="muted pad">No obligations set up.</p>'}
      </section>

      <section class="card">
        <div class="card-head"><h2>Tax rates</h2><button class="btn small" data-act="add-rate">Add rate</button></div>
        <table class="t compact"><tbody>${d.taxRates.map(t => `<tr><td>${esc(t.name)}</td><td class="num">${esc(t.rate)}%</td><td><button class="icon-btn" data-act="edit-rate" data-id="${t.id}">✎</button></td></tr>`).join('')}</tbody></table>
        <p class="muted small">Tax collected and paid accumulates in the "${esc(L.sysAccount(d, 'tax')?.name)}" account. When you pay the tax office, code the bank line to that account (or to "Final Tax (PPh) Expense" for turnover taxes).</p>
      </section>`;
  },
  onChange(e) { handlePeriodChange(e); },
  actions: {
    'add-rate': () => rateModal(), 'edit-rate': el => rateModal(L.byId(D().taxRates, el.dataset.id)),
    'add-tt': () => ttModal(), 'edit-tt': el => ttModal(L.byId(D().turnoverTaxes, el.dataset.id)),
    'add-ob': () => obModal(), 'edit-ob': el => obModal(L.byId(D().taxObligations, el.dataset.id)),
    file: el => fileModal(el.dataset.ob, el.dataset.period),
  },
};

function rateModal(t) {
  const used = t && (D().invoices.some(i => i.lines.some(l => l.taxRateId === t.id)) || D().bankTx.some(x => x.recon?.taxRateId === t.id));
  modal({
    title: t ? 'Edit tax rate' : 'Add tax rate',
    body: `<div class="form-grid"><label>Name<input name="name" required value="${esc(t?.name || '')}"></label><label>Rate %<input type="number" step="0.01" name="rate" value="${esc(t?.rate ?? 0)}" ${used ? 'readonly' : ''}></label></div>${used ? '<p class="muted small">This rate is in use, so its percentage can\'t change. Add a new rate instead.</p>' : ''}`,
    danger: t && !used && t.id !== 'none' ? 'Delete' : null,
    onDanger: () => commit(d => { d.taxRates = d.taxRates.filter(x => x.id !== t.id); }, 'Deleted'),
    onSubmit: v => commit(d => { if (t) Object.assign(L.byId(d.taxRates, t.id), { name: v.name, rate: used ? t.rate : Number(v.rate) || 0 }); else d.taxRates.push({ id: L.uid(), name: v.name, rate: Number(v.rate) || 0 }); }, 'Saved'),
  });
}

function ttModal(t) {
  const d = D();
  modal({
    title: t ? 'Edit turnover tax' : 'Add turnover tax',
    body: `<div class="form-grid"><label class="span2">Name<input name="name" required value="${esc(t?.name || '')}" placeholder="e.g. PPh Final 0.5% (UMKM)"></label>
      <label>Rate %<input type="number" step="0.01" name="rate" value="${esc(t?.rate ?? 0.5)}"></label><span></span>
      <label class="span2">Applies to revenue accounts <small class="muted">(none ticked = all revenue)</small>
        <div class="checks">${d.accounts.filter(a => a.type === 'revenue').map(a => `<label class="check"><input type="checkbox" name="acc_${a.id}" ${(t?.accountIds || []).includes(a.id) ? 'checked' : ''}> ${esc(a.code)} ${esc(a.name)}</label>`).join('')}</div></label>
      <label class="span2">Note<input name="note" value="${esc(t?.note || '')}"></label></div>`,
    danger: t ? 'Delete' : null,
    onDanger: () => commit(dd => { dd.turnoverTaxes = dd.turnoverTaxes.filter(x => x.id !== t.id); }, 'Deleted'),
    onSubmit: v => commit(dd => {
      const accountIds = Object.keys(v).filter(k => k.startsWith('acc_') && v[k]).map(k => k.slice(4));
      const obj = { name: v.name, rate: Number(v.rate) || 0, accountIds, note: v.note };
      if (t) Object.assign(L.byId(dd.turnoverTaxes, t.id), obj); else dd.turnoverTaxes.push({ id: L.uid(), ...obj });
    }, 'Saved'),
  });
}

function obModal(o) {
  modal({
    title: o ? 'Edit obligation' : 'Add tax obligation',
    body: `<div class="form-grid"><label class="span2">Name<input name="name" required value="${esc(o?.name || '')}"></label>
      <label>How often<select name="frequency">${options([{ id: 'monthly', name: 'Monthly' }, { id: 'quarterly', name: 'Quarterly' }, { id: 'annual', name: 'Annually' }], o?.frequency || 'monthly')}</select></label>
      <label>Due day of month<select name="dueDay">${options([...Array.from({ length: 28 }, (_, i) => ({ id: String(i + 1), name: String(i + 1) })), { id: 'last', name: 'Last day' }], String(o?.dueDay ?? 15))}</select></label>
      <label>Due month (annual only)<select name="dueMonth">${options(Array.from({ length: 12 }, (_, i) => ({ id: String(i + 1), name: monthName(i + 1) })), String(o?.dueMonth || 4))}</select></label><span></span>
      <label class="span2">Notes<input name="notes" value="${esc(o?.notes || '')}"></label></div>
      <p class="muted small">Monthly and quarterly items are due in the month after the period ends.</p>`,
    danger: o ? 'Delete' : null,
    onDanger: () => commit(d => { d.taxObligations = d.taxObligations.filter(x => x.id !== o.id); }, 'Deleted'),
    onSubmit: v => commit(d => {
      const obj = { name: v.name, frequency: v.frequency, dueDay: v.dueDay === 'last' ? 'last' : Number(v.dueDay), dueMonth: Number(v.dueMonth), notes: v.notes };
      if (o) Object.assign(L.byId(d.taxObligations, o.id), obj); else d.taxObligations.push({ id: L.uid(), ...obj });
    }, 'Saved'),
  });
}

function fileModal(obId, period) {
  const d = D(), ob = L.byId(d.taxObligations, obId), f = d.filings.find(x => x.obligationId === obId && x.period === period);
  modal({
    title: `${ob.name} · ${period}`,
    body: `<div class="form-grid"><label>Status<select name="status">${options([{ id: 'filed', name: 'Filed (not yet paid)' }, { id: 'paid', name: 'Filed & paid' }], f?.status || 'paid')}</select></label>
      <label>Date<input type="date" name="date" value="${esc(f?.date || L.todayISO())}"></label>
      <label>Amount paid<input type="number" step="0.01" name="amount" value="${esc(f?.amount ?? '')}"></label>
      <label>Reference (NTPN / receipt)<input name="reference" value="${esc(f?.reference || '')}"></label></div>`,
    danger: f ? 'Clear' : null,
    onDanger: () => commit(dd => { dd.filings = dd.filings.filter(x => x !== L.byId(dd.filings, f.id)); }),
    onSubmit: v => commit(dd => {
      const obj = { obligationId: obId, period, status: v.status, date: v.date, amount: Number(v.amount) || 0, reference: v.reference };
      const ex = f && L.byId(dd.filings, f.id);
      if (ex) Object.assign(ex, obj); else dd.filings.push({ id: L.uid(), ...obj });
    }, 'Saved'),
  });
}
