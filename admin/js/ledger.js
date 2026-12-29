// Sol Lombok accounts — accounting engine.
// Pure functions only (no DOM), so it runs in the browser and in Node tests.
//
// Every source document (bank lines, invoices, bills, payments, journals,
// opening balances) is turned into double-entry postings in the base
// currency. Sign convention: debit = positive, credit = negative.

export const ACCOUNT_TYPES = {
  revenue:        { label: 'Revenue',              group: 'income',    pl: true },
  other_income:   { label: 'Other income',         group: 'income',    pl: true },
  direct_cost:    { label: 'Direct costs',         group: 'expense',   pl: true },
  expense:        { label: 'Expense',              group: 'expense',   pl: true },
  bank:           { label: 'Bank',                 group: 'asset' },
  current_asset:  { label: 'Current asset',        group: 'asset' },
  fixed_asset:    { label: 'Fixed asset',          group: 'asset' },
  current_liability: { label: 'Current liability', group: 'liability' },
  liability:      { label: 'Non-current liability', group: 'liability' },
  equity:         { label: 'Equity',               group: 'equity' },
};

export const r2 = n => Math.round((Number(n) || 0) * 100) / 100;
export const uid = () => Math.random().toString(36).slice(2, 10) + Date.now().toString(36).slice(-4);

// ---------- dates (ISO yyyy-mm-dd strings, compared as strings) ----------
const pad = n => String(n).padStart(2, '0');
export const iso = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
export const todayISO = () => iso(new Date());
export const parseISO = s => { const [y, m, d] = s.split('-').map(Number); return new Date(y, m - 1, d); };
export const addDays = (s, n) => { const d = parseISO(s); d.setDate(d.getDate() + n); return iso(d); };
export function addMonths(s, n) {
  const d = parseISO(s); const day = d.getDate();
  d.setDate(1); d.setMonth(d.getMonth() + n);
  const last = new Date(d.getFullYear(), d.getMonth() + 1, 0).getDate();
  d.setDate(Math.min(day, last));
  return iso(d);
}
export const monthKey = s => s.slice(0, 7);
export const monthStart = s => s.slice(0, 8) + '01';
export const monthEnd = s => { const d = parseISO(monthStart(s)); return iso(new Date(d.getFullYear(), d.getMonth() + 1, 0)); };
export const daysBetween = (a, b) => Math.round((parseISO(b) - parseISO(a)) / 86400000);
export function fyStart(s, fyStartMonth = 1) {
  const d = parseISO(s); let y = d.getFullYear();
  if (d.getMonth() + 1 < fyStartMonth) y -= 1;
  return `${y}-${pad(fyStartMonth)}-01`;
}

// ---------- lookups ----------
export const byId = (list, id) => (list || []).find(x => x.id === id);
export const sysAccount = (data, system) => (data.accounts || []).find(a => a.system === system);
export const taxRate = (data, id) => { const t = byId(data.taxRates, id); return t ? Number(t.rate) || 0 : 0; };
export const fx = (data, currency, rate) => {
  if (!currency || currency === data.settings.baseCurrency) return 1;
  return Number(rate) || Number((data.settings.fxRates || {})[currency]) || 1;
};

// ---------- documents ----------
export function lineAmounts(line, taxMode, rate) {
  const gross = r2((Number(line.qty) || 0) * (Number(line.unitPrice) || 0));
  if (taxMode === 'inclusive') {
    const net = r2(gross / (1 + rate / 100));
    return { net, tax: r2(gross - net), total: gross };
  }
  const tax = r2(gross * rate / 100);
  return { net: gross, tax, total: r2(gross + tax) };
}

export function docTotals(data, doc) {
  let net = 0, tax = 0;
  for (const l of doc.lines || []) {
    const a = lineAmounts(l, doc.taxMode, doc.taxMode === 'none' ? 0 : taxRate(data, l.taxRateId));
    net += a.net; tax += a.tax;
  }
  net = r2(net); tax = r2(tax);
  const total = r2(net + tax);
  const paid = r2((doc.payments || []).reduce((s, p) => s + (Number(p.amount) || 0), 0));
  const due = r2(total - paid);
  return { net, tax, total, paid, due };
}

export function docStatus(data, doc, today = todayISO()) {
  if (doc.status === 'void') return 'void';
  if (doc.status === 'draft') return 'draft';
  const t = docTotals(data, doc);
  if (t.total !== 0 && t.due <= 0.004) return 'paid';
  if (doc.dueDate && doc.dueDate < today) return 'overdue';
  return 'awaiting';
}

