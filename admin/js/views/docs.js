// Invoices (sales) and bills (purchases).
import { app, cur, commit, go, rerender } from '../state.js';
import * as L from '../ledger.js';
import { CURRENCIES } from '../presets.js';
import { esc, money, fdate, modal, confirmBox, toast, options, accountOptions, taxOptions, contactOptions, statusPill, empty, download, csv } from '../ui.js';
import { contactModal } from './contacts.js';
import { entityOptions, hasEntities } from './yearend.js';

const D = () => app.data;
const word = (type, plural) => {
  const fam = app.dash === 'family';
  if (type === 'sale') return fam ? (plural ? 'Money owed to us' : 'Money owed') : (plural ? 'Invoices' : 'Invoice');
  return plural ? 'Bills' : 'Bill';
};

export function list(type) {
  return {
    title: word(type, true),
    render() {
      const d = D(), c = cur(), today = L.todayISO();
      const key = `docs-${type}`;
      const ui = app.ui[key] = app.ui[key] || { tab: 'open', q: '' };
      let docs = d.invoices.filter(x => x.type === type).map(x => ({ x, st: L.docStatus(d, x, today), t: L.docTotals(d, x) }));
      const counts = { all: docs.length, draft: 0, open: 0, overdue: 0, paid: 0 };
      docs.forEach(o => { if (o.st === 'draft') counts.draft++; if (o.st === 'awaiting' || o.st === 'overdue') counts.open++; if (o.st === 'overdue') counts.overdue++; if (o.st === 'paid') counts.paid++; });
      const tabs = { open: 'Awaiting payment', overdue: 'Overdue', draft: 'Draft', paid: 'Paid', all: 'All' };
      docs = docs.filter(o => ui.tab === 'all' || (ui.tab === 'open' ? (o.st === 'awaiting' || o.st === 'overdue') : o.st === ui.tab));
      if (ui.q) { const q = ui.q.toLowerCase(); docs = docs.filter(o => `${o.x.number} ${o.x.reference} ${L.byId(d.contacts, o.x.contactId)?.name} ${o.t.total}`.toLowerCase().includes(q)); }
      docs.sort((a, b) => (b.x.date || '').localeCompare(a.x.date || ''));
      const sum = L.openDocsSummary(d, type, today);
      return `
        <div class="page-head"><div><h1>${word(type, true)}</h1><p class="muted">${money(sum.total, c)} outstanding${sum.overdue ? ` · <span class="neg">${money(sum.overdue, c)} overdue</span>` : ''}</p></div>
          <div class="actions"><button class="btn ghost" data-act="export">Export CSV</button><a class="btn primary" href="#/${app.dash}/invoice/new-${type}">New ${word(type).toLowerCase()}</a></div></div>
        <div class="toolbar">
          <div class="tabs">${Object.entries(tabs).map(([k, v]) => `<button class="${ui.tab === k ? 'on' : ''}" data-act="tab" data-t="${k}">${v}${counts[k] ? ` <small>${counts[k]}</small>` : ''}</button>`).join('')}</div>
          <input type="search" id="docq" placeholder="Search number, contact, reference or amount" value="${esc(ui.q)}">
        </div>
        ${docs.length ? `<div class="card flush"><table class="t">
          <thead><tr><th>Number</th><th>${type === 'sale' ? 'To' : 'From'}</th><th>Reference</th><th>Date</th><th>Due</th><th class="num">Total</th><th class="num">Owing</th><th>Status</th></tr></thead>
          <tbody>${docs.map(({ x, st, t }) => `<tr class="click" data-act="open" data-id="${x.id}">
            <td><b>${esc(x.number || '—')}</b></td><td>${esc(L.byId(d.contacts, x.contactId)?.name || '')}</td><td class="muted">${esc(x.reference || '')}</td>
            <td class="nowrap">${fdate(x.date)}</td><td class="nowrap ${st === 'overdue' ? 'neg' : ''}">${fdate(x.dueDate)}</td>
            <td class="num">${money(t.total, x.currency || c)}</td><td class="num">${st === 'void' || st === 'draft' ? '' : money(t.due, x.currency || c)}</td><td>${statusPill(st)}</td></tr>`).join('')}</tbody></table></div>`
          : empty(`No ${word(type, true).toLowerCase()} here`, ui.q ? 'Nothing matches your search.' : type === 'sale' ? 'Create an invoice to bill a client.' : 'Enter supplier bills so you know what you owe and when.', `<a class="btn primary" href="#/${app.dash}/invoice/new-${type}">New ${word(type).toLowerCase()}</a>`)}`;
    },
    actions: {
      tab: el => { app.ui[`docs-${type}`].tab = el.dataset.t; rerender(); },
      open: el => go(`invoice/${el.dataset.id}`),
      export: () => {
        const d = D();
        const rows = d.invoices.filter(x => x.type === type).map(x => { const t = L.docTotals(d, x); return [x.number, L.byId(d.contacts, x.contactId)?.name || '', x.reference || '', x.date, x.dueDate, x.currency || cur(), t.net, t.tax, t.total, t.paid, t.due, L.docStatus(d, x)]; });
        download(`${type === 'sale' ? 'invoices' : 'bills'}.csv`, csv([['Number', 'Contact', 'Reference', 'Date', 'Due', 'Currency', 'Net', 'Tax', 'Total', 'Paid', 'Owing', 'Status'], ...rows]));
      },
    },
    onInput(e) { if (e.target.id === 'docq') { app.ui[`docs-${type}`].q = e.target.value; clearTimeout(this._t); this._t = setTimeout(rerender, 250); } },
  };
}

