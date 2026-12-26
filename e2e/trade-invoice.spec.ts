import { expect, test } from '@playwright/test';

const bootstrap = {
  products: [{ id: 'p1', code: 'RICE-001', name: 'Test rice', description: '', cost: 900, price: 1200, opening: 40, qty: 40, uom: 'kg', smallBagKg: 25, mediumBagKg: 50, largeBagKg: 50 }],
  customers: [{ id: 'c1', code: '340', name: 'Test customer', mobile: '01700000000', opening: 0 }],
  vendors: [{ id: 'v1', code: 'VEN-982', name: 'Test vendor', mobile: '01800000000', opening: 0 }],
  sales: [], purchases: [], customerPayments: [], vendorPayments: [], movements: [], expenses: [], returns: [],
  money: [], moneyAccounts: [], transfers: [], finance: { today: {}, lifetime: {} },
};

test('creates a sale invoice with explicit rates and selected party', async ({ page }) => {
  let savedSale: Record<string, unknown> | undefined;
  page.on('pageerror', error => console.log('page error', error.stack));
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/bootstrap')) return route.fulfill({ json: bootstrap });
    if (path.endsWith('/sales') && route.request().method() === 'POST') {
      savedSale = route.request().postDataJSON();
      return route.fulfill({ json: { id: 'sale-e2e-1', invoiceNo: 'SAL-E2E-1', total: 6000 } });
    }
    if (path.endsWith('/reminders')) return route.fulfill({ json: { reminders: [] } });
    return route.fulfill({ json: [] });
  });

  const bootstrapResponse = page.waitForResponse(response => response.url().endsWith('/api/bootstrap'));
  await page.goto('/');
  await bootstrapResponse;
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await page.getByTestId('nav-sale').click();

  await page.getByLabel('Open calendar').click();
  const calendar = page.getByTestId('invoice-calendar-modal');
  await expect(calendar).toBeVisible();
  await page.getByLabel(/^Choose \d{4}-\d{2}-15$/).click();
  await expect(page.getByLabel('Invoice date')).toHaveValue(/\d{2}\/\d{2}\/\d{4}/);

  await page.getByLabel('Product code 1').fill('RICE-001');
  await expect(page.getByTestId('add-product-row')).toHaveCount(1);
  const productDropdown = await page.getByTestId('product-dropdown-1').boundingBox();
  expect(productDropdown?.width ?? 0).toBeGreaterThan(320);
  await page.getByLabel('Select product Test rice').click();
  const rate = page.getByLabel('Sale rate 1');
  await expect(rate).toHaveValue('');
  await page.getByLabel('Quantity 1').fill('2');

  await page.getByTestId('complete-invoice').click();
  await expect(page.getByRole('alert')).toContainText('Select a customer');
  expect(savedSale).toBeUndefined();

  await page.getByLabel('Customer code').fill('340');
  await page.getByText('Test customer').first().click();
  await page.getByTestId('complete-invoice').click();
  await expect(page.getByRole('alert')).toContainText('Enter a sale rate');
  expect(savedSale).toBeUndefined();

  await rate.fill('3000');
  await page.getByTestId('complete-invoice').click();
  await expect(page.getByText('Test customer').last()).toBeVisible();
  const dueUnderCash = page.getByTestId('modal-due-after-cash');
  await expect(dueUnderCash).toBeVisible();
  await expect(page.getByLabel('Cash paid')).toHaveValue('6000');
  await expect(dueUnderCash).toContainText('পর বাকি');
  await page.getByTestId('execute-invoice').click();

  await expect.poll(() => savedSale).toBeTruthy();
  expect(savedSale).toMatchObject({
    customerId: 'c1',
    lines: [{ productId: 'p1', unit: 'medium', enteredQty: 2, rate: 60 }],
  });
  await expect(page.getByText('SAL-E2E-1')).toBeVisible();
  await expect(page.getByLabel('Customer code')).toBeFocused();
});