export const isOpenDoc = (data, d) => d.status === 'approved' && docTotals(data, d).due > 0.004;

// Split a tax-inclusive amount into net + tax.
export function splitInclusive(amount, rate) {
  if (!rate) return { net: r2(amount), tax: 0 };
  const net = r2(amount / (1 + rate / 100));
  return { net, tax: r2(amount - net) };
}

// ---------- postings ----------
export function buildPostings(data) {
  const P = [];
  const tax = sysAccount(data, 'tax');
  const ar = sysAccount(data, 'ar');
  const ap = sysAccount(data, 'ap');
  const opening = sysAccount(data, 'opening');
  const push = (p) => { if (p.accountId && Math.abs(p.amount) >= 0.005) P.push({ ...p, amount: r2(p.amount) }); };
  const banks = Object.fromEntries((data.bankAccounts || []).map(b => [b.id, b]));

  // Opening balances
  for (const b of data.bankAccounts || []) {
    const amt = (Number(b.openingBalance) || 0) * fx(data, b.currency, b.openingFx);
    if (!amt) continue;
    const ref = { src: 'opening', srcId: b.id, date: b.openingDate || '1900-01-01', desc: `Opening balance — ${b.name}`, entityId: b.entityId || undefined };
    push({ ...ref, accountId: b.ledgerAccountId, amount: amt });
    push({ ...ref, accountId: opening?.id, amount: -amt });
  }

  // Bank lines that have been categorised (spend / receive money)
  for (const t of data.bankTx || []) {
    if (t.status !== 'reconciled' || !t.recon) continue;
    const b = banks[t.bankAccountId]; if (!b) continue;
    if (t.recon.kind !== 'categorise' && t.recon.kind !== 'transfer') continue; // payments post via the document
    const amt = (Number(t.amount) || 0) * fx(data, b.currency, t.fxRate);
    const ref = { src: 'bank', srcId: t.id, date: t.date, desc: t.description, contactId: t.recon.contactId, projectId: t.recon.projectId, bookingId: t.recon.bookingId, entityId: t.recon.entityId || b.entityId || undefined };
    if (t.recon.kind === 'transfer') {
      push({ ...ref, accountId: b.ledgerAccountId, amount: amt });
      push({ ...ref, accountId: sysAccount(data, 'transfer')?.id, amount: -amt });
      continue;
    }
    // Who the income / expense belongs to: the line's own choice, else the account's owner
    // (e.g. rent and mortgage interest → the trust), else the bank account's owner.
    // If that differs from the bank account's owner, the money moved between them is
    // recorded on the family / trust current account so each set of books balances.
    const cat = byId(data.accounts, t.recon.accountId);
    const bankEnt = b.entityId || undefined;
    const catEnt = t.recon.entityId || cat?.entityId || bankEnt;
    const cur = catEnt !== bankEnt && byId(data.accounts, 'a815');
    push({ ...ref, accountId: b.ledgerAccountId, amount: amt, entityId: cur ? bankEnt : catEnt });
    if (cur) {
      push({ ...ref, accountId: cur.id, amount: -amt, entityId: bankEnt, interEntity: true });
      push({ ...ref, accountId: cur.id, amount: amt, entityId: catEnt, interEntity: true });
    }
    const cref = { ...ref, entityId: catEnt };
    const rate = taxRate(data, t.recon.taxRateId);
    const { net, tax: tx } = splitInclusive(amt, rate);
    push({ ...cref, accountId: t.recon.accountId, amount: -net });
    if (tx) push({ ...cref, accountId: tax?.id, amount: -tx, taxRateId: t.recon.taxRateId, taxNet: -net, taxSide: amt > 0 ? 'sales' : 'purchases' });
  }

  // Invoices (sales) and bills (purchases)
  for (const d of data.invoices || []) {
    if (d.status !== 'approved') continue;
    const sale = d.type === 'sale';
    const sign = sale ? 1 : -1;           // sale: Dr AR, Cr revenue
    const rate = fx(data, d.currency, d.fxRate);
    const ctrl = sale ? ar : ap;
    const ref = { src: d.type, srcId: d.id, date: d.date, desc: `${sale ? 'Invoice' : 'Bill'} ${d.number || ''} ${d.reference || ''}`.trim(), contactId: d.contactId, entityId: d.entityId || undefined };
    let total = 0;
    for (const l of d.lines || []) {
      const lr = d.taxMode === 'none' ? 0 : taxRate(data, l.taxRateId);
      const a = lineAmounts(l, d.taxMode, lr);
      const net = a.net * rate, tx = a.tax * rate;
      total += net + tx;
      push({ ...ref, desc: l.description || ref.desc, accountId: l.accountId, amount: -sign * net, projectId: l.projectId || d.projectId, bookingId: d.bookingId });
      if (tx) push({ ...ref, accountId: tax?.id, amount: -sign * tx, taxRateId: l.taxRateId, taxNet: -sign * net, taxSide: sale ? 'sales' : 'purchases' });
    }
    push({ ...ref, accountId: ctrl?.id, amount: sign * total });

    for (const p of d.payments || []) {
      const b = banks[p.bankAccountId]; if (!b) continue;
      const amt = (Number(p.amount) || 0) * rate;
      const pref = { src: 'payment', srcId: d.id, payId: p.id, date: p.date, desc: `Payment — ${sale ? 'Invoice' : 'Bill'} ${d.number || ''}`, contactId: d.contactId, entityId: d.entityId || undefined };
      push({ ...pref, accountId: b.ledgerAccountId, amount: sign * amt });
      push({ ...pref, accountId: ctrl?.id, amount: -sign * amt });
    }
  }

  // Manual journals
  for (const j of data.journals || []) {
    if (j.status === 'void') continue;
    for (const l of j.lines || []) {
      const amt = (Number(l.debit) || 0) - (Number(l.credit) || 0);
      push({ src: 'journal', srcId: j.id, date: j.date, desc: l.description || j.narration, accountId: l.accountId, amount: amt, projectId: l.projectId, entityId: l.entityId || j.entityId || undefined });
    }
  }
  return P;
}