// ---------- editor / viewer ----------
function newDoc(type) {
  const d = D(), today = L.todayISO();
  const acct = type === 'sale' ? d.accounts.find(a => a.type === 'revenue') : d.accounts.find(a => a.type === 'direct_cost' || a.type === 'expense');
  return {
    id: null, type, number: type === 'sale' ? `${d.settings.invoicePrefix}${d.settings.nextInvoiceNo}` : '', contactId: '', date: today,
    dueDate: L.addDays(today, Number(d.settings.paymentTermsDays) || 14), reference: '', currency: d.settings.baseCurrency, fxRate: '',
    taxMode: type === 'sale' ? 'exclusive' : 'inclusive', status: 'draft', notes: '', projectId: '', bookingId: '',
    lines: [{ id: L.uid(), description: '', qty: 1, unitPrice: '', accountId: acct?.id || '', taxRateId: acct?.taxRateId || 'none' }], payments: [],
  };
}

export const editor = {
  title: ([id]) => id?.startsWith('new') ? 'New document' : 'Document',
  render([id]) {
    const d = D();
    const ui = app.ui;
    if (!ui.doc || ui.docKey !== id) {
      ui.docKey = id;
      if (id === 'new-sale' || id === 'new-purchase') ui.doc = newDoc(id.slice(4));
      else if (id?.startsWith('copy-')) { const src = L.byId(d.invoices, id.slice(5)); ui.doc = src ? { ...structuredClone(src), id: null, status: 'draft', payments: [], number: src.type === 'sale' ? `${d.settings.invoicePrefix}${d.settings.nextInvoiceNo}` : '', date: L.todayISO(), dueDate: L.addDays(L.todayISO(), Number(d.settings.paymentTermsDays) || 14) } : null; }
      else { const src = L.byId(d.invoices, id); ui.doc = src ? structuredClone(src) : null; }
      ui.docEdit = !ui.doc?.id || ui.doc.status === 'draft';
    }
    if (!ui.docEdit && ui.doc?.id) { const src = L.byId(d.invoices, ui.doc.id); if (src) ui.doc = structuredClone(src); }
    const doc = ui.doc;
    if (!doc) return empty('Not found', 'This document may have been deleted.');
    return ui.docEdit ? editView(d, doc) : readView(d, doc);
  },
  actions: {
    'add-line': () => { app.ui.doc.lines.push({ id: L.uid(), description: '', qty: 1, unitPrice: '', accountId: app.ui.doc.lines.at(-1)?.accountId || '', taxRateId: app.ui.doc.lines.at(-1)?.taxRateId || 'none' }); rerender(); },
    'del-line': el => { const doc = app.ui.doc; doc.lines = doc.lines.filter(l => l.id !== el.dataset.id); if (!doc.lines.length) editor.actions['add-line'](); else rerender(); },
    'new-contact': () => contactModal(null, c => { app.ui.doc.contactId = c.id; rerender(); }, app.ui.doc.type === 'sale' ? 'customer' : 'supplier'),
    save: el => saveDoc(el.dataset.status),
    edit: () => {
      const doc = app.ui.doc;
      if ((doc.payments || []).length) return toast('Remove the payments first to edit this document', 'warn');
      app.ui.docEdit = true; rerender();
    },
    cancel: () => { const id = app.ui.doc.id; app.ui.doc = null; app.ui.docKey = null; if (id) { rerender(); } else history.back(); },
    pay: () => paymentModal(app.ui.doc),
    'del-pay': async el => {
      const doc = app.ui.doc, p = doc.payments.find(x => x.id === el.dataset.id);
      if (!await confirmBox(p.bankTxId ? 'Remove this payment? The matching bank line will go back to "To reconcile".' : 'Remove this payment?', { ok: 'Remove', danger: true })) return;
      commit(d => {
        const x = L.byId(d.invoices, doc.id);
        x.payments = x.payments.filter(y => y.id !== p.id);
        if (p.bankTxId) { const t = L.byId(d.bankTx, p.bankTxId); if (t) { t.status = 'unreconciled'; t.recon = null; } }
        app.ui.doc = structuredClone(x);
      }, 'Payment removed');
    },
    void: async () => {
      const doc = app.ui.doc;
      if ((doc.payments || []).length) return toast('Remove payments before voiding', 'warn');
      if (!await confirmBox(`Void ${doc.number || 'this document'}? It stays on record but no longer counts.`, { ok: 'Void', danger: true })) return;
      commit(d => { const x = L.byId(d.invoices, doc.id); x.status = 'void'; app.ui.doc = structuredClone(x); }, 'Voided');
    },
    delete: async () => {
      const doc = app.ui.doc;
      if (!await confirmBox('Delete this draft?', { ok: 'Delete', danger: true })) return;
      commit(d => { d.invoices = d.invoices.filter(x => x.id !== doc.id); }, 'Deleted');
      app.ui.doc = null; go(doc.type === 'sale' ? 'sales' : 'purchases');
    },
    copy: () => { go(`invoice/copy-${app.ui.doc.id}`); },
    print: () => printDoc(D(), app.ui.doc),
    email: () => emailDoc(D(), app.ui.doc),
  },
  onInput(e) { syncField(e.target); },
  onChange(e) {
    syncField(e.target);
    const n = e.target.name;
    if (n === 'contactId' || n === 'currency' || n === 'accountId' || n === 'taxMode') {
      const doc = app.ui.doc;
      if (n === 'accountId') { const l = doc.lines.find(x => x.id === e.target.dataset.line); const a = L.byId(D().accounts, l.accountId); if (a?.taxRateId) l.taxRateId = a.taxRateId; }
      if (n === 'currency') doc.fxRate = '';
      rerender();
    }
  },
};