test('completes the sale workflow with keyboard navigation', async ({ page }) => {
  let savedSale: Record<string, unknown> | undefined;
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/bootstrap')) return route.fulfill({ json: bootstrap });
    if (path.endsWith('/sales') && route.request().method() === 'POST') {
      savedSale = route.request().postDataJSON();
      return route.fulfill({ json: { id: 'sale-keyboard-e2e', invoiceNo: 'SAL-KEY-1', total: 6000 } });
    }
    if (path.endsWith('/reminders')) return route.fulfill({ json: { reminders: [] } });
    return route.fulfill({ json: [] });
  });

  const bootstrapResponse = page.waitForResponse(response => response.url().endsWith('/api/bootstrap'));
  await page.goto('/');
  await bootstrapResponse;
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

  const saleNavigation = page.getByTestId('nav-sale');
  await saleNavigation.focus();
  await page.keyboard.press('Enter');

  const customerCode = page.getByLabel('Customer code');
  await expect(customerCode).toBeFocused();
  await customerCode.fill('340');
  await customerCode.press('ArrowDown');
  await customerCode.press('Enter');

  const date = page.getByLabel('Invoice date');
  await expect(date).toBeFocused();
  const calendarButton = page.getByLabel('Open calendar');
  await calendarButton.focus();
  await page.keyboard.press('Enter');
  await expect(page.getByTestId('invoice-calendar-modal')).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(page.getByTestId('invoice-calendar-modal')).toBeHidden();
  await date.focus();
  await date.press('Enter');

  const productCode = page.getByLabel('Product code 1');
  await expect(productCode).toBeFocused();
  await productCode.press('ArrowDown');
  await productCode.press('Enter');

  const quantity = page.getByLabel('Quantity 1');
  await expect(quantity).toBeFocused();
  await quantity.fill('2');
  await quantity.press('Enter');

  const purchaseCost = page.getByLabel('Purchase cost 1');
  await expect(purchaseCost).toBeFocused();
  await purchaseCost.fill('1000');
  await purchaseCost.press('Enter');

  const saleRate = page.getByLabel('Sale rate 1');
  await expect(saleRate).toBeFocused();
  await saleRate.fill('3000');
  await saleRate.press('Enter');
  const complete = page.getByTestId('complete-invoice');
  await complete.focus();
  await page.keyboard.press('Enter');

  const cash = page.getByLabel('Cash paid');
  await expect(cash).toBeVisible();
  await expect(cash).toBeFocused();
  const dueUnderCashKeyboard = page.getByTestId('modal-due-after-cash');
  await expect(dueUnderCashKeyboard).toBeVisible();
  await expect(cash).toHaveValue('6000');
  await expect(dueUnderCashKeyboard).toContainText('পর বাকি');
  await cash.press('Enter');
  await page.getByLabel('Bank paid').press('Enter');
  await page.getByLabel('Discount').press('Enter');
  await page.getByLabel('Transport cost').press('Enter');
  await page.getByTestId('execute-invoice').focus();
  await page.keyboard.press('Enter');

  await expect.poll(() => savedSale).toBeTruthy();
  expect(savedSale).toMatchObject({
    customerId: 'c1',
    lines: [{ productId: 'p1', unit: 'medium', enteredQty: 2, rate: 60 }],
  });
  await expect(customerCode).toBeFocused();
});

