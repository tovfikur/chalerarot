import { expect, test } from '@playwright/test';

test('raises a salary from the employee list, shows history and cancels it', async ({ page }) => {
  const requests: { method: string; body: any }[] = [];
  let changes: any[] = [];
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    const method = route.request().method();
    if (path.endsWith('/auth/status')) return route.fulfill({ json: { setup: false, user: { id: 'u1', name: 'Admin', phone: '', email: 'a@example.com', role: 'admin', active: true } } });
    if (path.endsWith('/settings')) return route.fulfill({ json: { name: 'Test', address: '', phone: '', currency: 'BDT', language: 'en' } });
    if (path.endsWith('/bootstrap')) return route.fulfill({ json: { products: [], services: [], customers: [], vendors: [], sales: [], purchases: [], customerPayments: [], vendorPayments: [], movements: [], expenses: [], returns: [], money: [], moneyAccounts: [], transfers: [], finance: { today: {}, lifetime: {} } } });
    if (path.endsWith('/reminders')) return route.fulfill({ json: { reminders: [] } });
    if (path.includes('/salary-changes')) {
      if (method === 'GET') return route.fulfill({ json: { latestSalary: changes[0]?.newSalary ?? 3000, earliestPeriod: changes[0]?.effectivePeriod ?? null, canCancelLatest: changes.length > 0, changes } });
      const body = route.request().postDataJSON();
      requests.push({ method, body });
      if (method === 'DELETE') changes = [];
      else changes = [{ id: body.requestId, effectivePeriod: body.year * 100 + body.month, previousSalary: 3000, newSalary: 3000 + body.amount, note: body.note, createdAt: '' }];
      return route.fulfill({ json: { ...changes[0], updatedSlips: 1 } });
    }
    if (path.endsWith('/payroll/employees')) return route.fulfill({ json: [{ id: 'e1', employeeCode: 'EMP-0001', name: 'Test employee', phone: '01700000000', address: '', isActive: true, basicSalary: 3000, unpaidSalary: 0, unpaidMonths: 0, currentSalaryAdvance: 0, advanceAvailable: 3000, outstandingLoan: 0, activeLoansCount: 0, totalMonthlyInstallment: 0, hasRecords: false,
      upcomingSalary: changes[0] ? { effectivePeriod: changes[0].effectivePeriod, newSalary: changes[0].newSalary } : null }] });
    if (path.endsWith('/payroll/monthly')) return route.fulfill({ json: { month: 1, year: 2027, hasAnyPayroll: false, activeEmployeesCount: 1, records: [], summary: { totalEmployees: 0, paidCount: 0, pendingCount: 0, totalBasicSalary: 0, totalLoanAdjustment: 0, totalNetSalary: 0, totalPaid: 0, totalPending: 0 } } });
    return route.fulfill({ json: [] });
  });
  await page.goto('/#/payroll');
  await page.getByText('Employees (1)').click();
  await page.getByTestId('salary-change-EMP-0001').click();
  const modal = page.getByTestId('salary-change-modal');
  const preview = page.getByTestId('salary-preview');
  await modal.getByPlaceholder('500').fill('500');
  await expect(preview).toContainText('+');
  await expect(preview).toContainText('3,500');
  await page.getByTestId('salary-decrement').click();
  await expect(preview).toContainText('2,500');
  await modal.getByPlaceholder('500').fill('3000');
  await expect(preview).toContainText('must be above zero');
  await page.getByTestId('salary-increment').click();
  await modal.getByPlaceholder('500').fill('500');
  const month = await modal.locator('select option').last().getAttribute('value');
  await modal.locator('select').selectOption(month!);
  await page.getByTestId('salary-save').click();
  await expect(modal).toHaveCount(0);
  expect(requests[0]).toMatchObject({ method: 'POST', body: { type: 'increment', amount: 500, year: Math.floor(Number(month) / 100), month: Number(month) % 100 } });
  await page.getByTestId('salary-change-EMP-0001').click();
  await expect(page.getByTestId('salary-history-row')).toHaveCount(1);
  await page.getByTestId('salary-cancel-latest').click();
  await page.getByTestId('salary-cancel-latest').click();
  await expect(modal).toHaveCount(0);
  expect(requests[1].method).toBe('DELETE');
});
