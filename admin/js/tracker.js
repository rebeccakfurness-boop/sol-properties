// Budget tracker: the family's "Personal Budget" spreadsheet (annual budget per
// line, monthly actuals) kept up to date from coded bank statements.
// Pure logic — no DOM — so it can be unit tested.
import { r2, uid, balances, byId, monthEnd, addMonths, todayISO, ACCOUNT_TYPES } from './ledger.js';
import { excelDate } from './xlsx.js';

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec'];
const monthIndex = s => { const t = String(s || '').trim().toLowerCase().replace(/[^a-z]/g, ''); if (t.length < 3) return -1; const i = MONTHS.indexOf(t.slice(0, 3)); return i >= 0 && (t.length === 3 || 'january february march april may june july august september october november december'.split(' ')[i].startsWith(t)) ? i : -1; };
const colIdx = c => [...c].reduce((n, ch) => n * 26 + ch.charCodeAt(0) - 64, 0);
const colName = i => { let s = ''; while (i > 0) { const m = (i - 1) % 26; s = String.fromCharCode(65 + m) + s; i = Math.floor((i - 1) / 26); } return s; };
const cellsByRow = sheet => {
  const rows = {};
  for (const [ref, c] of Object.entries(sheet)) { const m = /^([A-Z]+)(\d+)$/.exec(ref); if (m) (rows[m[2]] = rows[m[2]] || {})[m[1]] = c; }
  return rows;
};
const text = c => (c && typeof c.v === 'string' ? c.v.trim() : '');
const num = c => (c && typeof c.v === 'number' && isFinite(c.v) ? c.v : null);
export const norm = s => String(s || '').toLowerCase().replace(/[^a-z0-9]+/g, '');
export const ym = (y, m) => `${y}-${String(m + 1).padStart(2, '0')}`;
export const monthsOf = p => Array.from({ length: p.months }, (_, i) => addMonths(p.start + '-01', i).slice(0, 7));

// Simple sums like "120+80-15.5" (as typed in the spreadsheet). No eval.
export function evalSum(s) {
  const t = String(s ?? '').replace(/[\s,$]/g, '').replace(/^=/, '');
  if (t === '') return null;
  if (!/^[-+]?(\d+(\.\d*)?|\.\d+)([-+*/](\d+(\.\d*)?|\.\d+))*$/.test(t)) return NaN;
  const toks = t.match(/[-+]?(\d+(\.\d*)?|\.\d+)|[*/]/g);
  // handle * and / first, then add
  const terms = []; let op = null;
  for (const k of toks) {
    if (k === '*' || k === '/') { op = k; continue; }
    const v = Number(k);
    if (op) { const last = terms.pop(); terms.push(op === '*' ? last * v : last / v); op = null; } else terms.push(v);
  }
  return r2(terms.reduce((a, b) => a + b, 0));
}

