// Multi-year cashflow plan (e.g. "Budget 1" vs "Budget 2"), and the importer
// for the family's cashflow forecast spreadsheet. Pure functions, no DOM.
//
// Line amount for a month = annual base × (1 + growth) ^ (year − baseYear) ÷ 12,
// and zero before the line's start month. Capital / project flows are
// one-off amounts in a given month.

import { r2, uid, byId, addMonths, monthEnd } from './ledger.js';
import { excelDate, colName } from './xlsx.js';

export const GROWTH = [
  { id: 'general', name: 'General inflation' },
  { id: 'rates', name: 'Rates & insurance' },
  { id: 'rental', name: 'Rental income growth' },
  { id: 'flat', name: 'Held flat' },
];

export const ym = iso => iso.slice(0, 7);
export const planMonths = plan => Array.from({ length: plan.months }, (_, i) => ym(addMonths(`${plan.start}-01`, i)));
export const planYears = plan => [...new Set(planMonths(plan).map(m => Number(m.slice(0, 4))))];

export function growthRate(plan, line) {
  if (typeof line.growth === 'number') return line.growth;
  if (line.growth === 'flat' || !line.growth) return 0;
  return Number(plan.growth?.[line.growth]) || 0;
}

export function lineMonth(plan, line, scenarioId, month) {
  const base = Number(line.amounts?.[scenarioId]) || 0;
  if (!base) return 0;
  if (line.start && month < line.start) return 0;
  const year = Number(month.slice(0, 4));
  return base * Math.pow(1 + growthRate(plan, line), year - plan.baseYear) / 12;
}

export function projectMonth(p, month, { useActual = false } = {}) {
  return (p.flows || []).filter(f => f.month === month).reduce((s, f) => s + Number(useActual && f.actual != null && f.actual !== '' ? f.actual : f.amount || 0), 0);
}

// Full monthly model for one scenario
export function computePlan(plan, scenarioId) {
  const months = planMonths(plan);
  const z = () => months.map(() => 0);
  const lines = plan.lines.map(line => ({ line, values: months.map(m => lineMonth(plan, line, scenarioId, m)) }));
  const income = z(), expense = z();
  for (const l of lines) l.values.forEach((v, i) => { (l.line.kind === 'income' ? income : expense)[i] += v; });
  const projects = (plan.projects || []).map(p => ({ project: p, values: months.map(m => projectMonth(p, m)) }));
  const projTotal = z(); projects.forEach(p => p.values.forEach((v, i) => { projTotal[i] += v; }));
  const net = months.map((_, i) => income[i] - expense[i]);
  const netFlow = months.map((_, i) => net[i] + projTotal[i]);
  const opening = [], closing = [];
  let cash = Number(plan.openingCash) || 0;
  months.forEach((_, i) => { opening.push(cash); cash += netFlow[i]; closing.push(cash); });
  return { months, lines, income, expense, net, projects, projTotal, netFlow, opening, closing };
}

export function annualSummary(plan, scenarioId) {
  const m = computePlan(plan, scenarioId);
  return planYears(plan).map(y => {
    const idx = m.months.map((mm, i) => mm.startsWith(String(y)) ? i : -1).filter(i => i >= 0);
    const s = arr => r2(idx.reduce((a, i) => a + arr[i], 0));
    return { year: y, income: s(m.income), expense: s(m.expense), net: s(m.net), projects: s(m.projTotal), netFlow: s(m.netFlow), opening: r2(m.opening[idx[0]]), closing: r2(m.closing[idx[idx.length - 1]]) };
  });
}

// ---------- tracking against the books ----------
// Group plan lines that share the same accounts so actuals aren't double counted.
export function trackingGroups(plan) {
  const groups = new Map();
  for (const line of plan.lines) {
    const key = (line.accountIds || []).slice().sort().join('|') || `none:${line.id}`;
    if (!groups.has(key)) groups.set(key, { key, lines: [], accountIds: line.accountIds || [], kind: line.kind });
    groups.get(key).lines.push(line);
  }
  return [...groups.values()];
}

// Money in (+) / out (+) for an account between two dates, from postings
export function accountFlow(data, postings, accountIds, from, to) {
  const set = new Set(accountIds);
  let v = 0;
  for (const p of postings) if (set.has(p.accountId) && p.date >= from && p.date <= to) v += p.amount;
  return v;
}