function syncField(el) {
  const doc = app.ui.doc; if (!doc || !app.ui.docEdit || !el.name) return;
  if (el.dataset.line) {
    const l = doc.lines.find(x => x.id === el.dataset.line); if (!l) return;
    l[el.name] = el.type === 'number' ? (el.value === '' ? '' : Number(el.value)) : el.value;
  } else if (el.closest('.doc-form')) doc[el.name] = el.type === 'number' ? (el.value === '' ? '' : Number(el.value)) : el.value;
  paintTotals();
}

function paintTotals() {
  const d = D(), doc = app.ui.doc, t = L.docTotals(d, doc), c = doc.currency || cur();
  for (const l of doc.lines) {
    const el = document.querySelector(`[data-amount="${l.id}"]`);
    if (el) el.textContent = money(L.r2((Number(l.qty) || 0) * (Number(l.unitPrice) || 0)), c, { plain: true });
  }
  const set = (k, v) => { const el = document.querySelector(`[data-total="${k}"]`); if (el) el.textContent = v; };
  set('net', money(t.net, c)); set('tax', money(t.tax, c)); set('total', money(t.total, c));
}

function editView(d, doc) {
  const sale = doc.type === 'sale', c = doc.currency || cur(), t = L.docTotals(d, doc);
  const contacts = d.contacts.filter(x => !x.archived);
  return `
    <div class="page-head"><div><p class="eyebrow"><a href="#/${app.dash}/${sale ? 'sales' : 'purchases'}">${word(doc.type, true)}</a></p><h1>${doc.id ? 'Edit' : 'New'} ${word(doc.type).toLowerCase()}</h1></div></div>
    <div class="card doc-form">
      <div class="form-grid four">
        <label class="span2">${sale ? 'To' : 'From'} <span class="inline-link" data-act="new-contact">+ new contact</span><select name="contactId" required>${options([...contacts].sort((a, b) => a.name.localeCompare(b.name)), doc.contactId, { blank: '— choose contact —' })}</select></label>
        <label>Date<input type="date" name="date" value="${esc(doc.date)}"></label>
        <label>Due date<input type="date" name="dueDate" value="${esc(doc.dueDate)}"></label>
        <label>${sale ? 'Invoice number' : 'Supplier invoice / reference no.'}<input name="number" value="${esc(doc.number)}"></label>
        <label>Reference<input name="reference" value="${esc(doc.reference || '')}" placeholder="${sale ? 'PO number, project…' : 'What it\'s for'}"></label>
        <label>Currency<select name="currency">${options(CURRENCIES.map(x => ({ id: x, name: x })), doc.currency)}</select></label>
        ${doc.currency !== d.settings.baseCurrency ? `<label>Rate (1 ${esc(doc.currency)} = ? ${esc(d.settings.baseCurrency)})<input type="number" step="any" name="fxRate" value="${esc(doc.fxRate || d.settings.fxRates[doc.currency] || '')}"></label>` : `<label>Amounts are<select name="taxMode">${options([{ id: 'exclusive', name: 'Tax exclusive' }, { id: 'inclusive', name: 'Tax inclusive' }, { id: 'none', name: 'No tax' }], doc.taxMode)}</select></label>`}
        ${app.dash === 'dsl' ? `<label>Project<select name="projectId">${options(d.projects, doc.projectId, { blank: '— none —' })}</select></label>` : ''}
        ${hasEntities(d) ? `<label>For<select name="entityId">${entityOptions(d, doc.entityId)}</select></label>` : ''}
        ${app.dash === 'villa' ? `<label>Booking<select name="bookingId">${options([...d.bookings].sort((a, b) => b.checkIn.localeCompare(a.checkIn)), doc.bookingId, { blank: '— none —', label: b => `${fdate(b.checkIn)} · ${b.guest || 'Guest'}` })}</select></label>` : ''}
      </div>
      ${doc.currency !== d.settings.baseCurrency ? `<label class="inline">Amounts are <select name="taxMode">${options([{ id: 'exclusive', name: 'Tax exclusive' }, { id: 'inclusive', name: 'Tax inclusive' }, { id: 'none', name: 'No tax' }], doc.taxMode)}</select></label>` : ''}
      <div class="scroll"><table class="t lines">
        <thead><tr><th style="width:34%">Description</th><th style="width:8%">Qty</th><th style="width:14%">Price</th><th style="width:20%">Account</th><th style="width:12%">Tax</th><th class="num" style="width:10%">Amount</th><th></th></tr></thead>
        <tbody>${doc.lines.map(l => `<tr>
          <td><textarea name="description" data-line="${l.id}" rows="1">${esc(l.description)}</textarea></td>
          <td><input type="number" step="any" name="qty" data-line="${l.id}" value="${esc(l.qty)}"></td>
          <td><input type="number" step="any" name="unitPrice" data-line="${l.id}" value="${esc(l.unitPrice)}"></td>
          <td><select name="accountId" data-line="${l.id}">${accountOptions(d, l.accountId)}</select></td>
          <td><select name="taxRateId" data-line="${l.id}" ${doc.taxMode === 'none' ? 'disabled' : ''}>${taxOptions(d, l.taxRateId)}</select></td>
          <td class="num" data-amount="${l.id}">${money(L.r2((Number(l.qty) || 0) * (Number(l.unitPrice) || 0)), c, { plain: true })}</td>
          <td><button type="button" class="icon-btn" data-act="del-line" data-id="${l.id}" title="Remove line">×</button></td></tr>`).join('')}</tbody>
      </table></div>
      <button class="btn small ghost" data-act="add-line">+ Add a line</button>
      <div class="doc-bottom">
        <label class="notes">Notes ${sale ? '(shown on the invoice — e.g. bank details)' : ''}<textarea name="notes" rows="3">${esc(doc.notes || (sale ? d.settings.invoiceNotes || '' : ''))}</textarea></label>
        <table class="totals"><tr><td>Subtotal</td><td data-total="net">${money(t.net, c)}</td></tr><tr><td>Tax</td><td data-total="tax">${money(t.tax, c)}</td></tr><tr class="total"><td>Total</td><td data-total="total">${money(t.total, c)}</td></tr></table>
      </div>
      <div class="form-actions">
        ${doc.id && doc.status === 'draft' ? '<button class="btn danger-text" data-act="delete">Delete draft</button>' : ''}
        <span class="grow"></span>
        <button class="btn ghost" data-act="cancel">Cancel</button>
        <button class="btn" data-act="save" data-status="draft">Save draft</button>
        <button class="btn primary" data-act="save" data-status="approved">Approve</button>
      </div>
    </div>`;
}

