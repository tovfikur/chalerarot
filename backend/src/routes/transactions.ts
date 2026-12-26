import { Router, Request, Response } from 'express';
import { randomUUID } from 'node:crypto';
import { db } from '../db';
import { toKg, isUnit, transactionDay, checkPromiseDay } from '../units';
import { accountBalance, accountBalances, lockAccounts, methodForAmount, moneyBalances, recordMovement, resolveAccount } from '../money';
import { avgCost, currentAvgCost, round2, writeMovement } from '../valuation';
import { lifetimeFinance, periodFinance } from '../finance';
import { settleAll, settleParty, syncPartyInvoices, buildSettlement, buildPaymentAllocations } from '../settlement';
import { productJson } from './products';
import { serviceJson } from './services';
import { assertServiceTotal, resolveServiceLines, serviceLineJson, serviceLineSelect } from '../services';

const num = (v: unknown, d = 0) => {
  const n = typeof v === 'number' ? v : parseFloat(String(v ?? ''));
  return Number.isFinite(n) ? n : d;
};
const contraPurchaseIdFromNote = (note?: string | null) => note?.match(/\[\[TRANSPORT_CONTRA_PURCHASE:([^\]]+)\]\]/)?.[1];
const contraSaleIdFromNote = (note?: string | null) => note?.match(/\[\[TRANSPORT_CONTRA_SALE:([^\]]+)\]\]/)?.[1];
const cleanPaymentNote = (note?: string | null) => note
  ?.replace(/\[\[TRANSPORT_PAYMENT\]\]\s*/g, '')
  .replace(/\[\[TRANSPORT_CONTRA_PURCHASE:[^\]]+\]\]/g, '')
  .replace(/\[\[TRANSPORT_CONTRA_SALE:[^\]]+\]\]/g, '')
  .replace(/\[\[(?:SALE|PURCHASE)_EXTRA:[^\]]+\]\]/g, '')
  .trim() || undefined;

// An invoice needs at least one product or service line.
const hasInvoiceLines = (body: any) => Array.isArray(body?.lines) && (body.lines.length > 0 || (Array.isArray(body.services) && body.services.length > 0));

async function resolveTransportContraPurchase(t: TxClient, invoiceNo: string, amount: number) {
  const purchase = await t.purchase.findUnique({ where: { invoiceNo: invoiceNo.trim() } });
  if (!purchase) throw Object.assign(new Error('Purchase invoice number not found.'), { status: 400, code: 'CONTRA_PURCHASE_NOT_FOUND' });
  const due = settleParty('purchase', purchase.vendorId, t).then(rows => rows.get(purchase.id)?.due ?? 0);
  if (round2(await due) + 0.009 < round2(amount)) {
    throw Object.assign(new Error('The purchase invoice has less remaining payable than the transport amount.'), { status: 400, code: 'CONTRA_PURCHASE_BALANCE' });
  }
  return purchase;
}

// Preserve the old FIFO application on invoices that already existed when an
// advance was received. Lock those allocations before a new invoice is added,
// so a new invoice is only settled from advance when the user selects it.
async function freezeLegacyAdvanceAllocations(t: TxClient, kind: 'sale' | 'purchase', partyId: string) {
  const isSale = kind === 'sale';
  const [invoices, returns, payments] = await Promise.all([
    isSale ? t.sale.findMany({ where: { customerId: partyId }, select: { id: true, date: true, total: true, createdAt: true } })
      : t.purchase.findMany({ where: { vendorId: partyId }, select: { id: true, date: true, total: true, createdAt: true } }),
    t.productReturn.findMany({ where: isSale ? { kind: 'sale', customerId: partyId } : { kind: 'purchase', vendorId: partyId }, select: { saleId: true, purchaseId: true, totalAmount: true, settlement: true, refundAmount: true } }),
    isSale ? t.customerPayment.findMany({ where: { customerId: partyId, active: true }, select: { id: true, saleId: true, returnId: true, date: true, amount: true, createdAt: true, allocationLocked: true, allocations: { select: { saleId: true, amount: true } } } })
      : t.vendorPayment.findMany({ where: { vendorId: partyId, active: true }, select: { id: true, purchaseId: true, returnId: true, date: true, amount: true, createdAt: true, allocationLocked: true, allocations: { select: { purchaseId: true, amount: true } } } }),
  ]);
  const normalized = payments.map((p: any) => ({ id: p.id, partyId, invoiceId: p.saleId ?? p.purchaseId ?? null, returnId: p.returnId, date: p.date, amount: p.amount, createdAt: p.createdAt, allocationLocked: p.allocationLocked, allocations: (p.allocations ?? []).map((a: any) => ({ invoiceId: a.saleId ?? a.purchaseId, amount: a.amount })) }));
  const computed = buildPaymentAllocations(invoices.map((i: any) => ({ ...i, partyId })), returns.map((r: any) => ({ invoiceId: r.saleId ?? r.purchaseId ?? null, amount: r.totalAmount, settlement: r.settlement, refundAmount: r.refundAmount })), normalized);
  const allocationByPayment = new Map<string, { invoiceId: string; amount: number }[]>();
  for (const [invoiceId, rows] of computed) for (const row of rows) {
    const list = allocationByPayment.get(row.paymentId) ?? [];
    list.push({ invoiceId, amount: row.amount }); allocationByPayment.set(row.paymentId, list);
  }
  for (const payment of payments as any[]) {
    if (payment.saleId || payment.purchaseId || payment.returnId || payment.allocationLocked) continue;
    const rows = allocationByPayment.get(payment.id) ?? [];
    if (isSale) {
      await t.customerPayment.update({ where: { id: payment.id }, data: { allocationLocked: true, allocations: { create: rows.map(row => ({ saleId: row.invoiceId, amount: row.amount })) } } });
    } else {
      await t.vendorPayment.update({ where: { id: payment.id }, data: { allocationLocked: true, allocations: { create: rows.map(row => ({ purchaseId: row.invoiceId, amount: row.amount })) } } });
    }
  }
}

async function applyAdvanceToInvoice(t: TxClient, kind: 'sale' | 'purchase', partyId: string, invoiceId: string, requested: number) {
  const amount = round2(Math.max(0, requested));
  if (!amount) return 0;
  const isSale = kind === 'sale';
  const payments = isSale
    ? await t.customerPayment.findMany({ where: { customerId: partyId, active: true, saleId: null, returnId: null }, include: { allocations: true }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] })
    : await t.vendorPayment.findMany({ where: { vendorId: partyId, active: true, purchaseId: null, returnId: null }, include: { allocations: true }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }] });
  let left = amount;
  let available = 0;
  const candidates = payments.map((p: any) => ({ p, free: round2(Math.max(0, p.amount - p.allocations.reduce((sum: number, a: any) => sum + a.amount, 0))) }));
  for (const c of candidates) available = round2(available + c.free);
  if (available + 0.001 < amount) throw Object.assign(new Error('Selected advance is no longer available'), { status: 400, code: 'ADVANCE_UNAVAILABLE' });
  for (const { p, free } of candidates) {
    const take = round2(Math.min(left, free));
    if (take <= 0) continue;
    if (isSale) await t.customerPayment.update({ where: { id: p.id }, data: { allocationLocked: true, allocations: { create: { saleId: invoiceId, amount: take } } } });
    else await t.vendorPayment.update({ where: { id: p.id }, data: { allocationLocked: true, allocations: { create: { purchaseId: invoiceId, amount: take } } } });
    left = round2(left - take);
    if (left <= 0) break;
  }
  return amount;
}

// Payment account of an existing transaction, read from the ledger row that was
// written when it was saved. Display only - nothing is created or changed here.
const paymentOf = async (sourceType: string, sourceId: string) => {
  const rows = await db.moneyMovement.findMany({
    where: { sourceType, active: true, OR: [{ sourceId }, { sourceId: { startsWith: `${sourceId}:` } }] },
    include: { moneyAccount: { select: { name: true, type: true } } },
    orderBy: { createdAt: 'asc' },
  });
  if (!rows.length) return null;
  const names = [...new Set(rows.map(m => m.moneyAccount?.name).filter(Boolean))];
  const methods = [...new Set(rows.map(m => m.method))];
  return { accountName: names.join(', ') || null, method: methods.length === 1 ? methods[0] : 'mixed', amount: round2(rows.reduce((sum, m) => sum + m.amount, 0)), date: rows[0].date };
};

const invoicePaymentDetails = async (
  kind: 'sale' | 'purchase',
  invoiceId: string,
  partyId: string | null | undefined,
) => {
  if (!partyId) return [];
  const [invoices, returns, payments] = kind === 'sale'
    ? await Promise.all([
        db.sale.findMany({ where: { customerId: partyId }, select: { id: true, customerId: true, date: true, total: true, createdAt: true } }),
        db.productReturn.findMany({ where: { kind: 'sale', customerId: partyId }, select: { saleId: true, totalAmount: true, settlement: true, refundAmount: true } }),
        db.customerPayment.findMany({ where: { customerId: partyId, active: true }, select: { id: true, customerId: true, saleId: true, returnId: true, date: true, amount: true, note: true, createdAt: true, allocationLocked: true, allocations: { select: { saleId: true, amount: true } } } }),
      ])
    : await Promise.all([
        db.purchase.findMany({ where: { vendorId: partyId }, select: { id: true, vendorId: true, date: true, total: true, createdAt: true } }),
        db.productReturn.findMany({ where: { kind: 'purchase', vendorId: partyId }, select: { purchaseId: true, totalAmount: true, settlement: true, refundAmount: true } }),
        db.vendorPayment.findMany({ where: { vendorId: partyId, active: true }, select: { id: true, vendorId: true, purchaseId: true, returnId: true, date: true, amount: true, note: true, createdAt: true, allocationLocked: true, allocations: { select: { purchaseId: true, amount: true } } } }),
      ]);
  const allocations = buildPaymentAllocations(
    invoices.map(invoice => ({ id: invoice.id, partyId, date: invoice.date, total: invoice.total, createdAt: invoice.createdAt })),
    returns.map(r => ({ invoiceId: kind === 'sale' ? (r as any).saleId : (r as any).purchaseId, amount: r.totalAmount, settlement: r.settlement as 'credit' | 'refund', refundAmount: r.refundAmount })),
    payments.map(payment => ({ id: payment.id, partyId, invoiceId: kind === 'sale' ? (payment as any).saleId : (payment as any).purchaseId, returnId: payment.returnId, date: payment.date, amount: payment.amount, createdAt: payment.createdAt, allocationLocked: payment.allocationLocked, allocations: payment.allocations.map((a: any) => ({ invoiceId: a.saleId ?? a.purchaseId, amount: a.amount })) })),
  ).get(invoiceId) ?? [];
  if (!allocations.length) return [];
  const ids = [...new Set(allocations.map(row => row.paymentId))];
  const [paymentRows, movementRows] = await Promise.all([
    kind === 'sale'
      ? db.customerPayment.findMany({ where: { id: { in: ids } }, orderBy: { createdAt: 'asc' }, select: { id: true, paymentNo: true, amount: true, date: true, note: true, saleId: true, isDiscount: true } })
      : db.vendorPayment.findMany({ where: { id: { in: ids } }, orderBy: { createdAt: 'asc' }, select: { id: true, paymentNo: true, amount: true, date: true, note: true, purchaseId: true, isDiscount: true } }),
    db.moneyMovement.findMany({
      where: {
        active: true,
        OR: [
          { sourceType: kind === 'sale' ? 'customerPayment' : 'vendorPayment', sourceId: { in: ids } },
          { sourceType: kind === 'sale' ? 'sale' : 'purchase', OR: [{ sourceId: invoiceId }, { sourceId: { startsWith: `${invoiceId}:` } }] },
        ],
      },
      include: { moneyAccount: { select: { id: true, name: true } } },
      orderBy: { createdAt: 'asc' },
    }),
  ]);
  const paymentById = new Map(paymentRows.map(row => [row.id, row]));
  const movementById = new Map(movementRows.map(row => [row.sourceId, row]));
  const directPayments = paymentRows.filter(row => Boolean((row as any).saleId ?? (row as any).purchaseId));
  const directMovements = movementRows.filter(row => row.sourceType === (kind === 'sale' ? 'sale' : 'purchase'));
  const directMovementByPaymentId = new Map(directPayments.map((payment, index) => [payment.id, directMovements[index]]));
  const contraPurchaseIds = [...new Set(paymentRows.map(row => contraPurchaseIdFromNote(row.note)).filter((id): id is string => Boolean(id)))];
  const contraPurchases = contraPurchaseIds.length
    ? await db.purchase.findMany({ where: { id: { in: contraPurchaseIds } }, select: { id: true, invoiceNo: true } })
    : [];
  const contraPurchaseNoById = new Map(contraPurchases.map(purchase => [purchase.id, purchase.invoiceNo ?? undefined]));
  const contraSaleIds = [...new Set(paymentRows.map(row => contraSaleIdFromNote(row.note)).filter((id): id is string => Boolean(id)))];
  const contraSales = contraSaleIds.length
    ? await db.sale.findMany({ where: { id: { in: contraSaleIds } }, select: { id: true, invoiceNo: true, customer: { select: { name: true } } } })
    : [];
  const contraSaleById = new Map(contraSales.map(sale => [sale.id, { invoiceNo: sale.invoiceNo ?? undefined, customerName: sale.customer?.name ?? undefined }]));
  return allocations.map(allocation => {
    const payment = paymentById.get(allocation.paymentId);
    const movement = movementById.get(allocation.paymentId) ?? directMovementByPaymentId.get(allocation.paymentId);
    const contraPurchaseId = contraPurchaseIdFromNote(payment?.note);
    const contraSaleId = contraSaleIdFromNote(payment?.note);
    const isTransportContra = Boolean(contraPurchaseId || contraSaleId || payment?.note?.startsWith('[[TRANSPORT_PAYMENT]]'));
    return {
      id: allocation.paymentId,
      paymentNo: payment?.paymentNo,
      transactionNo: movement?.transactionNo ?? payment?.paymentNo,
      description: cleanPaymentNote(payment?.note),
      descriptionCode: payment?.isDiscount ? 'discount' : isTransportContra ? 'transport' : !((payment as any)?.saleId ?? (payment as any)?.purchaseId) ? 'advance' : 'invoice',
      amount: allocation.amount,
      date: payment?.date,
      note: isTransportContra ? undefined : cleanPaymentNote(payment?.note),
      accountId: movement?.moneyAccountId ?? undefined,
      accountName: movement?.moneyAccount?.name ?? undefined,
      advance: !payment?.isDiscount && !((payment as any)?.saleId ?? (payment as any)?.purchaseId),
      discount: payment?.isDiscount || undefined,
      transportPayment: payment?.note?.startsWith('[[TRANSPORT_PAYMENT]]') ?? false,
      contraPurchaseInvoiceNo: contraPurchaseId ? contraPurchaseNoById.get(contraPurchaseId) : undefined,
      contraSaleInvoiceNo: contraSaleId ? contraSaleById.get(contraSaleId)?.invoiceNo : undefined,
      contraCustomerName: contraSaleId ? contraSaleById.get(contraSaleId)?.customerName : undefined,
      transportContra: isTransportContra,
    };
  });
};

/** Money paid with this invoice beyond its total (went to old due or advance). */
const invoiceExtraDetails = async (kind: 'sale' | 'purchase', invoiceId: string) => {
  const query = { where: { active: true, note: { contains: invoiceExtraMarker(kind, invoiceId) } }, select: { id: true, paymentNo: true, amount: true, date: true }, orderBy: { createdAt: 'asc' as const } };
  const rows = kind === 'sale' ? await db.customerPayment.findMany(query) : await db.vendorPayment.findMany(query);
  const moves = await db.moneyMovement.findMany({ where: { active: true, sourceType: kind === 'sale' ? 'customerPayment' : 'vendorPayment', sourceId: { in: rows.map(row => row.id) } }, include: { moneyAccount: { select: { id: true, name: true } } } });
  return rows.map(row => {
    const move = moves.find(m => m.sourceId === row.id);
    return { ...row, transactionNo: move?.transactionNo ?? row.paymentNo, accountId: move?.moneyAccountId ?? undefined, accountName: move?.moneyAccount?.name ?? undefined };
  });
};