export function journalBalanced(j) {
  const d = r2((j.lines || []).reduce((s, l) => s + (Number(l.debit) || 0), 0));
  const c = r2((j.lines || []).reduce((s, l) => s + (Number(l.credit) || 0), 0));
  return { debit: d, credit: c, balanced: d === c && d > 0 };
}

// ---------- balances ----------
export function balances(postings, { from, to, filter } = {}) {
  const out = {};
  for (const p of postings) {
    if (from && p.date < from) continue;
    if (to && p.date > to) continue;
    if (filter && !filter(p)) continue;
    out[p.accountId] = (out[p.accountId] || 0) + p.amount;
  }
  for (const k in out) out[k] = r2(out[k]);
  return out;
}

const typeOf = (data, id) => byId(data.accounts, id)?.type;

export function profitAndLoss(data, postings, from, to, filter) {
  const bal = balances(postings, { from, to, filter });
  const sections = { revenue: [], direct_cost: [], other_income: [], expense: [] };
  for (const a of data.accounts) {
    if (!sections[a.type]) continue;
    const v = bal[a.id] || 0; if (!v) continue;
    const isIncome = a.type === 'revenue' || a.type === 'other_income';
    sections[a.type].push({ account: a, amount: r2(isIncome ? -v : v) });
  }
  const sum = l => r2(l.reduce((s, x) => s + x.amount, 0));
  const revenue = sum(sections.revenue), cos = sum(sections.direct_cost);
  const other = sum(sections.other_income), expenses = sum(sections.expense);
  const gross = r2(revenue - cos);
  return { sections, revenue, costOfSales: cos, grossProfit: gross, otherIncome: other, expenses, netProfit: r2(gross + other - expenses) };
}

export function netProfitBetween(data, postings, from, to) {
  let n = 0;
  for (const p of postings) {
    if ((from && p.date < from) || (to && p.date > to)) continue;
    if (ACCOUNT_TYPES[typeOf(data, p.accountId)]?.pl) n -= p.amount;
  }
  return r2(n);
}

