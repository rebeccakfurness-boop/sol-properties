// Destination South Lombok — construction job costing.
import { app, P, cur, commit, go, rerender } from '../state.js';
import * as L from '../ledger.js';
import { esc, money, fdate, modal, confirmBox, toast, options, accountOptions, contactOptions, statusPill, progress, pct, empty } from '../ui.js';

const D = () => app.data;
const STATUSES = [{ id: 'quote', name: 'Quote / tender' }, { id: 'active', name: 'Active' }, { id: 'on-hold', name: 'On hold' }, { id: 'complete', name: 'Complete' }, { id: 'cancelled', name: 'Cancelled' }];

export const list = {
  title: 'Construction projects',
  render() {
    const d = D(), c = cur(), postings = P();
    const ui = app.ui.proj = app.ui.proj || { tab: 'current' };
    const rows = d.projects.filter(p => ui.tab === 'all' || (ui.tab === 'current' ? ['quote', 'active', 'on-hold'].includes(p.status) : p.status === ui.tab)).map(p => ({ p, s: L.projectSummary(d, postings, p) }));
    const tot = rows.reduce((a, { s }) => ({ contract: a.contract + s.contract, invoiced: a.invoiced + s.invoiced, costs: a.costs + s.costs, outstanding: a.outstanding + s.outstanding }), { contract: 0, invoiced: 0, costs: 0, outstanding: 0 });
    return `
      <div class="page-head"><div><h1>Construction projects</h1><p class="muted">Budgets, costs, progress claims and margin for every build. Tag invoices, bills and bank lines to a project to track it.</p></div>
        <div class="actions"><button class="btn primary" data-act="add">New project</button></div></div>
      <div class="kpis">
        <div class="kpi"><small>Contract value</small><b>${money(tot.contract, c)}</b></div>
        <div class="kpi"><small>Invoiced to date</small><b>${money(tot.invoiced, c)}</b></div>
        <div class="kpi"><small>Costs to date</small><b>${money(tot.costs, c)}</b></div>
        <div class="kpi"><small>Owed by clients</small><b>${money(tot.outstanding, c)}</b></div>
      </div>
      <div class="toolbar"><div class="tabs">${[['current', 'Current'], ['complete', 'Complete'], ['all', 'All']].map(([k, v]) => `<button class="${ui.tab === k ? 'on' : ''}" data-act="tab" data-t="${k}">${v}</button>`).join('')}</div></div>
      ${rows.length ? `<div class="card flush"><table class="t"><thead><tr><th>Project</th><th>Client</th><th>Status</th><th class="num">Contract</th><th class="num">Invoiced</th><th class="num">Costs</th><th class="num">Margin</th><th>Progress</th><th>Budget used</th></tr></thead><tbody>
        ${rows.map(({ p, s }) => `<tr class="click" data-act="open" data-id="${p.id}"><td><b>${esc(p.name)}</b><br><small class="muted">${esc(p.address || '')}</small></td><td>${esc(L.byId(d.contacts, p.clientId)?.name || '')}</td><td>${statusPill(p.status)}</td>
          <td class="num">${money(s.contract, c)}</td><td class="num">${money(s.invoiced, c)}</td><td class="num">${money(s.costs, c)}</td><td class="num ${s.margin < 0 ? 'neg' : ''}">${s.revenue ? pct(s.margin) : '—'}</td>
          <td>${progress(p.progressPct, { warn: 101, over: 101 })}<small class="muted">${pct(p.progressPct || 0)}</small></td><td>${progress(s.budgetUsedPct)}<small class="muted">${pct(s.budgetUsedPct)}</small></td></tr>`).join('')}</tbody></table></div>`
        : empty('No projects here', 'Create a project for each build to track its budget and profitability.', '<button class="btn primary" data-act="add">New project</button>')}`;
  },
  actions: { add: () => projectModal(), open: el => go(`project/${el.dataset.id}`), tab: el => { app.ui.proj.tab = el.dataset.t; rerender(); } },
};

