// Berryman Family — budgets, savings goals and net worth.
import { app, P, cur, commit, rerender } from '../state.js';
import * as L from '../ledger.js';
import { CURRENCIES } from '../presets.js';
import { esc, money, fdate, fmonth, modal, confirmBox, options, accountOptions, progress, pct, empty, barChart } from '../ui.js';

const D = () => app.data;

export const budgets = {
  title: 'Budgets',
  render() {
    const d = D(), c = cur(), today = L.todayISO();
    const ui = app.ui.bud = app.ui.bud || { month: L.monthStart(today) };
    const m = ui.month;
    const rows = L.budgetVsActual(d, P(), m, L.monthEnd(m));
    const income = rows.filter(r => r.income), spend = rows.filter(r => !r.income);
    const tb = spend.reduce((s, r) => s + r.budget, 0), ta = spend.reduce((s, r) => s + r.actual, 0);
    // Spending not covered by a budget line
    const pl = L.profitAndLoss(d, P(), m, L.monthEnd(m));
    const budgeted = new Set(rows.map(r => r.accountId));
    const unbudgeted = pl.sections.expense.filter(x => !budgeted.has(x.account.id));
    const trend = []; for (let i = -5; i <= 0; i++) { const s = L.addMonths(m, i); const r = L.budgetVsActual(d, P(), s, L.monthEnd(s)).filter(x => !x.income); trend.push({ label: fmonth(s), in: r.reduce((a, x) => a + x.budget, 0), out: L.profitAndLoss(d, P(), s, L.monthEnd(s)).expenses }); }
    return `
      <div class="page-head"><div><h1>Budgets</h1><p class="muted">Monthly spending plan vs what actually went out of the bank.</p></div>
        <div class="actions"><button class="btn primary" data-act="edit">Edit budgets</button></div></div>
      <div class="toolbar"><button class="btn small ghost" data-act="month" data-d="-1">‹</button><b>${fmonth(m)}</b><button class="btn small ghost" data-act="month" data-d="1">›</button></div>
      <div class="kpis">
        <div class="kpi"><small>Budgeted spending</small><b>${money(tb, c)}</b></div>
        <div class="kpi"><small>Actual (budgeted categories)</small><b class="${ta > tb ? 'neg' : ''}">${money(ta, c)}</b></div>
        <div class="kpi"><small>${tb - ta >= 0 ? 'Left to spend' : 'Over budget'}</small><b class="${tb - ta < 0 ? 'neg' : 'pos'}">${money(Math.abs(tb - ta), c)}</b></div>
        <div class="kpi"><small>Saved this month</small><b class="${pl.netProfit < 0 ? 'neg' : ''}">${money(pl.netProfit, c)}</b><span>income − all spending</span></div>
      </div>
      <div class="grid2">
        <section class="card"><h2>Spending</h2>
          ${spend.length ? spend.map(r => `<div class="bar-row"><span>${esc(r.account?.name || '')}</span>${progress(r.pct)}<b class="${r.actual > r.budget ? 'neg' : ''}">${money(r.actual, c)} <small class="muted">/ ${money(r.budget, c)}</small></b></div>`).join('') : '<p class="muted">No budgets yet.</p>'}
          ${unbudgeted.length ? `<h4>Not budgeted</h4>${unbudgeted.map(x => `<div class="bar-row"><span>${esc(x.account.name)}</span><span></span><b>${money(x.amount, c)}</b></div>`).join('')}` : ''}
        </section>
        <section class="card"><h2>Budget vs actual · last 6 months</h2>${barChart(trend, { cur: c, labels: ['Budget', 'Actual spending'] })}
          ${income.length ? `<h4>Income</h4>${income.map(r => `<div class="bar-row"><span>${esc(r.account?.name || '')}</span>${progress(r.pct, { warn: 1000, over: 1000 })}<b>${money(r.actual, c)} <small class="muted">/ ${money(r.budget, c)}</small></b></div>`).join('')}` : ''}
        </section>
      </div>`;
  },
  actions: {
    month: el => { app.ui.bud.month = L.addMonths(app.ui.bud.month, Number(el.dataset.d)); rerender(); },
    edit: () => {
      const d = D();
      const accts = d.accounts.filter(a => ['expense', 'direct_cost', 'revenue', 'other_income'].includes(a.type) && !a.archived);
      const val = id => d.budgets.find(b => b.accountId === id)?.monthly ?? '';
      modal({
        title: 'Monthly budgets', wide: true,
        body: `<p class="muted small">Enter a monthly amount for each category you want to track. Leave blank to skip.</p>
          <div class="form-grid">${accts.map(a => `<label>${esc(a.name)}<input type="number" step="0.01" name="b_${a.id}" value="${esc(val(a.id))}"></label>`).join('')}</div>`,
        onSubmit: v => commit(dd => { dd.budgets = accts.filter(a => Number(v[`b_${a.id}`])).map(a => ({ accountId: a.id, monthly: Number(v[`b_${a.id}`]) })); }, 'Budgets saved'),
      });
    },
  },
};