export function actualFor(data, postings, group, from, to) {
  if (!group.accountIds.length) return null;
  const v = accountFlow(data, postings, group.accountIds, from, to);
  return r2(group.kind === 'income' ? -v : v);
}

// Cash in all bank accounts (base currency) at the end of a month
export function cashAt(data, postings, date) {
  const ids = new Set((data.bankAccounts || []).map(b => b.ledgerAccountId));
  let v = 0;
  for (const p of postings) if (ids.has(p.accountId) && p.date <= date) v += p.amount;
  // statement lines not yet reconciled are still cash in the bank
  const rate = cur => (cur === data.settings.baseCurrency ? 1 : Number(data.settings.fxRates?.[cur]) || 1);
  for (const t of data.bankTx || []) if (t.status !== 'reconciled' && t.date <= date) { const b = byId(data.bankAccounts, t.bankAccountId); if (b) v += (Number(t.amount) || 0) * rate(b.currency); }
  return r2(v);
}

export function trackMonth(plan, data, postings, scenarioId, month) {
  const from = `${month}-01`, to = monthEnd(from);
  return trackingGroups(plan).map(g => {
    const planned = r2(g.lines.reduce((s, l) => s + lineMonth(plan, l, scenarioId, month), 0));
    return { group: g, planned, actual: actualFor(data, postings, g, from, to) };
  });
}

export function trackRange(plan, data, postings, scenarioId, fromMonth, toMonth) {
  const months = planMonths(plan).filter(m => m >= fromMonth && m <= toMonth);
  if (!months.length) return [];
  const from = `${months[0]}-01`, to = monthEnd(`${months[months.length - 1]}-01`);
  return trackingGroups(plan).map(g => {
    const planned = r2(months.reduce((s, m) => s + g.lines.reduce((a, l) => a + lineMonth(plan, l, scenarioId, m), 0), 0));
    return { group: g, planned, actual: actualFor(data, postings, g, from, to) };
  });
}

// ---------- spreadsheet importer ----------
// Reads a workbook laid out like the family's "Cashflow forecast" file:
// an Assumptions sheet (growth inputs, start dates, opening cash, then a
// line-item table with Budget 1 / Budget 2 annual bases) and a Project
// Cashflows sheet (one row per capital flow, months across).
const norm = s => String(s ?? '').trim();
const findRow = (cells, col, re, from = 1, to = 200) => { for (let r = from; r <= to; r++) if (re.test(norm(cells[`${col}${r}`]?.v))) return r; return null; };
const growthFrom = (cell, basis, inputs) => {
  const f = cell?.f || '', b = norm(basis).toLowerCase();
  const ref = f.replace(/\$/g, '').match(/^=?B(\d+)$/);
  if (ref) { const key = inputs[Number(ref[1])]; if (key) return key; }
  if (/rental/.test(b)) return 'rental';
  if (/rates|insurance/.test(b)) return 'rates';
  if (/general|inflation/.test(b)) return 'general';
  const n = Number(cell?.v) || 0;
  return n ? n : 'flat';
};

