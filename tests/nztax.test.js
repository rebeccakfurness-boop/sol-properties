import test from 'node:test';
import assert from 'node:assert/strict';
import { presetFor } from '../admin/js/presets.js';
import { buildPostings, balanceSheet } from '../admin/js/ledger.js';
import * as NZ from '../admin/js/nztax.js';

// A family file with a joint account, a trust account and some income
function family() {
  const d = presetFor('family');
  d.createdAt = '2024-01-01';
  d.accounts.push({ id: 'bkJ', code: '090', name: 'ANZ Joint', type: 'bank' }, { id: 'bkT', code: '091', name: 'ASB Trust', type: 'bank' });
  d.bankAccounts.push(
    { id: 'J', ledgerAccountId: 'bkJ', name: 'ANZ Joint', currency: 'NZD', openingBalance: 10000, openingDate: '2025-03-31', entityId: 'joint' },
    { id: 'T', ledgerAccountId: 'bkT', name: 'ASB Trust', currency: 'NZD', openingBalance: 0, openingDate: '2025-03-31', entityId: 'trust' },
  );
  const line = (id, bank, date, amount, accountId, extra = {}) => ({ id, bankAccountId: bank, date, description: id, amount, status: 'reconciled', recon: { kind: 'categorise', accountId, taxRateId: 'none', ...extra } });
  d.bankTx.push(
    line('sal', 'J', '2025-05-01', 60000, 'a200', { entityId: 'mark' }),    // Mark's salary into the joint account
    line('int', 'J', '2025-06-30', 1000, 'a240'),                           // joint interest, net of RWT
    line('food', 'J', '2025-07-01', -5000, 'a400'),                         // private
    line('rent', 'T', '2025-08-01', 30000, 'a220'),                         // trust rental income
    line('rexp', 'T', '2025-08-02', -10000, 'a300'),                        // trust rental interest
    line('fee', 'T', '2025-09-01', -2000, 'a340'),                          // trust accountancy
    line('late', 'J', '2026-04-02', 999, 'a260'),                           // next tax year
  );
  return d;
}

test('tax year helpers', () => {
  assert.deepEqual(NZ.taxYearRange(2026), { from: '2025-04-01', to: '2026-03-31' });
  assert.equal(NZ.taxYearOf('2025-04-01'), 2026);
  assert.equal(NZ.taxYearOf('2026-03-31'), 2026);
});

test('individual tax on the 2025-26 brackets', () => {
  const b = NZ.DEFAULT_NZ_RATES.brackets;
  assert.equal(NZ.individualTax(15600, b).tax, 1638);
  // 1638 + 37900*0.175 + 24600*0.30 + 1900*0.33
  assert.equal(NZ.individualTax(80000, b).tax, 1638 + 6632.5 + 7380 + 627);
  assert.equal(NZ.individualTax(0, b).tax, 0);
});

test('postings carry the entity and joint items split 50/50', () => {
  const d = family(), P = buildPostings(d);
  const mark = NZ.entityPostings(d, P, 'mark');
  const liz = NZ.entityPostings(d, P, 'liz');
  const trust = NZ.entityPostings(d, P, 'trust');
  const sumAcct = (ps, a) => ps.filter(p => p.accountId === a).reduce((s, p) => s + p.amount, 0);
  assert.equal(sumAcct(mark, 'a200'), -60000);
  assert.equal(sumAcct(liz, 'a200'), 0);
  assert.equal(sumAcct(mark, 'a240'), -500);
  assert.equal(sumAcct(liz, 'a240'), -500);
  assert.equal(sumAcct(trust, 'a220'), -30000);
  // Each entity's balance sheet balances on its own
  for (const ps of [mark, liz, trust]) assert.ok(balanceSheet(d, ps, '2026-03-31').balanced);
});

