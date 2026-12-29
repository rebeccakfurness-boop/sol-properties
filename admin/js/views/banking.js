import { app, P, cur, commit, go, rerender } from '../state.js';
import * as L from '../ledger.js';
import { parseCSV, suggestMapping, rowsFromCSV, parseOFX, parseQIF, detectFormat } from '../importers.js';
import { CURRENCIES } from '../presets.js';
import { esc, money, fdate, modal, closeModal, confirmBox, toast, options, accountOptions, taxOptions, contactOptions, statusPill, empty, download, csv } from '../ui.js';
import { entityOptions, hasEntities } from './yearend.js';

const D = () => app.data;

// ---------- shared ----------
function nextBankCode(d) {
  let n = 90;
  while (d.accounts.some(a => a.code === String(n).padStart(3, '0'))) n++;
  return String(n).padStart(3, '0');
}

function bankForm(b = {}) {
  const d = D();
  return `
    <div class="form-grid">
      <label class="span2">Account name<input name="name" required value="${esc(b.name || '')}" placeholder="e.g. BCA Business IDR"></label>
      <label>Bank<input name="institution" value="${esc(b.institution || '')}" placeholder="BCA, Mandiri, ANZ…"></label>
      <label>Account number<input name="number" value="${esc(b.number || '')}"></label>
      <label>Currency<select name="currency">${options(CURRENCIES.map(x => ({ id: x, name: x })), b.currency || d.settings.baseCurrency)}</select></label>
      <label>Type<select name="kind">${options([{ id: 'bank', name: 'Bank account' }, { id: 'card', name: 'Credit card' }, { id: 'cash', name: 'Cash / petty cash' }, { id: 'wallet', name: 'E-wallet / PayPal / Wise' }], b.kind || 'bank')}</select></label>
      <label>Opening balance<input name="openingBalance" type="number" step="0.01" value="${esc(b.openingBalance ?? 0)}"></label>
      <label>Opening balance date<input name="openingDate" type="date" value="${esc(b.openingDate || L.todayISO())}"></label>
      ${hasEntities(d) ? `<label class="span2">Owned by<select name="entityId">${entityOptions(d, b.entityId, { blank: '— choose —' })}</select></label>` : ''}
    </div>
    <p class="muted small">Use the balance on your statement on the day before the first transaction you will import. Credit cards: enter what you owe as a negative number.</p>`;
}

export function addBankModal(after) {
  modal({
    title: 'Add bank account', body: bankForm(),
    onSubmit: v => commit(d => {
      const id = L.uid(), ledgerId = 'bk' + id;
      d.accounts.push({ id: ledgerId, code: nextBankCode(d), name: v.name, type: 'bank' });
      d.bankAccounts.push({ id, ledgerAccountId: ledgerId, name: v.name, institution: v.institution, number: v.number, currency: v.currency, kind: v.kind, openingBalance: Number(v.openingBalance) || 0, openingDate: v.openingDate, entityId: v.entityId || undefined });
      after?.(id);
    }, 'Bank account added'),
  });
}

function editBankModal(b) {
  const used = D().bankTx.some(t => t.bankAccountId === b.id) || D().invoices.some(i => (i.payments || []).some(p => p.bankAccountId === b.id));
  modal({
    title: 'Edit bank account', body: bankForm(b),
    danger: used ? 'Archive' : 'Delete',
    onDanger: async () => {
      if (used) { commit(d => { const x = L.byId(d.bankAccounts, b.id); x.archived = !x.archived; }, b.archived ? 'Restored' : 'Archived'); return; }
      if (!await confirmBox(`Delete ${b.name}?`, { danger: true, ok: 'Delete' })) return false;
      commit(d => { d.bankAccounts = d.bankAccounts.filter(x => x.id !== b.id); d.accounts = d.accounts.filter(a => a.id !== b.ledgerAccountId); }, 'Deleted');
      go('bank');
    },
    onSubmit: v => commit(d => {
      const x = L.byId(d.bankAccounts, b.id);
      Object.assign(x, { name: v.name, institution: v.institution, number: v.number, currency: v.currency, kind: v.kind, openingBalance: Number(v.openingBalance) || 0, openingDate: v.openingDate, entityId: v.entityId || undefined });
      const a = L.byId(d.accounts, x.ledgerAccountId); if (a) a.name = v.name;
    }, 'Saved'),
  });
}