export function projectModal(p) {
  const d = D();
  modal({
    title: p ? 'Edit project' : 'New construction project',
    body: `<div class="form-grid">
      <label class="span2">Project name<input name="name" required value="${esc(p?.name || '')}" placeholder="e.g. Villa Smith — Selong Belanak"></label>
      <label>Client<select name="clientId">${contactOptions(d, p?.clientId, '— choose client —')}</select></label>
      <label>Status<select name="status">${options(STATUSES, p?.status || 'active')}</select></label>
      <label class="span2">Site address<input name="address" value="${esc(p?.address || '')}"></label>
      <label>Contract value (excl. tax)<input type="number" step="0.01" name="contractValue" value="${esc(p?.contractValue ?? '')}"></label>
      <label>Retention %<input type="number" step="0.1" name="retentionPct" value="${esc(p?.retentionPct ?? 5)}"></label>
      <label>Start date<input type="date" name="startDate" value="${esc(p?.startDate || '')}"></label>
      <label>Target completion<input type="date" name="endDate" value="${esc(p?.endDate || '')}"></label>
      <label>Progress % complete<input type="number" step="1" min="0" max="100" name="progressPct" value="${esc(p?.progressPct ?? 0)}"></label><span></span>
      <label class="span2">Notes<textarea name="notes" rows="2">${esc(p?.notes || '')}</textarea></label></div>`,
    danger: p ? 'Delete' : null,
    onDanger: async () => {
      const used = P().some(x => x.projectId === p.id) || d.invoices.some(i => i.projectId === p.id);
      if (used) { toast('This project has transactions — set its status to Complete or Cancelled instead', 'warn'); return false; }
      if (!await confirmBox(`Delete ${p.name}?`, { danger: true, ok: 'Delete' })) return false;
      commit(dd => { dd.projects = dd.projects.filter(x => x.id !== p.id); }, 'Deleted'); go('projects');
    },
    onSubmit: v => {
      let id = p?.id;
      commit(dd => {
        const o = { name: v.name, clientId: v.clientId, status: v.status, address: v.address, contractValue: Number(v.contractValue) || 0, retentionPct: Number(v.retentionPct) || 0, startDate: v.startDate, endDate: v.endDate, progressPct: Math.min(100, Math.max(0, Number(v.progressPct) || 0)), notes: v.notes };
        if (p) Object.assign(L.byId(dd.projects, p.id), o);
        else { id = L.uid(); dd.projects.push({ id, ...o, budget: [], milestones: [] }); }
      }, 'Project saved');
      if (!p) go(`project/${id}`);
    },
  });
}

