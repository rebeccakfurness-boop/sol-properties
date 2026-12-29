// Chart of accounts, manual journals and bank rules.
import { app, P, cur, commit, rerender } from '../state.js';
import * as L from '../ledger.js';
import { esc, money, fdate, modal, confirmBox, toast, options, accountOptions, taxOptions, contactOptions, empty } from '../ui.js';
import { entityOptions, hasEntities } from './yearend.js';
import { IRD_CATEGORIES } from '../nztax.js';

const D = () => app.data;

export const chart = {
  title: 'Chart of accounts',
  render() {
    const d = D(), c = cur(), bal = L.balances(P(), { to: L.todayISO() });
    const ui = app.ui.coa = app.ui.coa || { show: 'active' };
    const groups = Object.entries(L.ACCOUNT_TYPES);
    return `
      <div class="page-head"><div><h1>Chart of accounts</h1><p class="muted">The categories every transaction is coded to. Click an account to edit it.</p></div>
        <div class="actions"><label class="check"><input type="checkbox" id="coa-arch" ${ui.show === 'all' ? 'checked' : ''}> Show archived</label><button class="btn primary" data-act="add">Add account</button></div></div>
      <div class="card flush"><table class="t"><thead><tr><th style="width:80px">Code</th><th>Name</th><th>Type</th><th>${hasEntities(d) ? 'NZ tax return' : 'Default tax'}</th><th class="num">Balance (YTD for P&L)</th></tr></thead><tbody>
      ${groups.map(([type, meta]) => {
        const list = d.accounts.filter(a => a.type === type && (ui.show === 'all' || !a.archived)).sort((a, b) => a.code.localeCompare(b.code));
        if (!list.length) return '';
        return `<tr class="sec"><td colspan="5">${esc(meta.label)}</td></tr>` + list.map(a => {
          let v = bal[a.id] || 0;
          if (meta.pl) v = L.balances(P(), { from: L.fyStart(L.todayISO(), d.settings.fyStartMonth), filter: p => p.accountId === a.id })[a.id] || 0;
          if (meta.group !== 'asset' && meta.group !== 'expense') v = -v;
          return `<tr class="click ${a.archived ? 'dim' : ''}" data-act="edit" data-id="${a.id}"><td>${esc(a.code)}</td><td>${esc(a.name)}${a.system ? ' <small class="tag">system</small>' : ''}${a.archived ? ' <small class="tag">archived</small>' : ''}</td><td class="muted">${esc(meta.label)}</td><td class="muted">${esc(hasEntities(d) ? (IRD_CATEGORIES.find(x => x.id === a.ird)?.name || (meta.pl && meta.group === 'income' ? '⚠ not set' : '')) : (L.byId(d.taxRates, a.taxRateId)?.name || ''))}</td><td class="num">${v ? money(v, c) : ''}</td></tr>`;
        }).join('');
      }).join('')}</tbody></table></div>`;
  },
  onChange(e) { if (e.target.id === 'coa-arch') { app.ui.coa.show = e.target.checked ? 'all' : 'active'; rerender(); } },
  actions: { add: () => accountModal(), edit: el => accountModal(L.byId(D().accounts, el.dataset.id)) },
};

function accountUsed(d, id) {
  return L.buildPostings(d).some(p => p.accountId === id) || d.invoices.some(i => i.lines.some(l => l.accountId === id)) || d.rules.some(r => r.accountId === id) || d.budgets.some(b => b.accountId === id && b.monthly);
}

