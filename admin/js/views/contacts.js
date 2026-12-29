import { app, cur, commit, rerender, go } from '../state.js';
import * as L from '../ledger.js';
import { esc, money, fdate, modal, confirmBox, options, statusPill, empty, download, csv } from '../ui.js';

const D = () => app.data;

export function contactModal(c, after, defaultType = 'customer') {
  const x = c || { type: defaultType };
  const used = c && (D().invoices.some(i => i.contactId === c.id) || D().bankTx.some(t => t.recon?.contactId === c.id));
  modal({
    title: c ? 'Edit contact' : 'New contact',
    body: `<div class="form-grid">
      <label class="span2">Name<input name="name" required value="${esc(x.name || '')}"></label>
      <label>Type<select name="type">${options([{ id: 'customer', name: app.dash === 'dsl' ? 'Client' : app.dash === 'villa' ? 'Guest / channel' : 'Payer' }, { id: 'supplier', name: 'Supplier' }, { id: 'both', name: 'Both' }], x.type)}</select></label>
      <label>Email<input type="email" name="email" value="${esc(x.email || '')}"></label>
      <label>Phone / WhatsApp<input name="phone" value="${esc(x.phone || '')}"></label>
      <label>Tax number (NPWP / IRD)<input name="taxNumber" value="${esc(x.taxNumber || '')}"></label>
      <label class="span2">Address<textarea name="address" rows="2">${esc(x.address || '')}</textarea></label>
      <label class="span2">Bank details / notes<textarea name="notes" rows="2">${esc(x.notes || '')}</textarea></label>
    </div>`,
    danger: c ? (used ? (c.archived ? 'Restore' : 'Archive') : 'Delete') : null,
    onDanger: async () => {
      if (used) return commit(d => { const y = L.byId(d.contacts, c.id); y.archived = !y.archived; }, c.archived ? 'Restored' : 'Archived');
      if (!await confirmBox(`Delete ${c.name}?`, { danger: true, ok: 'Delete' })) return false;
      commit(d => { d.contacts = d.contacts.filter(y => y.id !== c.id); }, 'Deleted');
    },
    onSubmit: v => {
      let saved;
      commit(d => {
        if (c) { saved = L.byId(d.contacts, c.id); Object.assign(saved, v); }
        else { saved = { id: L.uid(), ...v }; d.contacts.push(saved); }
      }, c ? 'Saved' : 'Contact added');
      after?.(saved);
    },
  });
}

export default {
  title: 'Contacts',
  render([id]) {
    const d = D(), c = cur();
    if (id) return detail(d, L.byId(d.contacts, id), c);
    const ui = app.ui.contacts = app.ui.contacts || { q: '', type: 'all' };
    let list = d.contacts.filter(x => ui.type === 'archived' ? x.archived : !x.archived && (ui.type === 'all' || x.type === ui.type || x.type === 'both'));
    if (ui.q) list = list.filter(x => `${x.name} ${x.email} ${x.phone}`.toLowerCase().includes(ui.q.toLowerCase()));
    list.sort((a, b) => a.name.localeCompare(b.name));
    const owed = id2 => {
      let r = 0, p = 0;
      for (const i of d.invoices) if (i.contactId === id2 && L.isOpenDoc(d, i)) { const due = L.docTotals(d, i).due * L.fx(d, i.currency, i.fxRate); if (i.type === 'sale') r += due; else p += due; }
      return { r, p };
    };
    return `
      <div class="page-head"><div><h1>Contacts</h1><p class="muted">Clients, guests, suppliers and anyone you pay or get paid by.</p></div>
        <div class="actions"><button class="btn ghost" data-act="export">Export CSV</button><button class="btn primary" data-act="add">New contact</button></div></div>
      <div class="toolbar"><div class="tabs">${[['all', 'All'], ['customer', app.dash === 'dsl' ? 'Clients' : 'Customers'], ['supplier', 'Suppliers'], ['archived', 'Archived']].map(([k, v]) => `<button class="${ui.type === k ? 'on' : ''}" data-act="type" data-t="${k}">${v}</button>`).join('')}</div>
        <input type="search" id="cq" placeholder="Search contacts" value="${esc(ui.q)}"></div>
      ${list.length ? `<div class="card flush"><table class="t"><thead><tr><th>Name</th><th>Email</th><th>Phone</th><th class="num">They owe you</th><th class="num">You owe them</th></tr></thead><tbody>
        ${list.map(x => { const o = owed(x.id); return `<tr class="click" data-act="open" data-id="${x.id}"><td><b>${esc(x.name)}</b></td><td>${esc(x.email || '')}</td><td>${esc(x.phone || '')}</td><td class="num">${o.r ? money(o.r, c) : ''}</td><td class="num">${o.p ? money(o.p, c) : ''}</td></tr>`; }).join('')}
      </tbody></table></div>` : empty('No contacts', 'Add clients and suppliers so you can invoice them and track who you pay.', '<button class="btn primary" data-act="add">New contact</button>')}`;
  },
  actions: {
    add: () => contactModal(null),
    edit: el => contactModal(L.byId(D().contacts, el.dataset.id)),
    open: el => go(`contacts/${el.dataset.id}`),
    type: el => { app.ui.contacts.type = el.dataset.t; rerender(); },
    export: () => download('contacts.csv', csv([['Name', 'Type', 'Email', 'Phone', 'Tax number', 'Address'], ...D().contacts.map(x => [x.name, x.type, x.email, x.phone, x.taxNumber, x.address])])),
  },
  onInput(e) { if (e.target.id === 'cq') { app.ui.contacts.q = e.target.value; clearTimeout(this._t); this._t = setTimeout(rerender, 250); } },
};