export const detail = {
  title: 'Project',
  render([id]) {
    const d = D(), c = cur(), p = L.byId(d.projects, id);
    if (!p) return empty('Project not found', '');
    const s = L.projectSummary(d, P(), p);
    const costLines = P().filter(x => x.projectId === p.id && ['direct_cost', 'expense'].includes(L.byId(d.accounts, x.accountId)?.type)).sort((a, b) => b.date.localeCompare(a.date));
    const invoices = d.invoices.filter(i => i.type === 'sale' && (i.projectId === p.id || i.lines.some(l => l.projectId === p.id)));
    return `
      <div class="page-head"><div><p class="eyebrow"><a href="#/${app.dash}/projects">Projects</a></p><h1>${esc(p.name)} ${statusPill(p.status)}</h1>
        <p class="muted">${esc([L.byId(d.contacts, p.clientId)?.name, p.address, p.startDate && `${fdate(p.startDate)} – ${fdate(p.endDate)}`].filter(Boolean).join(' · '))}</p></div>
        <div class="actions"><button class="btn" data-act="edit" data-id="${p.id}">Edit</button><button class="btn" data-act="claim" data-id="${p.id}">Progress claim</button><a class="btn" href="#/${app.dash}/reports/pl" data-act="pl" data-id="${p.id}">Project P&L</a></div></div>
      <div class="kpis">
        <div class="kpi"><small>Contract value</small><b>${money(s.contract, c)}</b><span>${money(s.remainingToBill, c)} left to bill</span></div>
        <div class="kpi"><small>Work invoiced (excl. tax)</small><b>${money(s.invoiced, c)}</b><span>${money(s.received, c)} received · ${money(s.outstanding, c)} owing</span></div>
        <div class="kpi"><small>Costs to date</small><b>${money(s.costs, c)}</b><span>${pct(s.budgetUsedPct)} of ${money(s.budgetTotal, c)} budget</span></div>
        <div class="kpi"><small>Profit to date</small><b class="${s.profit < 0 ? 'neg' : ''}">${money(s.profit, c)}</b><span>${s.revenue ? pct(s.margin) + ' margin' : 'No revenue yet'}</span></div>
      </div>
      <div class="grid2">
        <section class="card">
          <div class="card-head"><h2>Progress & billing</h2></div>
          <div class="bar-row"><span>Work complete</span>${progress(p.progressPct, { warn: 101, over: 101 })}<b>${pct(p.progressPct || 0)}</b></div>
          <div class="bar-row"><span>Contract billed</span>${progress(s.contract ? s.invoiced / s.contract * 100 : 0, { warn: 101, over: 101 })}<b>${pct(s.contract ? s.invoiced / s.contract * 100 : 0)}</b></div>
          <table class="t compact">
            <tr><td>Value of work done (contract × % complete)</td><td class="num">${money(s.earned, c)}</td></tr>
            <tr><td>Work invoiced to date (excl. tax)</td><td class="num">${money(s.invoiced, c)}</td></tr>
            <tr class="total"><td>${s.wip >= 0 ? 'Under-billed (work done, not yet invoiced)' : 'Over-billed (invoiced ahead of work)'}</td><td class="num">${money(Math.abs(s.wip), c)}</td></tr>
            <tr><td>Retention held by client</td><td class="num">${money(s.retention, c)}</td></tr>
          </table>
        </section>
        <section class="card">
          <div class="card-head"><h2>Payment milestones</h2><button class="btn small" data-act="milestone" data-id="${p.id}">Add</button></div>
          ${(p.milestones || []).length ? `<table class="t compact"><tbody>${p.milestones.map(m => `<tr><td>${esc(m.name)}</td><td class="nowrap">${fdate(m.date)}</td><td class="num">${money(m.amount, c)}</td><td>${m.invoiced ? statusPill('paid').replace('Paid', 'Invoiced') : `<button class="btn small" data-act="bill-ms" data-id="${p.id}" data-m="${m.id}">Invoice</button>`}</td><td><button class="icon-btn" data-act="milestone" data-id="${p.id}" data-m="${m.id}">✎</button></td></tr>`).join('')}</tbody></table>
            <p class="muted small">Un-invoiced milestones are included in the cash flow forecast.</p>` : '<p class="muted small">Add the client payment schedule (deposit, slab, roof, handover…) to forecast cash and raise claims quickly.</p>'}
        </section>
      </div>
      <section class="card flush">
        <div class="card-head pad"><div><h2>Budget vs actual</h2><p class="muted small">Costs coded to this project from bills, bank lines and journals.</p></div><button class="btn small" data-act="budget" data-id="${p.id}">Edit budget</button></div>
        ${s.budget.length ? `<table class="t"><thead><tr><th>Cost category</th><th class="num">Budget</th><th class="num">Actual</th><th class="num">Remaining</th><th style="width:22%">Used</th></tr></thead><tbody>
          ${s.budget.map(b => `<tr><td>${esc(L.byId(d.accounts, b.accountId)?.name || b.category || '')}</td><td class="num">${money(b.amount, c)}</td><td class="num">${money(b.actual, c)}</td><td class="num ${b.remaining < 0 ? 'neg' : ''}">${money(b.remaining, c)}</td><td>${progress(b.amount ? b.actual / b.amount * 100 : 0)}</td></tr>`).join('')}
          <tr class="total"><td>Total</td><td class="num">${money(s.budgetTotal, c)}</td><td class="num">${money(s.costs, c)}</td><td class="num ${s.budgetTotal - s.costs < 0 ? 'neg' : ''}">${money(s.budgetTotal - s.costs, c)}</td><td>${progress(s.budgetUsedPct)}</td></tr></tbody></table>`
          : '<p class="muted pad">No budget yet. Add an estimated cost for materials, subcontractors, labour, etc.</p>'}
      </section>
      <div class="grid2">
        <section class="card flush"><div class="card-head pad"><h2>Client invoices</h2></div>
          ${invoices.length ? `<table class="t compact"><tbody>${invoices.map(i => { const t = L.docTotals(d, i); return `<tr class="click" onclick="location.hash='#/${app.dash}/invoice/${i.id}'"><td>${esc(i.number)}</td><td>${fdate(i.date)}</td><td class="num">${money(t.total, c)}</td><td>${statusPill(L.docStatus(d, i))}</td></tr>`; }).join('')}</tbody></table>` : '<p class="muted pad">None yet.</p>'}</section>
        <section class="card flush"><div class="card-head pad"><h2>Recent costs</h2></div>
          ${costLines.length ? `<div class="scroll tall"><table class="t compact"><tbody>${costLines.slice(0, 60).map(x => `<tr><td class="nowrap">${fdate(x.date)}</td><td>${esc(x.desc)}<br><small class="muted">${esc(L.byId(d.accounts, x.accountId)?.name || '')}</small></td><td class="num">${money(x.amount, c)}</td></tr>`).join('')}</tbody></table></div>` : '<p class="muted pad">No costs coded to this project yet. Choose this project when entering bills or reconciling.</p>'}</section>
      </div>
      ${p.notes ? `<div class="card"><p>${esc(p.notes).replace(/\n/g, '<br>')}</p></div>` : ''}`;
  },
  actions: {
    edit: el => projectModal(L.byId(D().projects, el.dataset.id)),
    pl: el => { app.ui.plProject = el.dataset.id; },
    budget: el => budgetModal(L.byId(D().projects, el.dataset.id)),
    milestone: el => milestoneModal(L.byId(D().projects, el.dataset.id), el.dataset.m),
    claim: el => claimModal(L.byId(D().projects, el.dataset.id)),
    'bill-ms': el => {
      const p = L.byId(D().projects, el.dataset.id), m = p.milestones.find(x => x.id === el.dataset.m);
      startInvoice(p, [{ description: `${p.name} — ${m.name}`, amount: m.amount }], m.id);
    },
  },
};

