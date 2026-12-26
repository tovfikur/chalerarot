import { db } from './db';
import { todayStr } from './units';

/**
 * THE single canonical financial calculation. Home, Accounts and the API all
 * read these numbers; nothing else is allowed to compute profit independently.
 *
 *   Net Sales     = Sales - Sales Return
 *   Net Purchase  = Purchase - Purchase Return
 *   COGS          = Cost recorded on sales - cost reversed on sales returns
 *   Gross Profit  = Net Sales - COGS
 *   Net Profit    = Gross Profit - Expenses - Other income/expense
 *   (settlement discounts: allowed to customers is an expense, received
 *    from suppliers is income; both are in Other income/expense)
 *   (service lines on sales are part of Sales; service lines and
 *    other expense on purchases are not stock, so they go to Other income/expense)
 *
 * Sale costs and returned costs come from their dated inventory transactions,
 * including any negative-stock cost corrections. StockMovement remains the
 * source for dated inventory values and stock adjustment expenses.
 */

export type PeriodMode = 'day' | 'month' | 'year' | 'all' | 'range';

export type PeriodFinance = {
  mode: PeriodMode;
  start: string;
  end: string;
  sales: number;
  salesReturn: number;
  netSales: number;
  /** Opening Stock Value used by the formula = carry-in + baseline added in period. */
  openingStockValue: number;
  /** Inventory already on hand when the period started. */
  openingStockCarryIn: number;
  /** Opening-stock baseline recorded inside the period (product setup). */
  openingStockAdded: number;
  purchase: number;
  purchaseReturn: number;
  netPurchase: number;
  capitalizedLandedCost: number;
  closingStockValue: number;
  damagedStockValue: number;
  cogs: number;
  grossProfit: number;
  expense: number;
  otherIncomeExpense: number;
  /** Discounts given to customers when collecting dues. */
  salesDiscount: number;
  /** Discounts received from suppliers when paying dues. */
  purchaseDiscount: number;
  netProfit: number;
};

const round2 = (n: number) => Math.round(n * 100) / 100;
const sum = (a: number[]) => round2(a.reduce((s, x) => s + x, 0));

/** Inclusive business-date bounds for a period. */
export function periodBounds(mode: PeriodMode, ref?: string, end?: string): { start: string; end: string } {
  if (mode === 'all') return { start: '0000-01-01', end: '9999-12-31' };
  if (mode === 'range') {
    const ok = (s?: string) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);
    const s = ok(ref) ? ref! : todayStr();
    const e = ok(end) ? end! : s;
    return s <= e ? { start: s, end: e } : { start: e, end: s };
  }
  const day = ref && /^\d{4}-\d{2}-\d{2}$/.test(ref) ? ref : todayStr();
  const [y, m, d] = day.split('-').map(Number);
  if (mode === 'day') return { start: day, end: day };
  if (mode === 'month') {
    const last = new Date(Date.UTC(y, m, 0)).getUTCDate();
    return { start: `${day.slice(0, 7)}-01`, end: `${day.slice(0, 7)}-${String(last).padStart(2, '0')}` };
  }
  return { start: `${y}-01-01`, end: `${y}-12-31` };
}

/**
 * Sellable inventory value immediately BEFORE `start` (opening) and up to and
 * including `end` (closing), from the movement trail only.
 * Damaged stock is reported separately and never counted as sellable stock.
 */
export async function inventoryValueAt(date: string, inclusive: boolean): Promise<{ sellable: number; damaged: number }> {
  const rows = await db.stockMovement.findMany({
    where: inclusive ? { date: { lte: date } } : { date: { lt: date } },
    select: { bucket: true, value: true },
  });
  let sellable = 0;
  let damaged = 0;
  for (const r of rows) {
    if (r.bucket === 'damaged') damaged += r.value;
    else sellable += r.value;
  }
  return { sellable: round2(sellable), damaged: round2(damaged) };
}