// ---------- reading the workbook ----------
// Every sheet titled "Personal Budget YYYY" with month columns becomes a period.
export function periodsFromWorkbook(wb) {
  const out = [];
  for (const name of wb.names) {
    const S = wb.sheets[name], rows = cellsByRow(S);
    const title = text(S.A1);
    if (!/budget/i.test(title) && !/^\d{4}/.test(name)) continue;
    const year = Number((/(\d{4})/.exec(title) || /(\d{4})/.exec(name) || [])[1]);
    if (!year) continue;
    // header row: contains 'annual' and at least 3 month names
    let hr = null, monthCols = [], annualCol = null, monthlyCol = null;
    for (let r = 1; r <= 8 && !hr; r++) {
      const row = rows[r] || {};
      const mc = Object.entries(row).filter(([c, v]) => colIdx(c) > 2 && monthIndex(text(v)) >= 0).sort((a, b) => colIdx(a[0]) - colIdx(b[0]));
      const an = Object.entries(row).find(([, v]) => /annual/i.test(text(v)));
      if (mc.length >= 3 && an) {
        hr = r; annualCol = an[0];
        monthlyCol = Object.entries(row).find(([, v]) => /monthly/i.test(text(v)))?.[0] || null;
        // keep the first run of consecutive month columns
        monthCols = [mc[0]];
        for (let i = 1; i < mc.length; i++) { if (colIdx(mc[i][0]) === colIdx(monthCols.at(-1)[0]) + 1) monthCols.push(mc[i]); else break; }
      }
    }
    if (!hr) continue;
    const firstM = monthIndex(text(monthCols[0][1]));
    const start = ym(year, firstM);
    const months = Array.from({ length: monthCols.length }, (_, i) => addMonths(start + '-01', i).slice(0, 7));
    const cols = monthCols.map(([c]) => c);
    const noteCol = colName(colIdx(annualCol) + 1);
    const period = { id: uid(), name: title || name, sheet: name, start, months: months.length, lines: [], checks: [], totals: {} };
    let kind = /income/i.test(text(rows[hr]?.A)) ? 'income' : null;
    const lastRow = Math.max(...Object.keys(rows).map(Number));
    let mode = 'lines';
    for (let r = hr + 1; r <= lastRow; r++) {
      const row = rows[r] || {}, a = text(row.A);
      if (mode === 'lines') {
        if (/^income$/i.test(a)) { kind = 'income'; continue; }
        if (/^expenses?$/i.test(a)) { kind = 'expense'; continue; }
        if (/^net cash/i.test(a)) { mode = 'after'; continue; }
        if (!a) {
          // a totals row: remember the sheet's own monthly totals for checking
          if (kind && !period.totals[kind] && cols.some(c => num(row[c]) !== null)) period.totals[kind] = Object.fromEntries(cols.map((c, i) => [months[i], num(row[c]) || 0]));
          continue;
        }
        if (!kind) continue;
        const actual = {};
        cols.forEach((c, i) => {
          const v = num(row[c]); if (v === null || v === 0) return;
          const f = row[c].f && /^[\d.+\-*/() ]+$/.test(row[c].f) && /[+\-*/]/.test(row[c].f.replace(/^-/, '')) ? row[c].f : undefined;
          actual[months[i]] = f ? { v: r2(v), f } : { v: r2(v) };
        });
        const annual = num(row[annualCol]);
        const note = text(row[noteCol]);
        period.lines.push({ id: uid(), name: a.replace(/\s+/g, ' '), kind, annual: annual === null ? 0 : r2(annual), note: note || undefined, actual });
      } else if (/to accountant/i.test(a)) mode = 'checks';
      else if (mode === 'checks') {
        if (!a) continue;
        const done = months.filter((m, i) => /^(y|yes|done|✓|x)$/i.test(text(row[cols[i]])));
        period.checks.push({ name: a, months: done });
      }
    }
    // months the spreadsheet actually has figures for
    period.filled = months.filter(m => period.lines.some(l => l.actual[m]));
    if (period.lines.length) out.push(period);
  }
  out.sort((a, b) => b.start.localeCompare(a.start));
  return out;
}

// Prove the import: monthly income and expense totals vs the sheet's own total rows
export function verifyPeriod(p) {
  const rows = [];
  for (const kind of ['income', 'expense']) {
    const want = p.totals[kind]; if (!want) continue;
    for (const m of monthsOf(p)) {
      const ours = r2(p.lines.filter(l => l.kind === kind).reduce((s, l) => s + (l.actual[m]?.v || 0), 0));
      rows.push({ kind, month: m, ours, theirs: r2(want[m] || 0), ok: Math.abs(ours - (want[m] || 0)) < 0.5 });
    }
  }
  return { rows, ok: rows.length > 0 && rows.every(r => r.ok) };
}