test('Mark IR3 worksheet with an RWT certificate and trust beneficiary income', () => {
  const d = family(), P = buildPostings(d);
  d.yearEnd[NZ.yearKey('mark', 2026)] = { certs: [{ kind: 'interest', payer: 'ANZ', gross: 750, taxPaid: 250 }], provisionalPaid: 0 };
  d.yearEnd[NZ.yearKey('trust', 2026)] = { allocations: [{ beneficiaryId: 'mark', amount: 8000 }] };
  const ws = NZ.worksheet(d, P, 'mark', 2026);
  const inc = Object.fromEntries(ws.income.map(i => [i.name, i.amount]));
  assert.equal(inc['Salary, wages & pensions (PAYE)'], 60000);
  assert.equal(inc['NZ interest'], 750);                 // certificate gross replaces ledger net
  assert.equal(inc['Beneficiary income — Berryman Family Trust'], 8000);
  assert.equal(ws.taxableIncome, 68750);
  assert.equal(ws.tax, NZ.individualTax(68750, NZ.DEFAULT_NZ_RATES.brackets).tax);
  assert.ok(ws.credits.some(c => c.amount === 250));
  // Salary has no PAYE certificate → warning
  assert.ok(ws.warnings.some(w => /Salary/.test(w)));
  // The cert says 500 net and the ledger share is 500: no mismatch warning
  assert.ok(!ws.warnings.some(w => /certificates show/.test(w)));
});

test('Trust IR6 worksheet: beneficiary vs trustee income and the 33%/39% rule', () => {
  const d = family(), P = buildPostings(d);
  const k = NZ.yearKey('trust', 2026);
  d.yearEnd[k] = { allocations: [{ beneficiaryId: 'mark', amount: 8000 }, { beneficiaryId: 'liz', amount: 4000 }] };
  let ws = NZ.worksheet(d, P, 'trust', 2026);
  assert.equal(ws.netIncome, 18000);                     // 30000 − 10000 − 2000
  assert.equal(ws.beneficiaryIncome, 12000);
  assert.equal(ws.trusteeIncome, 6000);
  assert.equal(ws.trusteeRate, 33);                      // ≤ $10,000 → 33% on all of it
  assert.equal(ws.tax, 1980);
  d.yearEnd[k].allocations = [{ beneficiaryId: 'mark', amount: 2000 }];
  ws = NZ.worksheet(d, P, 'trust', 2026);
  assert.equal(ws.trusteeIncome, 16000);
  assert.equal(ws.trusteeRate, 39);
  assert.equal(ws.tax, 6240);
  // Minor beneficiary over $1,000 → taxed as trustee income
  d.yearEnd[k].allocations = [{ name: 'Child', amount: 5000, minor: true }];
  ws = NZ.worksheet(d, P, 'trust', 2026);
  assert.equal(ws.trusteeIncome, 18000);
});

test('rental losses are ring-fenced', () => {
  const d = family();
  d.bankTx.push({ id: 'bigexp', bankAccountId: 'T', date: '2025-10-01', description: 'x', amount: -40000, status: 'reconciled', recon: { kind: 'categorise', accountId: 'a312', taxRateId: 'none' } });
  const ws = NZ.worksheet(d, buildPostings(d), 'trust', 2026);
  assert.equal(ws.rentalLossCf, 20000);                  // 30000 − 50000
  assert.equal(ws.netIncome, -2000);                     // only the accountancy fee reduces other income
});

test('checklist flags what is missing', () => {
  const d = family(), P = buildPostings(d);
  const items = Object.fromEntries(NZ.checklist(d, P, 'trust', 2026).map(i => [i.id, i]));
  assert.equal(items.prior.done, false);
  assert.equal(items.banks.done, true);
  assert.equal(items.reconciled.done, true);
  assert.equal(items.alloc.done, false);
  d.files.push({ id: 'f', entityId: 'trust', year: 2025, kind: 'prior', name: 'accounts.pdf' });
  d.journals.push({ id: 'j', kind: 'opening', entityId: 'trust', date: '2025-03-31', lines: [] });
  const again = Object.fromEntries(NZ.checklist(d, P, 'trust', 2026).map(i => [i.id, i]));
  assert.equal(again.prior.done, true);
  assert.equal(again.opening.done, true);
});