// Atomic yearly invoice counter. A single upsert statement so concurrent
// transactions never receive the same number. Never derived from row counts.
export type TxClient = Parameters<Parameters<typeof db.$transaction>[0]>[0];
export async function nextInvoiceNo(
  t: TxClient,
  prefix: 'SAL' | 'PUR' | 'SRN' | 'PRN' | 'TRF',
  date: string,
): Promise<string> {
  const key = `${prefix}:${date.slice(0, 4)}`;
  const rows = await t.$queryRaw<{ last: number }[]>`INSERT INTO "Sequence"("key", "last") VALUES (${key}, 1) ON CONFLICT ("key") DO UPDATE SET "last" = "Sequence"."last" + 1 RETURNING "last"`;
  return `${prefix}-${date.slice(0, 4)}-${String(rows[0].last).padStart(6, '0')}`;
}

// Independent atomic sequences keep customer receipts easy to distinguish
// from supplier payments in ledgers and account statements.
export async function nextPaymentNo(t: TxClient, kind: 'received' | 'payment' = 'payment'): Promise<string> {
  const prefix = kind === 'received' ? 'REC' : 'PAY';
  const rows = await t.$queryRaw<{ last: number }[]>`INSERT INTO "Sequence"("key", "last") VALUES (${prefix}, 1) ON CONFLICT ("key") DO UPDATE SET "last" = "Sequence"."last" + 1 RETURNING "last"`;
  return `${prefix}-${String(rows[0].last).padStart(3, '0')}`;
}

export const tx = Router();

// An invoice edit replaces one posted transaction in-place. To keep AVCO
// history reproducible, only edit when no later stock event touches any of
// the invoice's old or replacement products. Returns are separate posted
// documents and must be resolved before their source invoice can be edited.
async function assertLastStockEvent(t: TxClient, productIds: string[], createdAt: Date, transactionId: string) {
  const ids = [...new Set(productIds)];
  if (!ids.length) return;
  const later = await t.stockMovement.findFirst({
    where: { productId: { in: ids }, createdAt: { gt: createdAt }, OR: [{ refId: null }, { refId: { not: transactionId } }] },
    select: { id: true },
  });
  if (later) throw Object.assign(new Error('This invoice cannot be edited because later stock transactions use its inventory. Create a correcting entry instead.'), { status: 409, code: 'LATER_STOCK_ACTIVITY' });
}

/**
 * Cost per kg a sale line takes out of stock. An untouched purchase price uses the
 * exact average: a rounded one times the quantity can exceed the value on hand and
 * would block selling the last bags. A price the user really chose is kept as typed.
 */
function saleUnitCost(p: { name: string; qtyKg: number; stockValue: number; cost: number }, unit: string, enteredQty: number, qtyKg: number, requested: unknown, allowNegativeStock: boolean): number {
  const perUnit = qtyKg / enteredQty;
  const unitName = unit === 'kg' ? 'কেজি' : unit === 'ton' ? 'টন' : 'বস্তা';
  const bn = (n: number) => String(round2(n)).replace(/\d/g, digit => String.fromCharCode(0x09e6 + Number(digit)));
  const average = avgCost(p.qtyKg, p.stockValue, p.cost);
  if (qtyKg > p.qtyKg) {
    if (!allowNegativeStock) throw Object.assign(new Error(`মজুদ অপর্যাপ্ত: ${p.name}। মজুদ আছে ${bn(p.qtyKg / perUnit)} ${unitName}, বিক্রি করতে চাইছেন ${bn(enteredQty)} ${unitName}। মজুদের বেশি বিক্রি করতে সেটিংস থেকে "ঋণাত্মক মজুদে বিক্রির অনুমতি" চালু করুন।`), { status: 400, code: 'OUT_OF_STOCK' });
    return round2(average); // provisional; the next purchase corrects it
  }
  const typed = requested === undefined ? average : num(requested, average);
  // Older clients and invoice edits send the average itself, rounded per kg or per bag.
  const roundedAverages = [round2(average), round2(Math.round(round2(average) * perUnit) / perUnit)];
  if (requested === undefined || roundedAverages.some(cost => Math.abs(cost - typed) < 0.001)) return average;
  if (typed < 0) throw Object.assign(new Error('Purchase cost cannot be negative.'), { status: 400 });
  if (qtyKg === p.qtyKg && Math.abs(p.stockValue - qtyKg * typed) > 0.01) throw Object.assign(new Error(`${p.name}: সব মজুদ একসাথে বিক্রি করলে গড় ক্রয়দরই ধরতে হবে (প্রতি ${unitName} ৳${bn(average * perUnit)})। গড় ক্রয়দরের ঘরটি খালি রাখুন।`), { status: 400, code: 'COST_NOT_AVERAGE' });
  if (round2(p.stockValue - qtyKg * typed) < -0.01) throw Object.assign(new Error(`${p.name}: দেওয়া ক্রয়দর মজুদ মূল্যের চেয়ে বেশি। প্রতি ${unitName} সর্বোচ্চ ৳${bn(Math.floor(p.stockValue / qtyKg * perUnit * 100) / 100)} দেওয়া যাবে, অথবা ঘরটি খালি রাখলে গড় ক্রয়দর ধরা হবে।`), { status: 400, code: 'COST_EXCEEDS_STOCK_VALUE' });
  return typed;
}

// Money paid with an invoice beyond its total. It is saved as an ordinary collection
// (sale) or supplier payment (purchase), so it first lowers the old due and only the
// rest is an advance. The marker lets an edit or delete of the invoice find it again.
const invoiceExtraMarker = (kind: 'sale' | 'purchase', invoiceId: string) => `[[${kind === 'sale' ? 'SALE' : 'PURCHASE'}_EXTRA:${invoiceId}]]`;

async function postInvoiceExtra(t: TxClient, kind: 'sale' | 'purchase', invoice: { id: string; invoiceNo: string | null }, partyId: string, day: string, note: unknown, payments: { account: { id: string; type: string; name?: string }; amount: number }[], alreadyPaid = 0) {
  const text = typeof note === 'string' && note.trim() ? note.trim().slice(0, 500) : invoice.invoiceNo ?? '';
  const data = { date: day, note: `${invoiceExtraMarker(kind, invoice.id)} ${text}`.trim() };
  // Like any other supplier payment, new extra money must be in the account. An edit that does not raise it is left alone.
  const checkFunds = kind === 'purchase' && round2(payments.reduce((sum, p) => sum + p.amount, 0)) > alreadyPaid;
  if (checkFunds) await lockAccounts(t, payments.map(p => p.account.id));
  for (const { account, amount } of payments) {
    if (!(amount > 0)) continue;
    if (checkFunds && round2(await accountBalance(t, account.id)) < amount) {
      throw Object.assign(new Error(`${account.name ?? 'অ্যাকাউন্ট'}: ইনভয়েসের অতিরিক্ত ৳${amount} দেওয়ার মতো টাকা এই অ্যাকাউন্টে নেই।`), { status: 400, code: 'PAYMENT_FUNDS' });
    }
    const payment = kind === 'sale'
      ? await t.customerPayment.create({ data: { ...data, paymentNo: await nextPaymentNo(t, 'received'), customerId: partyId, amount } })
      : await t.vendorPayment.create({ data: { ...data, paymentNo: await nextPaymentNo(t), vendorId: partyId, amount } });
    await recordMovement(t, { accountId: account.id, method: account.type as any, direction: kind === 'sale' ? 'in' : 'out', amount, date: day, sourceType: kind === 'sale' ? 'customerPayment' : 'vendorPayment', sourceId: payment.id, note: text || null });
  }
}

/** Each payment's part beyond what the invoice itself takes, filled in the order entered. */
function extraPayments<A>(payments: { account: A; amount: number }[], forInvoice: number) {
  let left = forInvoice;
  return payments.map(({ account, amount }) => {
    const used = Math.min(left, amount);
    left = round2(left - used);
    return { account, amount: round2(amount - used) };
  }).filter(payment => payment.amount > 0);
}

async function editSale(req: Request, res: Response) {
  try {
    const { customerId, lines, discount, paid, transportPaid, transportPaymentNote, transportContraPurchaseNo, accountId, next, date, payments, paymentNote } = req.body ?? {};
    if (!hasInvoiceLines(req.body)) return res.status(400).json({ error: 'No items in sale' });
    const day = transactionDay(date);
    checkPromiseDay(next);
    const pay = Math.max(0, num(paid));
    const transportPay = Math.min(pay, Math.max(0, num(transportPaid)));
    const cashPay = Math.max(0, pay - transportPay);
    const split = Array.isArray(payments) ? payments.filter((x: any) => x && num(x.amount) > 0) : null;
    const result = await db.$transaction(async t => {
      const old = await t.sale.findUnique({ where: { id: req.params.id }, include: { items: true, returns: true, services: true } });
      if (!old) throw Object.assign(new Error('Sale not found'), { status: 404 });
      if (old.returns.length) throw Object.assign(new Error('Invoices with posted returns cannot be edited.'), { status: 409 });
      const oldContraMarker = `[[TRANSPORT_CONTRA_SALE:${old.id}]]`;
      const oldContraPayments = await t.vendorPayment.findMany({ where: { active: true, note: { contains: oldContraMarker } }, select: { id: true, vendorId: true } });
      if (oldContraPayments.length) await t.vendorPayment.updateMany({ where: { id: { in: oldContraPayments.map(payment => payment.id) } }, data: { active: false } });
      if (day !== old.date) throw Object.assign(new Error('The invoice date cannot be changed during edit; use the original date to preserve AVCO history.'), { status: 409 });
      const ids = [...old.items.map(i => i.productId), ...lines.map((l: any) => String(l.productId ?? ''))];
      await assertLastStockEvent(t, ids, old.createdAt, old.id);
      const payAccounts = split ? await Promise.all(split.map((x: any) => resolveAccount(t, { accountId: x.accountId }))) : [];
      const payAccount = !split && cashPay > 0 ? await resolveAccount(t, { accountId, method: accountId ? undefined : 'cash' }) : null;
      const allowNegativeStock = (await t.businessSettings.findUnique({ where: { id: 'main' }, select: { allowNegativeStock: true } }))?.allowNegativeStock ?? false;

      // Undo the old sale into stock at exactly the value it took out, then repost the
      // edited lines at the AVCO that now applies at this point in history.
      for (const item of old.items) await writeMovement(t, item.productId, { type: 'SALE_EDIT_REVERSAL', bucket: 'sellable', qtyKg: item.qtyKg, unitCost: item.qtyKg > 0 ? item.cogs / item.qtyKg : item.unitCost, date: old.date, refId: old.id });
      const customerPayments = await t.customerPayment.findMany({ where: { active: true, OR: [{ saleId: old.id, returnId: null }, { note: { contains: invoiceExtraMarker('sale', old.id) } }] }, select: { id: true } });
      await t.moneyMovement.updateMany({ where: { sourceType: 'customerPayment', sourceId: { in: customerPayments.map(p => p.id) } }, data: { active: false } });
      await t.customerPayment.updateMany({ where: { id: { in: customerPayments.map(p => p.id) } }, data: { active: false } });
      await t.saleItem.deleteMany({ where: { saleId: old.id } });

      const disc = Math.max(0, num(discount)); let subtotal = 0, cogs = 0;
      const savedItems: any[] = [];
      for (const line of lines) {
        if (!isUnit(line?.unit)) throw Object.assign(new Error('Invalid unit'), { status: 400 });
        const enteredQty = num(line.enteredQty);
        if (!(enteredQty > 0)) throw Object.assign(new Error('Invoice edits cannot add return lines.'), { status: 400 });
        const product = await t.product.findUnique({ where: { id: String(line.productId ?? '') } });
        if (!product || product.deletedAt) throw Object.assign(new Error('Product not found'), { status: 400 });
        const qtyKg = Math.round(toKg(product, line.unit, enteredQty) * 100) / 100;
        const rate = num(line.rate, product.price);
        if (!(rate > 0)) throw Object.assign(new Error('Invalid sale rate'), { status: 400 });
        const currentAvg = await currentAvgCost(t, product.id);
        const unitCost = saleUnitCost(product, line.unit, enteredQty, qtyKg, line.unitCost, allowNegativeStock);
        const lineCogs = round2(qtyKg * unitCost);
        const negativeStockQtyKg = round2(Math.max(0, qtyKg - Math.max(0, product.qtyKg)));
        subtotal = round2(subtotal + qtyKg * rate); cogs = round2(cogs + lineCogs);
        savedItems.push({ includeInLandingBags: line.includeInLandingBags !== false, productId: product.id, unit: line.unit, enteredQty, qtyKg, rate, unitCost: round2(unitCost), cogs: lineCogs, negativeStockQtyKg });
        const customCostNote = Math.abs(round2(unitCost) - currentAvg) >= 0.01;
        const nextAverage = product.qtyKg - qtyKg > 0 ? round2((product.stockValue - qtyKg * unitCost) / (product.qtyKg - qtyKg)) : unitCost;
        await writeMovement(t, product.id, {
          type: 'SALE', bucket: 'sellable', qtyKg: -qtyKg, unitCost, date: day, refId: old.id,
          forceUnitCost: true,
          note: customCostNote ? `Invoice purchase cost override: average ${currentAvg.toFixed(2)} -> ${nextAverage.toFixed(2)} per kg.` : null,
        });
      }
      // A client that does not send services leaves the saved ones untouched.
      const services = await resolveServiceLines(t, req.body.services ?? old.services, old.services.map(s => s.serviceId));
      await t.invoiceService.deleteMany({ where: { saleId: old.id } });
      assertServiceTotal(services.net, subtotal + services.net - disc);
      const total = Math.max(0, round2(subtotal + services.net - disc));
      const cappedPay = Math.min(pay, total); const due = round2(total - cappedPay);
      const cappedTransportPay = Math.min(transportPay, cappedPay);
      const cappedCashPay = Math.max(0, round2(cappedPay - cappedTransportPay));
      let validCustomerId: string | null = null;
      if (customerId) {
        const c = await t.customer.findUnique({ where: { id: String(customerId) } });
        if (c && !c.deletedAt) validCustomerId = c.id;
      }
      if (due > 0 && !validCustomerId) throw Object.assign(new Error('Customer is required when there is a due'), { status: 400 });
      if (transportContraPurchaseNo && cappedTransportPay <= 0) throw Object.assign(new Error('Enter a transport amount before linking a purchase invoice.'), { status: 400, code: 'CONTRA_WITHOUT_TRANSPORT' });
      const contraPurchase = transportContraPurchaseNo && cappedTransportPay > 0
        ? await resolveTransportContraPurchase(t, String(transportContraPurchaseNo), cappedTransportPay)
        : null;
      await t.sale.update({ where: { id: old.id }, data: { customerId: validCustomerId, date: day, discount: disc, paymentNote: typeof paymentNote === 'string' && paymentNote.trim() ? paymentNote.trim().slice(0, 500) : null, total, paid: cappedPay, due, profit: round2(total - cogs), nextDate: next || null, items: { create: savedItems }, services: { create: services.lines } } });

      const postPayment = async (amount: number, acc: any) => {
        const payment = await t.customerPayment.create({ data: { paymentNo: await nextPaymentNo(t, 'received'), customerId: validCustomerId, saleId: old.id, amount, date: day, note: paymentNote ?? null } });
        await recordMovement(t, { accountId: acc.id, method: acc.type, direction: 'in', amount, date: day, sourceType: 'customerPayment', sourceId: payment.id, note: paymentNote ?? old.invoiceNo });
      };
      if (split) {
        let remaining = cappedCashPay;
        for (let i = 0; i < split.length && remaining > 0; i++) { const amount = round2(Math.min(remaining, num(split[i].amount))); if (amount > 0) { await postPayment(amount, payAccounts[i]); remaining = round2(remaining - amount); } }
      } else if (payAccount && cappedCashPay > 0) await postPayment(cappedCashPay, payAccount);
      if (cappedTransportPay > 0) await t.customerPayment.create({ data: {
        paymentNo: await nextPaymentNo(t, 'received'), customerId: validCustomerId, saleId: old.id,
        amount: cappedTransportPay, date: day, note: `[[TRANSPORT_PAYMENT]] ${transportPaymentNote ?? 'Transport payment (paid directly by customer)'}${contraPurchase ? ` [[TRANSPORT_CONTRA_PURCHASE:${contraPurchase.id}]]` : ''}`,
      } });
      if (contraPurchase && validCustomerId && cappedTransportPay > 0) {
        await t.vendorPayment.create({ data: {
          paymentNo: await nextPaymentNo(t), vendorId: contraPurchase.vendorId, purchaseId: contraPurchase.id,
          amount: cappedTransportPay, date: day,
          note: `[[TRANSPORT_CONTRA_SALE:${old.id}]] ${transportPaymentNote ?? 'Transport payment (paid directly by customer)'} · ${old.invoiceNo ?? old.id}`,
        } });
      }
      if (validCustomerId) await postInvoiceExtra(t, 'sale', old, validCustomerId, day, paymentNote,
        extraPayments(split ? split.map((x: any, i: number) => ({ account: payAccounts[i], amount: round2(num(x.amount)) })) : payAccount ? [{ account: payAccount, amount: cashPay }] : [], cappedCashPay));
      if (old.customerId && old.customerId !== validCustomerId) await syncPartyInvoices('sale', old.customerId, t);
      if (validCustomerId) await syncPartyInvoices('sale', validCustomerId, t);
      for (const vendorId of new Set([...oldContraPayments.map(payment => payment.vendorId), ...(contraPurchase ? [contraPurchase.vendorId] : [])])) await syncPartyInvoices('purchase', vendorId, t);
      return { id: old.id, invoiceNo: old.invoiceNo, total };
    });
    res.json(result);
  } catch (e: unknown) { const err = e as { status?: number; message?: string; code?: string }; res.status(err.status ?? 500).json({ error: err.message ?? 'Failed to edit sale', code: err.code }); }
}