test('completes the purchase workflow with keyboard navigation', async ({ page }) => {
  let savedPurchase: Record<string, unknown> | undefined;
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/bootstrap')) return route.fulfill({ json: bootstrap });
    if (path.endsWith('/purchases') && route.request().method() === 'POST') {
      savedPurchase = route.request().postDataJSON();
      return route.fulfill({ json: { id: 'purchase-keyboard-e2e', invoiceNo: 'PUR-KEY-1', total: 6000 } });
    }
    if (path.endsWith('/reminders')) return route.fulfill({ json: { reminders: [] } });
    return route.fulfill({ json: [] });
  });

  const bootstrapResponse = page.waitForResponse(response => response.url().endsWith('/api/bootstrap'));
  await page.goto('/');
  await bootstrapResponse;
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

  const purchaseNavigation = page.getByTestId('nav-purchase');
  await purchaseNavigation.focus();
  await page.keyboard.press('Enter');

  const vendorCode = page.getByLabel('Vendor code');
  await expect(vendorCode).toBeFocused();
  await vendorCode.fill('VEN-982');
  await vendorCode.press('ArrowDown');
  await vendorCode.press('Enter');
  await expect(vendorCode).toHaveValue('VEN-982');
  await page.getByLabel('Invoice date').press('Enter');

  const productCode = page.getByLabel('Product code 1');
  await productCode.fill('RICE-001');
  await productCode.press('Enter');
  await page.getByLabel('Quantity 1').fill('2');
  await page.getByLabel('Quantity 1').press('Enter');
  const purchaseRate = page.getByLabel('Purchase rate 1');
  await purchaseRate.fill('3000');
  await purchaseRate.press('Enter');
  const complete = page.getByTestId('complete-invoice');
  await complete.focus();
  await page.keyboard.press('Enter');

  await page.getByLabel('Cash paid').press('Enter');
  await page.getByLabel('Bank paid').press('Enter');
  await page.getByLabel('Discount').press('Enter');
  await page.getByLabel('Transport cost').press('Enter');
  await page.getByTestId('execute-invoice').focus();
  await page.keyboard.press('Enter');

  await expect.poll(() => savedPurchase).toBeTruthy();
  expect(savedPurchase).toMatchObject({
    vendorId: 'v1',
    lines: [{ productId: 'p1', unit: 'medium', enteredQty: 2, rate: 60 }],
  });
});

test('saves and reloads the vendor code entered in the party form', async ({ page }) => {
  let savedVendor: Record<string, unknown> | undefined;
  const vendors = [...bootstrap.vendors];
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/bootstrap')) return route.fulfill({ json: { ...bootstrap, vendors } });
    if (path.endsWith('/vendors') && route.request().method() === 'POST') {
      savedVendor = route.request().postDataJSON();
      vendors.push({ id: 'v-new', ...savedVendor } as typeof bootstrap.vendors[number]);
      return route.fulfill({ status: 201, json: { id: 'v-new' } });
    }
    if (path.endsWith('/reminders')) return route.fulfill({ json: { reminders: [] } });
    return route.fulfill({ json: [] });
  });

  const bootstrapResponse = page.waitForResponse(response => response.url().endsWith('/api/bootstrap'));
  await page.goto('/');
  await bootstrapResponse;
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await page.getByTestId('nav-vendors').click();
  await page.getByTestId('list-page-add').click();
  await page.getByLabel('Party code').fill('VEND-ALPHA-01');
  await page.getByLabel('Party name').fill('Code persistence test');
  await page.getByTestId('save-party').click();

  await expect.poll(() => savedVendor?.code).toBe('VEND-ALPHA-01');
  await expect(page.getByText('VEND-ALPHA-01')).toBeVisible();
});

test('creates and edits a customer, then finds the updated customer in sales', async ({ page }) => {
  let createdCustomer: Record<string, unknown> | undefined;
  let updatedCustomer: Record<string, unknown> | undefined;
  const customers = [...bootstrap.customers];
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/bootstrap')) return route.fulfill({ json: { ...bootstrap, customers } });
    if (path.endsWith('/customers') && route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      createdCustomer = body;
      customers.push({ id: 'c-new', code: '', name: '', mobile: '', ...body, opening: Number(body.opening) });
      return route.fulfill({ status: 201, json: { id: 'c-new' } });
    }
    if (path.endsWith('/customers/c-new') && route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      updatedCustomer = body;
      Object.assign(customers.find(customer => customer.id === 'c-new')!, body);
      return route.fulfill({ json: { id: 'c-new' } });
    }
    if (path.endsWith('/reminders')) return route.fulfill({ json: { reminders: [] } });
    return route.fulfill({ json: [] });
  });

  const bootstrapResponse = page.waitForResponse(response => response.url().endsWith('/api/bootstrap'));
  await page.goto('/');
  await bootstrapResponse;
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));

  await page.getByTestId('nav-customers').click();
  await page.getByTestId('list-page-add').click();
  await page.getByLabel('Party code').fill('CUST-ALPHA');
  await page.getByLabel('Party name').fill('Customer create test');
  const afterCreate = page.waitForResponse(response => response.url().endsWith('/api/bootstrap'));
  await page.getByTestId('save-party').click();
  await afterCreate;
  await expect.poll(() => createdCustomer?.code).toBe('CUST-ALPHA');
  await expect(page.getByText('Customer create test')).toBeVisible();

  await page.getByText('Customer create test').click();
  await page.getByTestId('edit-party').click();
  await page.getByLabel('Party code').fill('CUST-ALPHA-EDITED');
  await page.getByLabel('Party name').fill('Customer edit test');
  const afterUpdate = page.waitForResponse(response => response.url().endsWith('/api/bootstrap'));
  await page.getByTestId('save-party').click();
  await afterUpdate;
  await expect.poll(() => updatedCustomer?.code).toBe('CUST-ALPHA-EDITED');
  await expect(page.getByText('Customer edit test')).toBeVisible();

  await page.getByTestId('nav-sale').click();
  const customerCode = page.getByLabel('Customer code');
  await customerCode.fill('CUST-ALPHA-EDITED');
  await expect(page.getByText('Customer edit test')).toBeVisible();
  await page.getByText('Customer edit test').last().click();
  await expect(customerCode).toHaveValue('CUST-ALPHA-EDITED');
});