export function balanceSheet(data, postings, asOf) {
  const fy = fyStart(asOf, data.settings.fyStartMonth || 1);
  const bal = balances(postings, { to: asOf });
  const rows = { asset: [], liability: [], equity: [] };
  for (const a of data.accounts) {
    const g = ACCOUNT_TYPES[a.type]?.group;
    if (!rows[g]) continue;
    const v = bal[a.id] || 0; if (!v) continue;
    rows[g].push({ account: a, amount: g === 'asset' ? v : r2(-v) });
  }
  const currentEarnings = netProfitBetween(data, postings, fy, asOf);
  const priorEarnings = netProfitBetween(data, postings, null, addDays(fy, -1));
  const retained = sysAccount(data, 'retained');
  if (priorEarnings) {
    const ex = rows.equity.find(r => r.account.id === retained?.id);
    if (ex) ex.amount = r2(ex.amount + priorEarnings);
    else rows.equity.push({ account: retained || { id: 'retained', name: 'Retained earnings', code: '' }, amount: priorEarnings });
  }
  if (currentEarnings) rows.equity.push({ account: { id: '_cye', name: 'Current year earnings', code: '' }, amount: currentEarnings });
  const sum = l => r2(l.reduce((s, x) => s + x.amount, 0));
  const assets = sum(rows.asset), liabilities = sum(rows.liability), equity = sum(rows.equity);
  return { rows, assets, liabilities, equity, netAssets: r2(assets - liabilities), balanced: Math.abs(assets - liabilities - equity) < 0.02 };
}

export function trialBalance(data, postings, asOf) {
  const bal = balances(postings, { to: asOf });
  const rows = data.accounts.filter(a => bal[a.id]).map(a => ({ account: a, debit: bal[a.id] > 0 ? bal[a.id] : 0, credit: bal[a.id] < 0 ? -bal[a.id] : 0 }));
  return { rows, debit: r2(rows.reduce((s, r) => s + r.debit, 0)), credit: r2(rows.reduce((s, r) => s + r.credit, 0)) };
}

// ---------- bank ----------
export function bankSummary(data, postings) {
  return (data.bankAccounts || []).map(b => {
    const lines = (data.bankTx || []).filter(t => t.bankAccountId === b.id);
    const statement = r2((Number(b.openingBalance) || 0) + lines.reduce((s, t) => s + (Number(t.amount) || 0), 0));
    const rate = fx(data, b.currency, null);
    const booksBase = r2(postings.filter(p => p.accountId === b.ledgerAccountId).reduce((s, p) => s + p.amount, 0));
    const unrec = lines.filter(t => t.status !== 'reconciled');
    const unrecTotal = r2(unrec.reduce((s, t) => s + (Number(t.amount) || 0), 0));
    // Cash position in account currency: books + statement lines not yet reconciled
    const books = r2(rate ? booksBase / rate : booksBase);
    return { account: b, statement, books, booksBase, unreconciled: unrec.length, unreconciledTotal: unrecTotal,
      cash: r2(books + unrecTotal), cashBase: r2(booksBase + unrecTotal * rate) };
  });
}

export const cashOnHand = (data, postings) => r2(bankSummary(data, postings).reduce((s, b) => s + b.cashBase, 0));

// Suggestions for reconciling a statement line.
export function reconcileSuggestions(data, t) {
  const amt = Number(t.amount) || 0;
  const out = [];
  const bank = byId(data.bankAccounts, t.bankAccountId);
  // Existing payments recorded manually but not yet matched to a statement line
  for (const d of data.invoices || []) {
    for (const p of d.payments || []) {
      if (p.bankTxId || p.bankAccountId !== t.bankAccountId) continue;
      const signed = d.type === 'sale' ? p.amount : -p.amount;
      if (Math.abs(signed - amt) < 0.01) out.push({ kind: 'existing-payment', doc: d, payment: p, score: 3 });
    }
  }
  // Open invoices / bills of the same amount
  for (const d of data.invoices || []) {
    if (!isOpenDoc(data, d)) continue;
    if ((d.type === 'sale') !== (amt > 0)) continue;
    if (bank && d.currency && d.currency !== bank.currency) continue;
    const due = docTotals(data, d).due;
    const exact = Math.abs(due - Math.abs(amt)) < 0.01;
    const text = `${t.description} ${t.reference || ''}`.toLowerCase();
    const contact = byId(data.contacts, d.contactId);
    const nameHit = contact && contact.name && text.includes(contact.name.toLowerCase().split(' ')[0]);
    const refHit = d.number && text.includes(String(d.number).toLowerCase());
    if (exact || refHit) out.push({ kind: 'document', doc: d, due, score: (exact ? 2 : 0) + (nameHit ? 1 : 0) + (refHit ? 2 : 0) });
  }
  // Bank rules
  const rule = matchRule(data, t);
  if (rule) out.push({ kind: 'rule', rule, score: 1 });
  return out.sort((a, b) => b.score - a.score);
}