function saveDoc(status) {
  const d = D(), doc = app.ui.doc;
  if (doc.taxMode === 'none') doc.lines.forEach(l => { l.taxRateId = 'none'; });
  doc.lines = doc.lines.filter(l => l.description || l.unitPrice);
  if (!doc.lines.length) { toast('Add at least one line', 'warn'); editor.actions['add-line'](); return; }
  if (status === 'approved') {
    if (!doc.contactId) return toast('Choose a contact', 'warn');
    if (doc.lines.some(l => !l.accountId)) return toast('Choose an account for every line', 'warn');
    if (!doc.date) return toast('Enter a date', 'warn');
  }
  if (doc.currency !== d.settings.baseCurrency && !doc.fxRate) doc.fxRate = d.settings.fxRates[doc.currency] || '';
  const isNew = !doc.id;
  commit(dd => {
    if (isNew) {
      doc.id = L.uid();
      if (doc.type === 'sale' && doc.number === `${dd.settings.invoicePrefix}${dd.settings.nextInvoiceNo}`) dd.settings.nextInvoiceNo = Number(dd.settings.nextInvoiceNo) + 1;
      dd.invoices.push({ ...structuredClone(doc), status });
    } else {
      const i = dd.invoices.findIndex(x => x.id === doc.id);
      dd.invoices[i] = { ...structuredClone(doc), status };
    }
    if (doc.bookingId) { const b = L.byId(dd.bookings, doc.bookingId); if (b) b.invoiceId = doc.id; }
    doc.status = status;
    app.ui.docEdit = false;
    app.ui.docKey = doc.id;
  }, status === 'approved' ? `${word(doc.type)} approved` : 'Draft saved');
  if (isNew) location.replace(`#/${app.dash}/invoice/${doc.id}`);
}