test('saves and reloads product code, description, and unit through the database API', async ({ page }) => {
  let savedProduct: Record<string, unknown> | undefined;
  let updatedProduct: Record<string, unknown> | undefined;
  page.on('dialog', dialog => dialog.accept());
  const products = [...bootstrap.products];
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/bootstrap')) return route.fulfill({ json: { ...bootstrap, products } });
    if (path.endsWith('/products') && route.request().method() === 'POST') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      savedProduct = body;
      const product: typeof bootstrap.products[number] = {
        id: 'p-new', code: String(body.code), name: String(body.name), description: String(body.description),
        cost: Number(body.cost), price: Number(body.price), opening: 0, qty: 0, uom: String(body.uom),
        smallBagKg: Number(body.smallBagKg), mediumBagKg: Number(body.mediumBagKg), largeBagKg: Number(body.largeBagKg),
      };
      products.push(product);
      return route.fulfill({ status: 201, json: { id: product.id, product } });
    }
    if (path.endsWith('/products/p-new') && route.request().method() === 'PUT') {
      const body = route.request().postDataJSON() as Record<string, unknown>;
      updatedProduct = body;
      const index = products.findIndex(product => product.id === 'p-new');
      products[index] = {
        ...products[index], code: String(body.code), description: String(body.description),
        uom: String(body.uom), cost: Number(body.cost), price: Number(body.price),
      };
      return route.fulfill({ json: { id: 'p-new', product: products[index] } });
    }
    if (path.endsWith('/reminders')) return route.fulfill({ json: { reminders: [] } });
    return route.fulfill({ json: [] });
  });

  const bootstrapResponse = page.waitForResponse(response => response.url().endsWith('/api/bootstrap'));
  await page.goto('/');
  await bootstrapResponse;
  await page.evaluate(() => new Promise<void>(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await page.getByTestId('nav-stock').click();
  await page.getByTestId('stock-add-product').click();
  await page.getByTestId('stock-product-code').fill('RICE-ALPHA');
  await page.getByTestId('stock-product-name').fill('Product persistence test');
  await page.getByTestId('stock-product-bag-kg').fill('50');
  await page.getByTestId('stock-product-description').fill('Saved product details');
  await page.getByTestId('stock-product-cost').fill('42');
  await page.getByTestId('stock-product-price').fill('55');
  const reloadedBootstrap = page.waitForResponse(response => response.url().endsWith('/api/bootstrap'));
  await page.getByTestId('stock-save-product').click();
  await reloadedBootstrap;

  await expect.poll(() => savedProduct?.code).toBe('RICE-ALPHA');
  expect(savedProduct?.description).toBe('Saved product details');
  expect(savedProduct?.uom).toBe('বস্তা');
  expect(savedProduct?.mediumBagKg).toBe(50);
  await expect(page.getByText('RICE-ALPHA')).toBeVisible();
  await page.getByTestId('edit-product-p-new').click();
  await page.getByTestId('stock-product-code').fill('RICE-ALPHA-UPDATED');
  await page.getByTestId('stock-product-description').fill('Updated product details');
  await page.getByTestId('stock-save-product').click();
  await expect.poll(() => updatedProduct?.code).toBe('RICE-ALPHA-UPDATED');
  expect(updatedProduct?.description).toBe('Updated product details');
  await expect(page.getByText('RICE-ALPHA-UPDATED')).toBeVisible();
  await page.getByTestId('view-product-p-new').click();
  await expect(page.getByTestId('product-details-description')).toHaveText('Updated product details');
});