function accountModal(a) {
  const d = D();
  if (a?.type === 'bank') { toast('Edit bank accounts on the Bank accounts page', 'warn'); return; }
  const used = a && accountUsed(d, a.id);
  modal({
    title: a ? 'Edit account' : 'Add account',
    body: `<div class="form-grid">
      <label>Code<input name="code" required value="${esc(a?.code || '')}"></label>
      <label>Type<select name="type" ${a?.system || used ? 'disabled' : ''}>${options(Object.entries(L.ACCOUNT_TYPES).filter(([k]) => k !== 'bank').map(([id, m]) => ({ id, name: m.label })), a?.type || 'expense')}</select></label>
      <label class="span2">Name<input name="name" required value="${esc(a?.name || '')}"></label>
      <label>Default tax<select name="taxRateId">${taxOptions(d, a?.taxRateId)}</select></label>
      <label>Description<input name="description" value="${esc(a?.description || '')}"></label>
      ${hasEntities(d) ? `<label class="span2">NZ tax return (IR3 / IR6) category<select name="ird">${options(IRD_CATEGORIES, a?.ird, { blank: '— not on the tax return / balance sheet —' })}</select></label>
        <label class="span2">Usually belongs to<select name="entityId">${entityOptions(d, a?.entityId, { blank: 'Whoever owns the bank account' })}</select><small class="muted">Bank lines coded here go to this person or the trust for tax, e.g. rent and mortgage interest → the trust.</small></label>` : ''}
    </div>${used ? '<p class="muted small">This account has transactions, so its type can\'t change. You can archive it to hide it from lists.</p>' : ''}`,
    danger: a && !a.system ? (used ? (a.archived ? 'Restore' : 'Archive') : 'Delete') : null,
    onDanger: async () => {
      if (used) return commit(dd => { const x = L.byId(dd.accounts, a.id); x.archived = !x.archived; }, a.archived ? 'Restored' : 'Archived');
      if (!await confirmBox(`Delete ${a.name}?`, { danger: true, ok: 'Delete' })) return false;
      commit(dd => { dd.accounts = dd.accounts.filter(x => x.id !== a.id); dd.budgets = dd.budgets.filter(b => b.accountId !== a.id); }, 'Deleted');
    },
    onSubmit: v => {
      if (d.accounts.some(x => x.code === v.code && x.id !== a?.id)) { toast('That code is already used', 'warn'); return false; }
      commit(dd => {
        if (a) Object.assign(L.byId(dd.accounts, a.id), { code: v.code, name: v.name, taxRateId: v.taxRateId, description: v.description, ...(hasEntities(d) ? { ird: v.ird || undefined, entityId: v.entityId || undefined } : {}), ...(v.type && !used ? { type: v.type } : {}) });
        else dd.accounts.push({ id: 'a' + L.uid(), code: v.code, name: v.name, type: v.type, taxRateId: v.taxRateId, description: v.description, ...(v.ird ? { ird: v.ird } : {}), ...(v.entityId ? { entityId: v.entityId } : {}) });
        dd.accounts.sort((x, y) => x.code.localeCompare(y.code));
      }, 'Saved');
    },
  });
}

// ---------- journals ----------
export const journals = {
  title: 'Manual journals',
  render() {
    const d = D(), c = cur();
    const list = [...d.journals].sort((a, b) => b.date.localeCompare(a.date));
    return `
      <div class="page-head"><div><h1>Manual journals</h1><p class="muted">For adjustments your accountant asks for: depreciation, accruals, loans, opening balances for other accounts, owner funds.</p></div>
        <div class="actions"><button class="btn primary" data-act="add">New journal</button></div></div>
      ${list.length ? `<div class="card flush"><table class="t"><thead><tr><th>Date</th><th>Narration</th><th class="num">Debits</th><th>Status</th></tr></thead><tbody>
        ${list.map(j => `<tr class="click ${j.status === 'void' ? 'dim' : ''}" data-act="edit" data-id="${j.id}"><td>${fdate(j.date)}</td><td>${esc(j.narration)}</td><td class="num">${money(L.journalBalanced(j).debit, c)}</td><td>${j.status === 'void' ? 'Void' : 'Posted'}</td></tr>`).join('')}</tbody></table></div>`
        : empty('No journals', 'Most day-to-day work never needs a journal.', '<button class="btn primary" data-act="add">New journal</button>')}`;
  },
  actions: { add: () => journalModal(), edit: el => journalModal(L.byId(D().journals, el.dataset.id)) },
};