export function matchRule(data, t) {
  const text = `${t.description} ${t.reference || ''} ${t.payee || ''}`.toLowerCase();
  const amt = Number(t.amount) || 0;
  const hasAmt = r => r.amount !== undefined && r.amount !== null && r.amount !== '';
  // Rules that also name an amount are more specific, so they are tried first
  const rules = [...(data.rules || [])].sort((a, b) => hasAmt(b) - hasAmt(a));
  return rules.find(r => {
    if (!r.match && !hasAmt(r)) return false;
    if (r.direction === 'in' && amt <= 0) return false;
    if (r.direction === 'out' && amt >= 0) return false;
    if (hasAmt(r) && Math.abs(Math.abs(amt) - Math.abs(Number(r.amount))) > 0.005) return false;
    return !r.match || r.match.toLowerCase().split('|').some(m => m.trim() && text.includes(m.trim()));
  });
}

// Fingerprint used to skip duplicate statement lines on import.
export const txKey = t => `${t.date}|${r2(t.amount).toFixed(2)}|${String(t.description || '').toLowerCase().replace(/\s+/g, ' ').trim()}`;

export function findDuplicates(data, bankAccountId, rows) {
  const existing = (data.bankTx || []).filter(t => t.bankAccountId === bankAccountId);
  const keys = new Set(existing.map(txKey));
  return rows.map(r => {
    if (keys.has(txKey(r))) return 'exact';
    const near = existing.find(t => t.source === 'manual' && Math.abs(r2(t.amount) - r2(r.amount)) < 0.01 && Math.abs(daysBetween(t.date, r.date)) <= 4);
    return near ? 'possible' : null;
  });
}

// ---------- receivables / payables ----------
export function aged(data, type, asOf = todayISO()) {
  const buckets = ['Current', '1–30 days', '31–60 days', '61–90 days', '90+ days'];
  const rows = {};
  for (const d of data.invoices || []) {
    if (d.type !== type || d.status !== 'approved' || d.date > asOf) continue;
    const paid = (d.payments || []).filter(p => p.date <= asOf).reduce((s, p) => s + Number(p.amount || 0), 0);
    const due = r2((docTotals(data, d).total - paid) * fx(data, d.currency, d.fxRate));
    if (due <= 0.004) continue;
    const over = d.dueDate ? daysBetween(d.dueDate, asOf) : 0;
    const i = over <= 0 ? 0 : over <= 30 ? 1 : over <= 60 ? 2 : over <= 90 ? 3 : 4;
    const c = d.contactId || '_none';
    rows[c] = rows[c] || { contactId: d.contactId, b: [0, 0, 0, 0, 0], total: 0 };
    rows[c].b[i] = r2(rows[c].b[i] + due); rows[c].total = r2(rows[c].total + due);
  }
  const list = Object.values(rows).sort((a, b) => b.total - a.total);
  const totals = buckets.map((_, i) => r2(list.reduce((s, r) => s + r.b[i], 0)));
  return { buckets, rows: list, totals, total: r2(totals.reduce((a, b) => a + b, 0)) };
}

export function openDocsSummary(data, type, today = todayISO()) {
  let total = 0, overdue = 0, count = 0, overdueCount = 0;
  for (const d of data.invoices || []) {
    if (d.type !== type || !isOpenDoc(data, d)) continue;
    const due = docTotals(data, d).due * fx(data, d.currency, d.fxRate);
    total += due; count++;
    if (d.dueDate && d.dueDate < today) { overdue += due; overdueCount++; }
  }
  return { total: r2(total), overdue: r2(overdue), count, overdueCount };
}

// ---------- tax ----------
export function taxReport(data, postings, from, to) {
  const rates = {};
  for (const p of postings) {
    if (!p.taxRateId || p.date < from || p.date > to) continue;
    const r = rates[p.taxRateId] = rates[p.taxRateId] || { taxRateId: p.taxRateId, salesNet: 0, salesTax: 0, purchasesNet: 0, purchasesTax: 0 };
    if (p.taxSide === 'sales') { r.salesNet += -p.taxNet; r.salesTax += -p.amount; }
    else { r.purchasesNet += p.taxNet; r.purchasesTax += p.amount; }
  }
  const rows = Object.values(rates).map(r => ({ ...r, salesNet: r2(r.salesNet), salesTax: r2(r.salesTax), purchasesNet: r2(r.purchasesNet), purchasesTax: r2(r.purchasesTax), net: r2(r.salesTax - r.purchasesTax) }));
  const turnover = (data.turnoverTaxes || []).map(tt => {
    const ids = tt.accountIds && tt.accountIds.length ? new Set(tt.accountIds) : null;
    let base = 0;
    for (const p of postings) {
      if (p.date < from || p.date > to) continue;
      const ty = typeOf(data, p.accountId);
      if (ids ? !ids.has(p.accountId) : !(ty === 'revenue')) continue;
      base -= p.amount;
    }
    base = r2(base);
    return { ...tt, base, estimate: r2(base * (Number(tt.rate) || 0) / 100) };
  });
  return { rows, collected: r2(rows.reduce((s, r) => s + r.salesTax, 0)), paid: r2(rows.reduce((s, r) => s + r.purchasesTax, 0)), net: r2(rows.reduce((s, r) => s + r.net, 0)), turnover };
}