test('sale invoice shows the gross total, then payments, discount and dues', async ({ page, context }) => {
  const sale = { id: 's1', customerId: 'c1', invoiceNo: '1224', date: '2026-12-20', createdAt: '2026-12-20T08:06:00Z', total: 36300, paid: 15000, due: 21300, discount: 700, qtyKg: 1000, cogs: 0, profit: 0 };
  const accounts = [{ id: 'cash1', name: 'Main Cash', type: 'cash', active: true, balance: 0 }, { id: 'bank1', name: 'Bank', type: 'bank', active: true, balance: 0 }];
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/auth/status')) return route.fulfill({ json: { setup: false, user: { id: 'u1', name: 'Tester', phone: '', email: '', role: 'admin', active: true } } });
    if (path.endsWith('/settings')) return route.fulfill({ json: { name: 'Test shop', phone: '', address: '', currency: 'BDT', language: 'bn' } });
    if (path.endsWith('/bootstrap')) return route.fulfill({ json: { ...bootstrap, customers: [{ ...bootstrap.customers[0], opening: 5000 }], sales: [sale], moneyAccounts: accounts } });
    if (path.endsWith('/sales/s1')) return route.fulfill({ json: {
      ...sale, customer: { id: 'c1', name: 'Test customer', mobile: '' },
      items: [{ productId: 'p1', productName: 'Test rice', unit: 'medium', enteredQty: 20, qtyKg: 1000, rate: 37 }],
      payments: [{ id: 'x1', accountId: 'cash1', amount: 8000 }, { id: 'x2', accountId: 'bank1', amount: 5000 }, { id: 'x3', descriptionCode: 'transport', amount: 2000 }],
    } });
    if (path.endsWith('/reminders')) return route.fulfill({ json: { reminders: [] } });
    return route.fulfill({ json: [] });
  });
  await page.goto('/');
  await page.getByTestId('nav-sale').click();
  await page.getByTestId('open-sales-history').click();
  await page.getByText('1224', { exact: true }).first().click();
  await expect(page.getByText('মোট ইনভয়েস বাকি').last()).toBeVisible();
  const popup = context.waitForEvent('page');
  await page.getByText('প্রিভিউ', { exact: true }).last().click();
  const preview = await popup;
  await expect(preview.locator('tfoot')).toContainText('৳৩৭,০০০');
  await expect(preview.locator('.summary .row')).toHaveText([
    'ক্যাশ পরিশোধ৳৮,০০০', 'ব্যাংক পরিশোধ৳৫,০০০', 'ছাড়৳৭০০', 'পরিবহন পেমেন্ট৳২,০০০', 'মোট ইনভয়েস বাকি৳২১,৩০০',
    'পূর্বের মোট বাকি৳৫,০০০', 'সর্বমোট বাকি৳২৬,৩০০',
  ]);
});