function budgetModal(p) {
  const d = D();
  const rows = [...(p.budget || [])];
  const costAccts = d.accounts.filter(a => (a.type === 'direct_cost' || a.type === 'expense') && !a.archived);
  if (!rows.length) for (const a of costAccts.filter(a => a.type === 'direct_cost')) rows.push({ id: L.uid(), accountId: a.id, amount: '' });
  for (let i = 0; i < 3; i++) rows.push({ id: L.uid(), accountId: '', amount: '' });
  modal({
    title: `Budget · ${p.name}`, wide: true,
    body: `<table class="t lines"><thead><tr><th>Cost category (account)</th><th>Budget amount</th></tr></thead><tbody>
      ${rows.map((r, i) => `<tr><td><select name="a${i}">${accountOptions(d, r.accountId, { types: ['direct_cost', 'expense'], blank: '—' })}</select></td><td><input type="number" step="0.01" name="v${i}" value="${esc(r.amount)}"></td></tr>`).join('')}
    </tbody></table><p class="muted small">Leave a row blank to remove it.</p>`,
    onSubmit: v => commit(dd => {
      const out = [];
      rows.forEach((r, i) => { if (v[`a${i}`] && Number(v[`v${i}`])) out.push({ id: r.id, accountId: v[`a${i}`], amount: Number(v[`v${i}`]) }); });
      L.byId(dd.projects, p.id).budget = out;
    }, 'Budget saved'),
  });
}