export function moneyModal(kind, bankAccountId) {
  const d = D();
  const banks = d.bankAccounts.filter(b => !b.archived);
  if (!banks.length) return toast('Add a bank account first', 'warn');
  const isT = kind === 'transfer';
  modal({
    title: kind === 'spend' ? 'Spend money' : kind === 'receive' ? 'Receive money' : 'Transfer money',
    body: `<div class="form-grid">
      <label>${isT ? 'From account' : 'Bank account'}<select name="bankAccountId">${options(banks, bankAccountId)}</select></label>
      ${isT ? `<label>To account<select name="toId">${options(banks, banks.find(b => b.id !== bankAccountId)?.id)}</select></label>` : ''}
      <label>Date<input type="date" name="date" value="${L.todayISO()}" required></label>
      <label>Amount${isT ? ' sent' : ''}<input type="number" step="0.01" min="0" name="amount" required></label>
      ${isT ? `<label>Amount received <small class="muted">(if different currency)</small><input type="number" step="0.01" min="0" name="amount2"></label>` : `
      <label class="span2">Description<input name="description" required placeholder="What was it for?"></label>
      <label>Account<select name="accountId" required>${accountOptions(d, '')}</select></label>
      <label>Tax<select name="taxRateId">${taxOptions(d)}</select></label>
      <label>Contact<select name="contactId">${contactOptions(d)}</select></label>
      ${extraTagFields(d)}`}
      <label class="${isT ? 'span2' : ''}">Reference<input name="reference"></label>
    </div>
    <p class="muted small">Amounts include tax. Use this for cash spending, or to record a payment before it appears on a statement. Duplicates are flagged when you later import the statement.</p>`,
    onSubmit: v => {
      const amt = Number(v.amount) || 0;
      if (!amt) { toast('Enter an amount', 'warn'); return false; }
      commit(dd => {
        if (isT) {
          if (v.toId === v.bankAccountId) return;
          const to = L.byId(dd.bankAccounts, v.toId);
          const desc = `Transfer to ${to?.name}`;
          dd.bankTx.push({ id: L.uid(), bankAccountId: v.bankAccountId, date: v.date, description: desc, reference: v.reference, amount: -amt, status: 'reconciled', source: 'manual', recon: { kind: 'transfer' } });
          dd.bankTx.push({ id: L.uid(), bankAccountId: v.toId, date: v.date, description: `Transfer from ${L.byId(dd.bankAccounts, v.bankAccountId)?.name}`, reference: v.reference, amount: Number(v.amount2) || amt, status: 'reconciled', source: 'manual', recon: { kind: 'transfer' } });
        } else {
          dd.bankTx.push({ id: L.uid(), bankAccountId: v.bankAccountId, date: v.date, description: v.description, reference: v.reference, amount: kind === 'spend' ? -amt : amt,
            status: 'reconciled', source: 'manual', recon: { kind: 'categorise', accountId: v.accountId, taxRateId: v.taxRateId, contactId: v.contactId || null, projectId: v.projectId || null, bookingId: v.bookingId || null, entityId: v.entityId || null } });
        }
      }, 'Recorded');
    },
  });
}

function extraTagFields(d, recon = {}) {
  if (hasEntities(d)) return `<label>For<select name="entityId">${entityOptions(d, recon.entityId, { blank: 'Usual owner of this category' })}</select></label>`;
  if (app.dash === 'dsl' && d.projects.length) return `<label>Project<select name="projectId">${options(d.projects.filter(p => p.status !== 'cancelled'), recon.projectId, { blank: '— no project —' })}</select></label>`;
  if (app.dash === 'villa' && d.bookings.length) return `<label>Booking<select name="bookingId">${options([...d.bookings].sort((a, b) => b.checkIn.localeCompare(a.checkIn)).slice(0, 80), recon.bookingId, { blank: '— no booking —', label: b => `${fdate(b.checkIn)} · ${b.guest || 'Guest'}` })}</select></label>`;
  return '';
}

// ---------- bank accounts list ----------
export const accounts = {
  title: 'Bank accounts',
  render() {
    const d = D(), sum = L.bankSummary(d, P());
    const live = sum.filter(s => !s.account.archived), archived = sum.filter(s => s.account.archived);
    return `
      <div class="page-head"><div><h1>Bank accounts</h1><p class="muted">Statement balances, balances in your books, and items waiting to be reconciled.</p></div>
        <div class="actions">
          <button class="btn" data-act="spend">Spend money</button><button class="btn" data-act="receive">Receive money</button><button class="btn" data-act="transfer">Transfer</button>
          <button class="btn primary" data-act="add">Add bank account</button>
        </div></div>
      ${live.length ? `<div class="bank-cards">${live.map(s => card(s)).join('')}</div>` : empty('No bank accounts yet', 'Add each bank account, credit card or cash float you want to track.', '<button class="btn primary" data-act="add">Add bank account</button>')}
      ${archived.length ? `<h3 class="sub">Archived</h3><div class="bank-cards">${archived.map(s => card(s)).join('')}</div>` : ''}`;
    function card(s) {
      const b = s.account;
      return `<div class="card bank-card">
        <div class="card-head"><div><h2><a href="#/${app.dash}/account/${b.id}">${esc(b.name)}</a></h2><small class="muted">${esc([b.institution, b.number, b.currency].filter(Boolean).join(' · '))}</small></div>
          <button class="icon-btn" data-act="edit" data-id="${b.id}" title="Edit">✎</button></div>
        <div class="mini-stats"><div><small>Statement balance</small><b>${money(s.statement, b.currency)}</b></div><div><small>Balance in books</small><b>${money(s.books, b.currency)}</b></div></div>
        <div class="row-actions">
          ${s.unreconciled ? `<a class="btn primary small" href="#/${app.dash}/reconcile/${b.id}">Reconcile ${s.unreconciled} item${s.unreconciled === 1 ? '' : 's'}</a>` : `<span class="pill reconciled">Reconciled</span>`}
          <a class="btn small" href="#/${app.dash}/import/${b.id}">Import statement</a>
          <a class="btn small ghost" href="#/${app.dash}/account/${b.id}">Transactions</a>
        </div></div>`;
    }
  },
  actions: {
    add: () => addBankModal(),
    edit: el => editBankModal(L.byId(D().bankAccounts, el.dataset.id)),
    spend: () => moneyModal('spend'), receive: () => moneyModal('receive'), transfer: () => moneyModal('transfer'),
  },
};