test('purchase invoice uses the sale layout and adds other expense to the dues', async ({ page, context }) => {
  let savedPurchase: Record<string, unknown> | undefined;
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/auth/status')) return route.fulfill({ json: { setup: false, user: { id: 'u1', name: 'Tester', phone: '', email: '', role: 'admin', active: true } } });
    if (path.endsWith('/settings')) return route.fulfill({ json: { name: 'Test shop', phone: '', address: '', currency: 'BDT', language: 'bn' } });
    if (path.endsWith('/bootstrap')) return route.fulfill({ json: { ...bootstrap, moneyAccounts: [{ id: 'cash1', name: 'Main Cash', type: 'cash', active: true, balance: 100000 }] } });
    if (path.endsWith('/purchases') && route.request().method() === 'POST') {
      savedPurchase = route.request().postDataJSON();
      return route.fulfill({ json: { id: 'pur-1', invoiceNo: 'PUR-1', total: 5900 } });
    }
    if (path.endsWith('/reminders')) return route.fulfill({ json: { reminders: [] } });
    return route.fulfill({ json: [] });
  });
  await page.goto('/');
  await page.getByTestId('nav-purchase').click();
  await page.getByLabel('Vendor code').fill('VEN-982');
  await page.getByText('Test vendor').first().click();
  await page.getByLabel('Product code 1').fill('RICE-001');
  await page.getByLabel('Select product Test rice').click();
  await page.getByLabel('Quantity 1').fill('2');
  await page.getByLabel('Purchase rate 1').fill('3000');
  await page.getByTestId('complete-invoice').click();
  await page.getByLabel('Cash payment amount: Main Cash').fill('1000');
  await page.getByLabel('Discount').fill('100');
  await expect(page.getByTestId('modal-invoice-total')).toHaveText('৳৬০০০');
  await page.getByLabel('Other expense', { exact: true }).fill('250');
  await expect(page.getByTestId('modal-invoice-total')).toHaveText('৳৬২৫০');
  const popup = context.waitForEvent('page');
  await page.getByTestId('preview-purchase-invoice').click();
  const preview = await popup;
  await expect(preview.locator('tfoot tr')).toHaveText(['মোট২১০০৳৬,০০০', 'অন্যান্য খরচ৳২৫০', 'মোট৳৬,২৫০']);
  if (process.env.SHOT_DIR) await preview.screenshot({ path: `${process.env.SHOT_DIR}/purchase-preview.png` });
  await expect(preview.locator('.summary .row')).toHaveText([
    'ক্যাশ পরিশোধ৳১,০০০', 'ছাড়৳১০০', 'মোট ইনভয়েস বাকি৳৫,১৫০', 'সর্বমোট বাকি৳৫,১৫০',
  ]);
  await preview.close();
  // Paying the total less the discount settles it: no due rows and no advance.
  await page.getByLabel('Cash payment amount: Main Cash').fill('6150');
  const settledPopup = context.waitForEvent('page');
  await page.getByTestId('preview-purchase-invoice').click();
  await expect((await settledPopup).locator('.summary .row')).toHaveText(['ক্যাশ পরিশোধ৳৬,১৫০', 'ছাড়৳১০০']);
  await page.getByLabel('Cash payment amount: Main Cash').fill('1000');
  await page.getByTestId('execute-invoice').click();
  await expect.poll(() => savedPurchase).toBeTruthy();
  expect(savedPurchase).toMatchObject({ discount: 100, otherExpense: 250, paid: 1000 });
});