function journalModal(j) {
  const d = D();
  const lines = j ? structuredClone(j.lines) : [{ accountId: '', description: '', debit: '', credit: '' }, { accountId: '', description: '', debit: '', credit: '' }];
  const row = (l, i) => `<tr><td><select name="acc${i}">${accountOptions(d, l.accountId, { includeBank: true }).replace('<optgroup', `<option value="${L.sysAccount(d, 'ar').id}"${l.accountId === L.sysAccount(d, 'ar').id ? ' selected' : ''}>Accounts Receivable</option><option value="${L.sysAccount(d, 'ap').id}"${l.accountId === L.sysAccount(d, 'ap').id ? ' selected' : ''}>Accounts Payable</option><optgroup`)}</select></td>
    <td><input name="desc${i}" value="${esc(l.description || '')}"></td><td><input type="number" step="0.01" name="dr${i}" value="${esc(l.debit || '')}"></td><td><input type="number" step="0.01" name="cr${i}" value="${esc(l.credit || '')}"></td>
    ${app.dash === 'dsl' ? `<td><select name="proj${i}">${options(d.projects, l.projectId, { blank: '—' })}</select></td>` : ''}</tr>`;
  const n = Math.max(lines.length, 2) + 2;
  while (lines.length < n) lines.push({ accountId: '', description: '', debit: '', credit: '' });
  modal({
    title: j ? 'Edit journal' : 'New manual journal', wide: true,
    body: `<div class="form-grid"><label>Date<input type="date" name="date" value="${esc(j?.date || L.todayISO())}" required></label><label>Narration<input name="narration" required value="${esc(j?.narration || '')}"></label>${hasEntities(d) ? `<label>For<select name="entityId">${entityOptions(d, j?.entityId)}</select></label>` : ''}</div>
      <table class="t lines"><thead><tr><th>Account</th><th>Description</th><th>Debit</th><th>Credit</th>${app.dash === 'dsl' ? '<th>Project</th>' : ''}</tr></thead><tbody>${lines.map(row).join('')}</tbody></table>
      <p class="muted small" id="jbal">Debits must equal credits. Leave unused rows blank.</p>`,
    danger: j ? (j.status === 'void' ? 'Delete' : 'Void') : null,
    onDanger: async () => {
      if (j.status === 'void') { if (!await confirmBox('Delete this journal permanently?', { danger: true, ok: 'Delete' })) return false; commit(dd => { dd.journals = dd.journals.filter(x => x.id !== j.id); }, 'Deleted'); }
      else commit(dd => { L.byId(dd.journals, j.id).status = 'void'; }, 'Voided');
    },
    onSubmit: v => {
      const out = [];
      for (let i = 0; i < n; i++) {
        const dr = Number(v[`dr${i}`]) || 0, cr = Number(v[`cr${i}`]) || 0;
        if (!v[`acc${i}`] && !dr && !cr) continue;
        if (!v[`acc${i}`]) { toast(`Choose an account on row ${i + 1}`, 'warn'); return false; }
        out.push({ accountId: v[`acc${i}`], description: v[`desc${i}`], debit: dr, credit: cr, projectId: v[`proj${i}`] || null });
      }
      const jj = { date: v.date, narration: v.narration, lines: out, ...(hasEntities(d) ? { entityId: v.entityId || null } : {}) };
      const b = L.journalBalanced(jj);
      if (!b.balanced) { toast(`Debits (${money(b.debit, cur())}) and credits (${money(b.credit, cur())}) must be equal`, 'warn'); return false; }
      commit(dd => { if (j) Object.assign(L.byId(dd.journals, j.id), jj); else dd.journals.push({ id: L.uid(), ...jj }); }, 'Journal posted');
    },
  });
}