function detail(d, x, c) {
  if (!x) return empty('Contact not found', '');
  const docs = d.invoices.filter(i => i.contactId === x.id).sort((a, b) => b.date.localeCompare(a.date));
  const tx = d.bankTx.filter(t => t.recon?.contactId === x.id).sort((a, b) => b.date.localeCompare(a.date)).slice(0, 50);
  return `
    <div class="page-head"><div><p class="eyebrow"><a href="#/${app.dash}/contacts">Contacts</a></p><h1>${esc(x.name)}</h1>
      <p class="muted">${esc([x.email, x.phone, x.taxNumber && 'Tax no. ' + x.taxNumber].filter(Boolean).join(' · '))}</p></div>
      <div class="actions"><button class="btn" data-act="edit" data-id="${x.id}">Edit</button><a class="btn" href="#/${app.dash}/invoice/new-purchase">New bill</a><a class="btn primary" href="#/${app.dash}/invoice/new-sale">New invoice</a></div></div>
    <div class="card flush"><div class="card-head pad"><h2>Invoices & bills</h2></div>
      ${docs.length ? `<table class="t"><thead><tr><th>Type</th><th>Number</th><th>Date</th><th>Due</th><th class="num">Total</th><th class="num">Owing</th><th>Status</th></tr></thead><tbody>
      ${docs.map(i => { const t = L.docTotals(d, i), st = L.docStatus(d, i); return `<tr class="click" onclick="location.hash='#/${app.dash}/invoice/${i.id}'"><td>${i.type === 'sale' ? 'Invoice' : 'Bill'}</td><td>${esc(i.number)}</td><td>${fdate(i.date)}</td><td>${fdate(i.dueDate)}</td><td class="num">${money(t.total, i.currency || c)}</td><td class="num">${st === 'draft' || st === 'void' ? '' : money(t.due, i.currency || c)}</td><td>${statusPill(st)}</td></tr>`; }).join('')}</tbody></table>` : '<p class="muted pad">None yet.</p>'}</div>
    ${tx.length ? `<div class="card flush"><div class="card-head pad"><h2>Bank transactions</h2></div><table class="t"><tbody>${tx.map(t => `<tr><td>${fdate(t.date)}</td><td>${esc(t.description)}</td><td class="num">${money(t.amount, L.byId(d.bankAccounts, t.bankAccountId)?.currency || c)}</td></tr>`).join('')}</tbody></table></div>` : ''}
    ${x.address || x.notes ? `<div class="card"><p>${esc(x.address || '').replace(/\n/g, '<br>')}</p><p class="muted">${esc(x.notes || '').replace(/\n/g, '<br>')}</p></div>` : ''}`;
}