function milestoneModal(p, mid) {
  const m = (p.milestones || []).find(x => x.id === mid);
  modal({
    title: m ? 'Edit milestone' : 'Add payment milestone',
    body: `<div class="form-grid"><label class="span2">Milestone<input name="name" required value="${esc(m?.name || '')}" placeholder="e.g. Deposit 30%, Slab complete, Handover"></label>
      <label>Expected date<input type="date" name="date" required value="${esc(m?.date || L.todayISO())}"></label>
      <label>Amount (incl. tax)<input type="number" step="0.01" name="amount" required value="${esc(m?.amount ?? '')}"></label>
      <label class="check span2"><input type="checkbox" name="invoiced" ${m?.invoiced ? 'checked' : ''}> Already invoiced</label></div>`,
    danger: m ? 'Delete' : null,
    onDanger: () => commit(dd => { const x = L.byId(dd.projects, p.id); x.milestones = x.milestones.filter(y => y.id !== mid); }, 'Deleted'),
    onSubmit: v => commit(dd => {
      const x = L.byId(dd.projects, p.id); x.milestones = x.milestones || [];
      const o = { name: v.name, date: v.date, amount: Number(v.amount) || 0, invoiced: !!v.invoiced };
      if (m) Object.assign(x.milestones.find(y => y.id === mid), o); else x.milestones.push({ id: L.uid(), ...o });
      x.milestones.sort((a, b) => a.date.localeCompare(b.date));
    }, 'Saved'),
  });
}

function claimModal(p) {
  const s = L.projectSummary(D(), P(), p);
  modal({
    title: 'Progress claim',
    body: `<p class="muted">Bill the client for work completed. The claim = contract × % complete − already claimed (excl. tax), less retention.</p>
      <div class="form-grid"><label>Now complete (%)<input type="number" name="pct" min="0" max="100" value="${esc(p.progressPct || 0)}"></label>
      <label>Retention %<input type="number" step="0.1" name="ret" value="${esc(p.retentionPct || 0)}"></label></div>
      <p class="small muted">Contract ${money(s.contract, cur())} · work already invoiced ${money(s.invoiced, cur())} (excl. tax).</p>`,
    submit: 'Create invoice',
    onSubmit: v => {
      const pctNow = Math.min(100, Number(v.pct) || 0);
      const d = D();
      const claimed = s.invoiced;
      const gross = L.r2(s.contract * pctNow / 100 - claimed);
      if (gross <= 0) { toast('Nothing new to claim at this percentage', 'warn'); return false; }
      const ret = L.r2(gross * (Number(v.ret) || 0) / 100);
      commit(dd => { L.byId(dd.projects, p.id).progressPct = pctNow; });
      const lines = [{ description: `Progress claim — ${p.name} (${pctNow}% complete)`, amount: gross }];
      if (ret) lines.push({ description: `Less retention ${v.ret}%`, amount: -ret, retention: true });
      startInvoice(p, lines);
    },
  });
}

function startInvoice(p, lines, milestoneId) {
  const d = D();
  const rev = d.accounts.find(a => a.code === '200') || d.accounts.find(a => a.type === 'revenue');
  const retAcct = d.accounts.find(a => a.code === '615');
  const today = L.todayISO();
  app.ui.docKey = 'new-sale';
  app.ui.doc = {
    id: null, type: 'sale', number: `${d.settings.invoicePrefix}${d.settings.nextInvoiceNo}`, contactId: p.clientId || '', date: today,
    dueDate: L.addDays(today, Number(d.settings.paymentTermsDays) || 14), reference: p.name, currency: d.settings.baseCurrency, fxRate: '',
    taxMode: 'exclusive', status: 'draft', notes: d.settings.invoiceNotes || '', projectId: p.id,
    lines: lines.map(l => ({ id: L.uid(), description: l.description, qty: 1, unitPrice: l.amount, accountId: l.retention && retAcct ? retAcct.id : rev?.id, taxRateId: l.retention ? 'none' : (rev?.taxRateId || 'none') })), payments: [],
  };
  app.ui.docEdit = true;
  if (milestoneId) commit(dd => { const m = L.byId(dd.projects, p.id).milestones.find(x => x.id === milestoneId); if (m) m.invoiced = true; });
  location.hash = `#/${app.dash}/invoice/new-sale`;
}