async function editPurchase(req: Request, res: Response) {
  try {
    const { vendorId, lines, paid, accountId, date, next, payments, paymentNote, otherExpense } = req.body ?? {};
    if (!vendorId) return res.status(400).json({ error: 'Vendor is required' });
    if (!hasInvoiceLines(req.body)) return res.status(400).json({ error: 'No items in purchase' });
    const day = transactionDay(date); checkPromiseDay(next);
    const pay = Math.max(0, num(paid));
    const split = Array.isArray(payments) ? payments.filter((x: any) => x && num(x.amount) > 0) : null;
    const result = await db.$transaction(async t => {
      const old = await t.purchase.findUnique({ where: { id: req.params.id }, include: { items: true, returns: true, services: true } });
      if (!old) throw Object.assign(new Error('Purchase not found'), { status: 404 });
      if (old.returns.length) throw Object.assign(new Error('Invoices with posted returns cannot be edited.'), { status: 409 });
      const linkedContraCustomers = await t.customerPayment.findMany({ where: { active: true, note: { contains: `[[TRANSPORT_CONTRA_PURCHASE:${old.id}]]` } }, select: { id: true } });
      if (linkedContraCustomers.length) throw Object.assign(new Error('This purchase invoice has customer transport settlements linked to it. Delete or correct the related sales invoice first.'), { status: 409, code: 'PURCHASE_HAS_TRANSPORT_CONTRA' });
      const negativeCostResolution = await t.stockMovement.findFirst({ where: { refId: old.id, type: 'NEGATIVE_STOCK_COGS_ADJUSTMENT' }, select: { id: true } });
      if (negativeCostResolution) throw Object.assign(new Error('This purchase resolved negative-stock sale costs and cannot be edited. Create a correcting purchase instead.'), { status: 409 });
      if (day !== old.date) throw Object.assign(new Error('The invoice date cannot be changed during edit; use the original date to preserve AVCO history.'), { status: 409 });
      const ids = [...old.items.map(i => i.productId), ...lines.map((l: any) => String(l.productId ?? ''))];
      await assertLastStockEvent(t, ids, old.createdAt, old.id);
      const vendor = await t.vendor.findUnique({ where: { id: String(vendorId) } });
      if (!vendor || vendor.deletedAt) throw Object.assign(new Error('Vendor not found'), { status: 400 });
      const payAccounts = split ? await Promise.all(split.map((x: any) => resolveAccount(t, { accountId: x.accountId }))) : [];
      const payAccount = !split && pay > 0 ? await resolveAccount(t, { accountId, method: accountId ? undefined : 'cash' }) : null;

      // Remove the prior receipt from inventory at its saved landed unit cost.
      for (const item of old.items) await writeMovement(t, item.productId, { type: 'PURCHASE_EDIT_REVERSAL', bucket: 'sellable', qtyKg: -item.qtyKg, unitCost: item.unitCost, date: old.date, forceUnitCost: true, refId: old.id });
      const oldPayments = await t.vendorPayment.findMany({ where: { active: true, OR: [{ purchaseId: old.id, returnId: null }, { note: { contains: invoiceExtraMarker('purchase', old.id) } }] }, select: { id: true, purchaseId: true, amount: true } });
      const oldExtras = oldPayments.filter(p => !p.purchaseId);
      await t.moneyMovement.updateMany({ where: { sourceType: 'vendorPayment', sourceId: { in: oldExtras.map(p => p.id) } }, data: { active: false } });
      await t.moneyMovement.updateMany({ where: { sourceType: 'purchase', sourceId: { startsWith: old.id }, active: true }, data: { active: false } });
      await t.vendorPayment.updateMany({ where: { id: { in: oldPayments.map(p => p.id) } }, data: { active: false } });
      await t.purchaseItem.deleteMany({ where: { purchaseId: old.id } });

      let total = 0; const savedItems: any[] = [];
      for (const line of lines) {
        if (!isUnit(line?.unit)) throw Object.assign(new Error('Invalid unit'), { status: 400 });
        const enteredQty = num(line.enteredQty);
        if (!(enteredQty > 0)) throw Object.assign(new Error('Invoice edits cannot add return lines.'), { status: 400 });
        const product = await t.product.findUnique({ where: { id: String(line.productId ?? '') } });
        if (!product || product.deletedAt) throw Object.assign(new Error('Product not found'), { status: 400 });
        const qtyKg = Math.round(toKg(product, line.unit, enteredQty) * 100) / 100;
        const rate = num(line.rate, product.cost);
        if (!(rate >= 0)) throw Object.assign(new Error('Invalid purchase rate'), { status: 400 });
        const otherCost = Math.max(0, num(line.otherCost ?? line.otherCostPerBag));
        const transportCost = Math.max(0, num(line.transportCost));
        const unitCost = round2(rate + (otherCost + transportCost) / (product.mediumBagKg || 50));
        total = round2(total + qtyKg * rate);
        savedItems.push({ productId: product.id, unit: line.unit, enteredQty, qtyKg, rate, unitCost, otherCost, transportCost });
        await writeMovement(t, product.id, { type: 'PURCHASE', bucket: 'sellable', qtyKg, unitCost, date: day, refId: old.id });
      }
      const services = await resolveServiceLines(t, req.body.services ?? old.services, old.services.map(s => s.serviceId));
      await t.invoiceService.deleteMany({ where: { purchaseId: old.id } });
      assertServiceTotal(services.net, total + services.net);
      const extra = Math.max(0, round2(num(otherExpense, old.otherExpense)));
      total = round2(total + services.net + extra);
      const discount = Math.min(total, Math.max(0, round2(num(req.body.discount, old.discount ?? 0))));
      total = round2(total - discount);
      const cappedPay = Math.min(pay, total); const due = round2(total - cappedPay);
      await t.purchase.update({ where: { id: old.id }, data: { vendorId: vendor.id, date: day, discount, otherExpense: extra, otherExpenseInTotal: true, paymentNote: paymentNote ?? null, total, paid: cappedPay, due, nextDate: next || null, items: { create: savedItems }, services: { create: services.lines } } });
      const postPayment = async (amount: number, acc: any) => {
        const payment = await t.vendorPayment.create({ data: { paymentNo: await nextPaymentNo(t), vendorId: vendor.id, purchaseId: old.id, amount, date: day, note: paymentNote ?? null } });
        await recordMovement(t, { accountId: acc.id, method: acc.type, direction: 'out', amount, date: day, sourceType: 'purchase', sourceId: `${old.id}:${payment.id}`, note: paymentNote ?? old.invoiceNo });
      };
      if (split) {
        let remaining = cappedPay;
        for (let i = 0; i < split.length && remaining > 0; i++) { const amount = round2(Math.min(remaining, num(split[i].amount))); if (amount > 0) { await postPayment(amount, payAccounts[i]); remaining = round2(remaining - amount); } }
      } else if (payAccount && cappedPay > 0) await postPayment(cappedPay, payAccount);
      await postInvoiceExtra(t, 'purchase', old, vendor.id, day, paymentNote,
        extraPayments(split ? split.map((x: any, i: number) => ({ account: payAccounts[i], amount: round2(num(x.amount)) })) : payAccount ? [{ account: payAccount, amount: pay }] : [], cappedPay),
        round2(oldExtras.reduce((sum, p) => sum + p.amount, 0)));
      if (old.vendorId !== vendor.id) await syncPartyInvoices('purchase', old.vendorId, t);
      await syncPartyInvoices('purchase', vendor.id, t);
      return { id: old.id, invoiceNo: old.invoiceNo, total };
    });
    res.json(result);
  } catch (e: unknown) { const err = e as { status?: number; message?: string; code?: string }; res.status(err.status ?? 500).json({ error: err.message ?? 'Failed to edit purchase', code: err.code }); }
}

async function deleteLinkedInvoiceExpenses(t: TxClient, invoiceNo?: string | null) {
  if (!invoiceNo) return 0;
  const linked = await t.expense.findMany({ where: { deletedAt: null, note: { contains: `#${invoiceNo}` } }, select: { id: true } });
  if (!linked.length) return 0;
  const ids = linked.map(row => row.id);
  await t.expense.updateMany({ where: { id: { in: ids } }, data: { deletedAt: new Date() } });
  await t.moneyMovement.updateMany({
    where: { sourceType: 'expense', OR: ids.flatMap(id => [{ sourceId: id }, { sourceId: { startsWith: `${id}:` } }]) },
    data: { active: false },
  });
  return linked.length;
}

// Remove the invoice's stock history and rebuild the product cache from the
// remaining ledger rows. Deletion is allowed only when no later stock event
// depends on these products, so this restores the state as if the invoice had
// never been posted.
async function removeInvoiceStockHistory(t: TxClient, productIds: string[], invoiceId: string) {
  const linked = await t.stockMovement.findMany({ where: { refId: invoiceId }, select: { productId: true } });
  const ids = [...new Set([...productIds, ...linked.map(row => row.productId)])];
  if (!ids.length) return;
  await t.stockMovement.deleteMany({ where: { refId: invoiceId } });
  for (const productId of ids) {
    const [product, rows] = await Promise.all([
      t.product.findUnique({ where: { id: productId }, select: { cost: true } }),
      t.stockMovement.findMany({ where: { productId }, select: { bucket: true, qtyKg: true, value: true, unitCost: true }, orderBy: [{ date: 'asc' }, { createdAt: 'asc' }, { id: 'asc' }] }),
    ]);
    if (!product) continue;
    let qtyKg = 0, stockValue = 0, damagedQtyKg = 0, damagedValue = 0, lastSellableCost = product.cost;
    for (const movement of rows) {
      if (movement.bucket === 'damaged') {
        damagedQtyKg += movement.qtyKg;
        damagedValue += movement.value;
      } else {
        qtyKg += movement.qtyKg;
        stockValue += movement.value;
        if (movement.qtyKg !== 0) lastSellableCost = movement.unitCost;
      }
    }
    qtyKg = round2(qtyKg); stockValue = round2(stockValue);
    damagedQtyKg = round2(damagedQtyKg); damagedValue = round2(damagedValue);
    await t.product.update({ where: { id: productId }, data: {
      qtyKg, stockValue, damagedQtyKg, damagedValue,
      cost: qtyKg > 0 ? round2(stockValue / qtyKg) : lastSellableCost,
    } });
  }
}

async function keepDeletedInvoiceAdvances(t: TxClient, kind: 'sale' | 'purchase', invoiceId: string) {
  if (kind === 'sale') {
    const allocations = await t.customerPaymentAllocation.findMany({ where: { saleId: invoiceId }, select: { paymentId: true } });
    for (const { paymentId } of allocations) {
      const other = await t.customerPaymentAllocation.count({ where: { paymentId, saleId: { not: invoiceId } } });
      if (!other) await t.customerPayment.update({ where: { id: paymentId }, data: { allocationLocked: false } });
    }
  } else {
    const allocations = await t.vendorPaymentAllocation.findMany({ where: { purchaseId: invoiceId }, select: { paymentId: true } });
    for (const { paymentId } of allocations) {
      const other = await t.vendorPaymentAllocation.count({ where: { paymentId, purchaseId: { not: invoiceId } } });
      if (!other) await t.vendorPayment.update({ where: { id: paymentId }, data: { allocationLocked: false } });
    }
  }
}

async function deleteSale(req: Request, res: Response) {
  try {
    const result = await db.$transaction(async t => {
      const old = await t.sale.findUnique({ where: { id: req.params.id }, include: { items: true, returns: true, customer: { select: { name: true } } } });
      if (!old) throw Object.assign(new Error('Sale not found'), { status: 404 });
      if (old.returns.length) throw Object.assign(new Error('This invoice has posted returns and cannot be deleted. Create a correcting entry instead.'), { status: 409 });
      const contraVendorPayments = await t.vendorPayment.findMany({ where: { active: true, note: { contains: `[[TRANSPORT_CONTRA_SALE:${old.id}]]` } }, select: { id: true, vendorId: true } });
      if (contraVendorPayments.length) await t.vendorPayment.updateMany({ where: { id: { in: contraVendorPayments.map(payment => payment.id) } }, data: { active: false } });
      const stockRows = await t.stockMovement.findMany({ where: { refId: old.id }, select: { productId: true } });
      await assertLastStockEvent(t, [...old.items.map(item => item.productId), ...stockRows.map(row => row.productId)], old.createdAt, old.id);
      await keepDeletedInvoiceAdvances(t, 'sale', old.id);
      await removeInvoiceStockHistory(t, old.items.map(item => item.productId), old.id);
      const payments = await t.customerPayment.findMany({ where: { OR: [{ saleId: old.id, returnId: null }, { note: { contains: invoiceExtraMarker('sale', old.id) } }] }, select: { id: true } });
      await t.moneyMovement.deleteMany({ where: { OR: [
        { sourceType: 'customerPayment', sourceId: { in: payments.map(payment => payment.id) } },
        { sourceType: 'sale', OR: [{ sourceId: old.id }, { sourceId: { startsWith: `${old.id}:` } }] },
      ] } });
      await t.customerPayment.deleteMany({ where: { id: { in: payments.map(payment => payment.id) } } });
      const deletedExpenses = await deleteLinkedInvoiceExpenses(t, old.invoiceNo);
      await t.sale.delete({ where: { id: old.id } });
      if (old.customerId) await syncPartyInvoices('sale', old.customerId, t);
      for (const vendorId of new Set(contraVendorPayments.map(payment => payment.vendorId))) await syncPartyInvoices('purchase', vendorId, t);
      return { id: old.id, invoiceNo: old.invoiceNo, total: old.total, partyName: old.customer?.name ?? '', removedItems: old.items.length, removedPayments: payments.length, deletedExpenses };
    });
    res.json({ ...result, deleted: true, note: 'Invoice and its direct payments and stock history were removed; allocated party advances were retained.' });
  } catch (e: unknown) {
    const err = e as { status?: number; message?: string; code?: string };
    res.status(err.status ?? 500).json({ error: err.message ?? 'Failed to delete sale', code: err.code });
  }
}

