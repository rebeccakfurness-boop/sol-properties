import { app, P, cur } from '../state.js';
import { dashboardCard as cashflowCard } from './cashflow.js';
import { dashboardCard as trackerCard } from './tracker.js';
import * as L from '../ledger.js';
import { esc, money, fdate, fmonth, barChart, lineChart, progress, pct, statusPill } from '../ui.js';
import { DASHBOARDS } from '../presets.js';

export default {
  title: 'Dashboard',
  render() {
    const d = app.data, c = cur(), postings = P(), today = L.todayISO();
    const banks = L.bankSummary(d, postings);
    const cash = L.cashOnHand(d, postings);
    const sales = L.openDocsSummary(d, 'sale'), bills = L.openDocsSummary(d, 'purchase');
    const fy = L.fyStart(today, d.settings.fyStartMonth);
    const plFY = L.profitAndLoss(d, postings, fy, today);
    const plMonth = L.profitAndLoss(d, postings, L.monthStart(today), today);
    const months = L.monthlyCash(d, postings, 6).map(m => ({ ...m, label: fmonth(m.month) }));
    const fc = L.forecast(d, postings, { periods: 13, unit: 'week' });
    const obligations = L.upcomingObligations(d, today, 45);
    const toRec = banks.reduce((s, b) => s + b.unreconciled, 0);
    const dash = DASHBOARDS[app.dash];
    const taxQ = L.taxReport(d, postings, L.monthStart(today), today);

    return `
      <div class="page-head">
        <div><p class="eyebrow">${esc(dash.subtitle)}</p><h1>${esc(d.settings.name)}</h1></div>
        <div class="actions">
          <a class="btn" href="#/${app.dash}/import">Upload bank statement</a>
          <a class="btn" href="#/${app.dash}/invoice/new-purchase">New bill</a>
          ${app.dash === 'family' ? `<a class="btn primary" href="#/${app.dash}/budgets">Budgets</a>` : `<a class="btn primary" href="#/${app.dash}/invoice/new-sale">New invoice</a>`}
        </div>
      </div>

      ${!d.bankAccounts.length ? `
        <div class="card setup">
          <h2>Welcome — let's set up ${esc(d.settings.name)}</h2>
          <ol>
            <li><a href="#/${app.dash}/settings">Check your settings</a>: base currency (${esc(c)}), financial year and tax details.</li>
            <li><a href="#/${app.dash}/bank" data-act="noop">Add your bank accounts</a> with their opening balances.</li>
            <li><a href="#/${app.dash}/import">Upload a bank statement</a> (CSV, OFX or QIF from internet banking), then reconcile it.</li>
            <li>Create invoices and bills, and add recurring costs to the <a href="#/${app.dash}/forecast">cash flow forecast</a>.</li>
          </ol>
        </div>` : ''}

      <div class="kpis">
        <div class="kpi hero"><small>Cash on hand</small><b>${money(cash, c)}</b><span>${banks.length} account${banks.length === 1 ? '' : 's'}${toRec ? ` · <a href="#/${app.dash}/reconcile">${toRec} to reconcile</a>` : ''}</span></div>
        <div class="kpi"><small>Owed to you</small><b>${money(sales.total, c)}</b><span>${sales.count} open${sales.overdue ? ` · <em class="neg">${money(sales.overdue, c)} overdue</em>` : ''}</span></div>
        <div class="kpi"><small>Bills to pay</small><b>${money(bills.total, c)}</b><span>${bills.count} open${bills.overdue ? ` · <em class="neg">${money(bills.overdue, c)} overdue</em>` : ''}</span></div>
        <div class="kpi"><small>${app.dash === 'family' ? 'Saved this year' : 'Net profit this year'}</small><b class="${plFY.netProfit < 0 ? 'neg' : ''}">${money(plFY.netProfit, c)}</b><span>This month ${money(plMonth.netProfit, c)}</span></div>
      </div>

      <div class="grid2">
        <section class="card">
          <div class="card-head"><h2>Bank accounts</h2><a href="#/${app.dash}/bank" class="link">Manage</a></div>
          ${banks.length ? banks.map(b => `
            <div class="bank-row">
              <div><b>${esc(b.account.name)}</b><small>${esc(b.account.institution || '')} ${esc(b.account.number || '')}</small></div>
              <div class="num"><small>Statement</small>${money(b.statement, b.account.currency)}</div>
              <div class="num"><small>In books</small>${money(b.books, b.account.currency)}</div>
              <div>${b.unreconciled ? `<a class="btn small primary" href="#/${app.dash}/reconcile/${b.account.id}">Reconcile ${b.unreconciled}</a>` : '<span class="pill reconciled">Up to date</span>'}</div>
            </div>`).join('') : `<p class="muted">No bank accounts yet. <a href="#/${app.dash}/bank">Add one</a>.</p>`}
        </section>

        <section class="card">
          <div class="card-head"><h2>Cash forecast · next 13 weeks</h2><a href="#/${app.dash}/forecast" class="link">Details</a></div>
          ${lineChart([{ label: 'Now', value: fc.opening }, ...fc.rows.map((r, i) => ({ label: `W${i + 1}`, value: r.closing }))], { cur: c, height: 180 })}
          <p class="muted small">Lowest point: <b class="${fc.lowest.closing < 0 ? 'neg' : ''}">${money(fc.lowest.closing, c)}</b> in the week of ${fdate(fc.lowest.start)}. Includes open invoices, bills${app.dash === 'villa' ? ', booking payouts' : app.dash === 'dsl' ? ', project milestones' : ''} and recurring items.</p>
        </section>

        <section class="card">
          <div class="card-head"><h2>Money in and out</h2><a href="#/${app.dash}/reports/cash" class="link">Cash summary</a></div>
          ${barChart(months, { cur: c })}
        </section>

        <section class="card">
          <div class="card-head"><h2>Tax</h2><a href="#/${app.dash}/tax" class="link">Tax centre</a></div>
          <div class="mini-stats">
            <div><small>Tax collected this month</small><b>${money(taxQ.collected, c)}</b></div>
            <div><small>Tax paid on purchases</small><b>${money(taxQ.paid, c)}</b></div>
            ${taxQ.turnover.map(t => `<div><small>${esc(t.name)} (est.)</small><b>${money(t.estimate, c)}</b></div>`).join('')}
          </div>
          <h4>Coming up</h4>
          ${obligations.length ? `<ul class="list">${obligations.slice(0, 5).map(o => `<li><span>${esc(o.obligation.name)} <small class="muted">· ${esc(o.period)}</small></span><span class="${o.overdue ? 'neg' : ''}">${o.overdue ? 'Overdue · ' : ''}${fdate(o.due)}</span></li>`).join('')}</ul>` : '<p class="muted small">Nothing due in the next 45 days.</p>'}
        </section>

        ${moduleCard(d, postings, c, today)}

        <section class="card">
          <div class="card-head"><h2>${app.dash === 'family' ? 'Where the money went' : 'Profit & loss'} · this year</h2><a href="#/${app.dash}/reports/pl" class="link">Full report</a></div>
          <table class="t compact">
            <tr><td>${app.dash === 'family' ? 'Income' : 'Revenue'}</td><td class="num">${money(plFY.revenue + plFY.otherIncome, c)}</td></tr>
            ${plFY.costOfSales ? `<tr><td>Direct costs</td><td class="num">${money(-plFY.costOfSales, c)}</td></tr>` : ''}
            <tr><td>${app.dash === 'family' ? 'Spending' : 'Operating expenses'}</td><td class="num">${money(-plFY.expenses, c)}</td></tr>
            <tr class="total"><td>${app.dash === 'family' ? 'Saved' : 'Net profit'}</td><td class="num">${money(plFY.netProfit, c)}</td></tr>
          </table>
          ${topExpenses(plFY, c)}
        </section>
      </div>`;
  },
  actions: { noop() {} },
};

