/**
 * End-to-end API check of salary increments/decrements. Creates its own data, so
 * it needs an EMPTY throwaway database and refuses to run once a user exists:
 *   API_URL=http://127.0.0.1:4100/api node scripts/verify-salary-changes.mjs
 */
import assert from 'node:assert/strict';

const base = process.env.API_URL;
if (!base) throw new Error('Set API_URL to a throwaway API.');
let cookie = '';
async function call(method, path, body, day = '2026-12-26') {
  const r = await fetch(base + path, { method, headers: { 'Content-Type': 'application/json', 'X-Work-Date': day, cookie }, body: body && JSON.stringify(body) });
  const set = r.headers.get('set-cookie');
  if (set) cookie = set.split(';')[0];
  return { status: r.status, body: await r.json() };
}
const ok = async (...args) => { const r = await call(...args); assert.ok(r.status < 300, `${args[0]} ${args[1]}: ${r.status} ${JSON.stringify(r.body)}`); return r.body; };
const refused = async (code, ...args) => { const r = await call(...args); assert.ok(r.status >= 400 && r.status < 500, `${args[1]} should be refused, got ${r.status}`); if (code) assert.equal(r.body.code, code); };
let n = 0;
const rid = () => `verify-salary-${++n}`;
const check = name => console.log('ok -', name);

await ok('POST', '/auth/setup', { name: 'T', phone: '01700000000', email: 't@example.com', password: 'verify-salary-pw' });
const account = (await ok('POST', '/money/accounts', { name: 'Cash T', type: 'cash', openingBalance: 1000000, openingDate: '2026-01-01' })).id;
const add = (name, phone, basicSalary) => ok('POST', '/payroll/employees', { name, phone, basicSalary });
const [a, b, c] = [await add('A', '01700000001', 3000), await add('B', '01700000002', 15000), await add('C', '01700000003', 10000)];
const change = (e, type, amount, year, month, requestId = rid()) => ['POST', `/payroll/employees/${e.id}/salary-changes`, { type, amount, year, month, requestId }];
const slip = async (e, year, month) => (await ok('GET', `/payroll/monthly?year=${year}&month=${month}`)).records.find(r => r.employee.id === e.id);
const employee = async (e, day) => (await ok('GET', '/payroll/employees', undefined, day)).find(x => x.id === e.id);
const generate = (year, month) => ok('POST', '/payroll/generate', { year, month });
const pay = (s, day = '2026-12-26') => ok('POST', `/payroll/${s.id}/pay`, { paymentAccountId: account, paymentDate: day });

await ok('PUT', `/payroll/employees/${c.id}`, { name: 'C', phone: '01700000003', basicSalary: 9000 });
assert.equal((await ok('GET', `/payroll/employees/${c.id}/salary-changes`)).changes.length, 0);
await ok('PUT', `/payroll/employees/${c.id}`, { name: 'C', phone: '01700000003', basicSalary: 10000 });
check('an edit before any payroll just corrects the starting salary');

await ok('POST', '/payroll/loans', { employeeId: a.id, disbursementAccountId: account, loanDate: '2026-12-01', loanAmount: 100, monthlyInstallment: 10 });
await generate(2026, 11); await generate(2026, 12);
await ok('POST', '/payroll/advances', { employeeId: a.id, accountId: account, amount: 150, requestId: rid() });
const id = rid();
assert.equal((await ok(...change(a, 'increment', 500, 2026, 12, id))).updatedSlips, 1);
assert.deepEqual([(await slip(a, 2026, 12)).basicSalary, (await slip(a, 2026, 12)).netSalary, (await slip(a, 2026, 11)).basicSalary], [3500, 3340, 3000]);
check('increment reprices the unpaid slip, keeps advance and loan, leaves the earlier month');
await ok(...change(a, 'increment', 500, 2026, 12, id));
assert.equal((await employee(a)).basicSalary, 3500);
await refused('REQUEST_REUSED', ...change(a, 'increment', 600, 2026, 12, id));
check('double submit is applied once');

await ok(...change(a, 'increment', 500, 2027, 1));
assert.deepEqual([(await employee(a)).basicSalary, (await employee(a)).upcomingSalary.newSalary, (await employee(a, '2027-01-05')).basicSalary], [3500, 4000, 4000]);
assert.equal((await slip(a, 2026, 12)).basicSalary, 3500);
await refused('BEFORE_LATEST_CHANGE', ...change(a, 'increment', 1, 2026, 12));
await refused('CHANGE_SCHEDULED', 'PUT', `/payroll/employees/${a.id}`, { name: 'A', phone: '01700000001', basicSalary: 9999 });
await ok('PUT', `/payroll/employees/${a.id}`, { name: 'A2', phone: '01700000001' });
check('future change waits for its month, across the year end');

