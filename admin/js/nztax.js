// New Zealand end-of-year accounts and IR3 / IR6 tax worksheets for the
// Berryman Family dashboard. Pure functions (no DOM) so they run in tests.
//
// Every posting can carry an entityId: one of data.entities (e.g. Mark,
// Elizabeth, the Family Trust) or 'joint' (shared by the individuals using
// data.jointSplit percentages). Each account can carry an `ird` category that
// says where it goes on the tax return.
//
// These are working papers for the family's NZ accountant, not a filed
// return: the figures are estimates the accountant checks and files.

import { r2, byId, addDays, todayISO, profitAndLoss, balanceSheet, balances, ACCOUNT_TYPES } from './ledger.js';

export const IRD_INCOME = [
  { id: 'salary', name: 'Salary, wages & pensions (PAYE)', cert: true },
  { id: 'interest', name: 'NZ interest', cert: true },
  { id: 'dividends', name: 'NZ dividends', cert: true },
  { id: 'overseas', name: 'Overseas income (incl. Indonesia)', cert: true },
  { id: 'rental', name: 'Residential rental income' },
  { id: 'business', name: 'Self-employed / business / schedular income' },
  { id: 'beneficiary', name: 'Trust or estate beneficiary income', cert: true },
  { id: 'other', name: 'Other taxable income' },
  { id: 'trust_received', name: 'Cash received from the family trust (taxed through the trust)', excluded: true },
  { id: 'excluded', name: 'Not taxable (gifts, capital, transfers, tax refunds)', excluded: true },
];
export const IRD_EXPENSE = [
  { id: 'rental_exp', name: 'Rental property expenses' },
  { id: 'business_exp', name: 'Business expenses' },
  { id: 'deductible', name: 'Other deductible (tax agent fees, income protection…)' },
  { id: 'distribution', name: 'Distributions to beneficiaries (trust)', excluded: true },
  { id: 'tax', name: 'Income tax paid', excluded: true },
  { id: 'private', name: 'Private / not deductible', excluded: true },
];
export const IRD_CATEGORIES = [...IRD_INCOME, ...IRD_EXPENSE];
export const CERT_KINDS = [
  { id: 'interest', name: 'Interest (RWT certificate)', taxLabel: 'RWT deducted' },
  { id: 'dividends', name: 'Dividends', taxLabel: 'RWT deducted' },
  { id: 'salary', name: 'Salary / wages / pension (myIR summary)', taxLabel: 'PAYE deducted' },
  { id: 'overseas', name: 'Overseas income', taxLabel: 'Foreign tax paid' },
  { id: 'beneficiary', name: 'Beneficiary income (other trust/estate)', taxLabel: 'Tax paid by trustee' },
  { id: 'other', name: 'Other (schedular payments, etc.)', taxLabel: 'Tax deducted' },
];

export const DEFAULT_NZ_RATES = {
  // Individual rates from 1 April 2025 (confirm each year at ird.govt.nz)
  brackets: [
    { upTo: 15600, rate: 10.5 },
    { upTo: 53500, rate: 17.5 },
    { upTo: 78100, rate: 30 },
    { upTo: 180000, rate: 33 },
    { upTo: null, rate: 39 },
  ],
  // Trustee income: 39%, or 33% on all of it when trustee income is $10,000 or less
  trusteeRate: 39, trusteeLowRate: 33, trusteeThreshold: 10000,
  provisionalThreshold: 5000,
  minorLimit: 1000,
};

// ---------- tax years ----------
// The "2026 tax year" runs 1 April 2025 – 31 March 2026.
export const taxYearRange = y => ({ from: `${y - 1}-04-01`, to: `${y}-03-31` });
export const taxYearOf = dateISO => { const [y, m] = dateISO.split('-').map(Number); return m >= 4 ? y + 1 : y; };
export const taxYearLabel = y => `${y - 1}–${String(y).slice(2)} (1 Apr ${y - 1} – 31 Mar ${y})`;
export const yearKey = (entityId, y) => `${entityId}:${y}`;
export const rates = data => ({ ...DEFAULT_NZ_RATES, ...(data.settings?.nzTax || {}) });