function topExpenses(pl, c) {
  const all = [...pl.sections.direct_cost, ...pl.sections.expense].sort((a, b) => b.amount - a.amount).slice(0, 5);
  if (!all.length) return '';
  const max = all[0].amount || 1;
  return `<h4>Biggest costs</h4>${all.map(x => `<div class="bar-row"><span>${esc(x.account.name)}</span><div class="hbar"><i style="width:${Math.max(2, x.amount / max * 100)}%"></i></div><b>${money(x.amount, c)}</b></div>`).join('')}`;
}

function moduleCard(d, postings, c, today) {
  if (app.dash === 'dsl') {
    const active = d.projects.filter(p => p.status === 'active' || p.status === 'quote');
    return `<section class="card">
      <div class="card-head"><h2>Construction projects</h2><a href="#/${app.dash}/projects" class="link">All projects</a></div>
      ${active.length ? `<table class="t compact"><thead><tr><th>Project</th><th class="num">Contract</th><th class="num">Invoiced</th><th class="num">Margin</th><th>Budget used</th></tr></thead><tbody>
        ${active.slice(0, 6).map(p => { const s = L.projectSummary(d, postings, p); return `<tr><td><a href="#/${app.dash}/project/${p.id}">${esc(p.name)}</a> ${p.status === 'quote' ? statusPill('quote') : ''}</td><td class="num">${money(s.contract, c)}</td><td class="num">${money(s.invoiced, c)}</td><td class="num ${s.margin < 0 ? 'neg' : ''}">${s.revenue ? pct(s.margin) : '—'}</td><td>${progress(s.budgetUsedPct)}</td></tr>`; }).join('')}
      </tbody></table>` : `<p class="muted">No active projects. <a href="#/${app.dash}/projects">Add a project</a> to track budgets, costs and progress claims.</p>`}
    </section>`;
  }
  if (app.dash === 'villa') {
    const s = L.villaStats(d, L.monthStart(today), L.monthEnd(today));
    const next = L.addMonths(L.monthStart(today), 1);
    const sn = L.villaStats(d, next, L.monthEnd(next));
    const arrivals = d.bookings.filter(b => b.status === 'confirmed' && b.checkIn >= today).sort((a, b) => a.checkIn.localeCompare(b.checkIn)).slice(0, 4);
    return `<section class="card">
      <div class="card-head"><h2>Villa performance · this month</h2><a href="#/${app.dash}/bookings" class="link">Bookings</a></div>
      <div class="mini-stats">
        <div><small>Occupancy</small><b>${pct(s.occupancy)}</b></div>
        <div><small>Avg nightly rate</small><b>${money(s.adr, c)}</b></div>
        <div><small>RevPAR</small><b>${money(s.revpar, c)}</b></div>
        <div><small>Next month booked</small><b>${pct(sn.occupancy)}</b></div>
      </div>
      <h4>Upcoming arrivals</h4>
      ${arrivals.length ? `<ul class="list">${arrivals.map(b => `<li><span>${esc(b.guest || 'Guest')} <small class="muted">· ${esc(b.channel || 'Direct')} · ${L.bookingNights(b)} nights</small></span><span>${fdate(b.checkIn)}</span></li>`).join('')}</ul>` : '<p class="muted small">No upcoming bookings.</p>'}
    </section>`;
  }
  if (d.tracker?.periods?.length || d.cashPlan) return trackerCard() + cashflowCard();
  const bva = L.budgetVsActual(d, postings, L.monthStart(today), L.monthEnd(today)).filter(b => b.budget || b.actual);
  const nw = L.netWorth(d, postings);
  return `<section class="card">
    <div class="card-head"><h2>Budget · this month</h2><a href="#/${app.dash}/budgets" class="link">Budgets</a></div>
    ${bva.length ? bva.slice(0, 7).map(b => `<div class="bar-row"><span>${esc(b.account?.name || '')}</span>${progress(b.pct)}<b class="${!b.income && b.actual > b.budget ? 'neg' : ''}">${money(b.actual, c)} <small class="muted">/ ${money(b.budget, c)}</small></b></div>`).join('') : `<p class="muted small">Set monthly budgets to track spending.</p>`}
    <h4>Net worth</h4><p class="big">${money(nw.total, c)}</p>
  </section>`;
}
