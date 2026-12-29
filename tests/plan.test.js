import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readXlsx, excelDate } from '../admin/js/xlsx.js';
import * as PL from '../admin/js/plan.js';
import { presetFor } from '../admin/js/presets.js';
import { buildPostings } from '../admin/js/ledger.js';

// Made-up example laid out like the family's forecast workbook
const buf = fs.readFileSync(new URL('./fixtures/cashflow-example.xlsx', import.meta.url));
const wb = await readXlsx(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
const { plan } = PL.planFromWorkbook(wb);

test('xlsx reader', () => {
  assert.deepEqual(wb.names, ['Summary', 'Budget 1 Monthly', 'Project Cashflows', 'Assumptions']);
  assert.equal(wb.sheets.Assumptions.A14.v, 'Salaries');
  assert.equal(wb.sheets.Assumptions.D15.f, '$B$6');
  assert.equal(excelDate(wb.sheets.Assumptions.B7.v), '2027-07-01');
});

test('imports assumptions, lines and capital flows', () => {
  assert.equal(plan.start, '2027-01');
  assert.equal(plan.months, 24);
  assert.equal(plan.openingCash, 10000);
  assert.deepEqual(plan.growth, { general: 0.03, rates: 0.05, rental: 0.04 });
  const by = Object.fromEntries(plan.lines.map(l => [l.name, l]));
  assert.equal(plan.lines.length, 7);
  assert.equal(by['Rental - Elm St'].growth, 'rental');
  assert.equal(by['Rates'].growth, 'rates');
  assert.equal(by['Food- Groceries'].growth, 'general');
  assert.equal(by['Salaries'].growth, 'flat');
  assert.equal(by['New job'].start, '2027-07');
  assert.equal(by['New job'].kind, 'income');
  assert.equal(by['Gym'].kind, 'expense');
  assert.deepEqual(plan.projects.map(p => [p.name, p.flows.map(f => [f.month, f.amount])]), [['House sale', [['2027-04', 250000]]], ['Boat', [['2027-02', -15000]]]]);
});

test('monthly model follows base × (1+g)^(year−base) ÷ 12', () => {
  const m = PL.computePlan(plan, 'b2');
  const i = m.months.indexOf('2028-03');
  const rent = 24000 * 1.04 ** 2 / 12, rates = 3000 * 1.05 ** 2 / 12, food = 14000 * 1.03 ** 2 / 12, gym = 600 * 1.03 ** 2 / 12;
  assert.ok(Math.abs(m.income[i] - (5000 + rent + 2500)) < 1e-6);
  assert.ok(Math.abs(m.expense[i] - (rates + food + 500 + gym)) < 1e-6);
  // New job starts in July 2027 in Budget 2 only
  assert.equal(m.lines.find(l => l.line.name === 'New job').values[5], 0);
  assert.equal(m.lines.find(l => l.line.name === 'New job').values[6], 2500);
  // Closing cash is a running total from opening cash plus capital flows
  let cash = 10000;
  for (let k = 0; k < m.months.length; k++) cash += m.net[k] + m.projTotal[k];
  assert.ok(Math.abs(m.closing.at(-1) - cash) < 1e-6);
  const a = PL.annualSummary(plan, 'b1');
  assert.equal(a.length, 2);
  assert.equal(a[0].projects, 235000);
  assert.equal(a[1].opening, a[0].closing);
});

test('suggests accounts and tracks actuals against the books', () => {
  const d = presetFor('family');
  const s = Object.fromEntries(PL.suggestAccounts(d, plan).map(x => [x.line.name, x]));
  assert.equal(s['Salaries'].accountId, 'a200');
  assert.equal(s['Food- Groceries'].accountId, 'a400');
  assert.equal(s['Car loan repayments'].create.type, 'liability');
  assert.equal(s['Rental - Elm St'].create.ird, 'rental');
  for (const l of plan.lines) l.accountIds = s[l.name].accountId ? [s[l.name].accountId] : [];
  d.accounts.push({ id: 'bkA', code: '090', name: 'Bank', type: 'bank' });
  d.bankAccounts.push({ id: 'A', ledgerAccountId: 'bkA', name: 'Bank', currency: 'NZD', openingBalance: 10000, openingDate: '2026-12-31' });
  d.bankTx.push(
    { id: 't1', bankAccountId: 'A', date: '2027-01-15', description: 'Countdown', amount: -1200, status: 'reconciled', recon: { kind: 'categorise', accountId: 'a400', taxRateId: 'none' } },
    { id: 't2', bankAccountId: 'A', date: '2027-01-25', description: 'Pay', amount: 5000, status: 'reconciled', recon: { kind: 'categorise', accountId: 'a200', taxRateId: 'none' } },
  );
  const P = buildPostings(d);
  const rows = PL.trackMonth(plan, d, P, 'b1', '2027-01');
  const food = rows.find(r => r.group.lines[0].name === 'Food- Groceries');
  assert.equal(food.actual, 1200);
  assert.ok(Math.abs(food.planned - 12000 * 1.03 / 12) < 0.01);
  assert.equal(rows.find(r => r.group.lines[0].name === 'Salaries').actual, 5000);
  assert.equal(rows.find(r => r.group.lines[0].name === 'Gym').actual, null); // not linked
  assert.equal(PL.cashAt(d, P, '2027-01-31'), 13800);
});
