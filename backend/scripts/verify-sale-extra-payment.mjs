/**
 * API check: money received with a sale beyond its total lowers the customer's old
 * due first and becomes an advance only when nothing is owed. Creates its own data,
 * so it needs an EMPTY throwaway database:
 *   API_URL=http://127.0.0.1:4100/api node scripts/verify-sale-extra-payment.mjs
 */
import assert from 'node:assert/strict';

const base = process.env.API_URL;
if (!base) throw new Error('Set API_URL to a throwaway API.');
let cookie = '';
async function ok(method, path, body) {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Work-Date': '2026-12-26', cookie }, body: body && JSON.stringify(body) });
  const set = r.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  const json = await r.json();
  assert.ok(r.status < 300, `${method} ${path}: ${r.status} ${JSON.stringify(json)}`);
  return json;
}
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 0.02, `${what}: ${a} != ${b}`);
const check = name => console.log('ok -', name);

await ok('POST', '/auth/setup', { name: 'Demo', phone: '01700000000', email: 't@example.com', password: 'verify-sale-extra' });
const account = async (name, type, openingBalance) => (await ok('POST', '/money/accounts', { name, type, openingBalance, openingDate: '2026-01-01', ...(type === 'bank' ? { bankName: 'Demo', accountNumber: '1' } : {}) })).id;
const cash = await account('ক্যাশ বাক্স', 'cash', 1000000), bank = await account('প্রধান ব্যাংক', 'bank', 1000);
const vendorId = (await ok('POST', '/vendors', { name: 'Demo supplier', mobile: '01800000000', opening: 0, code: 'V1' })).id;
const customer = async (code, opening) => (await ok('POST', '/customers', { name: code === 'KHAIRULS' ? 'মোঃ খাইরুল' : code, mobile: '01951076780', address: 'Demo', code, opening })).id;
const khairul = await customer('KHAIRULS', 261130), small = await customer('SMALL', 3), none = await customer('NONE', 0);
const p = await ok('POST', '/products', { code: 'SSK50', name: 'এস এস ময়ূর কবুতর ৫০কেজি', cost: 0, price: 0, opening: 0, uom: 'বস্তা', smallBagKg: 25, mediumBagKg: 50, largeBagKg: 50 });
const productId = p.id ?? p.product.id;
await ok('POST', '/purchases', { vendorId, accountId: cash, lines: [{ productId, unit: 'medium', enteredQty: 100, rate: 40 }], paid: 0 });
if (process.env.SEED_ONLY) { console.log('seeded'); process.exit(); }

const boot = () => ok('GET', '/bootstrap');
const start = { cash: 1000000, bank: 1000 };
async function state(customerId) {
  const b = await boot();
  const opening = b.customers.find(c => c.id === customerId).opening;
  const sales = b.sales.filter(s => s.customerId === customerId).reduce((sum, s) => sum + s.total, 0);
  const paid = b.customerPayments.filter(x => x.customerId === customerId).reduce((sum, x) => sum + x.amount, 0);
  const accounts = b.moneyAccounts ?? b.accounts ?? await ok('GET', '/money/accounts');
  const balance = id => { const a = (Array.isArray(accounts) ? accounts : accounts.accounts).find(x => x.id === id); return a.balance ?? a.currentBalance; };
  return { due: opening + sales - paid, cash: balance(cash) - start.cash, bank: balance(bank) - start.bank, boot: b };
}
// 10 bags at 2405 = 24,050
const body = (customerId, cashAmount, bankAmount, extra = {}) => ({
  customerId, accountId: cash, discount: 0, paid: cashAmount + bankAmount,
  lines: [{ productId, unit: 'medium', enteredQty: 10, rate: 48.1 }],
  payments: [{ accountId: cash, amount: cashAmount }, { accountId: bank, amount: bankAmount }].filter(x => x.amount > 0), ...extra,
});
async function expectState(customerId, due, cashChange, bankChange, what) {
  const s = await state(customerId);
  near(s.due, due, `${what} due`); near(s.cash, cashChange, `${what} cash`); near(s.bank, bankChange, `${what} bank`);
  const sheet = await ok('GET', '/balance-sheet?asOf=2026-12-26');
  const gap = sheet.difference ?? sheet.balanceDifference;
  if (gap !== undefined) near(gap, 0, `${what} balance sheet`);
  const rows = await ok('GET', '/journal-entries?from=2026-12-01&to=2026-12-31');
  const list = (Array.isArray(rows) ? rows : rows.rows ?? rows.entries ?? Object.values(rows).find(Array.isArray)).flatMap(r => r.lines ?? [r]);
  near(list.reduce((sum, r) => sum + (r.debit || 0) - (r.credit || 0), 0), 0, `${what} journal`);
  return s;
}

const sale = await ok('POST', '/sales', body(khairul, 24050, 5));
const s1 = await expectState(khairul, 261125, 24050, 5, 'screenshot sale');
const row = s1.boot.sales.find(s => s.id === sale.id);
assert.deepEqual([row.paid, row.due, row.extraPaid], [24050, 0, 5]);
assert.ok(!JSON.stringify(s1.boot).includes('SALE_EXTRA'), 'internal marker is not shown');
const detail = await ok('GET', `/sales/${sale.id}`);
assert.deepEqual(detail.extraPayments.map(x => [x.accountId, x.amount]), [[bank, 5]]);
check('screenshot sale: the extra 5 is in the bank and lowers the old due 261130 -> 261125');

await ok('PUT', `/sales/${sale.id}`, body(khairul, 24050, 5));
await expectState(khairul, 261125, 24050, 5, 'same edit');
await ok('PUT', `/sales/${sale.id}`, body(khairul, 24050, 105));
await expectState(khairul, 261025, 24050, 105, 'bigger edit');
await ok('PUT', `/sales/${sale.id}`, body(khairul, 20000, 0));
await expectState(khairul, 265180, 20000, 0, 'underpaid edit');
await ok('PUT', `/sales/${sale.id}`, body(khairul, 24060, 0));
await expectState(khairul, 261120, 24060, 0, 'cash extra edit');
check('editing keeps, changes and removes the extra without counting it twice');
await ok('DELETE', `/sales/${sale.id}`);
await expectState(khairul, 261130, 0, 0, 'delete');
check('deleting the sale returns the due and the accounts to where they were');

const a = await ok('POST', '/sales', body(small, 24050, 5));
await expectState(small, -2, 24050, 5, 'small due');
await ok('DELETE', `/sales/${a.id}`);
const b = await ok('POST', '/sales', body(none, 24050, 5));
await expectState(none, -5, 24050, 5, 'no due');
check('old due 3 leaves an advance of 2; no old due leaves an advance of 5');

const next = await ok('POST', '/sales', body(none, 24045, 0, { advanceToApply: 5 }));
const s2 = await expectState(none, 0, 48095, 5, 'advance used');
assert.equal(s2.boot.sales.find(s => s.id === next.id).due, 0);
check('that advance can be used on the next sale');

const unpaid = await customer('UNPAID', 0);
const old = await ok('POST', '/sales', body(unpaid, 24000, 0));
await ok('POST', '/sales', body(unpaid, 24080, 0));
const s3 = await expectState(unpaid, 20, 96175, 5, 'old invoice due');
assert.equal(s3.boot.sales.find(s => s.id === old.id).due, 20);
check('the extra also lowers the due of an older unpaid invoice (50 -> 20)');
const exact = await ok('POST', '/sales', body(khairul, 24050, 0));
assert.equal((await ok('GET', `/sales/${exact.id}`)).extraPayments.length, 0);
check('an exact payment creates no extra entry');