// Due dates for tax obligations around today.
export function obligationPeriods(ob, today = todayISO(), count = 3) {
  const out = [];
  const d = parseISO(today);
  const dueFor = (y, m) => { // m: 1-12 month in which it is due
    const last = new Date(y, m, 0).getDate();
    const day = ob.dueDay === 'last' ? last : Math.min(Number(ob.dueDay) || 15, last);
    return `${y}-${pad(m)}-${pad(day)}`;
  };
  if (ob.frequency === 'annual') {
    for (let y = d.getFullYear() - 1; out.length < count && y < d.getFullYear() + 3; y++) {
      const due = dueFor(y, Number(ob.dueMonth) || 4);
      if (due >= addDays(today, -45)) out.push({ period: String(y - 1), due });
    }
  } else {
    const step = ob.frequency === 'quarterly' ? 3 : 1;
    let y = d.getFullYear(), m = d.getMonth() + 1 - 2;
    for (let i = 0; out.length < count && i < 24; i++, m += 1) {
      const yy = y + Math.floor((m - 1) / 12), mm = ((m - 1) % 12 + 12) % 12 + 1;
      if (step === 3 && (mm - 1) % 3 !== 0) continue; // quarter periods start Jan/Apr/Jul/Oct
      const endMonth = mm + step - 1;
      const pY = yy + Math.floor((endMonth - 1) / 12), pM = ((endMonth - 1) % 12) + 1;
      const dueY = pY + (pM === 12 ? 1 : 0), dueM = pM === 12 ? 1 : pM + 1;
      const due = dueFor(dueY, dueM);
      if (due < addDays(today, -45)) continue;
      out.push({ period: step === 3 ? `${yy}-Q${Math.floor((mm - 1) / 3) + 1}` : `${yy}-${pad(mm)}`, due });
    }
  }
  return out;
}

export function upcomingObligations(data, today = todayISO(), days = 60) {
  const res = [];
  for (const ob of data.taxObligations || []) {
    for (const p of obligationPeriods(ob, today, 4)) {
      if (data.createdAt && p.due < data.createdAt) continue;
      const filing = (data.filings || []).find(f => f.obligationId === ob.id && f.period === p.period);
      if (filing && filing.status === 'paid') continue;
      if (p.due > addDays(today, days)) continue;
      res.push({ obligation: ob, ...p, filing, overdue: p.due < today });
    }
  }
  return res.sort((a, b) => a.due.localeCompare(b.due));
}

// ---------- forecasting ----------
export function expandRecurring(item, from, to) {
  const dates = [];
  let d = item.nextDate || item.startDate;
  if (!d) return dates;
  const step = {
    weekly: s => addDays(s, 7), fortnightly: s => addDays(s, 14), monthly: s => addMonths(s, 1),
    quarterly: s => addMonths(s, 3), annually: s => addMonths(s, 12),
  }[item.frequency];
  for (let i = 0; i < 1000 && d <= to; i++) {
    if (item.endDate && d > item.endDate) break;
    if (d >= from) dates.push(d);
    if (!step) break; // once
    d = step(d);
  }
  return dates;
}

export function bookingPayout(b) {
  return r2((Number(b.gross) || 0) + (Number(b.cleaningFee) || 0) - (Number(b.commission) || 0));
}