export const goals = {
  title: 'Savings goals',
  render() {
    const d = D(), c = cur();
    return `
      <div class="page-head"><div><h1>Savings goals</h1><p class="muted">Holidays, school fees, a new car, an emergency fund…</p></div><div class="actions"><button class="btn primary" data-act="add">New goal</button></div></div>
      ${d.goals.length ? `<div class="bank-cards">${d.goals.map(g => {
        const p = g.target ? g.saved / g.target * 100 : 0;
        const months = g.targetDate ? Math.max(1, Math.round(L.daysBetween(L.todayISO(), g.targetDate) / 30.44)) : 0;
        const perMonth = months ? Math.max(0, (g.target - g.saved) / months) : 0;
        return `<div class="card click" data-act="edit" data-id="${g.id}"><h2>${esc(g.name)}</h2>${progress(p, { warn: 1000, over: 1000 })}
          <div class="mini-stats"><div><small>Saved</small><b>${money(g.saved, g.currency || c)}</b></div><div><small>Target</small><b>${money(g.target, g.currency || c)}</b></div></div>
          <p class="muted small">${pct(p)} there${g.targetDate ? ` · by ${fdate(g.targetDate)} · save ${money(perMonth, g.currency || c)}/month` : ''}</p></div>`;
      }).join('')}</div>` : empty('No goals yet', 'Set a target and track progress towards it.', '<button class="btn primary" data-act="add">New goal</button>')}`;
  },
  actions: {
    add: () => goalModal(), edit: el => goalModal(L.byId(D().goals, el.dataset.id)),
  },
};

function goalModal(g) {
  const d = D();
  modal({
    title: g ? 'Edit goal' : 'New savings goal',
    body: `<div class="form-grid"><label class="span2">Goal<input name="name" required value="${esc(g?.name || '')}"></label>
      <label>Target amount<input type="number" step="0.01" name="target" required value="${esc(g?.target ?? '')}"></label>
      <label>Saved so far<input type="number" step="0.01" name="saved" value="${esc(g?.saved ?? 0)}"></label>
      <label>Currency<select name="currency">${options(CURRENCIES.map(x => ({ id: x, name: x })), g?.currency || d.settings.baseCurrency)}</select></label>
      <label>Target date<input type="date" name="targetDate" value="${esc(g?.targetDate || '')}"></label></div>`,
    danger: g ? 'Delete' : null,
    onDanger: () => commit(dd => { dd.goals = dd.goals.filter(x => x.id !== g.id); }, 'Deleted'),
    onSubmit: v => commit(dd => { const o = { name: v.name, target: Number(v.target) || 0, saved: Number(v.saved) || 0, currency: v.currency, targetDate: v.targetDate }; if (g) Object.assign(L.byId(dd.goals, g.id), o); else dd.goals.push({ id: L.uid(), ...o }); }, 'Saved'),
  });
}

