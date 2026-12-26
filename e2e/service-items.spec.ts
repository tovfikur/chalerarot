import { expect, test, type Page } from '@playwright/test';

const service = (id: string, code: string, name: string, effect: 'add' | 'deduct', rate: number) => ({ id, code, name, effect, rate });
const bootstrap = (services: object[]) => ({
  products: [{ id: 'p1', code: 'RICE-001', name: 'Test rice', cost: 60, price: 0, opening: 2000, qty: 2000, uom: 'বস্তা', smallBagKg: 25, mediumBagKg: 50, largeBagKg: 50 }],
  services,
  customers: [{ id: 'c1', code: '340', name: 'Test customer', mobile: '01700000000', opening: 0 }],
  vendors: [{ id: 'v1', code: '982', name: 'Test vendor', mobile: '01800000000', opening: 0 }],
  sales: [], purchases: [], customerPayments: [], vendorPayments: [], movements: [], expenses: [], returns: [],
  money: [], moneyAccounts: [], transfers: [], finance: { today: {}, lifetime: {} },
});

async function open(page: Page, services: object[], saved: { path: string; body: any }[]) {
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/auth/status')) return route.fulfill({ json: { setup: false, user: { id: 'u1', name: 'Admin', phone: '', email: 'a@example.com', role: 'admin', active: true } } });
    if (path.endsWith('/settings')) return route.fulfill({ json: { name: 'Test', address: '', phone: '', currency: 'BDT', fiscalStartMonth: 7, language: 'en', allowNegativeStock: false, bagTransportRates: {} } });
    if (path.endsWith('/bootstrap')) return route.fulfill({ json: bootstrap(services) });
    if (path.endsWith('/reminders')) return route.fulfill({ json: { reminders: [] } });
    if (/\/services\/[^/]+$/.test(path)) {
      const id = path.split('/').pop();
      const index = services.findIndex((s: any) => s.id === id);
      const method = route.request().method();
      if (method === 'DELETE') services.splice(index, 1);
      else services[index] = { id, ...route.request().postDataJSON() };
      saved.push({ path: `${method} ${path}`, body: route.request().postDataJSON() });
      return route.fulfill({ json: { id } });
    }
    if (route.request().method() === 'POST') {
      const body = route.request().postDataJSON();
      saved.push({ path, body });
      if (path.endsWith('/services')) services.push({ id: 's-new', ...body });
      return route.fulfill({ status: 201, json: { id: 'new-1', invoiceNo: 'E2E-1', total: 1 } });
    }
    return route.fulfill({ json: [] });
  });
  await page.goto('/');
}