export function forecastFlows(data, today, to) {
  const flows = [];
  const add = (date, amount, label, kind) => { if (amount) flows.push({ date: date < today ? today : date, amount: r2(amount), label, kind, overdue: date < today }); };
  for (const d of data.invoices || []) {
    if (!isOpenDoc(data, d)) continue;
    const due = docTotals(data, d).due * fx(data, d.currency, d.fxRate);
    const c = byId(data.contacts, d.contactId);
    add(d.dueDate || d.date, d.type === 'sale' ? due : -due, `${d.type === 'sale' ? 'Invoice' : 'Bill'} ${d.number || ''} ${c ? '— ' + c.name : ''}`.trim(), d.type === 'sale' ? 'invoice' : 'bill');
  }
  for (const r of data.recurring || []) {
    const base = (Number(r.amount) || 0) * fx(data, r.currency, null);
    for (const dt of expandRecurring(r, today, to)) add(dt, r.direction === 'in' ? base : -base, r.name, 'recurring');
  }
  for (const b of data.bookings || []) {
    if (b.status !== 'confirmed' || b.paid || b.invoiceId) continue;
    add(b.payoutDate || b.checkIn, bookingPayout(b), `Booking — ${b.guest || 'guest'}`, 'booking');
  }
  for (const p of data.projects || []) {
    if (p.status === 'complete' || p.status === 'cancelled') continue;
    for (const m of p.milestones || []) {
      if (m.invoiced) continue;
      add(m.date, Number(m.amount) || 0, `${p.name} — ${m.name}`, 'milestone');
    }
  }
  return flows.filter(f => f.date <= to).sort((a, b) => a.date.localeCompare(b.date));
}

export function forecast(data, postings, { today = todayISO(), periods = 12, unit = 'month' } = {}) {
  const starts = [];
  if (unit === 'week') for (let i = 0; i < periods; i++) starts.push(addDays(today, i * 7));
  else { starts.push(today); for (let i = 1; i < periods; i++) starts.push(addMonths(monthStart(today), i)); }
  const end = unit === 'week' ? addDays(today, periods * 7 - 1) : monthEnd(starts[starts.length - 1]);
  const flows = forecastFlows(data, today, end);
  let bal = cashOnHand(data, postings);
  const opening = bal;
  const rows = starts.map((s, i) => {
    const e = i + 1 < starts.length ? addDays(starts[i + 1], -1) : end;
    const f = flows.filter(x => x.date >= s && x.date <= e);
    const inn = r2(f.filter(x => x.amount > 0).reduce((t, x) => t + x.amount, 0));
    const out = r2(f.filter(x => x.amount < 0).reduce((t, x) => t - x.amount, 0));
    const open = bal; bal = r2(bal + inn - out);
    return { start: s, end: e, opening: open, in: inn, out, closing: bal, flows: f };
  });
  const low = rows.reduce((m, r) => (r.closing < m.closing ? r : m), rows[0] || { closing: opening });
  return { opening, rows, lowest: low, flows };
}

// Monthly money in / out over the last n months from bank-account postings.
export function monthlyCash(data, postings, months = 6, today = todayISO()) {
  const bankIds = new Set((data.bankAccounts || []).map(b => b.ledgerAccountId));
  const out = [];
  for (let i = months - 1; i >= 0; i--) {
    const s = addMonths(monthStart(today), -i), e = monthEnd(s);
    let inn = 0, outv = 0;
    for (const p of postings) {
      if (!bankIds.has(p.accountId) || p.date < s || p.date > e || p.src === 'opening') continue;
      if (p.src === 'bank' && byId(data.bankTx, p.srcId)?.recon?.kind === 'transfer') continue;
      if (p.amount > 0) inn += p.amount; else outv -= p.amount;
    }
    out.push({ month: monthKey(s), in: r2(inn), out: r2(outv) });
  }
  return out;
}