// Statement of position → net worth items
export function positionFromWorkbook(wb) {
  const name = wb.names.find(n => /^sop$|statement of position/i.test(n.trim()));
  if (!name) return null;
  const S = wb.sheets[name], rows = cellsByRow(S);
  let hr = null, cols = {};
  for (const [r, row] of Object.entries(rows)) {
    const e = Object.entries(row);
    const a = e.find(([, v]) => /^assets$/i.test(text(v))), val = e.find(([, v]) => /^value$/i.test(text(v)));
    if (a && val) { hr = Number(r); cols = { name: a[0], value: val[0], lender: e.find(([, v]) => /liabilit/i.test(text(v)))?.[0], loan: e.find(([, v]) => /^loan/i.test(text(v)))?.[0], entity: e.find(([, v]) => /^entity/i.test(text(v)))?.[0] }; break; }
  }
  if (!hr) return null;
  const dateCell = Object.values(rows[2] || {}).find(c => typeof c.v === 'number' && c.v > 30000);
  const asOf = dateCell ? excelDate(dateCell.v) : todayISO();
  const items = [];
  const noteCol = cols.entity ? colName(colIdx(cols.entity) + 2) : null;
  for (let r = hr + 1; r < hr + 40; r++) {
    const row = rows[r] || {};
    const nm = text(row[cols.name]);
    if (/^total/i.test(nm) || Object.values(row).some(c => /^total/i.test(text(c)))) break;
    if (!nm) continue;
    const entity = cols.entity ? text(row[cols.entity]) : '';
    const note = noteCol ? text(row[noteCol]) : '';
    const v = num(row[cols.value]);
    if (v && !/^cash$/i.test(nm)) items.push({ kind: 'asset', name: nm, value: r2(v), notes: [entity && `Held by ${entity}`, note].filter(Boolean).join(' · ') });
    const loan = cols.loan ? num(row[cols.loan]) : null;
    if (loan) { const lender = cols.lender ? text(row[cols.lender]) : ''; items.push({ kind: 'liability', name: lender ? `${lender} — ${nm}` : `Loan — ${nm}`, value: r2(loan), notes: entity ? `Held by ${entity}` : '' }); }
  }
  return { asOf, items, sheet: name };
}