// ---------- account transactions ----------
export const account = {
  title: 'Account transactions',
  render([id]) {
    const d = D(), b = L.byId(d.bankAccounts, id);
    if (!b) return empty('Account not found', 'It may have been deleted.');
    const ui = app.ui.account = app.ui.account || { filter: 'all', q: '' };
    const s = L.bankSummary(d, P()).find(x => x.account.id === id);
    let lines = d.bankTx.filter(t => t.bankAccountId === id);
    if (ui.filter !== 'all') lines = lines.filter(t => (ui.filter === 'unreconciled') === (t.status !== 'reconciled'));
    if (ui.q) { const q = ui.q.toLowerCase(); lines = lines.filter(t => `${t.description} ${t.reference} ${t.amount}`.toLowerCase().includes(q)); }
    lines.sort((a, b2) => b2.date.localeCompare(a.date) || (b2.importedAt || '').localeCompare(a.importedAt || ''));
    // running statement balance
    const all = d.bankTx.filter(t => t.bankAccountId === id).sort((a, b2) => a.date.localeCompare(b2.date));
    let run = Number(b.openingBalance) || 0; const running = {};
    for (const t of all) { run = L.r2(run + Number(t.amount)); running[t.id] = run; }
    const shown = lines.slice(0, ui.limit || 300);
    return `
      <div class="page-head"><div><p class="eyebrow"><a href="#/${app.dash}/bank">Bank accounts</a></p><h1>${esc(b.name)}</h1>
        <p class="muted">Statement ${money(s.statement, b.currency)} · In books ${money(s.books, b.currency)}</p></div>
        <div class="actions">
          <button class="btn" data-act="spend" data-id="${id}">Spend</button><button class="btn" data-act="receive" data-id="${id}">Receive</button>
          <a class="btn" href="#/${app.dash}/import/${id}">Import statement</a>
          ${s.unreconciled ? `<a class="btn primary" href="#/${app.dash}/reconcile/${id}">Reconcile ${s.unreconciled}</a>` : ''}
        </div></div>
      <div class="toolbar">
        <div class="tabs">${['all', 'unreconciled', 'reconciled'].map(f => `<button class="${ui.filter === f ? 'on' : ''}" data-act="filter" data-f="${f}">${f === 'all' ? 'All' : f === 'unreconciled' ? 'To reconcile' : 'Reconciled'}</button>`).join('')}</div>
        <input type="search" id="txq" placeholder="Search description, reference or amount" value="${esc(ui.q)}">
        <button class="btn small ghost" data-act="export" data-id="${id}">Export CSV</button>
      </div>
      ${lines.length ? `<div class="card flush"><table class="t">
        <thead><tr><th>Date</th><th>Description</th><th>Account / match</th><th class="num">Spent</th><th class="num">Received</th><th class="num">Balance</th><th>Status</th></tr></thead>
        <tbody>${shown.map(t => `<tr class="click" data-act="line" data-id="${t.id}">
          <td class="nowrap">${fdate(t.date)}</td>
          <td>${esc(t.description)}${t.reference ? `<small class="muted"> · ${esc(t.reference)}</small>` : ''}${t.source === 'manual' ? ' <small class="tag">manual</small>' : ''}</td>
          <td class="muted">${esc(reconLabel(d, t))}</td>
          <td class="num">${t.amount < 0 ? money(-t.amount, b.currency) : ''}</td>
          <td class="num">${t.amount > 0 ? money(t.amount, b.currency) : ''}</td>
          <td class="num muted">${money(running[t.id], b.currency)}</td>
          <td>${statusPill(t.status === 'reconciled' ? 'reconciled' : 'unreconciled')}</td></tr>`).join('')}</tbody></table>
        ${lines.length > shown.length ? `<div class="more"><button class="btn small" data-act="more">Show more (${lines.length - shown.length})</button></div>` : ''}</div>`
      : empty('No transactions', ui.q || ui.filter !== 'all' ? 'Nothing matches this filter.' : 'Import a statement or record money spent/received.')}`;
  },
  actions: {
    filter: el => { app.ui.account.filter = el.dataset.f; rerender(); },
    more: () => { app.ui.account.limit = (app.ui.account.limit || 300) + 500; rerender(); },
    spend: el => moneyModal('spend', el.dataset.id), receive: el => moneyModal('receive', el.dataset.id),
    line: el => lineModal(L.byId(D().bankTx, el.dataset.id)),
    export: el => {
      const d = D(), b = L.byId(d.bankAccounts, el.dataset.id);
      const rows = d.bankTx.filter(t => t.bankAccountId === b.id).sort((x, y) => x.date.localeCompare(y.date));
      download(`${b.name}-transactions.csv`, csv([['Date', 'Description', 'Reference', 'Amount', 'Status', 'Account / match'], ...rows.map(t => [t.date, t.description, t.reference, t.amount, t.status, reconLabel(d, t)])]));
    },
  },
  onInput(e) {
    if (e.target.id === 'txq') { app.ui.account.q = e.target.value; clearTimeout(this._t); this._t = setTimeout(rerender, 250); }
  },
};