async function deletePurchase(req: Request, res: Response) {
  try {
    const result = await db.$transaction(async t => {
      const old = await t.purchase.findUnique({ where: { id: req.params.id }, include: { items: true, returns: true, vendor: { select: { name: true } } } });
      if (!old) throw Object.assign(new Error('Purchase not found'), { status: 404 });
      if (old.returns.length) throw Object.assign(new Error('This invoice has posted returns and cannot be deleted. Create a correcting entry instead.'), { status: 409 });
      const linkedContraCustomers = await t.customerPayment.findMany({ where: { active: true, note: { contains: `[[TRANSPORT_CONTRA_PURCHASE:${old.id}]]` } }, select: { id: true, customerId: true } });
      if (linkedContraCustomers.length) await t.customerPayment.updateMany({ where: { id: { in: linkedContraCustomers.map(payment => payment.id) } }, data: { active: false } });
      const negativeCostResolution = await t.stockMovement.findFirst({ where: { refId: old.id, type: 'NEGATIVE_STOCK_COGS_ADJUSTMENT' }, select: { id: true } });
      if (negativeCostResolution) throw Object.assign(new Error('This purchase resolved negative stock costs and cannot be deleted. Create a correcting entry instead.'), { status: 409 });
      const stockRows = await t.stockMovement.findMany({ where: { refId: old.id }, select: { productId: true } });
      await assertLastStockEvent(t, [...old.items.map(item => item.productId), ...stockRows.map(row => row.productId)], old.createdAt, old.id);
      await keepDeletedInvoiceAdvances(t, 'purchase', old.id);
      await removeInvoiceStockHistory(t, old.items.map(item => item.productId), old.id);
      const payments = await t.vendorPayment.findMany({ where: { OR: [{ purchaseId: old.id, returnId: null }, { note: { contains: invoiceExtraMarker('purchase', old.id) } }] }, select: { id: true } });
      await t.moneyMovement.deleteMany({ where: { OR: [
        { sourceType: 'purchase', OR: [{ sourceId: old.id }, { sourceId: { startsWith: `${old.id}:` } }] },
        { sourceType: 'vendorPayment', sourceId: { in: payments.map(payment => payment.id) } },
      ] } });
      await t.vendorPayment.deleteMany({ where: { id: { in: payments.map(payment => payment.id) } } });
      const deletedExpenses = await deleteLinkedInvoiceExpenses(t, old.invoiceNo);
      await t.purchase.delete({ where: { id: old.id } });
      await syncPartyInvoices('purchase', old.vendorId, t);
      for (const customerId of new Set(linkedContraCustomers.map(payment => payment.customerId).filter((id): id is string => Boolean(id)))) await syncPartyInvoices('sale', customerId, t);
      return { id: old.id, invoiceNo: old.invoiceNo, total: old.total, partyName: old.vendor.name, removedItems: old.items.length, removedPayments: payments.length, deletedExpenses };
    });
    res.json({ ...result, deleted: true, note: 'Invoice and its direct payments and stock history were removed; allocated party advances were retained.' });
  } catch (e: unknown) {
    const err = e as { status?: number; message?: string; code?: string };
    res.status(err.status ?? 500).json({ error: err.message ?? 'Failed to delete purchase', code: err.code });
  }
}

// GET /api/sales (with items) — paid/due/status are derived from the
// canonical settlement, never the stored columns.
tx.get('/sales', async (_req: Request, res: Response) => {
  const [list, settled] = await Promise.all([
    db.sale.findMany({
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      include: { items: true, returns: { select: { totalAmount: true } } },
    }),
    settleAll('sale'),
  ]);
  res.json(list.map(s => {
    const st = settled.get(s.id);
    const retTotal = s.returns ? s.returns.reduce((acc, r) => acc + r.totalAmount, 0) : 0;
    const netTotal = Math.max(0, round2(s.total - retTotal));
    return {
      ...s,
      total: retTotal > 0 ? netTotal : s.total,
      paid: st ? st.paid : s.paid,
      due: st ? st.due : s.due,
      status: st?.status,
    };
  }));
});

// GET /api/sales/:id — full saved transaction for invoice display/reprint
tx.get('/sales/:id', async (req: Request, res: Response) => {
  const s = await db.sale.findUnique({
    where: { id: req.params.id },
    include: {
      items: { include: { product: { select: { name: true } } } },
      services: { select: serviceLineSelect },
      customer: { select: { id: true, name: true, mobile: true } },
      returns: {
        include: {
          items: { include: { product: { select: { name: true } } } },
        },
      },
    },
  });
  if (!s) return res.status(404).json({ error: 'Sale not found' });
  const st = s.customerId ? (await settleParty('sale', s.customerId)).get(s.id) : undefined;
  const returnTotal = s.returns.reduce((sum, r) => sum + r.totalAmount, 0);
  const netTotal = Math.max(0, round2(s.total - returnTotal));

  const regularItems = s.items.map(it => ({
    includeInLandingBags: it.includeInLandingBags,
    productId: it.productId,
    productName: it.product.name,
    unit: it.unit,
    enteredQty: it.enteredQty,
    qtyKg: it.qtyKg,
    rate: it.rate,
    unitCost: it.unitCost,
    cogs: it.cogs,
  }));

  const retItems = s.returns.flatMap(r =>
    r.items.map(it => ({
      productName: `${it.product.name} (বিক্রয় ফেরত)`,
      unit: it.unit,
      enteredQty: -it.enteredQty,
      qtyKg: -it.qtyKg,
      rate: it.rate,
      unitCost: it.unitCost,
      cogs: -it.cogs,
    }))
  );

  const displayPaid = Math.min(netTotal, Math.max(0, round2(st?.paid ?? s.paid)));
  const displayDue = Math.max(0, round2(st?.due ?? (netTotal - displayPaid)));
  res.json({
    id: s.id, invoiceNo: s.invoiceNo, date: s.date, createdAt: s.createdAt,
    discount: s.discount, paymentNote: s.paymentNote,
    total: returnTotal > 0 ? netTotal : s.total,
    paid: returnTotal > 0 ? displayPaid : (st?.paid ?? s.paid),
    due: returnTotal > 0 ? displayDue : (st?.due ?? s.due),
    status: st?.status,
    nextDate: s.nextDate ?? undefined,
    customer: s.customer ? { id: s.customer.id, name: s.customer.name, mobile: s.customer.mobile } : null,
    items: [...regularItems, ...retItems],
    services: s.services.map(serviceLineJson),
    returns: s.returns.map(r => ({ id: r.id, returnNo: r.returnNo, date: r.date, amount: r.totalAmount })),
    payment: await paymentOf('sale', s.id),
    payments: await invoicePaymentDetails('sale', s.id, s.customerId),
    extraPayments: await invoiceExtraDetails('sale', s.id),
  });
});

tx.put('/sales/:id', editSale);
tx.delete('/sales/:id', deleteSale);

// GET /api/sales/:id/returnable — original lines with remaining returnable KG
tx.get('/sales/:id/returnable', async (req: Request, res: Response) => {
  const s = await db.sale.findUnique({
    where: { id: req.params.id },
    include: {
      items: { include: { product: { select: { id: true, name: true, smallBagKg: true, mediumBagKg: true, largeBagKg: true } } } },
      customer: { select: { id: true, name: true, mobile: true } },
    },
  });
  if (!s) return res.status(404).json({ error: 'Sale not found' });
  const rets = await db.productReturnItem.findMany({ where: { ret: { saleId: s.id } }, select: { saleItemId: true, qtyKg: true } });
  const used = new Map<string, number>();
  for (const r of rets) if (r.saleItemId) used.set(r.saleItemId, (used.get(r.saleItemId) ?? 0) + r.qtyKg);
  const st = s.customerId ? (await settleParty('sale', s.customerId)).get(s.id) : undefined;
  res.json({
    id: s.id, invoiceNo: s.invoiceNo, date: s.date, total: s.total,
    paid: st?.paid ?? s.paid, due: st?.due ?? s.due,
    customer: s.customer ? { id: s.customer.id, name: s.customer.name, mobile: s.customer.mobile } : null,
    items: s.items.map(it => ({
      id: it.id, productId: it.product.id, productName: it.product.name,
      unit: it.unit, enteredQty: it.enteredQty, qtyKg: it.qtyKg, rate: it.rate,
      bags: { small: it.product.smallBagKg, medium: it.product.mediumBagKg, large: it.product.largeBagKg },
      returnedQty: Math.round((used.get(it.id) ?? 0) * 100) / 100,
    })),
  });
});

// POST /api/sales { customerId?, lines: [{productId, unit, enteredQty}], discount?, paid?, method?, next?, date?, memoNo? }
tx.post('/sales', async (req: Request, res: Response) => {
  try {
    const { customerId, lines, discount, paid, transportPaid, transportPaymentNote, transportContraPurchaseNo, method, accountId, next, date, memoNo, paymentNote, advanceToApply } = req.body ?? {};
    if (!hasInvoiceLines(req.body)) return res.status(400).json({ error: 'No items in sale' });
    const day = transactionDay(date);
    checkPromiseDay(next);
    const pay = Math.max(0, num(paid));
    const transportPay = Math.min(pay, Math.max(0, num(transportPaid)));
    const cashPay = Math.max(0, pay - transportPay);
    const payMethod = methodForAmount(method, cashPay, Boolean(accountId));
    const splitPayments = Array.isArray(req.body.payments) ? req.body.payments.filter((x: any) => x && num(x.amount) > 0) : null;
    const disc = Math.max(0, num(discount));
    const result = await db.$transaction(async t => {
      // Money only moves for the amount actually received; the concrete account
      // is resolved once and used by the ledger entry below.
      const payAccount = !splitPayments && cashPay > 0 ? await resolveAccount(t, { accountId, method: accountId ? undefined : payMethod }) : null;
      const splitAccounts = splitPayments ? await Promise.all(splitPayments.map((x: any) => resolveAccount(t, { accountId: x.accountId }))) : [];
      const allowNegativeStock = (await t.businessSettings.findUnique({ where: { id: 'main' }, select: { allowNegativeStock: true } }))?.allowNegativeStock ?? false;
      let sub = 0, cogs = 0;
      let returnTotalAmount = 0, returnCogsReversed = 0;
      const items: { includeInLandingBags: boolean; productId: string; unit: string; enteredQty: number; qtyKg: number; rate: number; unitCost: number; cogs: number; negativeStockQtyKg: number }[] = [];
      const saleMovementIds: string[] = [];
      const returnMovementIds: string[] = [];
      const returnItems: {
        productId: string; unit: string; enteredQty: number; qtyKg: number; goodKg: number; damagedKg: number;
        condition: string; damageReason: string | null; note: string | null; rate: number; amount: number;
        unitCost: number; cogs: number; damagedValue: number;
      }[] = [];

      for (const l of lines) {
        if (!isUnit(l?.unit)) throw Object.assign(new Error('Invalid unit'), { status: 400 });
        const entered = num(l?.enteredQty);
        if (entered === 0 || !Number.isFinite(entered)) {
          throw Object.assign(new Error('Quantity cannot be 0'), { status: 400 });
        }
        const p = await t.product.findUnique({ where: { id: String(l?.productId ?? '') } });
        if (!p || p.deletedAt) throw Object.assign(new Error('Product not found'), { status: 400 });

        const rate = l?.rate === undefined ? p.price : num(l.rate);
        if (!(rate > 0)) throw Object.assign(new Error('Invalid sale rate'), { status: 400, code: 'RATE_INVALID' });
        const currentAvg = await currentAvgCost(t, p.id);

        if (entered > 0) {
          // Standard sale line
          const qtyKg = Math.round(toKg(p, l.unit, entered) * 100) / 100;
          const unitCost = saleUnitCost(p, l.unit, entered, qtyKg, l.unitCost, allowNegativeStock);
          const lineCogs = round2(qtyKg * unitCost);
          const negativeStockQtyKg = round2(Math.max(0, qtyKg - Math.max(0, p.qtyKg)));
          cogs += lineCogs;
          sub += round2(qtyKg * rate);
          items.push({ includeInLandingBags: l.includeInLandingBags !== false, productId: p.id, unit: l.unit, enteredQty: entered, qtyKg, rate, unitCost: round2(unitCost), cogs: lineCogs, negativeStockQtyKg });
          // Selling leaves quantity AND inventory value (AVCO out).
          const customCostNote = Math.abs(round2(unitCost) - currentAvg) >= 0.01;
          const nextAverage = p.qtyKg - qtyKg > 0 ? round2((p.stockValue - qtyKg * unitCost) / (p.qtyKg - qtyKg)) : unitCost;
          const movement = await writeMovement(t, p.id, {
            type: 'SALE', bucket: 'sellable', qtyKg: -qtyKg, unitCost, date: day,
            forceUnitCost: true,
            note: customCostNote ? `Invoice purchase cost override: ${currentAvg.toFixed(2)} -> ${nextAverage.toFixed(2)} per kg.` : null,
          });
          saleMovementIds.push(movement.movementId);
        } else {
          // Negative quantity => SALES RETURN line
          const absEntered = Math.abs(entered);
          const returnKg = Math.round(toKg(p, l.unit, absEntered) * 100) / 100;
          const lineAmount = round2(returnKg * rate);
          const unitCost = currentAvg;
          const lineCogs = round2(returnKg * unitCost);
          returnTotalAmount = round2(returnTotalAmount + lineAmount);
          returnCogsReversed = round2(returnCogsReversed + lineCogs);

          returnItems.push({
            productId: p.id, unit: l.unit, enteredQty: absEntered, qtyKg: returnKg, goodKg: returnKg,
            damagedKg: 0, condition: 'good', damageReason: null, note: 'বিক্রয় মেমো হতে ফেরত',
            rate, amount: lineAmount, unitCost, cogs: lineCogs, damagedValue: 0,
          });

          // Stock goes back in as sales return
          const movement = await writeMovement(t, p.id, {
            type: 'SRETURN', bucket: 'sellable', qtyKg: returnKg, unitCost, date: day,
          });
          returnMovementIds.push(movement.movementId);
        }
      }

      // Calculations: grossTotal is the sale subtotal minus discount.
      // netInvoiceTotal is grossTotal minus return credit.
      const services = await resolveServiceLines(t, req.body.services);
      sub += services.net;
      assertServiceTotal(services.net, sub - disc);
      const grossTotal = Math.max(0, Math.round((sub - disc) * 100) / 100);
      const netInvoiceTotal = Math.max(0, Math.round((sub - disc - returnTotalAmount) * 100) / 100);
      const cappedPay = Math.min(pay, netInvoiceTotal);
      const cappedTransportPay = Math.min(transportPay, cappedPay);
      const cappedCashPay = Math.max(0, round2(cappedPay - cappedTransportPay));
      const due = Math.round((netInvoiceTotal - cappedPay) * 100) / 100;

      let validCustomerId: string | null = null;
      if (customerId) {
        const c = await t.customer.findUnique({ where: { id: String(customerId) } });
        if (c && !c.deletedAt) {
          validCustomerId = c.id;
        } else if (due > 0) {
          throw Object.assign(new Error('Customer not found'), { status: 400 });
        }
      } else if (due > 0) {
        throw Object.assign(new Error('Customer is required when there is a due'), { status: 400 });
      }
      if (transportContraPurchaseNo && cappedTransportPay <= 0) throw Object.assign(new Error('Enter a transport amount before linking a purchase invoice.'), { status: 400, code: 'CONTRA_WITHOUT_TRANSPORT' });
      const contraPurchase = transportContraPurchaseNo && cappedTransportPay > 0
        ? await resolveTransportContraPurchase(t, String(transportContraPurchaseNo), cappedTransportPay)
        : null;

      // Use user-provided memoNo as invoiceNo if given and not already taken; otherwise auto-generate.
      let resolvedInvoiceNo: string;
      if (memoNo && String(memoNo).trim()) {
        const candidate = String(memoNo).trim();
        const existing = await t.sale.findUnique({ where: { invoiceNo: candidate } });
        resolvedInvoiceNo = existing ? await nextInvoiceNo(t, 'SAL', day) : candidate;
      } else {
        resolvedInvoiceNo = await nextInvoiceNo(t, 'SAL', day);
      }

      if (validCustomerId) await freezeLegacyAdvanceAllocations(t, 'sale', validCustomerId);

      const sale = await t.sale.create({
        data: {
          customerId: validCustomerId, date: day, discount: disc,
          paymentNote: typeof paymentNote === 'string' && paymentNote.trim() ? paymentNote.trim().slice(0, 500) : null,
          total: grossTotal,
          paid: cappedPay,
          due,
          profit: round2(grossTotal - cogs),
          nextDate: next ?? null, invoiceNo: resolvedInvoiceNo, advanceAllocationControlled: true,
          items: { create: items },
          services: { create: services.lines },
        },
      });
      if (saleMovementIds.length) await t.stockMovement.updateMany({ where: { id: { in: saleMovementIds } }, data: { refId: sale.id } });

      // If there were return lines, create linked ProductReturn & credit customer
      let createdReturn: any = null;
      if (returnItems.length > 0) {
        const returnNo = await nextInvoiceNo(t, 'SRN', day);
        const profitImpact = round2(returnTotalAmount - returnCogsReversed);
        createdReturn = await t.productReturn.create({
          data: {
            returnNo,
            kind: 'sale',
            saleId: sale.id,
            customerId: validCustomerId,
            date: day,
            totalAmount: returnTotalAmount,
            profitImpact,
            settlement: 'credit',
            refundAmount: 0,
            note: `বিক্রয় #${resolvedInvoiceNo} এর সাথে সমন্বয়`,
            items: { create: returnItems },
          },
        });
        if (returnMovementIds.length) await t.stockMovement.updateMany({ where: { id: { in: returnMovementIds } }, data: { refId: createdReturn.id } });

        if (validCustomerId) {
          await t.customerPayment.create({
            data: {
              paymentNo: await nextPaymentNo(t, 'received'),
              customerId: validCustomerId,
              saleId: null,
              returnId: createdReturn.id,
              amount: returnTotalAmount,
              date: day,
              note: returnNo,
            },
          });
        }
      }

      if (splitPayments) {
        let remaining = cappedCashPay;
        for (let i = 0; i < splitPayments.length && remaining > 0; i++) {
          const amount = round2(Math.min(remaining, num(splitPayments[i].amount)));
          if (!(amount > 0)) continue;
          const acc = splitAccounts[i];
          const payment = await t.customerPayment.create({
            data: { paymentNo: await nextPaymentNo(t, 'received'), customerId: validCustomerId, saleId: sale.id, amount, date: day, note: paymentNote ?? null },
          });
          await recordMovement(t, {
            accountId: acc.id, method: acc.type, direction: 'in', amount, date: day,
            sourceType: 'customerPayment', sourceId: payment.id, note: paymentNote ?? sale.invoiceNo,
          });
          remaining = round2(remaining - amount);
        }
      } else if (payAccount && cappedCashPay > 0) {
        const payment = await t.customerPayment.create({
          data: { paymentNo: await nextPaymentNo(t, 'received'), customerId: validCustomerId, saleId: sale.id, amount: cappedCashPay, date: day, note: paymentNote ?? null },
        });
        await recordMovement(t, {
          accountId: payAccount.id, method: payAccount.type, direction: 'in', amount: cappedCashPay, date: day,
          sourceType: 'customerPayment', sourceId: payment.id, note: paymentNote ?? sale.invoiceNo,
        });
      }
      if (cappedTransportPay > 0) await t.customerPayment.create({ data: {
        paymentNo: await nextPaymentNo(t, 'received'), customerId: validCustomerId, saleId: sale.id,
        amount: cappedTransportPay, date: day, note: `[[TRANSPORT_PAYMENT]] ${transportPaymentNote ?? 'Transport payment (paid directly by customer)'}${contraPurchase ? ` [[TRANSPORT_CONTRA_PURCHASE:${contraPurchase.id}]]` : ''}`,
      } });
      if (contraPurchase && validCustomerId && cappedTransportPay > 0) {
        await t.vendorPayment.create({ data: {
          paymentNo: await nextPaymentNo(t), vendorId: contraPurchase.vendorId, purchaseId: contraPurchase.id,
          amount: cappedTransportPay, date: day,
          note: `[[TRANSPORT_CONTRA_SALE:${sale.id}]] ${transportPaymentNote ?? 'Transport payment (paid directly by customer)'} · ${sale.invoiceNo}`,
        } });
        await syncPartyInvoices('purchase', contraPurchase.vendorId, t);
      }
      if (validCustomerId) await postInvoiceExtra(t, 'sale', sale, validCustomerId, day, paymentNote,
        extraPayments(splitPayments ? splitPayments.map((x: any, i: number) => ({ account: splitAccounts[i], amount: round2(num(x.amount)) })) : payAccount ? [{ account: payAccount, amount: cashPay }] : [], cappedCashPay));
      let advanceApplied = 0;
      if (validCustomerId && num(advanceToApply) > 0) {
        const applyAmount = Math.min(round2(num(advanceToApply)), due);
        advanceApplied = await applyAdvanceToInvoice(t, 'sale', validCustomerId, sale.id, applyAmount);
      }
      if (validCustomerId && next) await t.customer.update({ where: { id: validCustomerId }, data: { nextDate: String(next) } });
      if (validCustomerId) await syncPartyInvoices('sale', validCustomerId, t);
      return { id: sale.id, invoiceNo: sale.invoiceNo, total: netInvoiceTotal, returnNo: createdReturn?.returnNo, advanceApplied };
    });
    res.status(201).json(result);
  } catch (e: unknown) {
    const err = e as { status?: number; message?: string; code?: string };
    res.status(err.status ?? 500).json({ error: err.message ?? 'Failed to create sale', code: err.code });
  }
});