// ---------- coding: budget lines → chart of accounts and tax entity ----------
// [pattern, kind, existing account id | null, new account {type, ird}, entity, rule keywords]
const NZ_RENTAL = 'trust';
const MAP = [
  [/salar|wage/i, 'income', 'a200', { type: 'revenue', ird: 'salary' }, null, 'salary|wages|payroll'],
  [/interest|investment/i, 'income', null, { type: 'other_income', ird: 'interest' }, 'mark?', ''],
  [/rent|rental/i, 'income', null, { type: 'revenue', ird: 'rental', rental: true }, NZ_RENTAL, ''],
  [/dividend|share/i, 'income', 'a230', { type: 'revenue', ird: 'dividends' }, 'joint', 'dividend'],
  [/^other/i, 'income', 'a260', { type: 'revenue', ird: 'other' }, 'joint', ''],
  [/interest|mortgage/i, 'expense', 'a300', { type: 'expense', ird: 'rental_exp' }, NZ_RENTAL, 'loan interest|interest charged|debit interest|home loan'],
  [/rates/i, 'expense', 'a304', { type: 'expense', ird: 'rental_exp' }, NZ_RENTAL, 'auckland council|council rates|watercare'],
  [/(house|home|landlord|building|rental).*insurance/i, 'expense', 'a308', { type: 'expense', ird: 'rental_exp' }, NZ_RENTAL, 'aa insurance|ami insurance|state insurance|tower insurance|vero|initio|fmg'],
  [/tenancy|letting|property manag/i, 'expense', 'a316', { type: 'expense', ird: 'rental_exp' }, NZ_RENTAL, 'property management|tenancy|letting fee|barfoot|quinovic|harcourts'],
  [/bft|trust.*(account|fee)|accountan/i, 'expense', 'a340', { type: 'expense', ird: 'deductible' }, 'trust?', 'chartered accountant'],
  [/donation|tithe|church/i, 'expense', 'a456', { type: 'expense', ird: 'private' }, 'joint', 'donation|church|tithe|world vision|red cross|unicef'],
  [/life insurance/i, 'expense', 'a420', { type: 'expense', ird: 'private' }, 'joint', 'partners life|fidelity life|aia nz|asteron|life insurance'],
  [/health insurance|epat|expat/i, 'expense', null, { type: 'expense', ird: 'private', name: 'Health insurance (expat)' }, 'joint', 'nib|southern cross|cigna|allianz care|bupa'],
  [/accom|^rent\b|rent\s*-|house rent/i, 'expense', 'a408', { type: 'expense', ird: 'private' }, 'joint', 'sewa rumah|house rent'],
  [/power|gas|electric/i, 'expense', 'a412', { type: 'expense', ird: 'private' }, 'joint', 'pln|token listrik|mercury|genesis|contact energy|meridian'],
  [/medical|doctor|dental|pharm/i, 'expense', 'a424', { type: 'expense', ird: 'private' }, 'joint', 'pharmacy|chemist|apotek|kimia farma|klinik|clinic|hospital|rumah sakit|siloam|bimc|dental|doctor'],
  [/phone|mobile/i, 'expense', 'a416', { type: 'expense', ird: 'private' }, 'joint', 'spark|one nz|2degrees|skinny|telkomsel|indosat|xl axiata|smartfren|pulsa'],
  [/internet|wifi/i, 'expense', null, { type: 'expense', ird: 'private', name: 'Internet' }, 'joint', 'biznet|indihome|starlink|myrepublic|orcon|slingshot'],
  [/petrol|fuel/i, 'expense', 'a436', { type: 'expense', ird: 'private' }, 'joint', 'pertamina|spbu|shell|z energy|bp connect|mobil|caltex|gull|waitomo'],
  [/transport|taxi|parking/i, 'expense', null, { type: 'expense', ird: 'private', name: 'Transport (taxis, ferries, parking)' }, 'joint', 'gojek|bluebird|uber trip|fast boat|ferry|parking|at hop|airport'],
  [/truck|car loan|vehicle.*(repay|loan)|repayment/i, 'expense', null, { type: 'liability', name: 'Vehicle loan (truck)' }, 'joint', 'toyota finance|udc finance|motor finance'],
  [/grocer|supermarket/i, 'expense', 'a400', { type: 'expense', ird: 'private' }, 'joint', 'countdown|woolworths|new world|pak n save|paknsave|four square|fresh choice|pepito|indomaret|alfamart|hypermart|lotte mart|grand lucky|bintang supermarket|frestive|coco mart|grabmart'],
  [/restaurant|dining|takeaway|eating/i, 'expense', 'a404', { type: 'expense', ird: 'private' }, 'joint', 'grabfood|gofood|uber eats|ubereats|mcdonald|kfc|burger king|subway|domino|starbucks|cafe|coffee|restaurant|resto|warung|bistro|bakery'],
  [/school|education|tuition/i, 'expense', 'a428', { type: 'expense', ird: 'private' }, 'joint', 'school|sekolah|tuition'],
  [/activit|childcare|\bsports?\b/i, 'expense', 'a432', { type: 'expense', ird: 'private' }, 'joint', 'gym|surf|dive|diving|massage|spa |yoga|pilates|fitness|crossfit'],
  [/beauty|hair|barber/i, 'expense', 'a464', { type: 'expense', ird: 'private' }, 'joint', 'salon|hair|barber|nail|beauty'],
  [/cloth|present|gift/i, 'expense', 'a448', { type: 'expense', ird: 'private' }, 'joint', 'h&m|zara|uniqlo|kmart|farmers|cotton on|rip curl|billabong'],
  [/equipment|toko|diy|household|furnish|house equip/i, 'expense', 'a460', { type: 'expense', ird: 'private' }, 'joint', 'mitra10|mitra 10|ace hardware|bunnings|mitre 10|toko bangunan|depo bangunan|ikea|the warehouse|briscoes'],
  [/repair|maint/i, 'expense', null, { type: 'expense', ird: 'private', name: 'Repairs & maintenance (home)' }, 'joint', ''],
  [/holiday|travel/i, 'expense', 'a444', { type: 'expense', ird: 'private' }, 'joint', 'airbnb|booking.com|agoda|expedia|air new zealand|jetstar|qantas|virgin aus|airasia|garuda|lion air|batik air|singapore air|traveloka|tiket.com|hotel|resort'],
  [/visa|passport|immigra/i, 'expense', 'a480', { type: 'expense', ird: 'private' }, 'joint', 'imigrasi|immigration|kitas|vfs|passport'],
  [/subscri/i, 'expense', 'a452', { type: 'expense', ird: 'private' }, 'joint', 'spotify|netflix|xero|apple.com|icloud|youtube|disney|google storage|microsoft|adobe|canva|openai|chatgpt|amazon prime|kajabi|wix'],
  [/keeper|cleaner|nanny|maid/i, 'expense', null, { type: 'expense', ird: 'private', name: 'House keeper' }, 'joint', 'housekeeper|pembantu'],
  [/cash|misc/i, 'expense', 'a490', { type: 'expense', ird: 'private' }, 'joint', 'atm|cash withdrawal|tarik tunai'],
  [/^tax$|income tax|ird/i, 'expense', 'a476', { type: 'expense', ird: 'tax' }, 'joint', 'inland revenue'],
  [/legal|lawyer|solicitor/i, 'expense', null, { type: 'expense', ird: 'private', name: 'Legal fees' }, 'joint', 'lawyer|solicitor|notaris|notary'],
  [/bank fee/i, 'expense', 'a472', { type: 'expense', ird: 'private' }, 'joint', 'account fee|monthly fee|card fee'],
];