test('adds, edits and deletes a service in the stock page table', async ({ page }) => {
  const saved: { path: string; body: any }[] = [];
  await open(page, [], saved);
  await page.getByTestId('nav-stock').click();
  if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/stock.png` });
  await page.getByTestId('stock-add-service').click();
  await page.getByTestId('service-save').click();
  await expect(page.getByRole('alert')).toContainText('Service name is required');
  await page.getByTestId('service-code').fill('S1');
  await page.getByTestId('service-name').fill('Test service');
  await page.getByTestId('service-effect-deduct').click();
  await page.getByTestId('service-rate').fill('25');
  await page.getByTestId('service-save').click();
  // Saving closes the form and shows the service in the table.
  const row = page.getByTestId('service-row-s-new');
  await expect(row).toContainText('Test service');
  await expect(row).toContainText('Deducted from total');
  await expect(page.getByTestId('service-modal')).toBeHidden();
  expect(saved[0]).toMatchObject({ path: '/api/services', body: { code: 'S1', name: 'Test service', effect: 'deduct', rate: 25 } });
  if (process.env.SHOT_DIR) { await page.waitForTimeout(500); await page.screenshot({ path: `${process.env.SHOT_DIR}/table.png` }); }

  await page.getByTestId('edit-service-s-new').click();
  await expect(page.getByTestId('service-name')).toHaveValue('Test service');
  await page.getByTestId('service-name').fill('Renamed service');
  await page.getByTestId('service-effect-add').click();
  await page.getByTestId('service-save').click();
  await expect(row).toContainText('Renamed service');
  await expect(row).toContainText('Added to total');
  expect(saved[1]).toMatchObject({ path: 'PUT /api/services/s-new', body: { name: 'Renamed service', effect: 'add', rate: 25 } });

  await page.getByTestId('delete-service-s-new').click();
  expect(saved).toHaveLength(2);
  await page.getByTestId('confirm-delete-service-s-new').click();
  await expect(page.getByText('No services added yet.')).toBeVisible();
  expect(saved[2].path).toBe('DELETE /api/services/s-new');
});

for (const mode of ['sale', 'purchase'] as const) {
  test(`service rows change the ${mode} total but are not sent as products`, async ({ page }) => {
    const saved: { path: string; body: any }[] = [];
    await open(page, [service('s1', 'S1', 'Extra charge', 'add', 100), service('s2', 'S2', 'Less charge', 'deduct', 30)], saved);
    await page.getByTestId(`nav-${mode}`).click();
    const rate = mode === 'sale' ? 'Sale rate' : 'Purchase rate';
    await page.getByRole('textbox', { name: /Customer code|Vendor code|Supplier code/ }).first().fill(mode === 'sale' ? '340' : '982');
    await page.getByText(mode === 'sale' ? 'Test customer' : 'Test vendor').first().click();
    await page.getByLabel('Product code 1').fill('RICE-001');
    await page.getByLabel('Select product Test rice').click();
    await page.getByLabel('Quantity 1').fill('2');
    await page.getByLabel(`${rate} 1`).fill('3000');

    await page.getByTestId('add-product-row').click();
    await page.getByLabel('Product code 2').fill('Extra');
    await page.getByLabel('Select product Extra charge').click();
    await expect(page.getByLabel('Quantity 2')).toHaveValue('1');
    await expect(page.getByLabel(`${rate} 2`)).toHaveValue('100');
    // Enter on the last field of a service row opens the next row.
    await page.getByLabel(`${rate} 2`).press('Enter');
    await page.getByLabel('Product code 3').fill('S2');
    await page.getByLabel('Select product Less charge').click();
    await page.getByLabel('Quantity 3').fill('2');
    if (process.env.SHOT_DIR) await page.screenshot({ path: `${process.env.SHOT_DIR}/${mode}.png` });

    await page.getByTestId('complete-invoice').click();
    await expect(page.getByText('Less charge × 2')).toBeVisible();
    await expect(page.getByText('৳6,040').first()).toBeVisible();
    if (process.env.SHOT_DIR) { await page.waitForTimeout(600); await page.screenshot({ path: `${process.env.SHOT_DIR}/${mode}-review.png` }); }
    await page.getByTestId('execute-invoice').click();
    await expect.poll(() => saved.find(s => s.path === `/api/${mode}s`)).toBeTruthy();
    const body = saved.find(s => s.path === `/api/${mode}s`)!.body;
    expect(body.lines).toHaveLength(1);
    expect(body.lines[0]).toMatchObject({ productId: 'p1', enteredQty: 2, rate: 60 });
    expect(body.services).toEqual([{ serviceId: 's1', qty: 1, rate: 100 }, { serviceId: 's2', qty: 2, rate: 30 }]);
  });
}

test('blocks deductions larger than the invoice', async ({ page }) => {
  const saved: { path: string; body: any }[] = [];
  await open(page, [service('s2', 'S2', 'Less charge', 'deduct', 30)], saved);
  await page.getByTestId('nav-sale').click();
  await page.getByLabel('Customer code').fill('340');
  await page.getByText('Test customer').first().click();
  await page.getByLabel('Product code 1').fill('S2');
  await page.getByLabel('Select product Less charge').click();
  await page.getByTestId('complete-invoice').click();
  await expect(page.getByRole('alert')).toContainText('cannot be more than the invoice total');
});