// GET /api/purchases (with items) — paid/due/status derived, never stored.
tx.get('/purchases', async (_req: Request, res: Response) => {
  const [list, settled] = await Promise.all([
    db.purchase.findMany({
      orderBy: [{ date: 'desc' }, { createdAt: 'desc' }],
      include: { items: true, returns: { select: { totalAmount: true } } },
    }),
    settleAll('purchase'),
  ]);
  res.json(list.map(p => {
    const st = settled.get(p.id);
    const retTotal = p.returns ? p.returns.reduce((acc, r) => acc + r.totalAmount, 0) : 0;
    const netTotal = Math.max(0, round2(p.total - retTotal));
    return {
      ...p,
      total: retTotal > 0 ? netTotal : p.total,
      paid: st?.paid ?? p.paid,
      due: st?.due ?? p.due,
      status: st?.status,
    };
  }));
});

// GET /api/purchases/:id — full saved transaction for invoice display/reprint
tx.get('/purchases/:id', async (req: Request, res: Response) => {
  const p = await db.purchase.findUnique({
    where: { id: req.params.id },
    include: {
      items: { include: { product: { select: { name: true } } } },
      services: { select: serviceLineSelect },
      vendor: { select: { id: true, name: true, mobile: true } },
      returns: {
        include: {
          items: { include: { product: { select: { name: true } } } },
        },
      },
    },
  });
  if (!p) return res.status(404).json({ error: 'Purchase not found' });
  const st = (await settleParty('purchase', p.vendorId)).get(p.id);
  const returnTotal = p.returns.reduce((sum, r) => sum + r.totalAmount, 0);
  const netTotal = Math.max(0, round2(p.total - returnTotal));

  const regularItems = p.items.map(it => ({
    productId: it.productId,
    productName: it.product.name,
    unit: it.unit,
    enteredQty: it.enteredQty,
    qtyKg: it.qtyKg,
    rate: it.rate,
    unitCost: it.unitCost || it.rate,
    otherCost: it.otherCost || 0,
    transportCost: it.transportCost || 0,
  }));

  const retItems = p.returns.flatMap(r =>
    r.items.map(it => ({
      productName: `${it.product.name} (ক্রয় ফেরত)`,
      unit: it.unit,
      enteredQty: -it.enteredQty,
      qtyKg: -it.qtyKg,
      rate: it.rate,
    }))
  );

  const displayPaid = Math.min(netTotal, Math.max(0, round2(st?.paid ?? p.paid)));
  const displayDue = Math.max(0, round2(st?.due ?? (netTotal - displayPaid)));
  res.json({
    id: p.id, invoiceNo: p.invoiceNo, date: p.date, createdAt: p.createdAt, discount: p.discount, otherExpense: p.otherExpense, otherExpenseInTotal: p.otherExpenseInTotal, paymentNote: p.paymentNote,
    total: returnTotal > 0 ? netTotal : p.total,
    paid: returnTotal > 0 ? displayPaid : (st?.paid ?? p.paid),
    due: returnTotal > 0 ? displayDue : (st?.due ?? p.due),
    status: st?.status,
    nextDate: p.nextDate ?? undefined,
    vendor: { id: p.vendor.id, name: p.vendor.name, mobile: p.vendor.mobile },
    items: [...regularItems, ...retItems],
    services: p.services.map(serviceLineJson),
    payment: await paymentOf('purchase', p.id),
    payments: await invoicePaymentDetails('purchase', p.id, p.vendorId),
    extraPayments: await invoiceExtraDetails('purchase', p.id),
    returns: p.returns.map(r => ({ id: r.id, returnNo: r.returnNo, date: r.date, amount: r.totalAmount })),
  });
});

tx.put('/purchases/:id', editPurchase);
tx.delete('/purchases/:id', deletePurchase);

// GET /api/purchases/:id/returnable — original lines with remaining returnable KG
tx.get('/purchases/:id/returnable', async (req: Request, res: Response) => {
  const p = await db.purchase.findUnique({
    where: { id: req.params.id },
    include: {
      items: { include: { product: { select: { id: true, name: true, smallBagKg: true, mediumBagKg: true, largeBagKg: true } } } },
      vendor: { select: { id: true, name: true, mobile: true } },
    },
  });
  if (!p) return res.status(404).json({ error: 'Purchase not found' });
  const rets = await db.productReturnItem.findMany({ where: { ret: { purchaseId: p.id } }, select: { purchaseItemId: true, qtyKg: true } });
  const used = new Map<string, number>();
  for (const r of rets) if (r.purchaseItemId) used.set(r.purchaseItemId, (used.get(r.purchaseItemId) ?? 0) + r.qtyKg);
  const st = (await settleParty('purchase', p.vendorId)).get(p.id);
  res.json({
    id: p.id, invoiceNo: p.invoiceNo, date: p.date, total: p.total,
    paid: st?.paid ?? p.paid, due: st?.due ?? p.due,
    vendor: { id: p.vendor.id, name: p.vendor.name, mobile: p.vendor.mobile },
    items: p.items.map(it => ({
      id: it.id, productId: it.product.id, productName: it.product.name,
      unit: it.unit, enteredQty: it.enteredQty, qtyKg: it.qtyKg, rate: it.rate,
      bags: { small: it.product.smallBagKg, medium: it.product.mediumBagKg, large: it.product.largeBagKg },
      returnedQty: Math.round((used.get(it.id) ?? 0) * 100) / 100,
    })),
  });
});

