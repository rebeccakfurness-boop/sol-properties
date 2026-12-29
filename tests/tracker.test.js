import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { readXlsx } from '../admin/js/xlsx.js';
import * as T from '../admin/js/tracker.js';
import { presetFor, migrate } from '../admin/js/presets.js';
import { buildPostings, matchRule } from '../admin/js/ledger.js';
import { worksheet } from '../admin/js/nztax.js';

// Made-up example laid out like the family's "Personal Budget" sheet
const buf = fs.readFileSync(new URL('./fixtures/budget-example.xlsx', import.meta.url));
const wb = await readXlsx(buf.buffer.slice(buf.byteOffset, buf.byteOffset + buf.byteLength));
const [p] = T.periodsFromWorkbook(wb);

test('reads the budget sheet, its actuals and the accountant checklist', () => {
  assert.equal(p.start, '2026-01');
  assert.equal(p.months, 12);
  assert.deepEqual(p.lines.map(l => [l.name, l.kind, l.annual]), [
    ['Salary - Sam', 'income', 60000], ['Rental - Elm St $500', 'income', 26000], ['Other', 'income', 0],
    ['Groceries', 'expense', 15600], ['Mortgage interest', 'expense', 12000], ['Rates NZ', 'expense', 3000], ['Gym', 'expense', 600]]);
  const g = p.lines.find(l => l.name === 'Groceries');
  assert.deepEqual(g.actual['2026-01'], { v: 350.5, f: '100+200+50.5' });
  assert.equal(g.note, '300 a week');
  assert.equal(p.lines.find(l => l.name === 'Gym').actual['2026-03'].v, -10);
  assert.deepEqual(p.filled, ['2026-01', '2026-02', '2026-03']);
  assert.deepEqual(p.checks, [{ name: 'ANZ joint', months: ['2026-01', '2026-02'] }, { name: 'CIMB personal', months: ['2026-01'] }, { name: 'Sam Cash', months: [] }]);
  assert.ok(T.verifyPeriod(p).ok);
});

test('statement of position becomes net worth items', () => {
  const s = T.positionFromWorkbook(wb);
  assert.equal(s.asOf, '2026-06-30');
  assert.deepEqual(s.items.map(x => [x.kind, x.name, x.value]), [['asset', '1 Elm St', 900000], ['liability', 'ANZ — 1 Elm St', 400000], ['asset', 'Car', 20000], ['liability', 'ANZ — Credit card', 2000]]);
});

test('sums, banks and coding suggestions', () => {
  assert.equal(T.evalSum('25+17+7'), 49);
  assert.equal(T.evalSum('300*52'), 15600);
  assert.ok(Number.isNaN(T.evalSum('alert(1)')));
  assert.deepEqual(T.guessBank('CIMB personal'), { name: 'CIMB personal', currency: 'IDR', kind: 'bank', entityId: 'joint', institution: 'CIMB' });
  assert.equal(T.guessBank('Wise Card - Liz').entityId, 'liz');
  const d = presetFor('family');
  const s = Object.fromEntries(T.suggestCoding(d, p.lines).map(x => [x.line.name, x]));
  assert.equal(s['Salary - Sam'].accountId, 'a200');
  assert.equal(s['Rental - Elm St $500'].create.ird, 'rental');
  assert.equal(s['Rental - Elm St $500'].entityId, 'trust');
  assert.equal(s['Rental - Elm St $500'].amount, 500);
  assert.equal(s['Mortgage interest'].accountId, 'a300');
  assert.equal(s['Mortgage interest'].entityId, 'trust');
  assert.equal(s['Rates NZ'].accountId, 'a304');
  assert.equal(s['Groceries'].accountId, 'a400');
  assert.match(s['Groceries'].rule, /countdown/);
});

test('bank lines fill the grid, go to the right entity and keep each set of books balanced', () => {
  const d = migrate(presetFor('family'), 'family');
  const lines = p.lines.map(l => ({ ...l }));
  const sg = T.suggestCoding(d, lines);
  for (const x of sg) {
    if (x.create) { const id = 'n' + x.line.name.length + x.line.kind; d.accounts.push({ id, code: T.nextCode(d, x.create.type), name: x.create.name, type: x.create.type, ird: x.create.ird }); x.line.accountId = id; } else x.line.accountId = x.accountId;
    const a = d.accounts.find(z => z.id === x.line.accountId); if (x.entityId !== 'joint') a.entityId = x.entityId;
  }
  const rent = sg.find(x => x.amount);
  d.rules.push({ id: 'r1', match: '', amount: 500, direction: 'in', accountId: rent.line.accountId, taxRateId: 'none' });
  d.rules.push({ id: 'r2', match: 'countdown', direction: 'out', accountId: 'a400', taxRateId: 'none' });
  d.accounts.push({ id: 'bkA', code: '090', name: 'ANZ joint', type: 'bank' });
  d.bankAccounts.push({ id: 'A', ledgerAccountId: 'bkA', name: 'ANZ joint', currency: 'NZD', openingBalance: 0, openingDate: '2026-03-31', entityId: 'joint' });
  const tx = [['2026-04-03', 'TENANT', 500], ['2026-04-05', 'COUNTDOWN', -120], ['2026-04-10', 'INTEREST', -1000]];
  tx.forEach(([date, description, amount], i) => d.bankTx.push({ id: 't' + i, bankAccountId: 'A', date, description, amount, status: 'unreconciled' }));
  for (const t of d.bankTx) { const r = matchRule(d, t); if (r) { t.status = 'reconciled'; t.recon = { kind: 'categorise', accountId: r.accountId, taxRateId: 'none' }; } }
  const t2 = d.bankTx[2]; t2.status = 'reconciled'; t2.recon = { kind: 'categorise', accountId: 'a300', taxRateId: 'none' };
  assert.equal(d.bankTx.filter(t => t.status === 'reconciled').length, 3);
  const P = buildPostings(d);
  // every entity's postings balance on their own
  for (const e of ['joint', 'trust']) assert.ok(Math.abs(P.filter(x => x.entityId === e).reduce((s, x) => s + x.amount, 0)) < 0.001, e);
  assert.equal(worksheet(d, P, 'trust', 2027).netIncome, 0); // 500 rent − 1,000 interest: rental loss ring-fenced
  const tr = { periods: [{ ...p, lines }], monthSource: {} };
  const G = T.grid(d, P, tr, tr.periods[0], { through: '2026-04' });
  assert.deepEqual([G.src['2026-01'], G.src['2026-04']], ['manual', 'books']);
  const row = n => G.rows.find(r => r.line.name === n);
  assert.equal(row('Groceries').values[0], 350.5);
  assert.equal(row('Groceries').values[3], 120);
  assert.equal(row('Rental - Elm St $500').values[3], 500);
  assert.equal(row('Mortgage interest').values[3], 1000);
  assert.equal(row('Groceries').budgetToDate, 5200);
  tr.monthSource['2026-01'] = 'books';
  assert.equal(T.grid(d, P, tr, tr.periods[0]).rows.find(r => r.line.name === 'Groceries').values[0], 0);
  const st = T.statementStatus(d, ['2026-03', '2026-04']);
  assert.deepEqual(st[0].months.map(m => [m.imported, m.uncoded]), [[0, 0], [3, 0]]);
});