// ---------- business modules ----------
export function projectSummary(data, postings, project) {
  const mine = postings.filter(p => p.projectId === project.id);
  let revenue = 0, costs = 0;
  const byAccount = {};
  for (const p of mine) {
    const t = typeOf(data, p.accountId);
    if (t === 'revenue' || t === 'other_income') revenue -= p.amount;
    else if (t === 'direct_cost' || t === 'expense') { costs += p.amount; byAccount[p.accountId] = (byAccount[p.accountId] || 0) + p.amount; }
  }
  const budget = (project.budget || []).map(b => ({ ...b, actual: r2(byAccount[b.accountId] || 0), remaining: r2((Number(b.amount) || 0) - (byAccount[b.accountId] || 0)) }));
  const budgetTotal = r2(budget.reduce((s, b) => s + (Number(b.amount) || 0), 0));
  const invoices = (data.invoices || []).filter(d => d.type === 'sale' && d.status === 'approved' && (d.projectId === project.id || (d.lines || []).some(l => l.projectId === project.id)));
  // Work billed (excl. tax and excl. retention lines), retention held, and cash position (incl. tax)
  const retIds = new Set((data.accounts || []).filter(a => a.type === 'current_asset' && /retention/i.test(a.name)).map(a => a.id));
  let invoiced = 0, retentionHeld = 0, invoicedGross = 0, received = 0;
  for (const d of invoices) {
    const rate = fx(data, d.currency, d.fxRate);
    for (const l of d.lines || []) {
      const net = lineAmounts(l, d.taxMode, d.taxMode === 'none' ? 0 : taxRate(data, l.taxRateId)).net * rate;
      if (retIds.has(l.accountId)) retentionHeld -= net; else invoiced += net;
    }
    const t = docTotals(data, d);
    invoicedGross += t.total * rate; received += t.paid * rate;
  }
  invoiced = r2(invoiced); retentionHeld = r2(retentionHeld); invoicedGross = r2(invoicedGross); received = r2(received);
  const contract = Number(project.contractValue) || 0;
  const pct = Number(project.progressPct) || 0;
  const earned = r2(contract * pct / 100);
  return {
    revenue: r2(revenue), costs: r2(costs), profit: r2(revenue - costs), margin: revenue ? r2((revenue - costs) / revenue * 100) : 0,
    budget, budgetTotal, budgetUsedPct: budgetTotal ? r2(costs / budgetTotal * 100) : 0,
    invoiced, invoicedGross, received, outstanding: r2(invoicedGross - received), contract, earned,
    wip: r2(earned - invoiced), // + under-billed, − over-billed
    retention: retentionHeld,
    remainingToBill: r2(contract - invoiced),
  };
}

export function bookingNights(b) { return b.checkIn && b.checkOut ? Math.max(0, daysBetween(b.checkIn, b.checkOut)) : 0; }

export function villaStats(data, from, to) {
  const units = Math.max(1, (data.units || []).length);
  const days = daysBetween(from, to) + 1;
  let nights = 0, revenue = 0, count = 0;
  const channels = {};
  for (const b of data.bookings || []) {
    if (b.status !== 'confirmed') continue;
    const n = bookingNights(b); if (!n) continue;
    // nights that fall inside the window
    const s = b.checkIn > from ? b.checkIn : from;
    const eExcl = b.checkOut < addDays(to, 1) ? b.checkOut : addDays(to, 1);
    const inside = Math.max(0, daysBetween(s, eExcl));
    if (!inside) continue;
    const rev = (Number(b.gross) || 0) * inside / n;
    nights += inside; revenue += rev; count++;
    const ch = b.channel || 'Direct';
    channels[ch] = channels[ch] || { nights: 0, revenue: 0, bookings: 0 };
    channels[ch].nights += inside; channels[ch].revenue = r2(channels[ch].revenue + rev); channels[ch].bookings++;
  }
  const available = units * days;
  return { nights, available, occupancy: available ? r2(nights / available * 100) : 0, revenue: r2(revenue), adr: nights ? r2(revenue / nights) : 0, revpar: available ? r2(revenue / available) : 0, bookings: count, channels };
}

export function budgetVsActual(data, postings, from, to) {
  const months = Math.max(1, Math.round(daysBetween(from, to) / 30.44));
  const bal = balances(postings, { from, to });
  return (data.budgets || []).map(b => {
    const a = byId(data.accounts, b.accountId);
    const income = a && (a.type === 'revenue' || a.type === 'other_income');
    const actual = r2(income ? -(bal[b.accountId] || 0) : (bal[b.accountId] || 0));
    const budget = r2((Number(b.monthly) || 0) * months);
    return { ...b, account: a, income, actual, budget, variance: r2(income ? actual - budget : budget - actual), pct: budget ? r2(actual / budget * 100) : 0 };
  });
}

export function netWorth(data, postings) {
  const cash = cashOnHand(data, postings);
  const assets = (data.assets || []).filter(a => a.kind === 'asset').reduce((s, a) => s + (Number(a.value) || 0), 0);
  const liabilities = (data.assets || []).filter(a => a.kind === 'liability').reduce((s, a) => s + (Number(a.value) || 0), 0);
  return { cash, assets: r2(assets), liabilities: r2(liabilities), total: r2(cash + assets - liabilities) };
}
