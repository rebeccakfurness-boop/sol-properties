import { test } from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../admin/js/ledger.js';
import { presetFor, migrate } from '../admin/js/presets.js';
import { parseCSV, parseAmount, parseDate, suggestMapping, rowsFromCSV, parseOFX, parseQIF } from '../admin/js/importers.js';

function setup(dash = 'dsl') {
  const d = presetFor(dash);
  d.accounts.push({ id: 'bank1', code: '090', name: 'BCA', type: 'bank' });
  d.bankAccounts.push({ id: 'b1', name: 'BCA', currency: 'IDR', openingBalance: 1000000, openingDate: '2026-01-01', ledgerAccountId: 'bank1' });
  d.contacts.push({ id: 'c1', name: 'Smith Holdings' });
  return d;
}

test('presets have the system accounts the ledger needs', () => {
  for (const dash of ['dsl', 'villa', 'family']) {
    const d = presetFor(dash);
    for (const s of ['ar', 'ap', 'tax', 'retained', 'opening', 'transfer']) assert.ok(L.sysAccount(d, s), `${dash} missing ${s}`);
    assert.equal(new Set(d.accounts.map(a => a.id)).size, d.accounts.length, 'unique account ids');
  }
});

test('migrate keeps data and adds new keys', () => {
  const d = setup();
  delete d.goals;
  const m = migrate(d, 'dsl');
  assert.deepEqual(m.goals, []);
  assert.equal(m.bankAccounts.length, 1);
});

test('categorised bank line with inclusive tax posts balanced entries', () => {
  const d = setup();
  d.bankTx.push({ id: 't1', bankAccountId: 'b1', date: '2026-02-01', description: 'Client payment', amount: 1110000, status: 'reconciled', recon: { kind: 'categorise', accountId: 'a200', taxRateId: 'ppn11' } });
  d.bankTx.push({ id: 't2', bankAccountId: 'b1', date: '2026-02-03', description: 'Cement', amount: -200000, status: 'reconciled', recon: { kind: 'categorise', accountId: 'a300', taxRateId: 'none' } });
  d.bankTx.push({ id: 't3', bankAccountId: 'b1', date: '2026-02-04', description: 'Unknown', amount: -50000, status: 'unreconciled' });
  const P = L.buildPostings(d);
  assert.equal(L.r2(P.reduce((s, p) => s + p.amount, 0)), 0, 'ledger balances');
  const pl = L.profitAndLoss(d, P, '2026-01-01', '2026-12-31');
  assert.equal(pl.revenue, 1000000);
  assert.equal(pl.costOfSales, 200000);
  assert.equal(pl.netProfit, 800000);
  const bank = L.bankSummary(d, P)[0];
  assert.equal(bank.statement, 1000000 + 1110000 - 200000 - 50000);
  assert.equal(bank.books, 1000000 + 1110000 - 200000);
  assert.equal(bank.unreconciled, 1);
  assert.equal(L.cashOnHand(d, P), bank.statement);
  const tax = L.taxReport(d, P, '2026-02-01', '2026-02-28');
  assert.equal(tax.collected, 110000);
  assert.equal(tax.net, 110000);
  const bs = L.balanceSheet(d, P, '2026-12-31');
  assert.ok(bs.balanced, 'balance sheet balances');
});

test('invoice, payment, and reconciliation suggestion', () => {
  const d = setup();
  const inv = { id: 'i1', type: 'sale', number: 'DSL-1001', contactId: 'c1', date: '2026-03-01', dueDate: '2026-03-15', status: 'approved', taxMode: 'exclusive', currency: 'IDR',
    lines: [{ description: 'Progress claim 1', qty: 1, unitPrice: 5000000, accountId: 'a200', taxRateId: 'ppn11', projectId: 'p1' }], payments: [] };
  d.invoices.push(inv);
  assert.deepEqual(L.docTotals(d, inv), { net: 5000000, tax: 550000, total: 5550000, paid: 0, due: 5550000 });
  assert.equal(L.docStatus(d, inv, '2026-03-20'), 'overdue');
  const line = { id: 't9', bankAccountId: 'b1', date: '2026-03-18', description: 'TRF SMITH HOLDINGS DSL-1001', amount: 5550000, status: 'unreconciled' };
  d.bankTx.push(line);
  const s = L.reconcileSuggestions(d, line);
  assert.equal(s[0].kind, 'document');
  assert.equal(s[0].doc.id, 'i1');
  inv.payments.push({ id: 'pay1', date: line.date, amount: 5550000, bankAccountId: 'b1', bankTxId: 't9' });
  line.status = 'reconciled'; line.recon = { kind: 'payment', docType: 'invoice', docId: 'i1' };
  const P = L.buildPostings(d);
  assert.equal(L.r2(P.reduce((a, p) => a + p.amount, 0)), 0);
  assert.equal(L.docStatus(d, inv, '2026-03-20'), 'paid');
  assert.equal(L.bankSummary(d, P)[0].books, 1000000 + 5550000);
  const ar = L.sysAccount(d, 'ar');
  assert.equal(L.balances(P)[ar.id] || 0, 0);
  d.projects.push({ id: 'p1', name: 'Villa A', contractValue: 50000000, progressPct: 20, budget: [{ accountId: 'a300', amount: 10000000 }] });
  const ps = L.projectSummary(d, P, d.projects[0]);
  assert.equal(ps.revenue, 5000000);
  assert.equal(ps.invoiced, 5000000);
  assert.equal(ps.invoicedGross, 5550000);
  assert.equal(ps.received, 5550000);
  assert.equal(ps.outstanding, 0);
});