const RANGES = { revenue: [261, 299], other_income: [241, 249], expense: [491, 599], liability: [911, 949] };
export function nextCode(data, type, taken = new Set()) {
  const [a, b] = RANGES[type] || RANGES.expense;
  for (let n = a; n <= b; n++) { const c = String(n); if (!taken.has(c) && !data.accounts.some(x => x.code === c)) return c; }
  return String(b + 1);
}

// For each line: { accountId | null, create: {name,type,ird} | null, entityId, rule, check: [why to double-check] }
export function suggestCoding(data, lines) {
  const used = new Set();
  const ents = new Set((data.entities || []).map(e => e.id));
  const hasTrust = ents.has('trust');
  const hasRental = lines.some(l => l.kind === 'income' && /rent/i.test(l.name));
  const key = s => norm(s).replace(/s$/, '');
  const byName = new Map(data.accounts.filter(a => !a.archived && a.type !== 'bank').map(a => [key(a.name), a]));
  return lines.map(line => {
    const check = [];
    const m = MAP.find(([re, kind]) => kind === line.kind && re.test(line.name));
    let entityId = m?.[4] || 'joint';
    if (entityId.endsWith('?')) { const who = entityId.slice(0, -1); entityId = who === 'mark' ? (/mark/i.test(line.name) ? 'mark' : 'joint') : who; }
    if (line.kind === 'income' && /\bliz\b|elizabeth/i.test(line.name)) entityId = 'liz';
    if (line.kind === 'income' && /\bmark\b/i.test(line.name)) entityId = 'mark';
    const rentalCost = m && m[3].ird === 'rental_exp';
    if (rentalCost && !hasRental) { entityId = 'joint'; }
    if (entityId === 'trust' && !hasTrust) entityId = 'joint';
    if (entityId === 'trust') check.push('Coded to the Berryman Family Trust because the rental property is held by the trust');
    let accountId = null, create = null;
    const same = byName.get(key(line.name));
    if (same && !used.has(same.id)) accountId = same.id;
    else if (m && m[2] && (!rentalCost || hasRental) && byId(data.accounts, m[2]) && !used.has(m[2])) accountId = m[2];
    else if (m) create = { name: m[3].name || line.name, type: m[3].type, ird: m[3].type === 'liability' ? undefined : (rentalCost && !hasRental ? 'private' : m[3].ird) };
    else create = { name: line.name, type: line.kind === 'income' ? 'revenue' : 'expense', ird: line.kind === 'income' ? 'other' : 'private' };
    if (create?.ird === 'rental' && create.name === line.name) create.name = `Rental income — ${line.name.replace(/^rental\s*[-–—:]\s*/i, '')}`;
    if (create) { const ex = byName.get(key(create.name)); if (ex && !used.has(ex.id)) { accountId = ex.id; create = null; } }
    if (accountId) used.add(accountId);
    if (!m) check.push('No standard category matched — check the account and whether it is tax deductible');
    if (m && m[3].type === 'liability') check.push('Loan repayments reduce the loan balance; they are not an expense on the tax return');
    let rule = m?.[5] || '';
    let amount;
    // Rent at a fixed weekly amount: "Rental - Elm St $500" → match that amount
    const amt = /\$\s?(\d+(?:\.\d+)?)/.exec(line.name);
    if (line.kind === 'income' && /rent/i.test(line.name) && amt) { amount = Number(amt[1]); rule = rule || ''; }
    const ird = m && m[3].type !== 'liability' ? (rentalCost && !hasRental ? 'private' : m[3].ird) : null;
    return { line, accountId, create, entityId, rule, amount, check, ird };
  });
}

// Bank / card / cash accounts named in the "To accountant" checklist
export function guessBank(name) {
  const n = name.toLowerCase();
  const idr = /cimb|bca|mandiri|\bbri\b|\bbni\b|permata|jago/.test(n);
  const kind = /cash/.test(n) ? 'cash' : /wise|paypal/.test(n) ? 'wallet' : /card|credit/.test(n) && !/wise/.test(n) ? 'card' : 'bank';
  const entityId = /\bmark\b|\bmb\b/.test(n) ? 'mark' : /\bliz\b|elizabeth/.test(n) ? 'liz' : 'joint';
  const institution = (/(bnz|asb|anz|westpac|kiwibank|wise|cimb|bca|mandiri|bri|bni)/i.exec(name) || [])[1]?.toUpperCase().replace('WISE', 'Wise') || '';
  return { name, currency: idr || kind === 'cash' ? 'IDR' : 'NZD', kind, entityId, institution };
}