// ---------- bank rules ----------
export const rules = {
  title: 'Bank rules',
  render() {
    const d = D();
    return `
      <div class="page-head"><div><h1>Bank rules</h1><p class="muted">Automatically suggest the account for statement lines containing certain words (e.g. "PLN" → Electricity). Separate alternatives with |.</p></div>
        <div class="actions"><button class="btn primary" data-act="add">New rule</button></div></div>
      ${d.rules.length ? `<div class="card flush"><table class="t"><thead><tr><th>When the line contains</th><th>Direction</th><th>Code to</th><th>Tax</th><th>Contact</th></tr></thead><tbody>
        ${d.rules.map(r => `<tr class="click" data-act="edit" data-id="${r.id}"><td><b>${esc(r.match || '(any text)')}</b>${r.amount != null && r.amount !== '' ? ` <small class="muted">· amount ${esc(r.amount)}</small>` : ''}</td><td>${r.direction === 'in' ? 'Money in' : r.direction === 'out' ? 'Money out' : 'Either'}</td><td>${esc(L.byId(d.accounts, r.accountId)?.name || '')}</td><td class="muted">${esc(L.byId(d.taxRates, r.taxRateId)?.name || '')}</td><td class="muted">${esc(L.byId(d.contacts, r.contactId)?.name || '')}</td></tr>`).join('')}</tbody></table></div>`
        : empty('No rules yet', 'Tick "Remember" while reconciling to create rules as you go, or add one here.', '<button class="btn primary" data-act="add">New rule</button>')}`;
  },
  actions: { add: () => ruleModal(), edit: el => ruleModal(L.byId(D().rules, el.dataset.id)) },
};

function ruleModal(r) {
  const d = D();
  modal({
    title: r ? 'Edit rule' : 'New bank rule',
    body: `<div class="form-grid">
      <label class="span2">When the description contains<input name="match" value="${esc(r?.match || '')}" placeholder="e.g. PLN|TOKEN LISTRIK"></label>
      <label>For<select name="direction">${options([{ id: 'any', name: 'Money in or out' }, { id: 'out', name: 'Money out' }, { id: 'in', name: 'Money in' }], r?.direction || 'any')}</select></label>
      <label>Code to<select name="accountId" required>${accountOptions(d, r?.accountId)}</select></label>
      <label>Tax<select name="taxRateId">${taxOptions(d, r?.taxRateId)}</select></label>
      <label>Contact<select name="contactId">${contactOptions(d, r?.contactId)}</select></label>
      <label>Only when the amount is (optional)<input type="number" step="0.01" name="amount" value="${esc(r?.amount ?? '')}" placeholder="e.g. 405"></label>
      ${hasEntities(d) ? `<label>For<select name="entityId">${entityOptions(d, r?.entityId, { blank: 'Usual owner of this category' })}</select></label>` : ''}</div>
      <p class="muted small">Separate alternatives with | (e.g. COUNTDOWN|NEW WORLD|PAK N SAVE). With an amount, the rule can match on amount alone — handy for rent paid at a fixed weekly amount.</p>`,
    danger: r ? 'Delete' : null,
    onDanger: () => commit(dd => { dd.rules = dd.rules.filter(x => x.id !== r.id); }, 'Rule deleted'),
    onSubmit: v => (!v.match?.trim() && (v.amount === '' || v.amount == null)) ? (toast('Enter some text to match, an amount, or both', 'warn'), false) : commit(dd => { const o = { match: v.match, direction: v.direction, accountId: v.accountId, taxRateId: v.taxRateId, contactId: v.contactId || null, amount: v.amount === '' || v.amount == null ? undefined : Number(v.amount), entityId: v.entityId || undefined }; if (r) Object.assign(L.byId(dd.rules, r.id), o); else dd.rules.push({ id: L.uid(), ...o }); }, 'Rule saved'),
  });
}