export function reconLabel(d, t) {
  if (t.status !== 'reconciled' || !t.recon) return '';
  if (t.recon.kind === 'transfer') return 'Transfer';
  if (t.recon.kind === 'payment') { const doc = L.byId(d.invoices, t.recon.docId); return doc ? `${doc.type === 'sale' ? 'Invoice' : 'Bill'} ${doc.number || ''} — ${L.byId(d.contacts, doc.contactId)?.name || ''}` : 'Payment'; }
  const a = L.byId(d.accounts, t.recon.accountId);
  return a ? `${a.code} ${a.name}` : '';
}

function lineModal(t) {
  const d = D();
  if (t.status !== 'reconciled') { go(`reconcile/${t.bankAccountId}`); return; }
  const r = t.recon || {};
  const isCat = r.kind === 'categorise';
  modal({
    title: 'Bank transaction',
    body: `<p><b>${esc(t.description)}</b><br><span class="muted">${fdate(t.date)} · ${money(t.amount, L.byId(d.bankAccounts, t.bankAccountId)?.currency)}</span></p>
      ${isCat ? `<div class="form-grid">
        ${t.source === 'manual' ? `<label>Date<input type="date" name="date" value="${t.date}"></label><label>Amount (− spent, + received)<input type="number" step="0.01" name="amount" value="${t.amount}"></label><label class="span2">Description<input name="description" value="${esc(t.description)}"></label>` : ''}
        <label>Account<select name="accountId" required>${accountOptions(d, r.accountId)}</select></label>
        <label>Tax<select name="taxRateId">${taxOptions(d, r.taxRateId)}</select></label>
        <label>Contact<select name="contactId">${contactOptions(d, r.contactId)}</select></label>
        ${extraTagFields(d, r)}
      </div>` : `<p>Reconciled as: <b>${esc(reconLabel(d, t))}</b></p>`}`,
    submit: isCat ? 'Save' : null,
    danger: t.source === 'manual' ? 'Delete' : 'Unreconcile',
    onDanger: async () => {
      if (t.source === 'manual') {
        if (!await confirmBox('Delete this transaction?', { danger: true, ok: 'Delete' })) return false;
        commit(dd => { unlinkPayment(dd, t); dd.bankTx = dd.bankTx.filter(x => x.id !== t.id); }, 'Deleted');
      } else commit(dd => { const x = L.byId(dd.bankTx, t.id); unlinkPayment(dd, x); x.status = 'unreconciled'; x.recon = null; }, 'Moved back to reconcile');
    },
    onSubmit: v => commit(dd => {
      const x = L.byId(dd.bankTx, t.id);
      if (x.source === 'manual') { x.date = v.date || x.date; x.amount = Number(v.amount) || x.amount; x.description = v.description || x.description; }
      x.recon = { kind: 'categorise', accountId: v.accountId, taxRateId: v.taxRateId, contactId: v.contactId || null, projectId: v.projectId || null, bookingId: v.bookingId || null, entityId: v.entityId || null };
    }, 'Saved'),
  });
}

function unlinkPayment(d, t) {
  if (t.recon?.kind !== 'payment') return;
  const doc = L.byId(d.invoices, t.recon.docId); if (!doc) return;
  if (t.recon.createdPayment) doc.payments = doc.payments.filter(p => p.bankTxId !== t.id);
  else doc.payments.forEach(p => { if (p.bankTxId === t.id) delete p.bankTxId; });
}