test('bill and aged payables', () => {
  const d = setup();
  d.invoices.push({ id: 'b1x', type: 'purchase', number: 'S-55', contactId: 'c1', date: '2026-01-10', dueDate: '2026-01-20', status: 'approved', taxMode: 'inclusive', lines: [{ qty: 1, unitPrice: 111000, accountId: 'a300', taxRateId: 'ppn11' }], payments: [] });
  const P = L.buildPostings(d);
  assert.equal(L.r2(P.reduce((a, p) => a + p.amount, 0)), 0);
  const ag = L.aged(d, 'purchase', '2026-03-01');
  assert.equal(ag.total, 111000);
  assert.equal(ag.totals[2], 111000); // 31–60 days overdue
  const tax = L.taxReport(d, P, '2026-01-01', '2026-01-31');
  assert.equal(tax.paid, 11000);
  assert.equal(tax.net, -11000);
});

test('forecast includes invoices, recurring items and lowest point', () => {
  const d = setup();
  d.recurring.push({ id: 'r1', name: 'Wages', amount: 300000, direction: 'out', frequency: 'monthly', nextDate: '2026-05-25' });
  d.invoices.push({ id: 'i2', type: 'sale', number: 'X', date: '2026-05-01', dueDate: '2026-06-10', status: 'approved', taxMode: 'exclusive', lines: [{ qty: 1, unitPrice: 500000, accountId: 'a200', taxRateId: 'none' }], payments: [] });
  const P = L.buildPostings(d);
  const f = L.forecast(d, P, { today: '2026-05-10', periods: 3, unit: 'month' });
  assert.equal(f.opening, 1000000);
  assert.equal(f.rows[0].out, 300000);
  assert.equal(f.rows[1].in, 500000);
  assert.equal(f.rows[2].closing, 1000000 - 300000 * 3 + 500000);
  assert.equal(f.lowest.closing, 600000);
});

test('recurring expansion and month maths', () => {
  assert.equal(L.addMonths('2026-01-31', 1), '2026-02-28');
  assert.deepEqual(L.expandRecurring({ nextDate: '2026-01-31', frequency: 'monthly' }, '2026-01-01', '2026-04-30'), ['2026-01-31', '2026-02-28', '2026-03-28', '2026-04-28']);
  assert.equal(L.fyStart('2026-03-10', 4), '2025-04-01');
});

test('tax obligations due dates', () => {
  const ob = { id: 'x', frequency: 'monthly', dueDay: 15 };
  const p = L.obligationPeriods(ob, '2026-11-20', 3);
  assert.deepEqual(p.find(x => x.period === '2026-10'), { period: '2026-10', due: '2026-11-15' });
  const annual = L.obligationPeriods({ frequency: 'annual', dueMonth: 4, dueDay: 30 }, '2026-11-20', 1);
  assert.deepEqual(annual[0], { period: '2026', due: '2027-04-30' });
  const last = L.obligationPeriods({ frequency: 'monthly', dueDay: 'last' }, '2026-02-10', 2);
  assert.equal(last.find(x => x.period === '2026-01').due, '2026-02-28');
});

test('villa stats', () => {
  const d = presetFor('villa');
  d.bookings.push({ id: 'k1', status: 'confirmed', checkIn: '2026-06-28', checkOut: '2026-07-03', gross: 5000000, channel: 'Airbnb' });
  const s = L.villaStats(d, '2026-07-01', '2026-07-31');
  assert.equal(s.nights, 2);
  assert.equal(s.revenue, 2000000);
  assert.equal(s.adr, 1000000);
  assert.equal(s.occupancy, L.r2(2 / 31 * 100));
});

test('journals and transfers keep the ledger balanced', () => {
  const d = setup();
  d.journals.push({ id: 'j1', date: '2026-02-01', narration: 'Depreciation', lines: [{ accountId: 'a460', debit: 100, credit: 0 }, { accountId: 'a711', debit: 0, credit: 100 }] });
  assert.ok(L.journalBalanced(d.journals[0]).balanced);
  d.bankTx.push({ id: 'tt', bankAccountId: 'b1', date: '2026-02-02', description: 'To savings', amount: -500, status: 'reconciled', recon: { kind: 'transfer' } });
  const P = L.buildPostings(d);
  assert.equal(L.r2(P.reduce((a, p) => a + p.amount, 0)), 0);
  assert.ok(L.balanceSheet(d, P, '2026-12-31').balanced);
});