test('sale overpayment lowers the previous due first, then becomes an advance', async ({ page, context }) => {
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/auth/status')) return route.fulfill({ json: { setup: false, user: { id: 'u1', name: 'Tester', phone: '', email: '', role: 'admin', active: true } } });
    if (path.endsWith('/settings')) return route.fulfill({ json: { name: 'Test shop', phone: '', address: '', currency: 'BDT', language: 'bn' } });
    if (path.endsWith('/bootstrap')) return route.fulfill({ json: { ...bootstrap, customers: [{ ...bootstrap.customers[0], opening: 105900 }], moneyAccounts: [{ id: 'cash1', name: 'Main Cash', type: 'cash', active: true, balance: 0 }] } });
    if (path.endsWith('/reminders')) return route.fulfill({ json: { reminders: [] } });
    return route.fulfill({ json: [] });
  });
  await page.goto('/');
  await page.getByTestId('nav-sale').click();
  await page.getByLabel('Customer code').fill('340');
  await page.getByText('Test customer').first().click();
  await page.getByLabel('Product code 1').fill('RICE-001');
  await page.getByLabel('Select product Test rice').click();
  await page.getByLabel('Quantity 1').fill('5');
  await page.getByLabel('Sale rate 1').fill('1000');
  await page.getByTestId('complete-invoice').click();
  const cash = page.getByLabel('Cash payment amount: Main Cash');
  const final = page.getByTestId('modal-final-balance');
  await expect(cash).toBeFocused(); // the modal moves the cursor here just after opening
  await page.getByLabel('Discount').fill('100');
  await cash.fill('4900');
  const advance = page.getByTestId('modal-advance');
  await expect(advance).toHaveText('অগ্রিম:৳০');
  await expect(final).toHaveText('সর্বমোট বাকি:৳১০৫৯০০');
  await expect(page.getByText('পূর্বের মোট বাকি:')).toBeVisible();
  await cash.fill('7000');
  await expect(page.getByTestId('modal-previous-due')).toHaveText('পূর্বের মোট বাকি:৳১০৫৯০০');
  await expect(page.getByTestId('modal-extra-to-due')).toHaveText('পূর্বের বাকি থেকে জমা:−৳২১০০');
  await expect(advance).toHaveText('অগ্রিম:৳০');
  await expect(final).toHaveText('সর্বমোট বাকি:৳১০৩৮০০');
  const previewRows = async () => {
    const popup = context.waitForEvent('page');
    await page.getByTestId('preview-sale-invoice').click();
    const preview = await popup;
    const rows = await preview.locator('.summary .row').allTextContents();
    await preview.close();
    return rows;
  };
  expect(await previewRows()).toEqual([
    'ক্যাশ পরিশোধ৳৭,০০০', 'ছাড়৳১০০', 'মোট ইনভয়েস বাকি৳০', 'পূর্বের মোট বাকি৳১,০৫,৯০০', 'সর্বমোট বাকি৳১,০৩,৮০০',
  ]);
  // 4,900 for the invoice + 1,05,900 old due = 1,10,800; the last 200 is an advance.
  await cash.fill('111000');
  await expect(advance).toHaveText('অগ্রিম:৳২০০');
  await expect(final).toHaveCount(0);
  expect(await previewRows()).toEqual([
    'ক্যাশ পরিশোধ৳১,১১,০০০', 'ছাড়৳১০০', 'মোট ইনভয়েস বাকি৳০', 'পূর্বের মোট বাকি৳১,০৫,৯০০', 'অগ্রিম৳২০০',
  ]);
});

test('purchase overpayment lowers the previous due first, then becomes an advance', async ({ page, context }) => {
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/auth/status')) return route.fulfill({ json: { setup: false, user: { id: 'u1', name: 'Tester', phone: '', email: '', role: 'admin', active: true } } });
    if (path.endsWith('/settings')) return route.fulfill({ json: { name: 'Test shop', phone: '', address: '', currency: 'BDT', language: 'bn' } });
    if (path.endsWith('/bootstrap')) return route.fulfill({ json: { ...bootstrap, vendors: [{ ...bootstrap.vendors[0], opening: 5000 }], moneyAccounts: [{ id: 'cash1', name: 'Main Cash', type: 'cash', active: true, balance: 100000 }] } });
    if (path.endsWith('/reminders')) return route.fulfill({ json: { reminders: [] } });
    return route.fulfill({ json: [] });
  });
  await page.goto('/');
  await page.getByTestId('nav-purchase').click();
  await page.getByLabel('Vendor code').fill('VEN-982');
  await page.getByText('Test vendor').first().click();
  await page.getByLabel('Product code 1').fill('RICE-001');
  await page.getByLabel('Select product Test rice').click();
  await page.getByLabel('Quantity 1').fill('2');
  await page.getByLabel('Purchase rate 1').fill('3000');
  await page.getByTestId('complete-invoice').click();
  const cash = page.getByLabel('Cash payment amount: Main Cash');
  const advance = page.getByTestId('modal-advance');
  const final = page.getByTestId('modal-final-balance');
  await expect(cash).toBeFocused(); // the modal moves the cursor here just after opening
  await page.getByLabel('Discount').fill('100');
  await cash.fill('5900');
  await expect(advance).toHaveText('অগ্রিম:৳০');
  await expect(final).toHaveText('সর্বমোট বাকি:৳৫০০০');
  await cash.fill('7000');
  await expect(page.getByTestId('modal-previous-due')).toHaveText('পূর্বের মোট বাকি:৳৫০০০');
  await expect(page.getByTestId('modal-extra-to-due')).toHaveText('পূর্বের বাকি পরিশোধ:−৳১১০০');
  await expect(advance).toHaveText('অগ্রিম:৳০');
  await expect(final).toHaveText('সর্বমোট বাকি:৳৩৯০০');
  const previewRows = async () => {
    const popup = context.waitForEvent('page');
    await page.getByTestId('preview-purchase-invoice').click();
    const preview = await popup;
    const rows = await preview.locator('.summary .row').allTextContents();
    await preview.close();
    return rows;
  };
  expect(await previewRows()).toEqual(['ক্যাশ পরিশোধ৳৭,০০০', 'ছাড়৳১০০', 'পূর্বের মোট বাকি৳৫,০০০', 'সর্বমোট বাকি৳৩,৯০০']);
  // 5,900 for the invoice + 5,000 old due = 10,900; the last 100 is an advance.
  await cash.fill('11000');
  await expect(advance).toHaveText('অগ্রিম:৳১০০');
  await expect(final).toHaveCount(0);
  expect(await previewRows()).toEqual(['ক্যাশ পরিশোধ৳১১,০০০', 'ছাড়৳১০০', 'পূর্বের মোট বাকি৳৫,০০০', 'অগ্রিম৳১০০']);
});