export function yearState(data, entityId, y) {
  return { answers: {}, certs: [], allocations: [], closingBank: {}, provisionalPaid: 0, lossesBf: 0, notes: '', ...(data.yearEnd?.[yearKey(entityId, y)] || {}) };
}

// ---------- entity postings ----------
export function entityPostings(data, postings, entityId) {
  const e = byId(data.entities || [], entityId);
  const f = e?.type === 'individual' ? (Number((data.jointSplit || {})[entityId]) || 0) / 100 : 0;
  const out = [];
  for (const p of postings) {
    const t = p.entityId || '';
    if (t === entityId) out.push(p);
    else if (t === 'joint' && f) out.push({ ...p, amount: p.amount * f, jointShare: f });
  }
  return out;
}

export function unassigned(data, postings, from, to) {
  const ids = new Set((data.entities || []).map(e => e.id));
  const seen = new Set(); let total = 0;
  for (const p of postings) {
    if (p.date < from || p.date > to) continue;
    if (p.entityId === 'joint' || ids.has(p.entityId)) continue;
    const t = ACCOUNT_TYPES[byId(data.accounts, p.accountId)?.type];
    if (!t?.pl) continue;
    seen.add(`${p.src}:${p.srcId}`); total += Math.abs(p.amount);
  }
  return { count: seen.size, total: r2(total) };
}

// Bank accounts relevant to an entity (owned by it, or joint for individuals)
export function entityBanks(data, entityId) {
  const e = byId(data.entities || [], entityId);
  return (data.bankAccounts || []).filter(b => !b.archived && (b.entityId === entityId || (b.entityId === 'joint' && e?.type === 'individual')));
}

// ---------- financial statements ----------
export function statements(data, postings, entityId, y) {
  const { from, to } = taxYearRange(y);
  const ep = entityPostings(data, postings, entityId);
  const d4 = { ...data, settings: { ...data.settings, fyStartMonth: 4 } };
  return {
    from, to,
    pl: profitAndLoss(d4, ep, from, to),
    prior: profitAndLoss(d4, ep, taxYearRange(y - 1).from, taxYearRange(y - 1).to),
    bs: balanceSheet(d4, ep, to),
    priorBs: balanceSheet(d4, ep, addDays(from, -1)),
  };
}

// ---------- tax on income ----------
export function individualTax(taxable, brackets) {
  let tax = 0, lower = 0;
  const steps = [];
  for (const b of brackets) {
    const top = b.upTo == null ? Infinity : b.upTo;
    if (taxable <= lower) break;
    const slice = Math.min(taxable, top) - lower;
    const t = slice * b.rate / 100;
    steps.push({ from: lower, to: Math.min(taxable, top), rate: b.rate, tax: r2(t) });
    tax += t; lower = top;
  }
  return { tax: r2(tax), steps };
}

// Income and deductions by IRD category from the ledger for one entity
export function categoryTotals(data, postings, entityId, y) {
  const { from, to } = taxYearRange(y);
  const bal = balances(entityPostings(data, postings, entityId), { from, to });
  const out = {}; const unmapped = [];
  for (const a of data.accounts) {
    const meta = ACCOUNT_TYPES[a.type]; if (!meta?.pl) continue;
    const v = bal[a.id]; if (!v) continue;
    const income = meta.group === 'income';
    const amount = r2(income ? -v : v);
    let cat = a.ird;
    if (!cat) { cat = income ? 'other' : 'private'; if (income) unmapped.push({ account: a, amount }); }
    (out[cat] = out[cat] || { amount: 0, accounts: [] });
    out[cat].amount = r2(out[cat].amount + amount);
    out[cat].accounts.push({ account: a, amount });
  }
  return { cats: out, unmapped };
}

const sum = (l, k) => r2(l.reduce((s, x) => s + (Number(k ? x[k] : x) || 0), 0));