test('duplicate detection on import', () => {
  const d = setup();
  d.bankTx.push({ id: 'e1', bankAccountId: 'b1', date: '2026-04-01', description: 'PLN Electricity', amount: -250000, status: 'unreconciled' });
  d.bankTx.push({ id: 'e2', bankAccountId: 'b1', date: '2026-04-05', description: 'cash wages', amount: -90000, status: 'reconciled', source: 'manual' });
  const dup = L.findDuplicates(d, 'b1', [
    { date: '2026-04-01', description: 'PLN  electricity', amount: -250000 },
    { date: '2026-04-07', description: 'ATM', amount: -90000 },
    { date: '2026-04-07', description: 'New', amount: 10 },
  ]);
  assert.deepEqual(dup, ['exact', 'possible', null]);
});

test('amount parsing handles IDR and western formats', () => {
  assert.equal(parseAmount('1.234.567,89'), 1234567.89);
  assert.equal(parseAmount('1,234,567.89'), 1234567.89);
  assert.equal(parseAmount('50.000'), 50000);
  assert.equal(parseAmount('IDR 2.500.000'), 2500000);
  assert.equal(parseAmount('(1,250.00)'), -1250);
  assert.equal(parseAmount('-45.5'), -45.5);
  assert.equal(parseAmount('12,5'), 12.5);
  assert.equal(parseAmount('300.00 DR'), -300);
  assert.equal(parseAmount('300.00 CR'), 300);
  assert.ok(isNaN(parseAmount('')));
});

test('date parsing', () => {
  assert.equal(parseDate('2026-03-04'), '2026-03-04');
  assert.equal(parseDate('04/03/2026'), '2026-03-04');
  assert.equal(parseDate('04/03/2026', 'mdy'), '2026-04-03');
  assert.equal(parseDate('25/12/26'), '2026-12-25');
  assert.equal(parseDate('12/25/2026'), '2026-12-25');
  assert.equal(parseDate('5 Mar 2026'), '2026-03-05');
  assert.equal(parseDate('05-Agu-2026'), '2026-08-05');
  assert.equal(parseDate('Mar 5, 2026'), '2026-03-05');
  assert.equal(parseDate('20260305120000'), '2026-03-05');
  assert.equal(parseDate('nonsense'), null);
});

test('CSV import with debit/credit columns', () => {
  const csv = 'Account statement\nTanggal;Keterangan;Debit;Kredit;Saldo\n01/03/2026;"Transfer from ""A"" Co";;1.500.000,00;2.500.000,00\n02/03/2026;PLN;250.000,00;;2.250.000,00\n';
  const rows = parseCSV(csv);
  assert.equal(rows[2][1], 'Transfer from "A" Co');
  const s = suggestMapping(rows);
  assert.equal(s.headerIdx, 1);
  assert.equal(s.map.date, 0); assert.equal(s.map.description, 1); assert.equal(s.map.debit, 2); assert.equal(s.map.credit, 3); assert.equal(s.map.balance, 4);
  const out = rowsFromCSV(rows, s);
  assert.deepEqual(out.rows.map(r => [r.date, r.amount]), [['2026-03-01', 1500000], ['2026-03-02', -250000]]);
});

test('CSV import with a single signed amount column', () => {
  const rows = parseCSV('Date,Description,Amount,Reference\n2026-01-05,Coffee,-4.50,abc\n2026-01-06,"Salary, Jan",3000.00,\n');
  const s = suggestMapping(rows);
  const out = rowsFromCSV(rows, s);
  assert.equal(out.rows.length, 2);
  assert.equal(out.rows[1].description, 'Salary, Jan');
  assert.equal(out.rows[0].reference, 'abc');
  assert.equal(out.rows[0].amount, -4.5);
});

test('OFX and QIF', () => {
  const ofx = `OFXHEADER:100\n<OFX><CURDEF>NZD<STMTTRN><TRNTYPE>DEBIT<DTPOSTED>20260301<TRNAMT>-12.30<FITID>1<NAME>Countdown &amp; Co<MEMO>groceries</STMTTRN><STMTTRN><DTPOSTED>20260302120000[+13]<TRNAMT>500.00<FITID>2<NAME>Pay</STMTTRN><LEDGERBAL><BALAMT>1234.56</LEDGERBAL></OFX>`;
  const o = parseOFX(ofx);
  assert.equal(o.rows.length, 2);
  assert.equal(o.rows[0].description, 'Countdown & Co — groceries');
  assert.equal(o.rows[1].date, '2026-03-02');
  assert.equal(o.closingBalance, 1234.56);
  assert.equal(o.currency, 'NZD');
  const q = parseQIF('!Type:Bank\nD03/04/2026\nT-1,234.50\nPRent\n^\nD05/04/2026\nT200\nPRefund\n^\n');
  assert.deepEqual(q.rows.map(r => [r.date, r.amount, r.description]), [['2026-04-03', -1234.5, 'Rent'], ['2026-04-05', 200, 'Refund']]);
});