// POST /api/purchases { vendorId, lines: [{productId, unit, enteredQty, rate?}], paid?, method?, next?, date?, memoNo? }
tx.post('/purchases', async (req: Request, res: Response) => {
  try {
    const { vendorId, lines, paid, method, accountId, next, date, memoNo, paymentNote, advanceToApply, otherExpense } = req.body ?? {};
    if (!vendorId) return res.status(400).json({ error: 'Vendor is required' });
    if (!hasInvoiceLines(req.body)) return res.status(400).json({ error: 'No items in purchase' });
    const day = transactionDay(date);
    checkPromiseDay(next);
    const pay = Math.max(0, num(paid));
    const splitPayments = Array.isArray(req.body.payments) ? req.body.payments.filter((x: any) => x && num(x.amount) > 0) : null;
    const payMethod = methodForAmount(method, pay, Boolean(accountId));
    const result = await db.$transaction(async t => {
      const purchaseId = randomUUID();
      const payAccount = !splitPayments && pay > 0 ? await resolveAccount(t, { accountId, method: accountId ? undefined : payMethod }) : null;
      const splitAccounts = splitPayments ? await Promise.all(splitPayments.map((x: any) => resolveAccount(t, { accountId: x.accountId }))) : [];
      const v = await t.vendor.findUnique({ where: { id: String(vendorId) } });
      if (!v || (v as { deletedAt?: Date | null }).deletedAt) throw Object.assign(new Error('Vendor not found'), { status: 400 });

      let totalPos = 0;
      let returnTotalAmount = 0;
      const items: { productId: string; unit: string; enteredQty: number; qtyKg: number; rate: number; unitCost: number; otherCost: number; transportCost: number }[] = [];
      const returnItems: {
        productId: string; unit: string; enteredQty: number; qtyKg: number; goodKg: number; damagedKg: number;
        condition: string; damageReason: string | null; note: string | null; rate: number; amount: number;
        unitCost: number; cogs: number; damagedValue: number;
      }[] = [];

      for (const l of lines) {
        if (!isUnit(l?.unit)) throw Object.assign(new Error('Invalid unit'), { status: 400 });
        const entered = num(l?.enteredQty);
        if (entered === 0 || !Number.isFinite(entered)) {
          throw Object.assign(new Error('Quantity cannot be 0'), { status: 400 });
        }
        const p = await t.product.findUnique({ where: { id: String(l?.productId ?? '') } });
        if (!p || p.deletedAt) throw Object.assign(new Error('Product not found'), { status: 400 });

        const rate = l?.rate === undefined ? p.cost : num(l.rate);
        if (!(rate >= 0)) throw Object.assign(new Error('Invalid rate'), { status: 400 });

        if (entered > 0) {
          // Standard purchase line
          const qtyKg = Math.round(toKg(p, l.unit, entered) * 100) / 100;
          totalPos += round2(qtyKg * rate);

          const bagKg = p.mediumBagKg || 50;
          const otherCostPerBag = Math.max(0, num(l?.otherCost ?? l?.otherCostPerBag));
          const transportCostPerBag = Math.max(0, num(l?.transportCost));
          const otherCostPerKg = (otherCostPerBag + transportCostPerBag) / bagKg;
          const buyerCostPerKg = round2(rate + otherCostPerKg);

          items.push({
            productId: p.id,
            unit: l.unit,
            enteredQty: entered,
            qtyKg,
            rate,
            unitCost: buyerCostPerKg,
            otherCost: otherCostPerBag,
            transportCost: transportCostPerBag,
          });

          // Stock in at the buyer's cost (vendor rate + other cost per kg); weighted average re-blends.
          await writeMovement(t, p.id, {
            type: 'PURCHASE', bucket: 'sellable', qtyKg, unitCost: buyerCostPerKg, date: day, refId: purchaseId,
          });
        } else {
          // Negative quantity => PURCHASE RETURN line
          const absEntered = Math.abs(entered);
          const returnKg = Math.round(toKg(p, l.unit, absEntered) * 100) / 100;
          if (returnKg > p.qtyKg) {
            throw Object.assign(new Error(`মজুদ অপর্যাপ্ত (${p.name}): ফেরত দেওয়া যাচ্ছে না`), { status: 400 });
          }
          const lineAmount = round2(returnKg * rate);
          returnTotalAmount = round2(returnTotalAmount + lineAmount);

          returnItems.push({
            productId: p.id, unit: l.unit, enteredQty: absEntered, qtyKg: returnKg, goodKg: returnKg,
            damagedKg: 0, condition: 'good', damageReason: null, note: 'ক্রয় মেমো হতে ফেরত',
            rate, amount: lineAmount, unitCost: rate, cogs: 0, damagedValue: 0,
          });

          // Stock leaves at purchase rate
          await writeMovement(t, p.id, {
            type: 'PRETURN', bucket: 'sellable', qtyKg: -returnKg, unitCost: rate, date: day, forceUnitCost: true,
          });
        }
      }

      const services = await resolveServiceLines(t, req.body.services);
      assertServiceTotal(services.net, totalPos + services.net);
      const extra = Math.max(0, round2(num(otherExpense)));
      totalPos = round2(totalPos + services.net + extra);
      const discount = Math.min(totalPos, Math.max(0, round2(num(req.body.discount))));
      const grossTotal = round2(totalPos - discount);
      const netInvoiceTotal = Math.max(0, round2(grossTotal - returnTotalAmount));
      const cappedPayP = Math.min(pay, netInvoiceTotal);
      const due = Math.round((netInvoiceTotal - cappedPayP) * 100) / 100;

      // Use user-provided memoNo as invoiceNo if given and not already taken; otherwise auto-generate.
      let resolvedPurInvoiceNo: string;
      if (memoNo && String(memoNo).trim()) {
        const candidate = String(memoNo).trim();
        const existing = await t.purchase.findUnique({ where: { invoiceNo: candidate } });
        resolvedPurInvoiceNo = existing ? await nextInvoiceNo(t, 'PUR', day) : candidate;
      } else {
        resolvedPurInvoiceNo = await nextInvoiceNo(t, 'PUR', day);
      }

      await freezeLegacyAdvanceAllocations(t, 'purchase', String(vendorId));

      const pur = await t.purchase.create({
        data: {
          id: purchaseId,
          vendorId: String(vendorId), date: day, discount, otherExpense: extra, otherExpenseInTotal: true, paymentNote: paymentNote ?? null,
          total: grossTotal,
          paid: cappedPayP,
          due,
          nextDate: next ?? null, invoiceNo: resolvedPurInvoiceNo, advanceAllocationControlled: true,
          items: { create: items },
          services: { create: services.lines },
        },
      });

      // If there were return lines, create linked ProductReturn & credit vendor
      let createdPurReturn: any = null;
      if (returnItems.length > 0) {
        const returnNo = await nextInvoiceNo(t, 'PRN', day);
        createdPurReturn = await t.productReturn.create({
          data: {
            returnNo,
            kind: 'purchase',
            purchaseId: pur.id,
            vendorId: String(vendorId),
            date: day,
            totalAmount: returnTotalAmount,
            profitImpact: 0,
            settlement: 'credit',
            refundAmount: 0,
            note: `ক্রয় #${resolvedPurInvoiceNo} এর সাথে সমন্বয়`,
            items: { create: returnItems },
          },
        });

        await t.vendorPayment.create({
          data: {
            paymentNo: await nextPaymentNo(t),
            vendorId: String(vendorId),
            purchaseId: null,
            returnId: createdPurReturn.id,
            amount: returnTotalAmount,
            date: day,
            note: returnNo,
          },
        });
      }

      // Paid money leaves through the concrete account resolved above; the
      // payable row and the ledger entry describe the same single event.
      if (splitPayments) {
        let remaining = cappedPayP;
        for (let i = 0; i < splitPayments.length && remaining > 0; i++) {
          const amount = round2(Math.min(remaining, num(splitPayments[i].amount)));
          if (!(amount > 0)) continue;
          const acc = splitAccounts[i];
          await t.vendorPayment.create({ data: { paymentNo: await nextPaymentNo(t), vendorId: String(vendorId), purchaseId: pur.id, amount, date: day, note: paymentNote ?? null } });
          await recordMovement(t, { accountId: acc.id, method: acc.type, direction: 'out', amount, date: day, sourceType: 'purchase', sourceId: pur.id + ':' + i, note: paymentNote ?? pur.invoiceNo });
          remaining = round2(remaining - amount);
        }
      } else if (payAccount) {
        await t.vendorPayment.create({
          data: { paymentNo: await nextPaymentNo(t), vendorId: String(vendorId), purchaseId: pur.id, amount: cappedPayP, date: day, note: paymentNote ?? null },
        });
        await recordMovement(t, {
          accountId: payAccount.id, method: payAccount.type, direction: 'out', amount: cappedPayP, date: day,
          sourceType: 'purchase', sourceId: pur.id, note: paymentNote ?? pur.invoiceNo,
        });
      }
      await postInvoiceExtra(t, 'purchase', pur, String(vendorId), day, paymentNote,
        extraPayments(splitPayments ? splitPayments.map((x: any, i: number) => ({ account: splitAccounts[i], amount: round2(num(x.amount)) })) : payAccount ? [{ account: payAccount, amount: pay }] : [], cappedPayP));
      let advanceApplied = 0;
      if (num(advanceToApply) > 0) {
        const applyAmount = Math.min(round2(num(advanceToApply)), due);
        advanceApplied = await applyAdvanceToInvoice(t, 'purchase', String(vendorId), pur.id, applyAmount);
      }
      if (next) await t.vendor.update({ where: { id: String(vendorId) }, data: { nextDate: String(next) } });
      // Same-transaction re-materialization of this vendor's stored paid/due.
      await syncPartyInvoices('purchase', String(vendorId), t);
      return { id: pur.id, invoiceNo: pur.invoiceNo, total: netInvoiceTotal, returnNo: createdPurReturn?.returnNo, advanceApplied };
    });
    res.status(201).json(result);
  } catch (e: unknown) {
    const err = e as { status?: number; message?: string; code?: string };
    res.status(err.status ?? 500).json({ error: err.message ?? 'Failed to create purchase', code: err.code });
  }
});

// One confirmed customer/vendor entry may be split between its cash and bank ledgers.
type PartyEntryInput = { kind: 'c' | 'v'; partyId: string; rows: { accountId: string; amount: number }[]; discount: number; day: string; note: string | null };

/** Reads and validates the body shared by saving and editing a collection or payment entry. */
function partyEntryBody(body: any): PartyEntryInput {
  const { kind, partyId, payments, date, note } = body ?? {};
  // Optional settlement discount: lowers the party balance, moves no money.
  const discount = round2(num(body?.discount));
  if (!['c', 'v'].includes(kind) || typeof partyId !== 'string' || !partyId || !Array.isArray(payments) || payments.length > 2 || discount < 0 || (!payments.length && !(discount > 0))) {
    throw Object.assign(new Error('Select a customer or supplier and enter a cash or bank amount.'), { status: 400 });
  }
  const rows = payments.map((p: any) => ({ accountId: String(p?.accountId ?? ''), amount: round2(num(p?.amount)) })).filter((p: any) => p.amount > 0);
  if ((!rows.length && !(discount > 0)) || rows.some((p: any) => !p.accountId) || (note !== undefined && note !== null && (typeof note !== 'string' || note.length > 500))) {
    throw Object.assign(new Error('Enter at least one valid cash or bank amount.'), { status: 400 });
  }
  return { kind, partyId, rows, discount, day: transactionDay(date), note: typeof note === 'string' && note.trim() ? note.trim() : null };
}

/**
 * Saves one collection (customer) or payment (supplier) entry: up to one cash and one bank row plus an optional
 * discount row. `reuse` hands back the numbers of an entry being edited, so the receipt and transaction IDs stay the same.
 */