// ---------- reconcile ----------
export const reconcile = {
  title: 'Reconcile',
  render([id]) {
    const d = D();
    const banks = d.bankAccounts.filter(b => !b.archived);
    if (!banks.length) return empty('No bank accounts yet', 'Add a bank account and import a statement to start reconciling.', `<a class="btn primary" href="#/${app.dash}/bank">Add bank account</a>`);
    const bankId = id || (L.bankSummary(d, P()).find(s => s.unreconciled)?.account.id) || banks[0].id;
    const b = L.byId(d.bankAccounts, bankId);
    const lines = d.bankTx.filter(t => t.bankAccountId === bankId && t.status !== 'reconciled').sort((x, y) => x.date.localeCompare(y.date));
    const s = L.bankSummary(d, P()).find(x => x.account.id === bankId);
    const ruleable = lines.filter(t => L.matchRule(d, t)).length;
    const shown = lines.slice(0, 40);
    return `
      <div class="page-head"><div><h1>Reconcile</h1><p class="muted">Match each statement line to an invoice or bill, or create a transaction for it.</p></div>
        <div class="actions"><select id="rec-bank">${options(banks, bankId, { label: x => { const ss = L.bankSummary(d, P()).find(y => y.account.id === x.id); return `${x.name}${ss.unreconciled ? ` (${ss.unreconciled})` : ''}`; } })}</select>
        <a class="btn" href="#/${app.dash}/import/${bankId}">Import statement</a></div></div>
      <div class="rec-summary card">
        <div><small>Statement balance</small><b>${money(s.statement, b.currency)}</b></div>
        <div><small>Balance in books</small><b>${money(s.books, b.currency)}</b></div>
        <div><small>Difference (to reconcile)</small><b class="${s.unreconciledTotal ? 'neg' : ''}">${money(s.unreconciledTotal, b.currency)}</b></div>
        <div>${ruleable ? `<button class="btn primary small" data-act="apply-rules" data-id="${bankId}">Apply bank rules to ${ruleable}</button>` : ''}</div>
      </div>
      ${lines.length ? shown.map(t => recCard(d, t, b)).join('') + (lines.length > shown.length ? `<p class="muted center">${lines.length - shown.length} more after these.</p>` : '')
        : empty('All reconciled 🎉', `Every line on ${b.name} is reconciled.`, `<a class="btn" href="#/${app.dash}/import/${bankId}">Import the next statement</a>`)}`;
  },
  actions: {
    tab: el => { const card = el.closest('.rec'); card.querySelectorAll('.rec-tabs button').forEach(x => x.classList.toggle('on', x === el)); card.querySelectorAll('.rec-pane').forEach(p => { p.hidden = p.dataset.pane !== el.dataset.tab; }); },
    match: el => {
      const { id, doc, pay } = el.dataset;
      commit(d => {
        const t = L.byId(d.bankTx, id), dd = L.byId(d.invoices, doc);
        if (pay) { const p = dd.payments.find(x => x.id === pay); p.bankTxId = t.id; t.recon = { kind: 'payment', docType: dd.type, docId: dd.id }; }
        else {
          const amt = Math.abs(Number(t.amount));
          dd.payments = dd.payments || [];
          dd.payments.push({ id: L.uid(), date: t.date, amount: amt, bankAccountId: t.bankAccountId, bankTxId: t.id });
          t.recon = { kind: 'payment', docType: dd.type, docId: dd.id, createdPayment: true };
        }
        t.status = 'reconciled';
      }, 'Matched');
      closeModal();
    },
    delete: async el => {
      if (!await confirmBox('Delete this statement line? Only do this for duplicates or lines imported by mistake.', { danger: true, ok: 'Delete line' })) return;
      commit(d => { d.bankTx = d.bankTx.filter(t => t.id !== el.dataset.id); }, 'Line deleted');
    },
    'apply-rules': el => commit(d => {
      let n = 0;
      for (const t of d.bankTx) {
        if (t.bankAccountId !== el.dataset.id || t.status === 'reconciled') continue;
        const r = L.matchRule(d, t); if (!r) continue;
        t.status = 'reconciled'; t.recon = { kind: 'categorise', accountId: r.accountId, taxRateId: r.taxRateId, contactId: r.contactId || null, entityId: r.entityId || null, rule: r.id }; n++;
      }
      toast(`${n} line${n === 1 ? '' : 's'} reconciled by rules`);
    }),
    'find-doc': el => findDocModal(L.byId(D().bankTx, el.dataset.id)),
  },
  forms: {
    rec(f) {
      const v = Object.fromEntries(new FormData(f));
      const id = f.dataset.id;
      if (v.mode === 'transfer') return commit(d => { const t = L.byId(d.bankTx, id); t.status = 'reconciled'; t.recon = { kind: 'transfer' }; }, 'Reconciled as transfer');
      if (!v.accountId) { toast('Choose an account', 'warn'); f.querySelector('[name=accountId]').focus(); return; }
      commit(d => {
        const t = L.byId(d.bankTx, id);
        t.status = 'reconciled';
        if (v.description && v.description !== t.description) t.memo = v.description;
        t.recon = { kind: 'categorise', accountId: v.accountId, taxRateId: v.taxRateId || 'none', contactId: v.contactId || null, projectId: v.projectId || null, bookingId: v.bookingId || null, entityId: v.entityId || null };
        if (v.makeRule && v.ruleText) d.rules.push({ id: L.uid(), match: v.ruleText, direction: t.amount < 0 ? 'out' : 'in', accountId: v.accountId, taxRateId: v.taxRateId || 'none', contactId: v.contactId || null });
      }, 'Reconciled');
    },
  },
  onChange(e) {
    if (e.target.id === 'rec-bank') go(`reconcile/${e.target.value}`);
    if (e.target.name === 'makeRule') e.target.closest('form').querySelector('[name=ruleText]').hidden = !e.target.checked;
  },
};