export async function periodFinance(mode: PeriodMode, ref?: string, end?: string): Promise<PeriodFinance> {
  const bounds = periodBounds(mode, ref, end);
  const { start, end: endDate } = bounds;
  const inRange = { gte: start, lte: endDate };
  const [sales, saleItems, rets, purchases, expenses, purchaseItems, openV, closeV, openingAdded, journalLines, stockAdjustments, openingStockCostAdjustments, paidPayrolls, purchaseServices] = await Promise.all([
    db.sale.findMany({ where: { date: inRange }, select: { total: true } }),
    db.saleItem.findMany({ where: { sale: { date: inRange } }, select: { cogs: true } }),
    db.productReturn.findMany({ where: { date: inRange }, select: { kind: true, totalAmount: true, items: { select: { cogs: true } } } }),
    db.purchase.findMany({ where: { date: inRange }, select: { total: true, otherExpense: true, otherExpenseInTotal: true } }),
    db.expense.findMany({ where: { date: inRange, deletedAt: null }, select: { amount: true, capitalized: true } }),
    db.purchaseItem.findMany({ where: { OR: [{ otherCost: { gt: 0 } }, { transportCost: { gt: 0 } }] }, select: { id: true, otherCost: true, transportCost: true, qtyKg: true, purchase: { select: { date: true } }, product: { select: { mediumBagKg: true } } } }),
    inventoryValueAt(start, false),
    inventoryValueAt(endDate, true),
    // Keep opening-stock setup visible in the period's inventory value fields.
    db.stockMovement.findMany({ where: { type: 'OPENING', bucket: 'sellable', date: inRange }, select: { value: true } }),
    db.journalLine.findMany({ where: { entry: { active: true, status: 'posted', sourceType: 'manual', date: inRange } }, select: { debit: true, credit: true, account: { select: { type: true } } } }),
    db.stockMovement.findMany({ where: { type: { in: ['ADJUSTMENT', 'REVALUE'] }, bucket: 'sellable', date: inRange }, select: { value: true } }),
    db.stockMovement.findMany({ where: { type: 'NEGATIVE_STOCK_COGS_ADJUSTMENT', bucket: 'sellable', date: inRange, note: { startsWith: 'Imported opening stock cost adjusted' } }, select: { value: true } }),
    db.payroll.findMany({ where: { paymentStatus: 'paid', paymentDate: inRange }, select: { basicSalary: true } }),
    db.invoiceService.findMany({ where: { purchase: { date: inRange } }, select: { amount: true } }),
  ]);
  const [salesDiscountAgg, purchaseDiscountAgg] = await Promise.all([
    db.customerPayment.aggregate({ where: { active: true, isDiscount: true, date: inRange }, _sum: { amount: true } }),
    db.vendorPayment.aggregate({ where: { active: true, isDiscount: true, date: inRange }, _sum: { amount: true } }),
  ]);
  const salesDiscount = round2(salesDiscountAgg._sum.amount ?? 0);
  const purchaseDiscount = round2(purchaseDiscountAgg._sum.amount ?? 0);

  const salesTotal = sum(sales.map(s => s.total));
  const salesReturn = sum(rets.filter(r => r.kind === 'sale').map(r => r.totalAmount));
  const purchase = sum(purchases.map(p => p.total));
  const purchaseReturn = sum(rets.filter(r => r.kind === 'purchase').map(r => r.totalAmount));
  // Stock audits and cost revaluations do not move cash, but their signed
  // inventory value change is an expense (or expense credit) in account 6100.
  const payrollExpense = sum(paidPayrolls.map(p => p.basicSalary));
  const expense = round2(sum(expenses.filter(e => !e.capitalized).map(e => e.amount)) + payrollExpense - sum(stockAdjustments.map(m => m.value)));

  // Other cost per bag is capitalized into purchase inventory and retained as
  // a separate report metric; sale item COGS already includes its unit cost.
  const landedPurchase = sum(purchaseItems
    .filter(i => i.purchase.date >= start && i.purchase.date <= endDate)
    .map(i => (i.otherCost + i.transportCost) * i.qtyKg / (i.product.mediumBagKg || 50)));
  const capitalizedLandedCost = landedPurchase;

  const netSales = round2(salesTotal - salesReturn);
  const netPurchase = round2(purchase - purchaseReturn);
  const openingStockCarryIn = openV.sellable;
  const openingStockAdded = round2(openingAdded.reduce((acc, x) => acc + x.value, 0));
  const openingStockValue = round2(openingStockCarryIn + openingStockAdded);
  const closingStockValue = closeV.sellable;
  // Stock adjustments are shown in operating expenses above and do not alter
  // the sale and return cost amounts below.
  const saleCost = sum(saleItems.map(item => item.cogs));
  const returnedCost = sum(rets.filter(r => r.kind === 'sale').flatMap(r => r.items.map(item => item.cogs)));
  // Imported negative opening stock has no sale line to carry its eventual
  // cost correction, so book that correction on the receipt date. Corrections
  // tied to real sale lines are already reflected in the updated sale item COGS.
  const importedOpeningCostCorrection = sum(openingStockCostAdjustments.map(m => -m.value));
  const cogs = round2(saleCost - returnedCost + importedOpeningCostCorrection);
  const grossProfit = round2(netSales - cogs);
  // Signed presentation convention: income is negative (subtracted below to
  // increase profit); expense is positive (subtracted below to reduce profit).
  const otherIncomeExpense = round2(journalLines.reduce((total, line) => total + (
    line.account.type === 'income' || line.account.type === 'expense' ? line.debit - line.credit : 0
  ), 0) + salesDiscount - purchaseDiscount + sum(purchaseServices.map(s => s.amount))
    + sum(purchases.map(p => p.otherExpenseInTotal ? p.otherExpense : 0)));
  const netProfit = round2(grossProfit - expense - otherIncomeExpense);

  return {
    mode, start, end: endDate,
    sales: salesTotal, salesReturn, netSales,
    openingStockValue, openingStockCarryIn, openingStockAdded,
    purchase, purchaseReturn, netPurchase, capitalizedLandedCost,
    closingStockValue, damagedStockValue: closeV.damaged,
    cogs, grossProfit, expense, otherIncomeExpense, salesDiscount, purchaseDiscount, netProfit,
  };
}

/**
 * Lifetime (all-time) figures: the exact same canonical calculation over the
 * widest possible window, so there is only ever one implementation.
 */
export async function lifetimeFinance(): Promise<PeriodFinance> {
  const f = await periodFinance('all');
  return { ...f, mode: 'all', start: '', end: '' };
}