test('invoices, previews and stock reports print the saved business name', async ({ page, context }) => {
  const shop = 'মেসার্স রাসেল ইয়াসিন এন্ড ব্রাদার্স';
  const saved = { id: 's9', invoiceNo: '77', date: '2026-12-26', createdAt: '2026-12-26T08:06:00Z', total: 5000, paid: 5000, due: 0, discount: 0 };
  await context.addInitScript(() => { window.print = () => {}; });
  await page.route('**/api/**', async route => {
    const path = new URL(route.request().url()).pathname;
    if (path.endsWith('/auth/status')) return route.fulfill({ json: { setup: false, user: { id: 'u1', name: 'Tester', phone: '', email: '', role: 'admin', active: true } } });
    if (path.endsWith('/settings')) return route.fulfill({ json: { name: shop, phone: '', address: '', currency: 'BDT', language: 'bn' } });
    if (path.endsWith('/bootstrap')) return route.fulfill({ json: { ...bootstrap, moneyAccounts: [{ id: 'cash1', name: 'Main Cash', type: 'cash', active: true, balance: 100000 }] } });
    if (path.endsWith('/reminders')) return route.fulfill({ json: { reminders: [] } });
    if (path.endsWith('/sales') && route.request().method() === 'POST') return route.fulfill({ status: 201, json: { id: 's9', invoiceNo: '77', total: 5000 } });
    if (path.endsWith('/sales/s9')) return route.fulfill({ json: { ...saved, customer: { id: bootstrap.customers[0].id, name: 'Test customer', mobile: '' }, items: [{ productId: bootstrap.products[0].id, productName: 'Test rice', unit: 'medium', enteredQty: 5, qtyKg: 250, rate: 20 }], payments: [] } });
    return route.fulfill({ json: [] });
  });
  const opened = async (click: () => Promise<void>) => {
    const popup = context.waitForEvent('page');
    await click();
    const doc = await popup;
    await expect(doc.locator('body')).toContainText(shop);
    await expect(doc.locator('body')).not.toContainText(/চালের আ(ড়|ড়)/);
    await doc.close();
  };
  await page.goto('/');
  for (const kind of ['purchase', 'sale'] as const) {
    await page.getByTestId(`nav-${kind}`).click();
    await page.getByLabel(kind === 'sale' ? 'Customer code' : 'Vendor code').fill(kind === 'sale' ? '340' : 'VEN-982');
    await page.getByText(kind === 'sale' ? 'Test customer' : 'Test vendor').first().click();
    await page.getByLabel('Product code 1').fill('RICE-001');
    await page.getByLabel('Select product Test rice').click();
    await page.getByLabel('Quantity 1').fill('5');
    await page.getByLabel(kind === 'sale' ? 'Sale rate 1' : 'Purchase rate 1').fill('1000');
    await page.getByTestId('complete-invoice').click();
    await opened(() => page.getByTestId(`preview-${kind}-invoice`).click());
    if (kind === 'purchase') { await page.keyboard.press('Escape'); await page.reload(); }
  }
  await opened(() => page.getByText('নিশ্চিত ও প্রিন্ট করুন').click());
  await page.reload();
  await page.getByTestId('nav-stock').click();
  await opened(() => page.getByText('পিডিএফ রিপোর্ট', { exact: true }).click());
});