function readView(d, doc) {
  const sale = doc.type === 'sale', c = doc.currency || cur(), t = L.docTotals(d, doc), st = L.docStatus(d, doc);
  const contact = L.byId(d.contacts, doc.contactId);
  return `
    <div class="page-head"><div><p class="eyebrow"><a href="#/${app.dash}/${sale ? 'sales' : 'purchases'}">${word(doc.type, true)}</a></p>
      <h1>${word(doc.type)} ${esc(doc.number || '')} ${statusPill(st)}</h1>
      <p class="muted">${esc(contact?.name || '')} · ${fdate(doc.date)} · due ${fdate(doc.dueDate)}${doc.reference ? ` · ${esc(doc.reference)}` : ''}</p></div>
      <div class="actions">
        ${st !== 'void' ? `<button class="btn" data-act="edit">Edit</button>` : ''}
        <button class="btn" data-act="copy">Copy</button>
        ${sale ? `<button class="btn" data-act="print">Print / PDF</button>${contact?.email ? '<button class="btn" data-act="email">Email</button>' : ''}` : ''}
        ${st !== 'void' && st !== 'paid' ? '<button class="btn primary" data-act="pay">Record payment</button>' : ''}
      </div></div>
    <div class="card">
      <table class="t"><thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Price</th><th>Account</th><th>Tax</th><th class="num">Amount</th></tr></thead>
        <tbody>${doc.lines.map(l => { const a = L.byId(d.accounts, l.accountId); return `<tr><td>${esc(l.description)}</td><td class="num">${esc(l.qty)}</td><td class="num">${money(l.unitPrice, c, { plain: true })}</td><td class="muted">${esc(a ? `${a.code} ${a.name}` : '')}</td><td class="muted">${esc(L.byId(d.taxRates, l.taxRateId)?.name || '')}</td><td class="num">${money(L.r2((Number(l.qty) || 0) * (Number(l.unitPrice) || 0)), c, { plain: true })}</td></tr>`; }).join('')}</tbody></table>
      <div class="doc-bottom"><div class="notes">${doc.notes ? `<small class="muted">Notes</small><p>${esc(doc.notes).replace(/\n/g, '<br>')}</p>` : ''}${doc.projectId ? `<p class="muted small">Project: <a href="#/${app.dash}/project/${doc.projectId}">${esc(L.byId(d.projects, doc.projectId)?.name || '')}</a></p>` : ''}</div>
        <table class="totals"><tr><td>Subtotal${doc.taxMode === 'inclusive' ? ' (excl. tax)' : ''}</td><td>${money(t.net, c)}</td></tr><tr><td>Tax</td><td>${money(t.tax, c)}</td></tr><tr class="total"><td>Total</td><td>${money(t.total, c)}</td></tr>
        ${(doc.payments || []).map(p => `<tr><td>Paid ${fdate(p.date)} <small class="muted">${esc(L.byId(d.bankAccounts, p.bankAccountId)?.name || '')}${p.bankTxId ? ' · reconciled' : ''}</small> <button class="icon-btn" data-act="del-pay" data-id="${p.id}" title="Remove payment">×</button></td><td>−${money(p.amount, c)}</td></tr>`).join('')}
        ${st !== 'void' ? `<tr class="total"><td>Amount ${sale ? 'due' : 'owing'}</td><td>${money(t.due, c)}</td></tr>` : ''}</table></div>
      <div class="form-actions">${st !== 'void' && st !== 'paid' && !(doc.payments || []).length ? '<button class="btn danger-text" data-act="void">Void</button>' : ''}</div>
    </div>`;
}