await ok(...change(b, 'decrement', 2000, 2026, 12));
assert.equal((await slip(b, 2026, 12)).netSalary, 13000);
await refused('INVALID_SALARY', ...change(b, 'decrement', 13000, 2026, 12));
await refused('INVALID_AMOUNT', ...change(b, 'decrement', -5, 2026, 12));
await refused('INVALID_PERIOD', ...change(b, 'decrement', 5, 2026, 13));
await ok('POST', '/payroll/advances', { employeeId: b.id, accountId: account, amount: 12000, requestId: rid() });
await refused(null, ...change(b, 'decrement', 5000, 2026, 12));
assert.deepEqual([(await slip(b, 2026, 12)).basicSalary, (await employee(b)).basicSalary], [13000, 13000]);
check('decrement works; one that cannot cover the advance is refused and changes nothing');

await pay(await slip(b, 2026, 12));
await refused('PERIOD_PAID', ...change(b, 'increment', 100, 2026, 12));
await refused('PERIOD_PAID', ...change(b, 'increment', 100, 2026, 11)).catch(() => refused('BEFORE_LATEST_CHANGE', ...change(b, 'increment', 100, 2026, 11)));
const paidChange = (await ok('GET', `/payroll/employees/${b.id}/salary-changes`));
assert.deepEqual([paidChange.canCancelLatest, paidChange.earliestPeriod], [false, 202701]);
await refused('PERIOD_PAID', 'DELETE', `/payroll/employees/${b.id}/salary-changes/${paidChange.changes[0].id}`);
check('paid months are protected from changes and cancellation');
const edited = await ok('PUT', `/payroll/employees/${b.id}`, { name: 'B', phone: '01700000002', basicSalary: 14000 });
assert.equal(edited.salaryChange.effectivePeriod, 202701);
check('an edit after December is paid applies from January');

await generate(2027, 1);
assert.deepEqual([(await slip(a, 2027, 1)).basicSalary, (await slip(b, 2027, 1)).basicSalary, (await slip(c, 2027, 1)).basicSalary], [4000, 14000, 10000]);
check('payroll generation uses the salary of its month');
const latest = (await ok('GET', `/payroll/employees/${a.id}/salary-changes`)).changes;
await refused('NOT_LATEST_CHANGE', 'DELETE', `/payroll/employees/${a.id}/salary-changes/${latest[1].id}`);
await ok('DELETE', `/payroll/employees/${a.id}/salary-changes/${latest[0].id}`);
assert.equal((await slip(a, 2027, 1)).basicSalary, 3500);
check('cancelling restores the unpaid slip');

const e = await ok('PUT', `/payroll/employees/${c.id}`, { name: 'C', phone: '01700000003', basicSalary: 11000 });
assert.deepEqual([e.basicSalary, (await slip(c, 2026, 12)).basicSalary, (await slip(c, 2026, 11)).basicSalary], [11000, 11000, 10000]);
check('an edit reprices the current unpaid month and is kept in the history');

const paid = await ok('POST', '/payroll/pay-all', { month: 12, year: 2026, paymentAccountId: account, paymentDate: '2026-12-26', requestId: rid() });
assert.equal(paid.totalPaid, 3340 + 11000);
assert.equal((await ok('GET', '/finance?mode=month&date=2026-12-26')).expense, 3500 + 13000 + 11000);
const rows = JSON.stringify(await ok('GET', '/journal-entries?from=2026-12-01&to=2026-12-31'));
for (const debit of [3500, 13000, 11000]) assert.match(rows, new RegExp(`"account":"Salary Expense"[^}]*"debit":${debit}\\b`));
check('Pay All, Profit and Loss and the journal use the new salaries');

const results = await Promise.all([call(...change(c, 'increment', 100, 2027, 1)), call(...change(c, 'increment', 200, 2027, 1)), call('POST', '/payroll/generate', { year: 2027, month: 2 })]);
assert.ok(results.every(r => r.status === 201));
assert.deepEqual([(await slip(c, 2027, 1)).basicSalary, (await slip(c, 2027, 2)).basicSalary], [11300, 11300]);
check('simultaneous changes and generation stay consistent');
await ok('PATCH', `/payroll/employees/${c.id}/status`, { isActive: false });
await refused('EMPLOYEE_INACTIVE', ...change(c, 'increment', 1, 2027, 3));
check('inactive employees are refused');