function recCard(d, t, b) {
  const sugg = L.reconcileSuggestions(d, t);
  const docs = sugg.filter(s => s.kind === 'document' || s.kind === 'existing-payment');
  const rule = sugg.find(s => s.kind === 'rule')?.rule;
  const pre = rule ? { accountId: rule.accountId, taxRateId: rule.taxRateId, contactId: rule.contactId } : {};
  const startMatch = docs.length > 0;
  const firstWord = (t.description || '').replace(/[^A-Za-z0-9 ]/g, ' ').trim().split(/\s+/).filter(w => w.length > 2 && !/^\d+$/.test(w)).slice(0, 2).join(' ');
  return `<div class="card rec">
    <div class="rec-line">
      <div><small class="muted">${fdate(t.date)}</small><b>${esc(t.description)}</b>${t.reference ? `<small class="muted">${esc(t.reference)}</small>` : ''}</div>
      <div class="num ${t.amount < 0 ? 'neg' : 'pos'}"><small>${t.amount < 0 ? 'Spent' : 'Received'}</small><b>${money(Math.abs(t.amount), b.currency)}</b></div>
      <button class="icon-btn" data-act="delete" data-id="${t.id}" title="Delete line">🗑</button>
    </div>
    <div class="rec-tabs">
      <button type="button" class="${startMatch ? 'on' : ''}" data-act="tab" data-tab="match">Match${docs.length ? ` (${docs.length})` : ''}</button>
      <button type="button" class="${startMatch ? '' : 'on'}" data-act="tab" data-tab="create">Create</button>
      <button type="button" data-act="tab" data-tab="transfer">Transfer</button>
    </div>
    <div class="rec-pane" data-pane="match" ${startMatch ? '' : 'hidden'}>
      ${docs.length ? docs.slice(0, 4).map(s => {
        const doc = s.doc, c = L.byId(d.contacts, doc.contactId);
        return `<div class="match-row"><div><b>${doc.type === 'sale' ? 'Invoice' : 'Bill'} ${esc(doc.number || '')}</b> · ${esc(c?.name || '')}<small class="muted"> · ${s.kind === 'existing-payment' ? `payment recorded ${fdate(s.payment.date)}` : `due ${fdate(doc.dueDate)} · ${money(s.due, doc.currency || b.currency)} owing`}</small></div>
          <button class="btn small primary" data-act="match" data-id="${t.id}" data-doc="${doc.id}" ${s.kind === 'existing-payment' ? `data-pay="${s.payment.id}"` : ''}>Match</button></div>`;
      }).join('') : '<p class="muted small">No invoices or bills with this amount.</p>'}
      <button class="btn small ghost" data-act="find-doc" data-id="${t.id}">Find another ${t.amount > 0 ? 'invoice' : 'bill'}…</button>
    </div>
    <form class="rec-pane" data-pane="create" data-form="rec" data-id="${t.id}" ${startMatch ? 'hidden' : ''}>
      <input type="hidden" name="mode" value="create">
      <div class="form-grid four">
        <label>Account<select name="accountId">${accountOptions(d, pre.accountId)}</select></label>
        <label>Tax<select name="taxRateId">${taxOptions(d, pre.taxRateId)}</select></label>
        <label>Who<select name="contactId">${contactOptions(d, pre.contactId)}</select></label>
        ${extraTagFields(d) || '<span></span>'}
      </div>
      <div class="rec-foot">
        <label class="check"><input type="checkbox" name="makeRule"> Remember: always code lines containing</label>
        <input name="ruleText" value="${esc(firstWord)}" hidden>
        ${rule ? `<small class="muted">Suggested by rule "${esc(rule.match)}"</small>` : ''}
        <span class="grow"></span><button class="btn primary">OK</button>
      </div>
    </form>
    <form class="rec-pane" data-pane="transfer" data-form="rec" data-id="${t.id}" hidden>
      <input type="hidden" name="mode" value="transfer">
      <p class="muted small">Money moved between your own accounts. Reconcile the matching line in the other account as a transfer too.</p>
      <div class="rec-foot"><span class="grow"></span><button class="btn primary">OK</button></div>
    </form>
  </div>`;
}

function findDocModal(t) {
  const d = D();
  const type = t.amount > 0 ? 'sale' : 'purchase';
  const open = d.invoices.filter(x => x.type === type && L.isOpenDoc(d, x));
  modal({
    title: `Match to ${type === 'sale' ? 'an invoice' : 'a bill'}`, submit: null, cancel: 'Close', wide: true,
    body: open.length ? `<table class="t"><thead><tr><th>Number</th><th>Contact</th><th>Due</th><th class="num">Owing</th><th></th></tr></thead><tbody>
      ${open.map(x => `<tr><td>${esc(x.number)}</td><td>${esc(L.byId(d.contacts, x.contactId)?.name || '')}</td><td>${fdate(x.dueDate)}</td><td class="num">${money(L.docTotals(d, x).due, x.currency || cur())}</td>
        <td><button class="btn small primary" data-act="match" data-id="${t.id}" data-doc="${x.id}">Match</button></td></tr>`).join('')}</tbody></table>
      <p class="muted small">A part-payment is recorded if the amounts differ.</p>` : `<p class="muted">No open ${type === 'sale' ? 'invoices' : 'bills'}.</p>`,
  });
}

