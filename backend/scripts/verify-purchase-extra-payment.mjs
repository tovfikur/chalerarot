/**
 * API check: money paid with a purchase beyond its total lowers the old due to the
 * supplier first and becomes an advance only when nothing is owed. Creates its own
 * data, so it needs an EMPTY throwaway database:
 *   API_URL=http://127.0.0.1:4100/api node scripts/verify-purchase-extra-payment.mjs
 */
import assert from 'node:assert/strict';

const base = process.env.API_URL;
if (!base) throw new Error('Set API_URL to a throwaway API.');
let cookie = '';
async function call(method, path, body) {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Work-Date': '2026-12-26', cookie }, body: body && JSON.stringify(body) });
  const set = r.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  return { status: r.status, body: await r.json() };
}
const ok = async (...a) => { const r = await call(...a); assert.ok(r.status < 300, `${a[0]} ${a[1]}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const near = (a, b, what) => assert.ok(Math.abs(a - b) < 0.02, `${what}: ${a} != ${b}`);
const check = name => console.log('ok -', name);

await ok('POST', '/auth/setup', { name: 'Demo', phone: '01700000000', email: 't@example.com', password: 'verify-purchase-extra' });
const account = async (name, type, openingBalance) => (await ok('POST', '/money/accounts', { name, type, openingBalance, openingDate: '2026-01-01', ...(type === 'bank' ? { bankName: 'Demo', accountNumber: '1' } : {}) })).id;
const cash = await account('ক্যাশ বাক্স', 'cash', 1000000), bank = await account('প্রধান ব্যাংক', 'bank', 1000);
const vendor = async (code, opening) => (await ok('POST', '/vendors', { name: code === 'MILL' ? 'ডেমো মিল' : code, mobile: '01800000000', code, opening })).id;
const mill = await vendor('MILL', 5000), small = await vendor('SMALL', 3), none = await vendor('NONE', 0), unpaid = await vendor('UNPAID', 0);
const p = await ok('POST', '/products', { code: 'SSK50', name: 'এস এস ময়ূর কবুতর ৫০কেজি', cost: 0, price: 0, opening: 0, uom: 'বস্তা', smallBagKg: 25, mediumBagKg: 50, largeBagKg: 50 });
const productId = p.id ?? p.product.id;
if (process.env.SEED_ONLY) { console.log('seeded'); process.exit(); }

// 10 bags at 2400 + other expense 100 - discount 50 = 24,050
const body = (vendorId, cashAmount, bankAmount, extra = {}) => ({
  vendorId, accountId: cash, discount: 50, otherExpense: 100, paid: cashAmount + bankAmount,
  lines: [{ productId, unit: 'medium', enteredQty: 10, rate: 48 }],
  payments: [{ accountId: cash, amount: cashAmount }, { accountId: bank, amount: bankAmount }].filter(x => x.amount > 0), ...extra,
});
async function expectState(vendorId, due, cashOut, bankOut, what) {
  const b = await ok('GET', '/bootstrap');
  const total = b.purchases.filter(x => x.vendorId === vendorId).reduce((sum, x) => sum + x.total, 0);
  const paid = b.vendorPayments.filter(x => x.vendorId === vendorId).reduce((sum, x) => sum + x.amount, 0);
  near(b.vendors.find(v => v.id === vendorId).opening + total - paid, due, `${what} due`);
  const raw = b.moneyAccounts ?? b.accounts ?? await ok('GET', '/money/accounts');
  const balance = id => { const a = (Array.isArray(raw) ? raw : raw.accounts).find(x => x.id === id); return a.balance ?? a.currentBalance; };
  near(balance(cash), 1000000 - cashOut, `${what} cash`); near(balance(bank), 1000 - bankOut, `${what} bank`);
  assert.ok(!JSON.stringify(b).includes('_EXTRA:'), 'internal marker is not shown');
  const rows = await ok('GET', '/journal-entries?from=2026-12-01&to=2026-12-31');
  const list = (Array.isArray(rows) ? rows : rows.rows ?? rows.entries ?? Object.values(rows).find(Array.isArray)).flatMap(r => r.lines ?? [r]);
  near(list.reduce((sum, r) => sum + (r.debit || 0) - (r.credit || 0), 0), 0, `${what} journal`);
  return b;
}

const first = await ok('POST', '/purchases', body(mill, 24050, 5));
const s1 = await expectState(mill, 4995, 24050, 5, 'extra 5');
const row = s1.purchases.find(x => x.id === first.id);
assert.deepEqual([row.paid, row.due, row.extraPaid], [24050, 0, 5]);
const detail = await ok('GET', `/purchases/${first.id}`);
assert.deepEqual(detail.extraPayments.map(x => [x.accountId, x.amount]), [[bank, 5]]);
check('the extra 5 leaves the bank and lowers the old due 5000 -> 4995');

await ok('PUT', `/purchases/${first.id}`, body(mill, 24050, 5));
await expectState(mill, 4995, 24050, 5, 'same edit');
await ok('PUT', `/purchases/${first.id}`, body(mill, 24050, 105));
await expectState(mill, 4895, 24050, 105, 'bigger edit');
await ok('PUT', `/purchases/${first.id}`, body(mill, 20000, 0));
await expectState(mill, 9050, 20000, 0, 'underpaid edit');
await ok('PUT', `/purchases/${first.id}`, body(small, 24060, 0));
await expectState(mill, 5000, 24060, 0, 'moved from');
await expectState(small, -7, 24060, 0, 'moved to');
check('editing keeps, changes, removes and moves the extra without counting it twice');
await ok('DELETE', `/purchases/${first.id}`);
await expectState(small, 3, 0, 0, 'delete');
check('deleting the purchase returns the due and the accounts to where they were');

const poor = await call('POST', '/purchases', body(mill, 24050, 1500));
assert.deepEqual([poor.status, poor.body.code], [400, 'PAYMENT_FUNDS']); console.log('    message:', poor.body.error);
await expectState(mill, 5000, 0, 0, 'refused');
check('an extra larger than the account balance is refused and nothing is saved');

await ok('POST', '/purchases', body(none, 24050, 5));
await expectState(none, -5, 24050, 5, 'no due');
const next = await ok('POST', '/purchases', body(none, 24045, 0, { advanceToApply: 5 }));
assert.equal((await expectState(none, 0, 48095, 5, 'advance used')).purchases.find(x => x.id === next.id).due, 0);
check('with no old due it is an advance, and the next purchase can use it');

const old = await ok('POST', '/purchases', body(unpaid, 24000, 0));
await ok('POST', '/purchases', body(unpaid, 24080, 0));
assert.equal((await expectState(unpaid, 20, 96175, 5, 'old invoice')).purchases.find(x => x.id === old.id).due, 20);
check('the extra also lowers the due of an older unpaid purchase (50 -> 20)');
const exact = await ok('POST', '/purchases', body(mill, 24050, 0));
assert.equal((await ok('GET', `/purchases/${exact.id}`)).extraPayments.length, 0);
check('an exact payment creates no extra entry');