export function planFromWorkbook(wb) {
  const A = wb.sheets[wb.names.find(n => /assumption/i.test(n))];
  if (!A) throw new Error('No "Assumptions" sheet found');
  const inputs = {}; const growth = { general: 0, rates: 0, rental: 0 }; const starts = {};
  let openingCash = 0, openingNote = '';
  const header = findRow(A, 'A', /^line item/i) || 12;
  for (let r = 1; r < header; r++) {
    const label = norm(A[`A${r}`]?.v).toLowerCase(), v = A[`B${r}`]?.v;
    if (!label) continue;
    if (/inflation/.test(label)) { growth.general = Number(v) || 0; inputs[r] = 'general'; }
    else if (/rates|insurance/.test(label)) { growth.rates = Number(v) || 0; inputs[r] = 'rates'; }
    else if (/rental/.test(label)) { growth.rental = Number(v) || 0; inputs[r] = 'rental'; }
    else if (/opening cash/.test(label)) { openingCash = Number(v) || 0; openingNote = norm(A[`F${r}`]?.v); }
    else if (/start/.test(label)) starts[r] = typeof v === 'number' ? excelDate(v) : null;
  }
  const scen = [norm(A[`B${header}`]?.v) || 'Budget 1', norm(A[`C${header}`]?.v) || 'Budget 2'].map(s => s.replace(/\s*annual.*$/i, '').replace(/\(.*\)/, '').trim());
  const baseYear = Number((norm(A[`B${header}`]?.v).match(/(20\d\d)/) || [])[1]) || 2026;
  const lines = []; let kind = null;
  for (let r = header + 1; r <= header + 120; r++) {
    const name = norm(A[`A${r}`]?.v);
    if (!name) continue;
    if (/^income$/i.test(name)) { kind = 'income'; continue; }
    if (/^expenses?$/i.test(name)) { kind = 'expense'; continue; }
    if (/^sources|^notes/i.test(name)) break;
    if (!kind) continue;
    const b1 = Number(A[`B${r}`]?.v) || 0, b2 = Number(A[`C${r}`]?.v) || 0;
    if (typeof A[`B${r}`]?.v !== 'number' && typeof A[`C${r}`]?.v !== 'number') continue;
    const e = A[`E${r}`];
    let start = null;
    if (e) { const ref = (e.f || '').replace(/\$/g, '').match(/^=?B(\d+)$/); start = ref && starts[Number(ref[1])] ? starts[Number(ref[1])] : (typeof e.v === 'number' ? excelDate(e.v) : null); }
    lines.push({ id: uid(), name, kind, amounts: { b1, b2 }, growth: growthFrom(A[`D${r}`], A[`F${r}`]?.v, inputs), start: start ? start.slice(0, 7) : null, note: norm(A[`F${r}`]?.v), accountIds: [] });
  }
  if (!lines.length) throw new Error('No line items found on the Assumptions sheet');

  // Projects
  const projects = []; let start = null, months = 36;
  const Pn = wb.names.find(n => /project/i.test(n));
  const PS = Pn ? wb.sheets[Pn] : null;
  if (PS) {
    const mRow = findRow(PS, 'A', /^month$/i) || 4;
    const first = PS[`B${mRow}`]?.v;
    start = typeof first === 'number' ? excelDate(first).slice(0, 7) : null;
    let n = 0; while (n < 120 && (PS[`${colName(n + 1)}${mRow}`]?.v != null) && !/total/i.test(norm(PS[`${colName(n + 1)}${mRow}`]?.v))) n++;
    if (n) months = n;
    for (let r = mRow + 1; r <= mRow + 60; r++) {
      const name = norm(PS[`A${r}`]?.v);
      if (!name || /^total/i.test(name)) { if (/^total/i.test(name)) break; continue; }
      const flows = [];
      for (let i = 0; i < months; i++) {
        const v = Number(PS[`${colName(i + 1)}${r}`]?.v) || 0;
        if (v) flows.push({ id: uid(), month: ym(addMonths(`${start}-01`, i)), amount: v });
      }
      projects.push({ id: uid(), name: name.replace(/\s*\(enter here\)/i, ''), flows });
    }
  }
  if (!start) {
    const mS = wb.sheets[wb.names.find(n => /monthly/i.test(n))];
    const v = mS?.B4?.v; start = typeof v === 'number' ? excelDate(v).slice(0, 7) : `${baseYear + 1}-01`;
  }
  const notesSheet = wb.sheets[wb.names.find(n => /summary/i.test(n))];
  const description = norm(notesSheet?.A2?.v);
  return {
    plan: {
      id: uid(), name: norm(notesSheet?.A1?.v) || 'Cashflow plan', description, baseYear, start, months, openingCash, openingNote, growth,
      scenarios: [{ id: 'b1', name: scen[0] }, { id: 'b2', name: scen[1] }], active: 'b1', lines, projects, imported: new Date().toISOString(),
    },
    check: summaryCheck(wb),
  };
}

// The spreadsheet's own Summary closing cash per year (cached values), to prove the import matches
function summaryCheck(wb) {
  const S = wb.sheets[wb.names.find(n => /summary/i.test(n))];
  if (!S) return null;
  const r = findRow(S, 'A', /^closing cash$/i, 1, 40);
  const yr = findRow(S, 'A', /annual summary/i, 1, 20);
  if (!r || !yr) return null;
  const out = { b1: {}, b2: {} };
  for (const [col, sc] of [['B', 'b1'], ['C', 'b1'], ['D', 'b1'], ['F', 'b2'], ['G', 'b2'], ['H', 'b2']]) {
    const y = Number(S[`${col}${yr}`]?.v), v = S[`${col}${r}`]?.v;
    if (y && typeof v === 'number') out[sc][y] = v;
  }
  return out;
}