// ---------- import ----------
export const importer = {
  title: 'Import statement',
  render([id]) {
    const d = D();
    const banks = d.bankAccounts.filter(b => !b.archived);
    const st = app.ui.import = app.ui.import || {};
    if (id && st.bankId !== id && !st.rows) st.bankId = id;
    if (!banks.length) return `<div class="page-head"><h1>Import a bank statement</h1></div>` + empty('Add a bank account first', 'Statements are imported into one of your bank accounts.', '<button class="btn primary" data-act="add-bank">Add bank account</button>');
    st.bankId = st.bankId || banks[0].id;
    const b = L.byId(d.bankAccounts, st.bankId);
    return `
      <div class="page-head"><div><h1>Import a bank statement</h1><p class="muted">Download a statement from internet banking as <b>CSV</b>, <b>OFX/QFX</b> or <b>QIF</b>, then upload it here. Duplicates are skipped automatically.</p></div></div>
      <div class="card">
        <div class="form-grid">
          <label>Bank account<select id="imp-bank">${options(banks, st.bankId)}</select></label>
          <label>Statement file<input type="file" id="imp-file" accept=".csv,.txt,.ofx,.qfx,.qif,text/csv"></label>
        </div>
        ${st.fileName ? `<p class="muted small">File: <b>${esc(st.fileName)}</b> (${esc(st.format.toUpperCase())})</p>` : ''}
        ${st.error ? `<p class="error-text">${esc(st.error)}</p>` : ''}
      </div>
      ${st.format === 'csv' && st.raw ? mappingCard(st) : ''}
      ${st.rows ? previewCard(d, st, b) : ''}
      <details class="card help"><summary>Where do I find a CSV statement?</summary>
        <ul><li><b>BCA (KlikBCA Bisnis / myBCA):</b> Mutasi Rekening → choose dates → Download (CSV).</li>
        <li><b>Mandiri (Livin' / MCM):</b> Account → Mutasi → Download → CSV.</li>
        <li><b>BNI / BRI:</b> Rekening → Mutasi → Unduh (CSV/Excel — save Excel as CSV).</li>
        <li><b>Wise:</b> Statements → choose currency → CSV.</li>
        <li><b>NZ / AU banks (ANZ, ASB, Westpac, BNZ, Kiwibank):</b> Export transactions → CSV or OFX.</li>
        <li>PDF-only statement? Most banks also offer CSV or Excel. Open Excel files and use <i>Save as → CSV</i>.</li></ul>
      </details>`;
  },
  actions: {
    'add-bank': () => addBankModal(),
    'do-import': () => {
      const st = app.ui.import, d = D();
      const chosen = st.rows.filter((r, i) => st.include[i]);
      if (!chosen.length) return toast('Nothing selected to import', 'warn');
      const batch = L.uid(), now = new Date().toISOString();
      commit(dd => {
        for (const r of chosen) dd.bankTx.push({ id: L.uid(), bankAccountId: st.bankId, date: r.date, description: r.description, reference: r.reference || '', amount: r.amount, status: 'unreconciled', source: 'statement', importId: batch, importedAt: now, fitid: r.fitid });
      });
      const bankId = st.bankId;
      toast(`${chosen.length} line${chosen.length === 1 ? '' : 's'} imported`);
      const closing = st.closingBalance;
      app.ui.import = { bankId };
      if (closing !== undefined && !isNaN(closing)) {
        const s = L.bankSummary(app.data, P()).find(x => x.account.id === bankId);
        if (Math.abs(s.statement - closing) > 0.01) toast(`Heads up: the statement's closing balance is ${money(closing, L.byId(d.bankAccounts, bankId).currency)} but the account now shows ${money(s.statement, L.byId(d.bankAccounts, bankId).currency)}. Check the opening balance or for missing statements.`, 'warn');
      }
      go(`reconcile/${bankId}`);
    },
    reset: () => { app.ui.import = { bankId: app.ui.import.bankId }; rerender(); },
    toggleAll: el => { const st = app.ui.import; const on = el.dataset.on === '1'; st.include = st.rows.map((_, i) => on ? (st.dups[i] !== 'exact') : false); rerender(); },
  },
  onChange(e) {
    const st = app.ui.import;
    if (e.target.id === 'imp-bank') { st.bankId = e.target.value; if (st.rows) markDups(st); rerender(); }
    if (e.target.id === 'imp-file') readFile(e.target.files[0]);
    if (e.target.dataset.map) { st.map[e.target.dataset.map] = Number(e.target.value); applyMapping(st); rerender(); }
    if (e.target.id === 'imp-datefmt') { st.dateFormat = e.target.value; applyMapping(st); rerender(); }
    if (e.target.id === 'imp-invert') { st.invert = e.target.checked; applyMapping(st); rerender(); }
    if (e.target.dataset.inc !== undefined) { st.include[Number(e.target.dataset.inc)] = e.target.checked; const n = st.include.filter(Boolean).length; const btn = document.querySelector('[data-act=do-import]'); if (btn) btn.textContent = `Import ${n} line${n === 1 ? '' : 's'}`; }
  },
};

async function readFile(file) {
  const st = app.ui.import;
  if (!file) return;
  if (file.size > 8e6) { st.error = 'That file is too large (max 8 MB).'; return rerender(); }
  let text = await file.text();
  if (/^PK/.test(text) || /\.xlsx?$/i.test(file.name)) { st.error = 'That looks like an Excel file. Open it in Excel or Google Sheets and save/download it as CSV, then upload the CSV.'; return rerender(); }
  if (/\.pdf$/i.test(file.name)) { st.error = 'PDF statements can\'t be read automatically. Download the CSV, OFX or QIF version from your internet banking.'; return rerender(); }
  Object.assign(st, { fileName: file.name, error: null, raw: null, rows: null, closingBalance: undefined });
  st.format = detectFormat(file.name, text);
  try {
    if (st.format === 'ofx') { const o = parseOFX(text); st.rows = o.rows; st.closingBalance = o.closingBalance; }
    else if (st.format === 'qif') st.rows = parseQIF(text).rows;
    else {
      st.raw = parseCSV(text);
      const s = suggestMapping(st.raw);
      Object.assign(st, { headerIdx: s.headerIdx, header: s.header, map: s.map, dateFormat: 'auto', invert: false });
      applyMapping(st);
    }
    if (st.rows && !st.rows.length && st.format !== 'csv') st.error = 'No transactions were found in this file.';
    if (st.rows) markDups(st);
  } catch (err) { st.error = 'Could not read this file: ' + err.message; }
  rerender();
}