function paymentModal(doc) {
  const d = D(), t = L.docTotals(d, doc);
  const banks = d.bankAccounts.filter(b => !b.archived);
  if (!banks.length) return toast('Add a bank account first (Bank accounts)', 'warn');
  modal({
    title: `Record ${doc.type === 'sale' ? 'payment received' : 'payment made'}`,
    body: `<div class="form-grid">
      <label>Amount<input type="number" step="0.01" name="amount" value="${t.due}" required></label>
      <label>Date paid<input type="date" name="date" value="${L.todayISO()}" required></label>
      <label class="span2">Paid ${doc.type === 'sale' ? 'into' : 'from'}<select name="bankAccountId">${options(banks, banks.find(b => b.currency === (doc.currency || cur()))?.id)}</select></label>
    </div><p class="muted small">If this payment later appears on an imported statement, it will be offered as a match so it isn't counted twice.</p>`,
    submit: 'Record payment',
    onSubmit: v => {
      if (!(Number(v.amount) > 0)) { toast('Enter an amount', 'warn'); return false; }
      commit(dd => { const x = L.byId(dd.invoices, doc.id); x.payments = x.payments || []; x.payments.push({ id: L.uid(), date: v.date, amount: Number(v.amount), bankAccountId: v.bankAccountId }); app.ui.doc = structuredClone(x); }, 'Payment recorded');
    },
  });
}