// ---------- tracking ----------
export const lineAccounts = l => (l.accountId ? [l.accountId] : []);

function accountMovement(data, bal, accountId, kind) {
  const v = bal[accountId] || 0;
  const a = byId(data.accounts, accountId);
  const credit = kind === 'income' || (a && ACCOUNT_TYPES[a.type]?.group === 'income');
  return r2(credit ? -v : v);
}

// Is a month's actual taken from the books (coded bank lines) or the spreadsheet figures?
export function monthSource(tr, data, period, m) {
  const o = tr.monthSource?.[m];
  if (o) return o;
  const hasManual = period.lines.some(l => l.actual?.[m]);
  if (!hasManual) return 'books';
  const coded = (data.bankTx || []).some(t => t.status === 'reconciled' && t.date.startsWith(m));
  return coded ? 'books' : 'manual';
}

// The whole grid for one period: per line, per month actuals with their source
export function grid(data, postings, tr, period, { through } = {}) {
  const months = monthsOf(period);
  const src = Object.fromEntries(months.map(m => [m, monthSource(tr, data, period, m)]));
  const bals = Object.fromEntries(months.map(m => [m, src[m] === 'books' ? balances(postings, { from: m + '-01', to: monthEnd(m + '-01') }) : null]));
  const now = (through || todayISO().slice(0, 7));
  const elapsed = months.filter(m => m <= now).length;
  const rows = period.lines.map(l => {
    const values = months.map(m => src[m] === 'manual' ? (l.actual?.[m]?.v || 0) : (l.accountId ? accountMovement(data, bals[m], l.accountId, l.kind) : 0));
    const toDate = r2(values.reduce((s, v, i) => s + (months[i] <= now ? v : 0), 0));
    const budgetToDate = r2((Number(l.annual) || 0) / 12 * elapsed);
    const variance = r2(l.kind === 'income' ? toDate - budgetToDate : budgetToDate - toDate);
    return { line: l, values, toDate, budgetToDate, monthly: r2((Number(l.annual) || 0) / 12), variance };
  });
  const sum = (kind, f) => r2(rows.filter(r => r.line.kind === kind).reduce((s, r) => s + f(r), 0));
  const col = kind => months.map((_, i) => r2(rows.filter(r => r.line.kind === kind).reduce((s, r) => s + r.values[i], 0)));
  const income = col('income'), expense = col('expense');
  return {
    months, src, rows, elapsed, through: now,
    income, expense, net: months.map((_, i) => r2(income[i] - expense[i])),
    totals: {
      annualIncome: sum('income', r => Number(r.line.annual) || 0), annualExpense: sum('expense', r => Number(r.line.annual) || 0),
      incomeToDate: sum('income', r => r.toDate), expenseToDate: sum('expense', r => r.toDate),
      incomeBudgetToDate: sum('income', r => r.budgetToDate), expenseBudgetToDate: sum('expense', r => r.budgetToDate),
    },
  };
}

// Statement status per bank account and month: imported? all coded? sent to the accountant?
export function statementStatus(data, months) {
  const log = data.statementLog || {};
  return (data.bankAccounts || []).filter(b => !b.archived).map(b => ({
    bank: b,
    months: months.map(m => {
      const tx = (data.bankTx || []).filter(t => t.bankAccountId === b.id && t.date.startsWith(m));
      const uncoded = tx.filter(t => t.status !== 'reconciled').length;
      return { month: m, imported: tx.length, uncoded, sent: !!log[b.id]?.[m]?.sent };
    }),
  }));
}

// Spending in the last N days per line (for the weekly check-in)
export function recentByLine(data, postings, period, days = 7, today = todayISO()) {
  const from = new Date(today); from.setDate(from.getDate() - days + 1);
  const f = from.toISOString().slice(0, 10);
  const bal = balances(postings, { from: f, to: today });
  return period.lines.filter(l => l.accountId).map(l => ({ line: l, amount: accountMovement(data, bal, l.accountId, l.kind) })).filter(x => x.amount);
}