// The core worksheet. For individuals, beneficiary income comes from the
// trust's allocations to them (with a share of the trust's tax credits).
export function worksheet(data, postings, entityId, y, { _depth = 0 } = {}) {
  const e = byId(data.entities || [], entityId);
  if (!e) return null;
  const R = rates(data);
  const st = yearState(data, entityId, y);
  const { cats, unmapped } = categoryTotals(data, postings, entityId, y);
  const warnings = [];
  if (unmapped.length) warnings.push(`Income accounts without an IRD category (counted as "other taxable income"): ${unmapped.map(u => u.account.name).join(', ')}.`);

  // Income lines: certificate figures replace the ledger figure for that category
  const income = []; let credits = []; let imputation = 0;
  for (const c of IRD_INCOME) {
    if (c.excluded) continue;
    const certs = (st.certs || []).filter(x => x.kind === c.id);
    const ledger = cats[c.id]?.amount || 0;
    let gross = ledger, source = 'ledger';
    if (certs.length) {
      gross = sum(certs, 'gross'); source = 'certificates';
      const net = r2(gross - sum(certs, 'taxPaid') - sum(certs, 'imputation'));
      if (ledger && Math.abs(net - ledger) > 1) warnings.push(`${c.name}: certificates show ${net.toFixed(2)} received after tax; the bank/ledger shows ${ledger.toFixed(2)}. Check nothing is missing.`);
      for (const x of certs) {
        if (Number(x.taxPaid)) credits.push({ label: `${CERT_KINDS.find(k => k.id === x.kind)?.taxLabel || 'Tax paid'} — ${x.payer || c.name}`, amount: r2(x.taxPaid), kind: x.kind });
        if (Number(x.imputation)) { imputation += Number(x.imputation); credits.push({ label: `Imputation credits — ${x.payer || 'dividends'}`, amount: r2(x.imputation), kind: 'imputation' }); }
      }
    } else if (ledger && c.cert && (c.id === 'interest' || c.id === 'dividends' || c.id === 'salary')) {
      warnings.push(`${c.name}: no tax certificate entered, so the bank amount is used and no tax credits are counted. Add the RWT/PAYE details from myIR or the bank's annual tax certificate.`);
    }
    if (gross) income.push({ id: c.id, name: c.name, amount: r2(gross), source });
  }

  // Beneficiary income allocated by the family trust(s)
  if (e.type === 'individual' && _depth === 0) {
    for (const t of (data.entities || []).filter(x => x.type === 'trust')) {
      const tw = worksheet(data, postings, t.id, y, { _depth: 1 });
      const mine = (tw?.allocations || []).filter(a => a.beneficiaryId === entityId && !a.trusteeIncome);
      for (const a of mine) {
        income.push({ id: 'beneficiary', name: `Beneficiary income — ${t.name}`, amount: a.amount, source: 'trust' });
        if (a.credits) credits.push({ label: `Tax credits passed on by ${t.name}`, amount: a.credits, kind: 'beneficiary' });
      }
    }
  }

  // Deductions, with residential rental losses ring-fenced
  const rentalIncome = sum(income.filter(i => i.id === 'rental'), 'amount');
  const rentalExp = cats.rental_exp?.amount || 0;
  const rentalNet = r2(rentalIncome - rentalExp);
  let rentalLossCf = 0;
  if (rentalNet < 0) { rentalLossCf = -rentalNet; warnings.push(`Residential rental loss of ${rentalLossCf.toFixed(2)} is ring-fenced: it can't reduce other income and is carried forward to future rental profits.`); }
  const deductions = [];
  if (rentalExp) deductions.push({ id: 'rental_exp', name: 'Rental property expenses', amount: rentalNet < 0 ? rentalIncome : rentalExp });
  if (cats.business_exp?.amount) deductions.push({ id: 'business_exp', name: 'Business expenses', amount: cats.business_exp.amount });
  if (cats.deductible?.amount) deductions.push({ id: 'deductible', name: 'Other deductible expenses', amount: cats.deductible.amount });

  const totalIncome = sum(income, 'amount');
  const totalDeductions = sum(deductions, 'amount');
  const lossesBf = Number(st.lossesBf) || 0;
  const netIncome = r2(totalIncome - totalDeductions);
  const notDeductible = r2((cats.private?.amount || 0));

  const out = { entity: e, year: y, income, deductions, totalIncome, totalDeductions, netIncome, lossesBf, rentalLossCf, notDeductible, warnings, credits: [], state: st, cats };

  if (e.type === 'trust') {
    const available = Math.max(0, r2(netIncome - lossesBf));
    const allCredits = sum(credits, 'amount');
    let allocated = 0;
    const allocations = (st.allocations || []).filter(a => Number(a.amount)).map(a => {
      const amount = r2(a.amount);
      const ben = byId(data.entities || [], a.beneficiaryId);
      const minor = !!a.minor && amount > R.minorLimit;
      allocated += amount;
      return { ...a, amount, name: ben?.name || a.name || 'Beneficiary', trusteeIncome: minor };
    });
    if (allocated > available + 0.5) warnings.push(`Beneficiary income allocated (${allocated.toFixed(2)}) is more than the trust's net income (${available.toFixed(2)}).`);
    const distributedInLedger = cats.distribution?.amount || 0;
    if (distributedInLedger && !allocations.length) warnings.push(`The ledger shows ${distributedInLedger.toFixed(2)} paid as distributions but no beneficiary income has been allocated. Record the trustees' resolution under "Beneficiary income".`);
    const minorIncome = sum(allocations.filter(a => a.trusteeIncome), 'amount');
    if (minorIncome) warnings.push('Distributions over $1,000 to beneficiaries under 16 are taxed as trustee income (minor beneficiary rule).');
    const beneficiaryIncome = r2(allocated - minorIncome);
    const trusteeIncome = Math.max(0, r2(available - beneficiaryIncome));
    const rate = trusteeIncome <= R.trusteeThreshold ? R.trusteeLowRate : R.trusteeRate;
    // Tax credits follow the income: shared pro rata between beneficiaries and trustee
    for (const a of allocations) a.credits = available > 0 && !a.trusteeIncome ? r2(allCredits * a.amount / available) : 0;
    const trusteeCredits = r2(allCredits - sum(allocations, 'credits'));
    const tax = r2(trusteeIncome * rate / 100);
    const provisional = Number(st.provisionalPaid) || 0;
    Object.assign(out, {
      allocations, beneficiaryIncome, trusteeIncome, trusteeRate: rate, taxableIncome: trusteeIncome, tax,
      credits: trusteeCredits ? [{ label: 'Tax credits on trustee income (share of RWT, imputation, etc.)', amount: trusteeCredits }] : [],
      totalCredits: trusteeCredits, allCredits, provisionalPaid: provisional,
      residual: r2(tax - trusteeCredits - provisional),
      lossCf: netIncome < 0 ? r2(lossesBf - netIncome) : Math.max(0, r2(lossesBf - netIncome)),
    });
  } else {
    const taxable = Math.max(0, r2(netIncome - lossesBf));
    const { tax, steps } = individualTax(taxable, R.brackets);
    const totalCredits = sum(credits, 'amount');
    const provisional = Number(st.provisionalPaid) || 0;
    Object.assign(out, {
      taxableIncome: taxable, tax, steps, credits, totalCredits, provisionalPaid: provisional,
      residual: r2(tax - totalCredits - provisional),
      lossCf: netIncome < 0 ? r2(lossesBf - netIncome) : Math.max(0, r2(lossesBf - netIncome)),
    });
    if (imputation && tax < imputation) warnings.push('Excess imputation credits are converted to a loss to carry forward, not refunded.');
  }
  if (out.residual > R.provisionalThreshold) warnings.push(`Residual income tax is over $${R.provisionalThreshold.toLocaleString()}, so provisional tax will probably apply next year.`);
  return out;
}