export const networth = {
  title: 'Net worth',
  render() {
    const d = D(), c = cur(), postings = P();
    const nw = L.netWorth(d, postings);
    const banks = L.bankSummary(d, postings).filter(b => !b.account.archived);
    const list = kind => d.assets.filter(a => a.kind === kind);
    return `
      <div class="page-head"><div><h1>Net worth</h1><p class="muted">Bank balances (live from your accounts) plus property, investments and debts you value yourself.</p></div>
        <div class="actions"><button class="btn" data-act="add" data-k="liability">Add debt</button><button class="btn primary" data-act="add" data-k="asset">Add asset</button></div></div>
      <div class="kpis"><div class="kpi hero"><small>Net worth</small><b>${money(nw.total, c)}</b></div><div class="kpi"><small>Cash in bank</small><b>${money(nw.cash, c)}</b></div><div class="kpi"><small>Other assets</small><b>${money(nw.assets, c)}</b></div><div class="kpi"><small>Debts</small><b class="neg">${money(nw.liabilities, c)}</b></div></div>
      <div class="grid2">
        <section class="card"><h2>What we own</h2><table class="t compact"><tbody>
          ${banks.map(b => `<tr><td>${esc(b.account.name)} <small class="muted">bank</small></td><td class="num">${money(b.cashBase, c)}</td></tr>`).join('')}
          ${list('asset').map(a => `<tr class="click" data-act="edit" data-id="${a.id}"><td>${esc(a.name)}${a.asOf ? ` <small class="muted">valued ${fdate(a.asOf)}</small>` : ''}</td><td class="num">${money(a.value, c)}</td></tr>`).join('')}
          <tr class="total"><td>Total</td><td class="num">${money(nw.cash + nw.assets, c)}</td></tr></tbody></table></section>
        <section class="card"><h2>What we owe</h2>${list('liability').length ? `<table class="t compact"><tbody>
          ${list('liability').map(a => `<tr class="click" data-act="edit" data-id="${a.id}"><td>${esc(a.name)}</td><td class="num">${money(a.value, c)}</td></tr>`).join('')}
          <tr class="total"><td>Total</td><td class="num">${money(nw.liabilities, c)}</td></tr></tbody></table>` : '<p class="muted">No debts recorded.</p>'}</section>
      </div>
      <p class="muted small">Values are in ${esc(c)}. Update property and investment values from time to time (e.g. each quarter).</p>`;
  },
  actions: {
    add: el => assetModal(null, el.dataset.k), edit: el => assetModal(L.byId(D().assets, el.dataset.id)),
  },
};

function assetModal(a, kind) {
  modal({
    title: a ? 'Edit' : kind === 'liability' ? 'Add debt' : 'Add asset',
    body: `<div class="form-grid"><label class="span2">Name<input name="name" required value="${esc(a?.name || '')}" placeholder="${(a?.kind || kind) === 'liability' ? 'e.g. Mortgage — ASB' : 'e.g. Family home, KiwiSaver, Shares, Car'}"></label>
      <label>Value (${esc(cur())})<input type="number" step="0.01" name="value" required value="${esc(a?.value ?? '')}"></label>
      <label>Valued on<input type="date" name="asOf" value="${esc(a?.asOf || L.todayISO())}"></label>
      <label class="span2">Notes<input name="notes" value="${esc(a?.notes || '')}"></label></div>`,
    danger: a ? 'Delete' : null,
    onDanger: () => commit(dd => { dd.assets = dd.assets.filter(x => x.id !== a.id); }, 'Deleted'),
    onSubmit: v => commit(dd => { const o = { name: v.name, value: Number(v.value) || 0, asOf: v.asOf, notes: v.notes }; if (a) Object.assign(L.byId(dd.assets, a.id), o); else dd.assets.push({ id: L.uid(), kind, ...o }); }, 'Saved'),
  });
}