async function createPartyEntry(t: TxClient, input: PartyEntryInput, reuse?: { paymentNos: string[]; transactionNos: string[]; discountNo?: string; linkId?: string | null }) {
  const { kind, partyId, rows, discount, day, note } = input;
  await lockAccounts(t, rows.map(p => p.accountId));
  const accounts = await Promise.all(rows.map(p => t.moneyAccount.findUnique({ where: { id: p.accountId } })));
  for (const account of accounts) {
    if (!account?.active || !['cash', 'bank'].includes(account.type)) throw Object.assign(new Error('Choose an active cash or bank account.'), { status: 400 });
  }
  const isCustomer = kind === 'c';
  const party = isCustomer
    ? await t.customer.findUnique({ where: { id: partyId } })
    : await t.vendor.findUnique({ where: { id: partyId } });
  if (!party || party.deletedAt) throw Object.assign(new Error(isCustomer ? 'Customer not found' : 'Supplier not found'), { status: 400 });
  if (discount > 0) {
    await t.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`party-discount:${kind}:${partyId}`}))`;
    // A discount may only settle what is still owed after this entry's cash and bank amounts.
    const [invoices, paid] = isCustomer
      ? await Promise.all([t.sale.aggregate({ where: { customerId: partyId }, _sum: { total: true } }), t.customerPayment.aggregate({ where: { customerId: partyId, active: true }, _sum: { amount: true } })])
      : await Promise.all([t.purchase.aggregate({ where: { vendorId: partyId }, _sum: { total: true } }), t.vendorPayment.aggregate({ where: { vendorId: partyId, active: true }, _sum: { amount: true } })]);
    const opening = isCustomer ? (party as { openingDue: number }).openingDue : (party as { openingPayable: number }).openingPayable;
    const due = round2(opening + (invoices._sum.total ?? 0) - (paid._sum.amount ?? 0));
    const remaining = round2(due - rows.reduce((sum, p) => sum + p.amount, 0));
    if (discount > remaining) {
      throw Object.assign(new Error(`Discount cannot be more than the remaining balance (${Math.max(0, remaining).toFixed(2)}).`), { status: 400, code: 'DISCOUNT_EXCEEDS_DUE', remaining: Math.max(0, remaining) });
    }
  }
  if (!isCustomer) {
    const totals = new Map<string, number>();
    rows.forEach(p => totals.set(p.accountId, round2((totals.get(p.accountId) ?? 0) + p.amount)));
    for (const [accountId, amount] of totals) {
      if (round2(await accountBalance(t, accountId)) < amount) throw Object.assign(new Error('Not enough money in this account'), { status: 400, code: 'PAYMENT_FUNDS' });
    }
  }
  // An edited entry that was taken with a sale or purchase stays linked to that invoice.
  const link = reuse?.linkId ?? null;
  const created: { id: string; paymentNo: string; amount: number; accountId: string }[] = [];
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i], account = accounts[i]!;
    const paymentNo = reuse?.paymentNos[i] ?? await nextPaymentNo(t, isCustomer ? 'received' : 'payment');
    const payment = isCustomer
      ? await t.customerPayment.create({ data: { paymentNo, customerId: partyId, saleId: link, amount: row.amount, date: day, note } })
      : await t.vendorPayment.create({ data: { paymentNo, vendorId: partyId, purchaseId: link, amount: row.amount, date: day, note } });
    // A supplier payment of a purchase keeps its money under that purchase (the same shape purchase edit writes),
    // so the purchase's cash/bank columns, edit and delete keep finding it.
    const source = !isCustomer && link
      ? { sourceType: 'purchase' as const, sourceId: `${link}:${payment.id}` }
      : { sourceType: isCustomer ? 'customerPayment' as const : 'vendorPayment' as const, sourceId: payment.id };
    await recordMovement(t, { accountId: account.id, method: account.type, direction: isCustomer ? 'in' : 'out', amount: row.amount, date: day, ...source, note });
    const keepTxn = reuse?.transactionNos[i];
    if (keepTxn) await t.moneyMovement.update({ where: { sourceType_sourceId: source }, data: { transactionNo: keepTxn } });
    created.push({ id: payment.id, paymentNo, amount: row.amount, accountId: account.id });
  }
  let discountRow: { id: string; paymentNo: string; amount: number } | null = null;
  if (discount > 0) {
    const paymentNo = reuse?.discountNo ?? await nextPaymentNo(t, isCustomer ? 'received' : 'payment');
    const data = { paymentNo, amount: discount, date: day, note, isDiscount: true };
    const row = isCustomer
      ? await t.customerPayment.create({ data: { ...data, customerId: partyId, saleId: link } })
      : await t.vendorPayment.create({ data: { ...data, vendorId: partyId, purchaseId: link } });
    discountRow = { id: row.id, paymentNo, amount: discount };
  }
  await syncPartyInvoices(isCustomer ? 'sale' : 'purchase', partyId, t);
  return { payments: created, discount: discountRow };
}

/**
 * Removes a saved collection or payment entry (its cash, bank and discount rows and their money movements).
 * Payments taken with a sale or purchase qualify too and keep their invoice link when re-saved; payments made by a
 * return or a transport contra are changed through that return or invoice.
 */
async function removePartyEntry(t: TxClient, kind: 'c' | 'v', ids: unknown) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 3 || ids.some(id => typeof id !== 'string' || !id)) throw Object.assign(new Error('Select a saved entry.'), { status: 400 });
  const isCustomer = kind === 'c';
  const rows: { id: string; paymentNo: string; partyId: string | null; linkId: string | null; linked: boolean; isDiscount: boolean; note: string | null; amount: number; createdAt: Date }[] = isCustomer
    ? (await t.customerPayment.findMany({ where: { id: { in: ids as string[] }, active: true } })).map(p => ({ id: p.id, paymentNo: p.paymentNo, partyId: p.customerId, linkId: p.saleId, linked: Boolean(p.returnId), isDiscount: p.isDiscount, note: p.note, amount: p.amount, createdAt: p.createdAt }))
    : (await t.vendorPayment.findMany({ where: { id: { in: ids as string[] }, active: true } })).map(p => ({ id: p.id, paymentNo: p.paymentNo, partyId: p.vendorId, linkId: p.purchaseId, linked: Boolean(p.returnId), isDiscount: p.isDiscount, note: p.note, amount: p.amount, createdAt: p.createdAt }));
  if (rows.length !== ids.length) throw Object.assign(new Error('This entry was not found. Refresh and try again.'), { status: 404 });
  const partyId = rows[0].partyId;
  if (!partyId || rows.some(r => r.partyId !== partyId)) throw Object.assign(new Error('These rows do not belong to one entry.'), { status: 400 });
  if (rows.some(r => r.linked || (r.note ?? '').includes('[[TRANSPORT'))) {
    throw Object.assign(new Error(isCustomer ? 'This payment was saved with a return or transport. Change it from there.' : 'This payment was saved with a purchase invoice or return. Change it from there.'), { status: 409, code: 'PAYMENT_LINKED' });
  }
  const links = [...new Set(rows.map(r => r.linkId))];
  if (links.length > 1) throw Object.assign(new Error('These rows do not belong to one entry.'), { status: 400 });
  rows.sort((a, b) => a.createdAt.getTime() - b.createdAt.getTime());
  const sourceType = isCustomer ? 'customerPayment' : 'vendorPayment';
  const movements = await t.moneyMovement.findMany({ where: { sourceType, sourceId: { in: rows.map(r => r.id) } } });
  const moneyOf = new Map(movements.map(m => [m.sourceId, m]));
  const purchaseId = !isCustomer ? links[0] : null;
  if (purchaseId) {
    // Money paid with a purchase is kept under the purchase: "<purchase>:<payment>" after an edit, otherwise
    // "<purchase>" or "<purchase>:<n>" in the order the payments were saved.
    const purMoves = await t.moneyMovement.findMany({ where: { sourceType: 'purchase', active: true, OR: [{ sourceId: purchaseId }, { sourceId: { startsWith: `${purchaseId}:` } }] }, orderBy: { createdAt: 'asc' } });
    const purPays = (await t.vendorPayment.findMany({ where: { purchaseId, returnId: null, active: true, isDiscount: false }, orderBy: { createdAt: 'asc' } }))
      .filter(p => p.amount > 0 && !(p.note ?? '').includes('[[TRANSPORT'));
    const exact = new Set<string>();
    for (const p of purPays) {
      const m = purMoves.find(x => x.sourceId === `${purchaseId}:${p.id}`);
      if (m) { exact.add(m.id); moneyOf.set(p.id, m); }
    }
    const spareMoves = purMoves.filter(m => !exact.has(m.id) && !purPays.some(p => m.sourceId === `${purchaseId}:${p.id}`));
    const sparePays = purPays.filter(p => !moneyOf.has(p.id));
    sparePays.forEach((p, i) => { if (spareMoves[i]) moneyOf.set(p.id, spareMoves[i]); });
  }
  for (const r of rows.filter(r => !r.isDiscount)) {
    const m = moneyOf.get(r.id);
    if (purchaseId && (!m || Math.abs(m.amount - r.amount) > 0.009)) {
      throw Object.assign(new Error('The money of this payment could not be matched. Change it from the purchase invoice.'), { status: 409, code: 'PAYMENT_LINKED' });
    }
  }
  const entryMoves = rows.map(r => moneyOf.get(r.id)).filter((m): m is NonNullable<typeof m> => Boolean(m));
  const accountIds = [...new Set(entryMoves.map(m => m.moneyAccountId).filter((id): id is string => Boolean(id)))];
  await lockAccounts(t, accountIds);
  const before = new Map<string, number>();
  for (const id of accountIds) before.set(id, round2(await accountBalance(t, id)));
  await t.moneyMovement.deleteMany({ where: { id: { in: entryMoves.map(m => m.id) } } });
  if (isCustomer) await t.customerPayment.deleteMany({ where: { id: { in: rows.map(r => r.id) } } });
  else await t.vendorPayment.deleteMany({ where: { id: { in: rows.map(r => r.id) } } });
  const moneyRows = rows.filter(r => !r.isDiscount);
  const txnOf = (id: string) => moneyOf.get(id)?.transactionNo ?? '';
  return {
    partyId, before,
    reuse: { paymentNos: moneyRows.map(r => r.paymentNo), transactionNos: moneyRows.map(r => txnOf(r.id)), discountNo: rows.find(r => r.isDiscount)?.paymentNo, linkId: links[0] },
  };
}

/** Taking money back out of an account must not push it below zero (it may already be below zero from before). */
async function assertAccountsNotOverdrawn(t: TxClient, before: Map<string, number>) {
  for (const [id, was] of before) {
    const now = round2(await accountBalance(t, id));
    if (now < 0 && now < was) throw Object.assign(new Error('Not enough money in this account to reverse this entry.'), { status: 400, code: 'PAYMENT_FUNDS' });
  }
}

const sendPartyEntryError = (res: Response, e: unknown, fallback: string) => {
  const err = e as { status?: number; message?: string; code?: string; remaining?: number };
  res.status(err.status ?? 500).json({ error: err.message ?? fallback, code: err.code, remaining: err.remaining });
};

tx.post('/party-payments/split', async (req: Request, res: Response) => {
  try {
    const input = partyEntryBody(req.body);
    const result = await db.$transaction(t => createPartyEntry(t, input));
    res.status(201).json(result);
  } catch (e: unknown) { sendPartyEntryError(res, e, 'Could not save collection or payment'); }
});

// PUT /api/party-payments/entry { ids, kind, partyId, payments, discount?, date, note? }: replace a saved entry.
tx.put('/party-payments/entry', async (req: Request, res: Response) => {
  try {
    const input = partyEntryBody(req.body);
    const result = await db.$transaction(async t => {
      const old = await removePartyEntry(t, input.kind, req.body?.ids);
      if (old.reuse.linkId && old.partyId !== input.partyId) {
        throw Object.assign(new Error('This payment was taken with an invoice, so it stays with that customer or supplier.'), { status: 400, code: 'PAYMENT_PARTY_LOCKED' });
      }
      if (old.reuse.linkId) {
        // Still a payment of that sale: no discount (that belongs on the invoice) and never more than the invoice total.
        if (input.discount > 0 || old.reuse.discountNo) throw Object.assign(new Error('Add a discount from the invoice, not to its payment.'), { status: 400, code: 'SALE_PAYMENT_DISCOUNT' });
        if (!input.rows.length) throw Object.assign(new Error('Enter a cash or bank amount.'), { status: 400 });
        const linkId = old.reuse.linkId;
        const [invoice, others] = input.kind === 'c'
          ? await Promise.all([t.sale.findUnique({ where: { id: linkId }, select: { total: true } }), t.customerPayment.aggregate({ where: { saleId: linkId, returnId: null, active: true }, _sum: { amount: true } })])
          : await Promise.all([t.purchase.findUnique({ where: { id: linkId }, select: { total: true } }), t.vendorPayment.aggregate({ where: { purchaseId: linkId, returnId: null, active: true }, _sum: { amount: true } })]);
        const room = round2((invoice?.total ?? 0) - (others._sum.amount ?? 0));
        if (round2(input.rows.reduce((sum, r) => sum + r.amount, 0)) > room) {
          throw Object.assign(new Error(`An invoice payment cannot be more than the invoice still owes (${Math.max(0, room).toFixed(2)}).`), { status: 400, code: 'SALE_PAYMENT_OVER', remaining: Math.max(0, room) });
        }
      }
      if (old.partyId !== input.partyId) await syncPartyInvoices(input.kind === 'c' ? 'sale' : 'purchase', old.partyId, t);
      const saved = await createPartyEntry(t, input, old.reuse);
      await assertAccountsNotOverdrawn(t, old.before);
      return saved;
    });
    res.json(result);
  } catch (e: unknown) { sendPartyEntryError(res, e, 'Could not update the entry'); }
});

// DELETE /api/party-payments/entry { kind, ids }: remove a saved entry and its money movements.
tx.delete('/party-payments/entry', async (req: Request, res: Response) => {
  try {
    const kind = req.body?.kind;
    if (kind !== 'c' && kind !== 'v') return res.status(400).json({ error: 'Invalid entry kind' });
    await db.$transaction(async t => {
      const old = await removePartyEntry(t, kind, req.body?.ids);
      await syncPartyInvoices(kind === 'c' ? 'sale' : 'purchase', old.partyId, t);
      await assertAccountsNotOverdrawn(t, old.before);
    });
    res.json({ deleted: true });
  } catch (e: unknown) { sendPartyEntryError(res, e, 'Could not delete the entry'); }
});

// POST /api/customer-payments { customerId, amount, method, date?, note?, next? }
tx.post('/customer-payments', async (req: Request, res: Response) => {
  try {
    const { customerId, amount, method, accountId, date, note, next } = req.body ?? {};
    if (!customerId) return res.status(400).json({ error: 'Customer is required' });
    const amt = num(amount);
    if (!(amt > 0)) return res.status(400).json({ error: 'Amount must be greater than 0' });
    const payMethod = methodForAmount(method, amt, Boolean(accountId));
    const day = transactionDay(date);
    checkPromiseDay(next);
    const p = await db.$transaction(async t => {
      const acc = await resolveAccount(t, { accountId, method: accountId ? undefined : payMethod });
      const c = await t.customer.findUnique({ where: { id: String(customerId) } });
      if (!c || (c as { deletedAt?: Date | null }).deletedAt) throw Object.assign(new Error('Customer not found'), { status: 400 });
      const created = await t.customerPayment.create({
        data: { paymentNo: await nextPaymentNo(t, 'received'), customerId: c.id, amount: amt, date: day, note: note ?? null, nextDate: next ?? null },
      });
      // The oldest-invoice-first FIFO pool just grew: re-attribute this
      // customer's invoices inside the same transaction.
      await syncPartyInvoices('sale', c.id, t);
      await recordMovement(t, { accountId: acc.id, method: acc.type, direction: 'in', amount: amt, date: day, sourceType: 'customerPayment', sourceId: created.id, note: note ?? null });
      if (next) await t.customer.update({ where: { id: c.id }, data: { nextDate: String(next) } });
      return created;
    });
    res.status(201).json({ id: p.id, paymentNo: p.paymentNo });
  } catch (e: unknown) {
    const err = e as { status?: number; message?: string };
    res.status(err.status ?? 500).json({ error: err.message ?? 'Failed to save payment' });
  }
});

// POST /api/vendor-payments { vendorId, amount, method, date?, note?, next? }
tx.post('/vendor-payments', async (req: Request, res: Response) => {
  try {
    const { vendorId, amount, method, accountId, date, note, next } = req.body ?? {};
    if (!vendorId) return res.status(400).json({ error: 'Vendor is required' });
    const amt = num(amount);
    if (!(amt > 0)) return res.status(400).json({ error: 'Amount must be greater than 0' });
    const payMethod = methodForAmount(method, amt, Boolean(accountId));
    const day = transactionDay(date);
    checkPromiseDay(next);
    const p = await db.$transaction(async t => {
      const acc = await resolveAccount(t, { accountId, method: accountId ? undefined : payMethod });
      const v = await t.vendor.findUnique({ where: { id: String(vendorId) } });
      if (!v || (v as { deletedAt?: Date | null }).deletedAt) throw Object.assign(new Error('Vendor not found'), { status: 400 });
      // Serialize same-account money-out work so two payments can never both
      // pass the balance check (same rule the transfer route uses).
      await lockAccounts(t, [acc.id]);
      const available = await accountBalance(t, acc.id);
      if (round2(available) < amt) throw Object.assign(new Error('Not enough money in this account'), { status: 400, code: 'PAYMENT_FUNDS' });
      const created = await t.vendorPayment.create({
        data: { paymentNo: await nextPaymentNo(t), vendorId: v.id, amount: amt, date: day, note: note ?? null, nextDate: next ?? null },
      });
      // FIFO pool grew: re-attribute this vendor's purchases in the same tx.
      await syncPartyInvoices('purchase', v.id, t);
      await recordMovement(t, { accountId: acc.id, method: acc.type, direction: 'out', amount: amt, date: day, sourceType: 'vendorPayment', sourceId: created.id, note: note ?? null });
      if (next) await t.vendor.update({ where: { id: v.id }, data: { nextDate: String(next) } });
      return created;
    });
    res.status(201).json({ id: p.id, paymentNo: p.paymentNo });
  } catch (e: unknown) {
    const err = e as { status?: number; message?: string };
    res.status(err.status ?? 500).json({ error: err.message ?? 'Failed to save payment' });
  }
});

// GET /api/stock-movements?limit=100
tx.get('/stock-movements', async (req: Request, res: Response) => {
  const limit = Math.min(10000, Math.max(1, parseInt(String(req.query.limit ?? '100'), 10) || 100));
  const list = await db.stockMovement.findMany({ orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], take: limit });
  res.json(list);
});

// GET /api/bootstrap — everything the app needs in one round trip
tx.get('/bootstrap', async (_req: Request, res: Response) => {
  const [products, customers, vendors, sales, purchases, customerPayments, vendorPayments, movements, expenses, rets, balances, accountList, ledger, transfers, todayFinance, lifetime, stockAdjustments, saleLines, purchaseLines, serviceItems, serviceLines] = await Promise.all([
    db.product.findMany({ where: { deletedAt: null }, orderBy: { name: 'asc' } }),
    db.customer.findMany({ where: { deletedAt: null }, orderBy: { name: 'asc' } }),
    db.vendor.findMany({ where: { deletedAt: null }, orderBy: { name: 'asc' } }),
    db.sale.findMany({ orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] }),
    db.purchase.findMany({ orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] }),
    db.customerPayment.findMany({ where: { active: true }, include: { allocations: { select: { saleId: true, amount: true } } }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] }),
    db.vendorPayment.findMany({ where: { active: true }, include: { allocations: { select: { purchaseId: true, amount: true } } }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] }),
    db.stockMovement.findMany({ orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], take: 500, include: { product: { select: { name: true, mediumBagKg: true } } } }),
    db.expense.findMany({ where: { deletedAt: null }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] }),
    db.productReturn.findMany({ orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], include: { items: { select: { productId: true, unit: true, enteredQty: true, qtyKg: true, rate: true, amount: true, note: true, product: { select: { name: true, code: true } } } } } }),
    moneyBalances(),
    accountBalances(),
    db.moneyMovement.findMany({ where: { active: true, sourceType: { in: ['expense', 'sale', 'customerPayment', 'vendorPayment', 'purchase', 'saleReturn', 'purchaseReturn'] } }, select: { sourceId: true, sourceType: true, method: true, moneyAccountId: true, transactionNo: true, amount: true } }),
    db.moneyTransfer.findMany({ orderBy: [{ date: 'desc' }, { createdAt: 'desc' }], take: 50 }),
    periodFinance('day'),
    lifetimeFinance(),
    db.stockMovement.findMany({ where: { type: { in: ['ADJUSTMENT', 'REVALUE'] }, bucket: 'sellable' }, include: { product: { select: { name: true } } }, orderBy: [{ date: 'desc' }, { createdAt: 'desc' }] }),
    db.saleItem.findMany({ select: { saleId: true, includeInLandingBags: true, productId: true, unit: true, enteredQty: true, qtyKg: true, rate: true, product: { select: { name: true, code: true } } } }),
    db.purchaseItem.findMany({ select: { purchaseId: true, productId: true, unit: true, enteredQty: true, qtyKg: true, rate: true, otherCost: true, product: { select: { name: true, code: true, mediumBagKg: true } } } }),
    db.serviceItem.findMany({ where: { deletedAt: null }, orderBy: { name: 'asc' } }),
    db.invoiceService.findMany({ select: { saleId: true, purchaseId: true, ...serviceLineSelect } }),
  ]);
  const servicesByInvoice = new Map<string, ReturnType<typeof serviceLineJson>[]>();
  for (const line of serviceLines) {
    const invoiceId = line.saleId ?? line.purchaseId ?? '';
    servicesByInvoice.set(invoiceId, [...(servicesByInvoice.get(invoiceId) ?? []), serviceLineJson(line)]);
  }
  const saleLinesById = new Map<string, { includeInLandingBags: boolean; productId: string; productName: string; productCode?: string; unit: string; enteredQty: number; qtyKg: number; rate: number }[]>();
  for (const line of saleLines) {
    const list = saleLinesById.get(line.saleId) ?? [];
    list.push({ includeInLandingBags: line.includeInLandingBags, productId: line.productId, productName: line.product.name, productCode: line.product.code ?? undefined, unit: line.unit, enteredQty: line.enteredQty, qtyKg: line.qtyKg, rate: line.rate });
    saleLinesById.set(line.saleId, list);
  }
  const purchaseLinesById = new Map<string, { otherCostTotal: number; productId: string; productName: string; productCode?: string; unit: string; enteredQty: number; qtyKg: number; rate: number }[]>();
  for (const line of purchaseLines) {
    const list = purchaseLinesById.get(line.purchaseId) ?? [];
    list.push({ otherCostTotal: round2(line.otherCost * line.qtyKg / (line.product.mediumBagKg || 50)), productId: line.productId, productName: line.product.name, productCode: line.product.code ?? undefined, unit: line.unit, enteredQty: line.enteredQty, qtyKg: line.qtyKg, rate: line.rate });
    purchaseLinesById.set(line.purchaseId, list);
  }
  const retNo = new Map(rets.map(r => [r.id, r.returnNo ?? '']));
  const expMethod = new Map(ledger.filter(m => m.sourceType === 'expense').map(m => [m.sourceId, m]));
  // Payment method for money-in rows: standalone collections and sale-time
  // payments both live in MoneyMovement.
  const inMethod = new Map<string, string>();
  const outMethod = new Map<string, string>();
  const purchaseMethod = new Map<string, string>();
  const purchaseDirectMovements = new Map<string, { cashPaid: number; bankPaid: number }>();
  const returnRefundMovements = new Map<string, { cashPaid: number; bankPaid: number }>();
  const paymentTransactionNo = new Map<string, string>();
  for (const m of ledger) {
    if (m.sourceType === 'customerPayment') inMethod.set(`p:${m.sourceId}`, m.method);
    if (m.sourceType === 'sale') inMethod.set(`s:${m.sourceId}`, m.method);
    if (m.sourceType === 'vendorPayment') outMethod.set(m.sourceId, m.method);
    if (m.sourceType === 'saleReturn' || m.sourceType === 'purchaseReturn') {
      const entry = returnRefundMovements.get(m.sourceId) ?? { cashPaid: 0, bankPaid: 0 };
      if (m.method === 'cash') entry.cashPaid = round2(entry.cashPaid + m.amount);
      else entry.bankPaid = round2(entry.bankPaid + m.amount);
      returnRefundMovements.set(m.sourceId, entry);
    }
    if (m.sourceType === 'purchase') {
      const [purchaseId, paymentOrIdx] = m.sourceId.split(':');
      if (paymentOrIdx) purchaseMethod.set(`vp:${paymentOrIdx}`, m.method);
      else purchaseMethod.set(`p:${purchaseId}`, m.method);
      const entry = purchaseDirectMovements.get(purchaseId) ?? { cashPaid: 0, bankPaid: 0 };
      if (m.method === 'cash') entry.cashPaid = round2(entry.cashPaid + m.amount);
      else entry.bankPaid = round2(entry.bankPaid + m.amount);
      purchaseDirectMovements.set(purchaseId, entry);
    }
    if (m.sourceType === 'customerPayment' || m.sourceType === 'vendorPayment') paymentTransactionNo.set(m.sourceId, m.transactionNo);
    // Purchase payments saved or edited after the purchase: "<purchase>:<payment id>".
    if (m.sourceType === 'purchase' && m.sourceId.includes(':')) paymentTransactionNo.set(m.sourceId.slice(m.sourceId.indexOf(':') + 1), m.transactionNo);
  }
  // Concrete account of each money-in / money-out row, so payment history in
  // the Customer / Vendor detail can show which Bank & Cash account was used.
  const accById = new Map(accountList.map(a => [a.id, a.name]));
  const inAccount = new Map<string, { accountId: string; accountName: string }>();
  const outAccount = new Map<string, { accountId: string; accountName: string }>();
  for (const m of ledger) {
    if (!m.moneyAccountId) continue;
    const info = { accountId: m.moneyAccountId, accountName: accById.get(m.moneyAccountId) ?? '' };
    if (m.sourceType === 'customerPayment') inAccount.set(m.sourceId, info);
    if (m.sourceType === 'vendorPayment') outAccount.set(m.sourceId, info);
    if (m.sourceType === 'purchase' && m.sourceId.includes(':')) outAccount.set(m.sourceId.slice(m.sourceId.indexOf(':') + 1), info);
  }
  // Invoice-level COGS from the stored per-line cost snapshots.
  const saleItems = await db.saleItem.findMany({ select: { saleId: true, cogs: true } });
  const cogsBySale = new Map<string, number>();
  for (const it of saleItems) cogsBySale.set(it.saleId, Math.round(((cogsBySale.get(it.saleId) ?? 0) + it.cogs) * 100) / 100);
  // Canonical per-invoice settlement from the SAME rows already loaded above —
  // no extra queries. paid/due/status below are derived, never stored columns.
  const saleSet = buildSettlement(
    sales.map(s => ({ id: s.id, partyId: s.customerId ?? '', date: s.date, total: s.total, createdAt: s.createdAt })),
    rets.filter(r => r.saleId).map(r => ({ invoiceId: r.saleId, amount: r.totalAmount, settlement: r.settlement as 'credit' | 'refund', refundAmount: r.refundAmount })),
    customerPayments.map(p => ({ partyId: p.customerId ?? '', invoiceId: p.saleId, returnId: p.returnId, date: p.date, amount: p.amount, createdAt: p.createdAt, allocationLocked: p.allocationLocked, allocations: p.allocations.map(a => ({ invoiceId: a.saleId, amount: a.amount })) })),
  );
  const saleAllocs = buildPaymentAllocations(
    sales.map(s => ({ id: s.id, partyId: s.customerId ?? '', date: s.date, total: s.total, createdAt: s.createdAt })),
    rets.filter(r => r.saleId).map(r => ({ invoiceId: r.saleId, amount: r.totalAmount, settlement: r.settlement as 'credit' | 'refund', refundAmount: r.refundAmount })),
    customerPayments.map(p => ({ id: p.id, partyId: p.customerId ?? '', invoiceId: p.saleId, returnId: p.returnId, date: p.date, amount: p.amount, createdAt: p.createdAt, allocationLocked: p.allocationLocked, allocations: p.allocations.map(a => ({ invoiceId: a.saleId, amount: a.amount })) })),
  );
  // Paid with an invoice beyond its total, per sale and purchase id.
  const invoiceExtraPaid = new Map<string, number>();
  for (const p of [...customerPayments, ...vendorPayments]) {
    const invoiceId = p.note?.match(/\[\[(?:SALE|PURCHASE)_EXTRA:([^\]]+)\]\]/)?.[1];
    if (invoiceId) invoiceExtraPaid.set(invoiceId, round2((invoiceExtraPaid.get(invoiceId) ?? 0) + p.amount));
  }
  const salePaymentBreakdown = new Map<string, { cashPaid: number; bankPaid: number }>();
  // Discounts and customer-paid transport settle the invoice without cash or bank money.
  const isTransportPayment = (note?: string | null) => Boolean(note?.startsWith('[[TRANSPORT_PAYMENT]]'));
  const customerDiscountIds = new Set(customerPayments.filter(p => p.isDiscount || isTransportPayment(p.note)).map(p => p.id));
  const saleTransportPaid = new Map<string, number>();
  const salePaymentNotes = new Map<string, string[]>();
  for (const p of customerPayments) {
    if (!p.saleId || p.returnId) continue;
    if (isTransportPayment(p.note)) saleTransportPaid.set(p.saleId, round2((saleTransportPaid.get(p.saleId) ?? 0) + p.amount));
    else {
      const note = cleanPaymentNote(p.note)?.trim();
      if (note) salePaymentNotes.set(p.saleId, [...new Set([...(salePaymentNotes.get(p.saleId) ?? []), note])]);
    }
  }
  for (const [saleId, allocs] of saleAllocs.entries()) {
    let cashPaid = 0;
    let bankPaid = 0;
    for (const alloc of allocs) {
      if (customerDiscountIds.has(alloc.paymentId)) continue; // settled by discount, not cash or bank
      const method = inMethod.get(`p:${alloc.paymentId}`) ?? inMethod.get(`s:${saleId}`) ?? 'cash';
      if (method === 'cash') cashPaid = round2(cashPaid + alloc.amount);
      else bankPaid = round2(bankPaid + alloc.amount);
    }
    salePaymentBreakdown.set(saleId, { cashPaid, bankPaid });
  }
  const purSet = buildSettlement(
    purchases.map(p => ({ id: p.id, partyId: p.vendorId, date: p.date, total: p.total, createdAt: p.createdAt })),
    rets.filter(r => r.purchaseId).map(r => ({ invoiceId: r.purchaseId, amount: r.totalAmount, settlement: r.settlement as 'credit' | 'refund', refundAmount: r.refundAmount })),
    vendorPayments.map(p => ({ partyId: p.vendorId, invoiceId: p.purchaseId, returnId: p.returnId, date: p.date, amount: p.amount, createdAt: p.createdAt, allocationLocked: p.allocationLocked, allocations: p.allocations.map(a => ({ invoiceId: a.purchaseId, amount: a.amount })) })),
  );
  const purAllocs = buildPaymentAllocations(
    purchases.map(p => ({ id: p.id, partyId: p.vendorId, date: p.date, total: p.total, createdAt: p.createdAt })),
    rets.filter(r => r.purchaseId).map(r => ({ invoiceId: r.purchaseId, amount: r.totalAmount, settlement: r.settlement as 'credit' | 'refund', refundAmount: r.refundAmount })),
    vendorPayments.map(p => ({ id: p.id, partyId: p.vendorId, invoiceId: p.purchaseId, returnId: p.returnId, date: p.date, amount: p.amount, createdAt: p.createdAt, allocationLocked: p.allocationLocked, allocations: p.allocations.map(a => ({ invoiceId: a.purchaseId, amount: a.amount })) })),
  );
  const purchasePaymentBreakdown = new Map<string, { cashPaid: number; bankPaid: number }>();
  for (const p of purchases) {
    const direct = purchaseDirectMovements.get(p.id);
    let cashPaid = direct?.cashPaid ?? 0;
    let bankPaid = direct?.bankPaid ?? 0;
    for (const alloc of purAllocs.get(p.id) ?? []) {
      const method = outMethod.get(alloc.paymentId);
      if (!method) continue;
      if (method === 'cash') cashPaid = round2(cashPaid + alloc.amount);
      else bankPaid = round2(bankPaid + alloc.amount);
    }
    purchasePaymentBreakdown.set(p.id, { cashPaid, bankPaid });
  }
  res.json({
    products: products.map(productJson),
    services: serviceItems.map(serviceJson),
    customers: customers.map(c => ({ id: c.id, code: c.code ?? undefined, name: c.name, mobile: c.mobile, address: c.address ?? undefined, opening: c.openingDue, next: c.nextDate ?? undefined })),
    vendors: vendors.map(v => ({ id: v.id, code: v.code ?? undefined, name: v.name, mobile: v.mobile, address: v.address ?? undefined, opening: v.openingPayable, next: v.nextDate ?? undefined })),
    sales: sales.map(s => {
      const extraPaid = invoiceExtraPaid.get(s.id) ?? 0;
      const st = saleSet.get(s.id);
      const breakdown = salePaymentBreakdown.get(s.id);
      return { id: s.id, customerId: s.customerId ?? undefined, date: s.date, total: s.total, paid: st?.paid ?? s.paid, cashPaid: breakdown?.cashPaid ?? 0, bankPaid: breakdown?.bankPaid ?? 0, due: st?.due ?? s.due, status: st?.status ?? 'due', profit: s.profit, cogs: cogsBySale.get(s.id) ?? 0, invoiceNo: s.invoiceNo ?? undefined, createdAt: s.createdAt, items: saleLinesById.get(s.id) ?? [], services: servicesByInvoice.get(s.id) ?? [], discount: s.discount, transportPaid: saleTransportPaid.get(s.id) ?? 0, extraPaid, paymentNote: s.paymentNote ?? (salePaymentNotes.get(s.id)?.join(' · ') || null) };
    }),
    purchases: purchases.map(p => {
      const st = purSet.get(p.id);
      const breakdown = purchasePaymentBreakdown.get(p.id);
      return { id: p.id, vendorId: p.vendorId, date: p.date, createdAt: p.createdAt, extraPaid: invoiceExtraPaid.get(p.id) ?? 0, discount: p.discount, otherExpense: p.otherExpense, paymentNote: p.paymentNote, total: p.total, paid: st?.paid ?? p.paid, cashPaid: breakdown?.cashPaid ?? 0, bankPaid: breakdown?.bankPaid ?? 0, due: st?.due ?? p.due, status: st?.status ?? 'due', invoiceNo: p.invoiceNo ?? undefined, items: purchaseLinesById.get(p.id) ?? [], services: servicesByInvoice.get(p.id) ?? [] };
    }),
    customerPayments: customerPayments.map(p => ({ id: p.id, paymentNo: p.paymentNo, transactionNo: paymentTransactionNo.get(p.id), customerId: p.customerId ?? 'cash', amount: p.amount, date: p.date, note: cleanPaymentNote(p.note), returnId: p.returnId ?? undefined, returnNo: p.returnId ? retNo.get(p.returnId) : undefined, createdAt: p.createdAt, saleId: p.saleId ?? undefined, method: p.returnId ? undefined : (inMethod.get(`p:${p.id}`) ?? (p.saleId ? inMethod.get(`s:${p.saleId}`) : undefined)), accountId: p.returnId ? undefined : inAccount.get(p.id)?.accountId, accountName: p.returnId ? undefined : inAccount.get(p.id)?.accountName, isDiscount: p.isDiscount || undefined })),
    vendorPayments: vendorPayments.map(p => ({ id: p.id, paymentNo: p.paymentNo, transactionNo: paymentTransactionNo.get(p.id), vendorId: p.vendorId, amount: p.amount, date: p.date, note: cleanPaymentNote(p.note), returnId: p.returnId ?? undefined, returnNo: p.returnId ? retNo.get(p.returnId) : undefined, createdAt: p.createdAt, purchaseId: p.purchaseId ?? undefined, method: p.returnId ? undefined : (outMethod.get(p.id) ?? purchaseMethod.get(`vp:${p.id}`) ?? (p.purchaseId ? purchaseMethod.get(`p:${p.purchaseId}`) : undefined)), accountId: p.returnId ? undefined : outAccount.get(p.id)?.accountId, accountName: p.returnId ? undefined : outAccount.get(p.id)?.accountName, isDiscount: p.isDiscount || undefined })),
    movements: movements.map(mv => {
      const sale = mv.refId ? sales.find(row => row.id === mv.refId) : undefined;
      const purchase = mv.refId ? purchases.find(row => row.id === mv.refId) : undefined;
      const transactionNo = sale?.invoiceNo ?? purchase?.invoiceNo ?? undefined;
      const isEditReversal = mv.type === 'SALE_EDIT_REVERSAL' || mv.type === 'PURCHASE_EDIT_REVERSAL';
      const transactionNote = transactionNo ? `${isEditReversal ? 'Correction reversal for' : 'Posted against'} ${transactionNo}` : undefined;
      return { id: mv.id, productId: mv.productId, productName: mv.product.name, type: mv.type, qty: mv.qtyKg, bags: mv.product.mediumBagKg > 0 ? round2(mv.qtyKg / mv.product.mediumBagKg) : 0, unitCost: mv.unitCost, bagUnitPrice: round2(mv.unitCost * (mv.product.mediumBagKg || 0)), amount: mv.value, date: mv.date, transactionNo, note: [mv.note, transactionNote].filter(Boolean).join(' · ') || undefined };
    }),
    expenses: [
      ...expenses.map(e => ({ id: e.id, voucherNo: e.voucherNo ?? undefined, category: e.category, customName: e.customName ?? undefined, amount: e.amount, date: e.date, createdAt: e.createdAt, note: e.note ?? undefined, capitalized: e.capitalized, method: expMethod.get(e.id)?.method, accountId: expMethod.get(e.id)?.moneyAccountId ?? undefined })),
      ...stockAdjustments.map(mv => ({ id: `stockadj:${mv.id}`, voucherNo: `ADJ-${mv.id.slice(-8).toUpperCase()}`, category: 'other', customName: 'Inventory adjustment', amount: -mv.value, date: mv.date, createdAt: mv.createdAt, note: `${mv.product.name}${mv.refId ? ` · ${mv.refId}` : mv.type === 'REVALUE' ? ' · Stock cost revaluation' : ''}`, capitalized: false, sourceMovementId: mv.id, stockAdjustment: true, accountName: 'Inventory adjustments' })),
    ],
    returns: rets.map(r => {
      const refSale = r.saleId ? sales.find(s => s.id === r.saleId) : undefined;
      const refPurchase = r.purchaseId ? purchases.find(p => p.id === r.purchaseId) : undefined;
      const refund = returnRefundMovements.get(r.id);
      return {
        id: r.id,
        kind: r.kind,
        date: r.date,
        amount: r.totalAmount,
        profit: r.profitImpact,
        returnNo: r.returnNo ?? undefined,
        saleId: r.saleId ?? undefined,
        purchaseId: r.purchaseId ?? undefined,
        invoiceNo: refSale?.invoiceNo ?? refPurchase?.invoiceNo ?? undefined,
        customerId: r.customerId ?? refSale?.customerId ?? undefined,
        vendorId: r.vendorId ?? refPurchase?.vendorId ?? undefined,
        settlement: r.settlement,
        refundAmount: r.refundAmount,
        cashPaid: refund?.cashPaid ?? 0,
        bankPaid: refund?.bankPaid ?? 0,
        note: r.note ?? undefined,
        items: r.items.map(it => ({
          productId: it.productId,
          productCode: it.product.code ?? undefined,
          productName: it.product.name,
          unit: it.unit,
          enteredQty: it.enteredQty,
          qtyKg: it.qtyKg,
          rate: it.rate,
          amount: it.amount,
          note: it.note ?? undefined,
        })),
      };
    }),
    money: balances,
    moneyAccounts: accountList,
    // Canonical financial figures: Home/Accounts must not compute profit again.
    finance: { today: todayFinance, lifetime: lifetime },
    transfers: transfers.map(t => ({
      id: t.id, transferNo: t.transferNo,
      fromId: t.fromAccountId ?? t.fromMethod, toId: t.toAccountId ?? t.toMethod,
      from: accountList.find(a => a.id === (t.fromAccountId ?? t.fromMethod))?.name ?? t.fromMethod,
      to: accountList.find(a => a.id === (t.toAccountId ?? t.toMethod))?.name ?? t.toMethod,
      amount: t.amount, date: t.date, note: t.note ?? undefined, createdAt: t.createdAt,
    })),
  });
});