// ---------- questions the accountant needs answered ----------
export const QUESTIONS = {
  individual: [
    { id: 'resident', text: 'Were you a New Zealand tax resident for the whole year? (NZ home, or more than 183 days in NZ in any 12 months)', type: 'yesno', help: 'Living in Lombok can change NZ residency. If unsure, say so: your accountant will check.' },
    { id: 'days', text: 'Days spent in New Zealand during the year, and the dates you left / returned', type: 'text' },
    { id: 'idres', text: 'Are you also an Indonesian tax resident (KITAS / more than 183 days in Indonesia)?', type: 'yesno', help: 'Affects the NZ–Indonesia double tax agreement and foreign tax credits.' },
    { id: 'myir', text: 'Have you checked your income summary in myIR (salary, wages, pensions, benefits, interest, dividends)?', type: 'yesno' },
    { id: 'overseas', text: 'Overseas income received (Indonesian business income, salaries, pensions, rent, interest) and any foreign tax paid', type: 'text' },
    { id: 'fif', text: 'Did your overseas shares / funds (excluding most Australian listed shares) cost more than NZ$50,000 in total at any time?', type: 'yesno', help: 'Foreign investment fund (FIF) rules — your accountant will need opening/closing values.' },
    { id: 'rental', text: 'Rental properties: address, ownership share, rent, interest, rates, insurance, repairs, property manager statements', type: 'text' },
    { id: 'property', text: 'Did you buy or sell any property, shares, crypto or other investments? (bright-line test may apply)', type: 'yesno' },
    { id: 'selfemployed', text: 'Any self-employed, contracting or schedular income (with withholding tax deducted)?', type: 'yesno' },
    { id: 'kiwisaver', text: 'KiwiSaver, student loan, Working for Families or child support during the year?', type: 'text' },
    { id: 'donations', text: 'Donations to approved NZ charities (receipts for the donation tax credit, IR526)', type: 'text' },
    { id: 'deductions', text: 'Income protection insurance, tax agent fees or other deductible costs paid', type: 'text' },
    { id: 'provisional', text: 'Provisional or terminal tax paid to IRD for this year (dates and amounts)', type: 'text' },
    { id: 'changes', text: 'Changes in circumstances: moved country, marriage/separation, new dependants, new business', type: 'text' },
  ],
  trust: [
    { id: 'deed', text: 'Is the trust deed (and any variations) on file with the accountant? Any changes to trustees this year?', type: 'text' },
    { id: 'people', text: 'Settlors, trustees, beneficiaries and appointers: full names, dates of birth, IRD numbers, addresses and tax residence', type: 'text', help: 'Required for the IR6 disclosure each year.' },
    { id: 'settlements', text: 'Settlements made on the trust this year: cash, assets, loans forgiven (gifting), services at less than market value — who and how much', type: 'text' },
    { id: 'distributions', text: "Distributions made this year: to whom, amount, date, cash or credited to their current account (attach trustees' resolutions)", type: 'text', help: 'Beneficiary income must be paid or allocated in the year or within 6 months after 31 March (and before the return is filed).' },
    { id: 'minors', text: 'Were any distributions made to beneficiaries under 16?', type: 'yesno' },
    { id: 'loans', text: 'Loans to or from beneficiaries, settlors or related companies (balances at 31 March and any interest charged)', type: 'text' },
    { id: 'assets', text: 'Assets held at 31 March: properties (address, rating valuation), shares, investments, loans, vehicles', type: 'text' },
    { id: 'property', text: 'Did the trust buy or sell any property, shares or crypto? (bright-line test may apply)', type: 'yesno' },
    { id: 'overseas', text: 'Overseas income or assets held by the trust (including Indonesia) and any foreign tax paid', type: 'text' },
    { id: 'foreign', text: 'Was any settlor not a New Zealand tax resident during the year?', type: 'yesno', help: 'Affects whether the trust is a complying, foreign or non-complying trust.' },
    { id: 'provisional', text: 'Provisional or terminal tax paid by the trust (dates and amounts)', type: 'text' },
  ],
};