function applyMapping(st) {
  if (st.map.date < 0 || (st.map.amount < 0 && st.map.debit < 0 && st.map.credit < 0)) { st.rows = null; st.errors = []; return; }
  const r = rowsFromCSV(st.raw, { headerIdx: st.headerIdx, map: st.map, dateFormat: st.dateFormat, invert: st.invert });
  st.rows = r.rows; st.errors = r.errors;
  const bals = r.rows.filter(x => x.balance !== undefined && !isNaN(x.balance));
  if (bals.length) { const last = [...r.rows].sort((a, b) => a.date.localeCompare(b.date)); const lb = last.filter(x => x.balance !== undefined && !isNaN(x.balance)); st.closingBalance = lb[lb.length - 1].balance; }
  else st.closingBalance = undefined;
  markDups(st);
}

function markDups(st) {
  if (!st.rows) return;
  st.dups = L.findDuplicates(app.data, st.bankId, st.rows);
  st.include = st.dups.map(x => !x);
}

function mappingCard(st) {
  const cols = st.header.map((h, i) => ({ id: i, name: h || `Column ${i + 1}` }));
  const sel = (key, label, optional = true) => `<label>${label}<select data-map="${key}">${optional ? `<option value="-1">— not used —</option>` : ''}${cols.map(c => `<option value="${c.id}"${st.map[key] === c.id ? ' selected' : ''}>${esc(c.name)}</option>`).join('')}</select></label>`;
  return `<div class="card"><h2>Match the columns</h2><p class="muted small">We've guessed which column is which. Use either one <b>Amount</b> column, or separate <b>Debit</b> and <b>Credit</b> columns.</p>
    <div class="form-grid four">
      ${sel('date', 'Date', false)}${sel('description', 'Description')}${sel('reference', 'Reference')}${sel('balance', 'Balance')}
      ${sel('amount', 'Amount (+/−)')}${sel('debit', 'Debit / money out')}${sel('credit', 'Credit / money in')}
      <label>Date format<select id="imp-datefmt">${options([{ id: 'auto', name: 'Detect automatically' }, { id: 'dmy', name: 'Day/Month/Year' }, { id: 'mdy', name: 'Month/Day/Year' }], st.dateFormat)}</select></label>
    </div>
    <label class="check"><input type="checkbox" id="imp-invert" ${st.invert ? 'checked' : ''}> Flip signs (tick if money spent shows as positive — common for credit cards)</label>
    ${st.errors?.length ? `<p class="muted small">${st.errors.length} row${st.errors.length === 1 ? '' : 's'} skipped (no valid date or amount${st.errors.length < 4 ? `: lines ${st.errors.map(e => e.line).join(', ')}` : ''}).</p>` : ''}
  </div>`;
}

function previewCard(d, st, b) {
  if (!st.rows.length) return '';
  const n = st.include.filter(Boolean).length;
  const dupCount = st.dups.filter(Boolean).length;
  const sum = L.r2(st.rows.reduce((s, r, i) => s + (st.include[i] ? r.amount : 0), 0));
  const sorted = st.rows.map((r, i) => ({ r, i }));
  return `<div class="card flush">
    <div class="card-head pad"><div><h2>Preview · ${st.rows.length} lines</h2><p class="muted small">${dupCount ? `${dupCount} already in ${esc(b.name)} (unticked). ` : ''}Net movement of selected lines: <b>${money(sum, b.currency)}</b>${st.closingBalance !== undefined && !isNaN(st.closingBalance) ? ` · closing balance on file ${money(st.closingBalance, b.currency)}` : ''}</p></div>
      <div class="actions"><button class="btn small ghost" data-act="toggleAll" data-on="1">Select new</button><button class="btn small ghost" data-act="toggleAll" data-on="0">Select none</button><button class="btn ghost" data-act="reset">Cancel</button><button class="btn primary" data-act="do-import">Import ${n} line${n === 1 ? '' : 's'}</button></div></div>
    <div class="scroll"><table class="t"><thead><tr><th></th><th>Date</th><th>Description</th><th>Reference</th><th class="num">Amount</th><th></th></tr></thead><tbody>
      ${sorted.slice(0, 500).map(({ r, i }) => `<tr class="${st.dups[i] ? 'dim' : ''}"><td><input type="checkbox" data-inc="${i}" ${st.include[i] ? 'checked' : ''}></td><td class="nowrap">${fdate(r.date)}</td><td>${esc(r.description)}</td><td class="muted">${esc(r.reference)}</td><td class="num ${r.amount < 0 ? 'neg' : 'pos'}">${money(r.amount, b.currency)}</td><td>${st.dups[i] === 'exact' ? '<small class="tag">already imported</small>' : st.dups[i] === 'possible' ? '<small class="tag warn">possible duplicate of a manual entry</small>' : ''}</td></tr>`).join('')}
    </tbody></table>${st.rows.length > 500 ? `<p class="muted small pad">Showing the first 500 of ${st.rows.length}; all selected lines will be imported.</p>` : ''}</div></div>`;
}