export function verifyImport(plan, check) {
  if (!check) return null;
  const rows = [];
  for (const sc of ['b1', 'b2']) for (const a of annualSummary(plan, sc)) {
    const want = check[sc]?.[a.year]; if (want == null) continue;
    rows.push({ scenario: sc, year: a.year, ours: a.closing, theirs: r2(want), ok: Math.abs(a.closing - want) < 1 });
  }
  return { rows, ok: rows.length > 0 && rows.every(r => r.ok) };
}

// ---------- matching plan lines to the chart of accounts ----------
const INCOME_MAP = [[/salar|wage/i, 'a200'], [/^other( income)?$/i, 'a260'], [/pension|super/i, 'a205'], [/dividend/i, 'a230']];
const EXPENSE_MAP = [
  [/donation/i, 'a456'], [/power|gas|electric/i, 'a412'], [/life insurance|health insurance/i, 'a420'], [/medical|doctor|dental/i, 'a424'],
  [/phone|mobile|internet/i, 'a416'], [/petrol|fuel|transport/i, 'a436'], [/grocer/i, 'a400'], [/restaurant|dining|takeaway/i, 'a404'],
  [/school|education|tuition/i, 'a428'], [/activit|childcare/i, 'a432'], [/beauty|hair/i, 'a464'], [/cloth|present/i, 'a448'],
  [/holiday|travel/i, 'a444'], [/subscription/i, 'a452'], [/accommodation|accomdation|\brent\b/i, 'a408'], [/accounts\b|accountan/i, 'a340'],
  [/visa|kitas/i, 'a480'], [/pet\b|vet\b/i, 'a468'],
];
const STOP = new Set(['rental', 'rent', 'income', 'the', 'and', 'property', 'road', 'rd', 'street', 'st']);

// Suggest accounts; returns [{ line, accountId | null, create: {name,type,ird} | null }]
export function suggestAccounts(data, plan) {
  const has = id => (data.accounts || []).some(a => a.id === id && !a.archived);
  const propWords = new Set();
  for (const l of plan.lines) if (l.kind === 'income' && /rent/i.test(l.name)) for (const w of l.name.toLowerCase().split(/[^a-z]+/)) if (w.length > 3 && !STOP.has(w)) propWords.add(w);
  const isProp = name => [...propWords].some(w => name.toLowerCase().includes(w)) || /tenan/i.test(name);
  return plan.lines.map(line => {
    let id = null, create = null;
    if (line.kind === 'income') {
      id = INCOME_MAP.find(([re]) => re.test(line.name))?.[1] || null;
      if (!id) create = /rent/i.test(line.name) ? { type: 'revenue', ird: 'rental' } : /interest/i.test(line.name) ? { type: 'other_income', ird: 'interest' } : { type: 'revenue' };
    } else {
      if (propWords.size && /^rates$/i.test(line.name.trim())) id = 'a304';
      if (!id && isProp(line.name)) id = /rates/i.test(line.name) ? 'a304' : /insur/i.test(line.name) ? 'a308' : /tenan|manage/i.test(line.name) ? 'a316' : /interest/i.test(line.name) ? 'a300' : /repair|mainten/i.test(line.name) ? 'a312' : null;
      if (!id) id = EXPENSE_MAP.find(([re]) => re.test(line.name))?.[1] || null;
      if (!id) create = /repayment|loan/i.test(line.name) ? { type: 'liability' } : /interest|mortgage/i.test(line.name) ? { type: 'expense' } : { type: 'expense', ird: 'private' };
    }
    if (id && !has(id)) { id = null; create = create || { type: line.kind === 'income' ? 'revenue' : 'expense' }; }
    if (create) create.name = line.name;
    return { line, accountId: id, create };
  });
}

export function nextCode(data, type) {
  const ranges = { revenue: [261, 299], other_income: [261, 299], expense: [491, 599], liability: [911, 949] };
  const [a, b] = ranges[type] || [491, 599];
  for (let n = a; n <= b; n++) if (!data.accounts.some(x => x.code === String(n))) return String(n);
  return String(b + 1);
}
