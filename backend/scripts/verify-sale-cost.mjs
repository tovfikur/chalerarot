/**
 * API check: selling the last bags, typed purchase costs and the negative-stock
 * setting. Creates its own data, so it needs an EMPTY throwaway database:
 *   API_URL=http://127.0.0.1:4100/api node scripts/verify-sale-cost.mjs
 * STOP_AFTER_FIRST_SALE=1 only posts the first sale and prints the answer.
 */
import assert from 'node:assert/strict';

const base = process.env.API_URL;
if (!base) throw new Error('Set API_URL to a throwaway API.');
let cookie = '';
async function call(method, path, body) {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Work-Date': '2026-12-25', cookie }, body: body && JSON.stringify(body) });
  const set = r.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  return { status: r.status, body: await r.json() };
}
const ok = async (...args) => { const r = await call(...args); assert.ok(r.status < 300, `${args[0]} ${args[1]}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const refused = async (code, ...args) => { const r = await call(...args); assert.equal(r.status, 400, JSON.stringify(r.body)); assert.equal(r.body.code, code); console.log('    message:', r.body.error); };
const check = name => console.log('ok -', name);

await ok('POST', '/auth/setup', { name: 'Demo', phone: '01700000000', email: 't@example.com', password: 'verify-sale-cost' });
const cash = (await ok('POST', '/money/accounts', { name: 'Cash', type: 'cash', openingBalance: 5000000, openingDate: '2026-01-01' })).id;
const vendorId = (await ok('POST', '/vendors', { name: 'Demo supplier', mobile: '01800000000', opening: 0, code: 'V1' })).id;
const customerId = (await ok('POST', '/customers', { name: 'মোঃ খাইরুল', mobile: '01951076780', address: 'সোলমাইদ বসুমতি', code: 'KHAIRULS', opening: 261130 })).id;
const add = async (code, name, bag) => { const r = await ok('POST', '/products', { code, name, cost: 0, price: 0, opening: 0, uom: 'বস্তা', smallBagKg: 25, mediumBagKg: bag, largeBagKg: 50 }); return r.id ?? r.product.id; };
const buy = (productId, enteredQty, rate) => ok('POST', '/purchases', { vendorId, accountId: cash, lines: [{ productId, unit: 'medium', enteredQty, rate }], paid: 0 });
const stock = async id => { const p = (await ok('GET', '/bootstrap')).products.find(x => x.id === id); return p; };
const value = async () => (await ok('GET', '/balance-sheet?asOf=2026-12-25')).assets.inventory;
const near = (a, b) => assert.ok(Math.abs(a - b) < 0.02, `${a} != ${b}`);
const line = (productId, enteredQty, rate, unitCost) => ({ productId, unit: 'medium', enteredQty, rate, unitCost });
const sale = (lines, extra = {}) => ['POST', '/sales', { customerId, accountId: cash, lines, discount: 0, paid: 0, ...extra }];
const setNegative = async allowNegativeStock => ok('PUT', '/settings', { ...(await ok('GET', '/settings')), phone: '01700000000', address: 'Demo', allowNegativeStock });

const jr = await add('JR25', '≠ জারা ২৮ চাল ২৫কেজি', 25), ss = await add('SSK50', 'এস এস ময়ূর কবুতর ৫০কেজি', 50);
await buy(jr, 602, 45.44);
await buy(ss, 4, 48.19); await buy(ss, 1, 48.22); // 5 bags worth 12,049: average 48.196, shown as 2410 per bag
const invoice = sale([line(jr, 10, 46.8, 45.44), line(ss, 5, 49.4, 48.2)], { paid: 24050, payments: [{ accountId: cash, amount: 24050 }], memoNo: '1231' });
if (process.env.STOP_AFTER_FIRST_SALE) { const r = await call(...invoice); console.log(r.status, JSON.stringify(r.body)); process.exit(); }
if (process.env.SEED_ONLY) { console.log('seeded'); process.exit(); }

await setNegative(false);
const before = await value();
const first = await ok(...invoice);
assert.equal(first.total, 24050);
near(before - await value(), 11360 + 12049);
assert.deepEqual([(await stock(ss)).qty, (await stock(jr)).qty], [0, 592 * 25]);
check('setting OFF: the screenshot sale saves and takes out exactly the stock value left');

const detail = await ok('GET', `/sales/${first.id}`);
await ok('PUT', `/sales/${first.id}`, { ...invoice[2], lines: detail.items.map(i => line(i.productId, i.enteredQty, i.rate, i.unitCost)) });
near(before - await value(), 11360 + 12049);
check('that invoice can be edited and saved again without changing stock value');

await refused('OUT_OF_STOCK', ...sale([line(ss, 1, 49.4)]));
await refused('OUT_OF_STOCK', ...sale([line(jr, 593, 46.8)]));
check('setting OFF: selling more than the stock is refused');

await setNegative(true);
await ok(...sale([line(ss, 5, 49.4)]));
assert.equal((await stock(ss)).qty, -250);
await buy(ss, 10, 50);
const afterBuy = await stock(ss);
assert.equal(afterBuy.qty, 250); near(afterBuy.cost, 50);
await ok(...sale([line(ss, 5, 52)]));
near(await value(), 592 * 25 * 45.44);
check('setting ON: overselling works, the next purchase corrects its cost, selling out leaves no value');
await setNegative(false);

const typed = await add('T', 'Typed cost', 50);
await buy(typed, 10, 40);
await refused('COST_EXCEEDS_STOCK_VALUE', ...sale([line(typed, 9, 60, 50)]));
await refused('COST_NOT_AVERAGE', ...sale([line(typed, 10, 60, 41)]));
const b0 = await value();
await ok(...sale([line(typed, 5, 60, 42)]));
near(b0 - await value(), 250 * 42);
await ok(...sale([line(typed, 5, 60)]));
near(b0 - await value(), 500 * 40);
check('typed costs: a valid one is used, impossible ones are refused with the allowed amount');

for (let i = 0; i < 25; i++) {
  const id = await add(`R${i}`, `Rounding ${i}`, [25, 40, 50][i % 3]);
  const v0 = await value();
  await buy(id, 3 + i, 40 + i * 0.37); await buy(id, 1 + (i % 4), 41.13 + i * 0.29);
  const { cost, qty } = await stock(id), bag = [25, 40, 50][i % 3], bags = qty / bag;
  const old = Math.round(Math.round(cost * bag) / bag * 100) / 100; // what older screens send
  await ok(...sale([line(id, 1, 90, i % 2 ? old : undefined)]));
  await ok(...sale([line(id, bags - 1, 90, i % 2 ? Math.round(Math.round((await stock(id)).cost * bag) / bag * 100) / 100 : undefined)]));
  assert.equal((await stock(id)).qty, 0); near(await value(), v0);
}
check('25 products with uneven averages sell out completely, from new and older screens');

const rows = (await ok('GET', '/journal-entries?from=2026-12-01&to=2026-12-31'));
const list = (Array.isArray(rows) ? rows : rows.rows ?? rows.entries ?? Object.values(rows).find(Array.isArray)).flatMap(r => r.lines ?? [r]);
near(list.reduce((s, r) => s + (r.debit || 0) - (r.credit || 0), 0), 0);
check('journal debits equal credits');