function printDoc(d, doc) {
  const s = d.settings, c = doc.currency || cur(), t = L.docTotals(d, doc), contact = L.byId(d.contacts, doc.contactId) || {};
  const w = window.open('', '_blank');
  if (!w) return toast('Allow pop-ups to print', 'warn');
  w.document.write(`<!doctype html><html><head><meta charset="utf-8"><title>${esc(doc.number)} — ${esc(s.legalName || s.name)}</title>
  <link href="https://fonts.googleapis.com/css2?family=Cormorant+Garamond:wght@400;500&family=Jost:wght@300;400;500&display=swap" rel="stylesheet">
  <style>body{font-family:Jost,Arial,sans-serif;color:#2f2a25;margin:0;padding:48px;font-weight:300;font-size:14px}h1{font-family:'Cormorant Garamond',serif;font-weight:400;font-size:44px;margin:0;color:#363925}
  .top{display:flex;justify-content:space-between;gap:40px;border-bottom:1px solid #c9b99b;padding-bottom:24px;margin-bottom:28px}.org b{font-size:16px;font-weight:500}.muted{color:#6f665c}
  table{width:100%;border-collapse:collapse;margin-top:28px}th{text-align:left;font-weight:500;font-size:11px;letter-spacing:.12em;text-transform:uppercase;color:#6f665c;border-bottom:1px solid #c9b99b;padding:8px 6px}
  td{padding:10px 6px;border-bottom:1px solid #ebe3d6;vertical-align:top}.num{text-align:right;white-space:nowrap}.tot{margin-left:auto;width:320px;margin-top:16px}.tot td{border:0;padding:5px 6px}.tot .big td{font-size:18px;font-weight:500;border-top:1px solid #2f2a25;padding-top:10px}
  .meta div{margin-bottom:4px}.notes{margin-top:36px;white-space:pre-wrap;background:#f4efe7;padding:16px 18px}@media print{body{padding:24px}button{display:none}}</style></head><body>
  <button onclick="print()" style="float:right;padding:8px 16px">Print / Save as PDF</button>
  <div class="top"><div><h1>${doc.taxMode !== 'none' && t.tax ? 'Tax invoice' : 'Invoice'}</h1><div class="meta" style="margin-top:14px">
    <div><span class="muted">Invoice no.</span> ${esc(doc.number)}</div><div><span class="muted">Date</span> ${fdate(doc.date)}</div><div><span class="muted">Due</span> ${fdate(doc.dueDate)}</div>${doc.reference ? `<div><span class="muted">Reference</span> ${esc(doc.reference)}</div>` : ''}</div>
    <p style="margin-top:22px"><span class="muted">Bill to</span><br><b>${esc(contact.name || '')}</b><br>${esc(contact.address || '').replace(/\n/g, '<br>')}${contact.taxNumber ? `<br>Tax no. ${esc(contact.taxNumber)}` : ''}</p></div>
    <div class="org" style="text-align:right"><b>${esc(s.legalName || s.name)}</b><br>${esc(s.address || '').replace(/\n/g, '<br>')}${s.taxNumber ? `<br>NPWP / Tax no. ${esc(s.taxNumber)}` : ''}${s.email ? `<br>${esc(s.email)}` : ''}${s.phone ? `<br>${esc(s.phone)}` : ''}</div></div>
  <table><thead><tr><th>Description</th><th class="num">Qty</th><th class="num">Price</th><th class="num">Tax</th><th class="num">Amount</th></tr></thead><tbody>
  ${doc.lines.map(l => `<tr><td>${esc(l.description).replace(/\n/g, '<br>')}</td><td class="num">${esc(l.qty)}</td><td class="num">${money(l.unitPrice, c, { plain: true })}</td><td class="num">${esc(L.byId(d.taxRates, l.taxRateId)?.rate ? L.byId(d.taxRates, l.taxRateId).rate + '%' : '')}</td><td class="num">${money(L.r2((Number(l.qty) || 0) * (Number(l.unitPrice) || 0)), c, { plain: true })}</td></tr>`).join('')}
  </tbody></table>
  <table class="tot"><tr><td>Subtotal</td><td class="num">${money(t.net, c)}</td></tr><tr><td>Tax</td><td class="num">${money(t.tax, c)}</td></tr><tr class="big"><td>Total ${esc(c)}</td><td class="num">${money(t.total, c)}</td></tr>
  ${t.paid ? `<tr><td>Paid</td><td class="num">−${money(t.paid, c)}</td></tr><tr class="big"><td>Amount due</td><td class="num">${money(t.due, c)}</td></tr>` : ''}</table>
  ${doc.notes ? `<div class="notes">${esc(doc.notes)}</div>` : ''}
  </body></html>`);
  w.document.close();
}

function emailDoc(d, doc) {
  const c = L.byId(d.contacts, doc.contactId), t = L.docTotals(d, doc);
  const subject = `Invoice ${doc.number} from ${d.settings.legalName || d.settings.name}`;
  const body = `Hi ${c.name},\n\nPlease find invoice ${doc.number} for ${money(t.due, doc.currency || cur())}, due ${fdate(doc.dueDate)}.\n\n${doc.notes || ''}\n\nKind regards,\n${d.settings.legalName || d.settings.name}`;
  location.href = `mailto:${encodeURIComponent(c.email)}?subject=${encodeURIComponent(subject)}&body=${encodeURIComponent(body)}`;
  toast('Tip: use Print / PDF to save the invoice and attach it to the email', 'warn');
}