// ---------- checklist ----------
export function checklist(data, postings, entityId, y) {
  const e = byId(data.entities || [], entityId);
  if (!e) return [];
  const { from, to } = taxYearRange(y);
  const st = yearState(data, entityId, y);
  const items = [];
  const files = (data.files || []).filter(f => f.entityId === entityId);
  const prior = files.some(f => f.kind === 'prior' && Number(f.year) === y - 1);
  items.push({ id: 'prior', label: `Previous year's end-of-year accounts / return from the accountant (${y - 2}–${String(y - 1).slice(2)}) uploaded`, done: prior, optional: e.type === 'individual' });

  const opening = (data.journals || []).some(j => j.kind === 'opening' && j.entityId === entityId && j.status !== 'void' && j.date < from);
  items.push({ id: 'opening', label: `Opening balances at ${addDays(from, -1)} entered from those accounts`, done: opening, optional: e.type === 'individual' });

  const banks = entityBanks(data, entityId);
  items.push({ id: 'banks', label: 'Bank accounts added and assigned to this person / the trust', done: banks.length > 0 });
  const unrec = (data.bankTx || []).filter(t => banks.some(b => b.id === t.bankAccountId) && t.date >= from && t.date <= to && t.status !== 'reconciled').length;
  const imported = (data.bankTx || []).some(t => banks.some(b => b.id === t.bankAccountId) && t.date >= from && t.date <= to);
  const end = [to, todayISO()].sort()[0].slice(0, 7);
  const ms = []; for (let m = from.slice(0, 7); m <= end; m = addDays(m + '-28', 5).slice(0, 7)) ms.push(m);
  const gaps = banks.map(b => ({ b, miss: ms.filter(m => !(data.bankTx || []).some(t => t.bankAccountId === b.id && t.date.startsWith(m))) })).filter(x => x.miss.length);
  if (banks.length) items.push({ id: 'months', label: gaps.length ? `Statements imported for every month (missing: ${gaps.slice(0, 4).map(x => `${x.b.name} ${x.miss.length === ms.length ? 'all months' : x.miss.length + ' month' + (x.miss.length === 1 ? '' : 's')}`).join(', ')}${gaps.length > 4 ? '…' : ''})` : 'Statements imported for every month so far', done: !gaps.length });
  items.push({ id: 'reconciled', label: unrec ? `All statement lines for the year reconciled (${unrec} still to do)` : 'Bank statements for the full year imported and reconciled', done: imported && !unrec });

  const closing = banks.length > 0 && banks.every(b => st.closingBank?.[b.id] !== undefined && st.closingBank[b.id] !== '');
  items.push({ id: 'closing', label: 'Closing bank balances at 31 March checked against the statements', done: closing });

  const un = unassigned(data, postings, from, to);
  items.push({ id: 'assigned', label: un.count ? `Every transaction assigned to Mark, Elizabeth, Joint or the Trust (${un.count} unassigned)` : 'Every transaction assigned to Mark, Elizabeth, Joint or the Trust', done: !un.count });

  const { cats, unmapped } = categoryTotals(data, postings, entityId, y);
  items.push({ id: 'mapped', label: 'Income accounts mapped to IRD categories', done: !unmapped.length });
  const needCert = ['interest', 'dividends', 'salary'].filter(k => cats[k]?.amount && !(st.certs || []).some(c => c.kind === k));
  items.push({ id: 'certs', label: needCert.length ? `Tax certificates entered (missing: ${needCert.join(', ')})` : 'Tax certificates (RWT, PAYE, imputation, foreign tax) entered', done: !needCert.length });

  if (e.type === 'trust') {
    const ws = worksheet(data, postings, entityId, y);
    items.push({ id: 'alloc', label: "Beneficiary income decided and trustees' resolution recorded", done: (ws.netIncome <= 0) || (st.allocations || []).some(a => Number(a.amount)) || !!st.answers?.noDistribution });
  }
  const qs = QUESTIONS[e.type] || [];
  const answered = qs.filter(q => (st.answers?.[q.id] ?? '') !== '').length;
  items.push({ id: 'questions', label: `Accountant's questions answered (${answered} of ${qs.length})`, done: answered === qs.length });
  return items;
}

// ---------- filing dates ----------
export function filingDates(y, hasAgent) {
  return {
    returnDue: hasAgent ? `${y + 1}-03-31` : `${y}-07-07`,
    terminalTax: hasAgent ? `${y + 1}-04-07` : `${y + 1}-02-07`,
  };
}

// General ledger rows for one entity and year (for the accountant)
export function ledgerRows(data, postings, entityId, y) {
  const { from, to } = taxYearRange(y);
  return entityPostings(data, postings, entityId)
    .filter(p => p.date >= from && p.date <= to)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map(p => {
      const a = byId(data.accounts, p.accountId) || {};
      return { date: p.date, code: a.code || '', account: a.name || '', ird: IRD_CATEGORIES.find(c => c.id === a.ird)?.name || '', description: p.desc || '', debit: p.amount > 0 ? r2(p.amount) : '', credit: p.amount < 0 ? r2(-p.amount) : '', share: p.jointShare ? `${Math.round(p.jointShare * 100)}% of joint` : '' };
    });
}

