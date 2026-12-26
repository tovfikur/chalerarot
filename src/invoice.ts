import type { InvoicePayment, ServiceLine, TxnPayment } from './api';
import { toBnDigits } from './ui';

export type UnitNames = { kg: string; small: string; medium: string; large: string; ton: string };

export type InvLabels = {
  shop: string; docTitle: string; invoiceNo: string; date: string; time: string;
  partyLabel: string; mobile: string; product: string; qty: string; rate: string;
  bags?: string; kg?: string;
  total: string; paid: string; due: string; payDate: string; thanks: string;
  previousDue: string; amount: string; currentDue: string;
  paymentBreakdown: string; transactionId: string; description: string; account: string;
  totalDue: string; fullyPaid: string; transportPayment: string; advancePayment: string; invoicePayment: string;
  purchaseInvoice: string; salesInvoice: string;
};

export type InvLine = { name: string; detail: string; bags?: string; kg?: string; rate?: string; total: string };

export type InvData = {
  no: string; date: string; time: string;
  partyName: string; partyMobile: string;
  lines: InvLine[]; total: string; paid: string; due: string; next?: string;
  quantityTotals?: { bags: string; kg: string };
  labels: InvLabels;
  extra?: { label: string; value: string; tone?: 'loss' }[];
  payments?: { transactionId: string; date?: string; description?: string; accountName?: string; amount: string }[];
  paidRows?: { label: string; amount: string }[];
  /** Purchase other expense, shown right after the total row with the sum of both. */
  otherExpense?: { label: string; amount: string; total: string };
  fullyPaid?: boolean;
  hidePay?: boolean;
  /** Sale and purchase invoices: gross total, non-zero settlement rows, invoice due, previous due, current due. */
  itemizedSummary?: boolean;
  /** An empty amount leaves its row out. */
  balanceSummary?: { previousDue: string; amount?: string; currentDue: string };
  /** More was paid than was owed: shown in place of the balance summary. `previousDue` is the old due it cleared first. */
  advanceSummary?: { label: string; amount: string; previousDue?: string };
};

// Product, bags, kg, rate per bag, total. Percentages are shared with the printed table.
export const invoiceColumnWidths = [28, 10, 13, 27, 22] as const;

export function invoiceProductColumns(
  item: { unit: string; enteredQty: number; qtyKg: number; rate: number },
  mediumBagKg: number, number: (value: number) => string, money: (value: number) => string,
) {
  const byWeight = item.unit === 'kg' || item.unit === 'ton';
  const bags = byWeight ? item.qtyKg / mediumBagKg : item.enteredQty;
  const kgPerBag = byWeight ? mediumBagKg : bags ? item.qtyKg / bags : 0;
  return { bagCount: bags, qtyKg: item.qtyKg, bags: number(bags), kg: number(item.qtyKg), rate: kgPerBag ? money(item.rate * kgPerBag) : '—' };
}

// Service line in the same columns as a product. It has no bags or KG, so the quantity totals ignore it.
export function invoiceServiceLine(
  service: Pick<ServiceLine, 'name' | 'qty' | 'rate' | 'amount'>,
  number: (value: number) => string, money: (value: number) => string, total: (value: number) => string,
) {
  return {
    name: service.qty === 1 ? service.name : `${service.name} × ${number(service.qty)}`,
    detail: `${number(service.qty)} × ${money(service.rate)}`,
    bagCount: 0, qtyKg: 0, bags: '', kg: '', rate: money(service.rate), total: total(service.amount),
  };
}

export function invoiceQuantityTotals(lines: { bagCount: number; qtyKg: number }[], format: (value: number) => string) {
  return {
    bags: format(lines.reduce((sum, line) => sum + line.bagCount, 0)),
    kg: format(lines.reduce((sum, line) => sum + line.qtyKg, 0)),
  };
}

// Actual transaction UOM plus converted KG (never KG-only).
export function unitDetail(u: string, entered: number, qtyKg: number, un: UnitNames, nf: (n: number) => string): string {
  if (u === 'kg') return `${nf(entered)} ${un.kg}`;
  const uname = u === 'ton' ? un.ton : u === 'small' ? un.small : u === 'medium' ? un.medium : un.large;
  const per = entered ? Math.round((qtyKg / entered) * 100) / 100 : 0;
  return `${nf(entered)} ${uname} × ${nf(per)} ${un.kg} = ${nf(qtyKg)} ${un.kg}`;
}

export function fmtTime(iso: string, bn: boolean): string {
  const d = new Date(iso);
  if (isNaN(d.getTime())) return '';
  const h = d.getHours(), ap = h < 12 ? 'AM' : 'PM', h12 = h % 12 || 12;
  const mm = String(d.getMinutes()).padStart(2, '0');
  const s = `${String(h12).padStart(2, '0')}:${mm} ${ap}`;
  return bn ? toBnDigits(s) : s;
}

const esc = (s: string) => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function invoicePaymentDescription(payment: { description?: string; descriptionCode?: 'transport' | 'advance' | 'invoice' | 'discount'; contraPurchaseInvoiceNo?: string; contraSaleInvoiceNo?: string; contraCustomerName?: string }, lang: 'bn' | 'en'): string {
  const isBn = lang === 'bn';
  const defaultTransport = 'Transport payment (paid directly by customer)';
  let raw = payment.description?.trim();
  if (isBn && raw) {
    const knownSystemDescriptions: [string, string][] = [
      ['Direct customer transport settlement against', 'গ্রাহকের পরিবহন ব্যয়ের সরাসরি সমন্বয়'],
      ['Transport payment (paid directly by customer)', 'গ্রাহকের সরাসরি পরিশোধিত পরিবহন ব্যয়'],
      ['Transport payment', 'পরিবহন পেমেন্ট'],
      ['Advance payment applied', 'অগ্রিম পেমেন্ট সমন্বয়'],
      ['Invoice payment', 'ইনভয়েস পেমেন্ট'],
    ];
    const known = knownSystemDescriptions.find(([english]) => raw!.startsWith(english));
    if (known) raw = `${known[1]}${raw.slice(known[0].length)}`;
  }
  for (const reference of [payment.contraPurchaseInvoiceNo, payment.contraSaleInvoiceNo]) {
    if (reference && raw?.endsWith(reference)) raw = raw.slice(0, -reference.length).replace(/\s*[·-]\s*$/, '').trim();
  }
  if (payment.descriptionCode === 'discount') return [isBn ? 'ডিসকাউন্ট' : 'Discount', raw].filter(Boolean).join(' · ');
  const parts = raw && raw !== defaultTransport ? [raw] : [
    payment.descriptionCode === 'transport' ? (isBn ? 'পরিবহন পেমেন্ট' : 'Transport payment')
      : payment.descriptionCode === 'advance' ? (isBn ? 'অগ্রিম পেমেন্ট সমন্বয়' : 'Advance payment applied')
        : (isBn ? 'ইনভয়েস পেমেন্ট' : 'Invoice payment'),
  ];
  if (payment.descriptionCode === 'transport' && payment.contraCustomerName) {
    parts.push(`${isBn ? 'গ্রাহক' : 'Customer'}: ${payment.contraCustomerName}`);
  }
  if (payment.contraPurchaseInvoiceNo) parts.push(`${isBn ? 'ক্রয় ইনভয়েস' : 'Purchase invoice'} ${payment.contraPurchaseInvoiceNo}`);
  if (payment.contraSaleInvoiceNo) parts.push(`${isBn ? 'বিক্রয় ইনভয়েস' : 'Sales invoice'} ${payment.contraSaleInvoiceNo}`);
  return parts.join(' · ');
}

export const invoicePaymentAmount = (payments: { amount: number }[] | undefined, fallbackPaid: number, total: number) => {
  const paid = payments?.length ? payments.reduce((sum, payment) => sum + payment.amount, 0) : fallbackPaid;
  const normalizedPaid = Math.round(paid * 100) / 100;
  return { paid: normalizedPaid, due: Math.max(0, Math.round((total - normalizedPaid) * 100) / 100), fullyPaid: total - normalizedPaid <= 0.005 };
};

export function invoicePaidRows(entries: { method: string; amount: number }[], lang: 'bn' | 'en', money: (value: number) => string, keep: string[] = []) {
  const totals = new Map<string, number>();
  for (const { method, amount } of entries) {
    totals.set(method, (totals.get(method) ?? 0) + amount);
  }
  const labels = lang === 'bn'
    ? { cash: 'ক্যাশ পরিশোধ', bank: 'ব্যাংক পরিশোধ', discount: 'ছাড়', transport: 'পরিবহন পেমেন্ট', advance: 'অগ্রিম সমন্বয়', other: 'অন্যান্য পরিশোধ' }
    : { cash: 'Cash paid', bank: 'Bank paid', discount: 'Discount', transport: 'Transport payment', advance: 'Advance applied', other: 'Other payments' };
  return Object.entries(labels).flatMap(([method, label]) => {
    const amount = totals.get(method) ?? 0;
    return amount || keep.includes(method) ? [{ label, amount: money(amount) }] : [];
  });
}

// Everything below the product lines of a sale or purchase invoice. `total` is net of discount;
// the printed total is gross, so the discount appears as its own row after the bank payment.
export function tradeInvoiceSummary(
  sale: { total: number; discount: number; otherExpense?: number; otherExpenseInTotal?: boolean; due: number; previousDue?: number; currentDue?: number; extraPaid?: number },
  paid: { method: string; amount: number }[], lang: 'bn' | 'en', money: (value: number) => string,
  // Purchase invoices always list the discount, ৳0 included, but leave out dues that are zero.
  purchase = false,
) {
  const otherExpense = sale.otherExpense ?? 0;
  const gross = Math.round((sale.total + sale.discount - (sale.otherExpenseInTotal ? otherExpense : 0)) * 100) / 100;
  const { previousDue, currentDue } = sale;
  const positive = (value: number) => (purchase && value < 0.005 ? '' : money(value));
  return {
    itemizedSummary: true,
    total: money(gross),
    otherExpense: otherExpense > 0 ? {
      label: lang === 'bn' ? 'অন্যান্য খরচ' : 'Other expense',
      amount: money(otherExpense), total: money(Math.round((gross + otherExpense) * 100) / 100),
    } : undefined,
    paidRows: invoicePaidRows([...paid, { method: 'discount', amount: sale.discount }], lang, money, purchase ? ['discount'] : []),
    due: positive(sale.due),
    fullyPaid: false,
    balanceSummary: previousDue === undefined || currentDue === undefined ? undefined
      : { previousDue: purchase && Math.abs(previousDue) < 0.005 ? '' : money(previousDue), currentDue: positive(currentDue) },
    advanceSummary: (purchase || sale.extraPaid) && currentDue !== undefined && currentDue <= -0.005
      ? { label: lang === 'bn' ? 'অগ্রিম' : 'Advance', amount: money(-currentDue), previousDue: previousDue && previousDue > 0.005 ? money(previousDue) : undefined } : undefined,
  };
}

/** Total received with a sale beyond its own amount. */
export const savedExtraPaid = (doc: { extraPayments?: { amount: number }[] }) => (doc.extraPayments ?? []).reduce((sum, payment) => sum + payment.amount, 0);

type SavedPaidDoc = { paid: number; payments?: InvoicePayment[]; extraPayments?: InvoicePayment[]; payment?: TxnPayment };

export function savedInvoicePaidEntries(doc: SavedPaidDoc, accounts: { id: string; type: string }[]) {
  if (!doc.payments?.length) return [{ method: doc.payment?.method === 'cash' || doc.payment?.method === 'bank' ? doc.payment.method : 'other', amount: doc.paid }];
  return [...doc.payments, ...(doc.extraPayments ?? [])].map(payment => {
    const type = accounts.find(account => account.id === payment.accountId)?.type ?? doc.payment?.method;
    const method = payment.discount || payment.descriptionCode === 'discount' ? 'discount'
      : payment.transportContra || payment.transportPayment || payment.descriptionCode === 'transport' ? 'transport'
      : payment.advance || payment.descriptionCode === 'advance' ? 'advance'
      : type === 'cash' || type === 'bank' ? type : 'other';
    return { method, amount: payment.amount };
  });
}

export function buildInvoiceText(d: InvData): string {
  const L = d.labels;
  const out: string[] = [
    L.shop, '----------------------------------', '',
    L.docTitle, '',
    `${L.invoiceNo}: ${d.no}`, `${L.date}: ${d.date}`, `${L.time}: ${d.time}`, '',
    `${L.partyLabel}:`, d.partyName, d.partyMobile ? `${L.mobile}: ${d.partyMobile}` : '',
    '', '----------------------------------', '',
  ];
  for (const l of d.lines) out.push(l.name, l.detail, l.total, '');
  if (d.payments?.length) out.push('----------------------------------', '', `${L.total}: ${d.total}`, '', L.paymentBreakdown);
  if (d.payments?.length) {
    for (const payment of d.payments) {
      out.push(`${L.transactionId}: ${payment.transactionId}`);
      if (payment.date) out.push(`${L.date}: ${payment.date}`);
      if (payment.description) out.push(`${L.description}: ${payment.description}`);
      if (payment.accountName) out.push(`${L.account}: ${payment.accountName}`);
      out.push(`${L.paid}: ${payment.amount}`, '');
    }
  }
  out.push(
    '----------------------------------', '',
    ...(d.payments?.length ? [] : [`${L.total}: ${d.total}`]),
    ...(d.otherExpense ? [`${d.otherExpense.label}: ${d.otherExpense.amount}`, `${L.total}: ${d.otherExpense.total}`] : []),
    ...(d.itemizedSummary ? [...(d.paidRows ?? []).map(row => `${row.label}: ${row.amount}`), ...(d.due ? [`${L.totalDue}: ${d.due}`] : [])] : []),
    ...(d.advanceSummary ? [...(d.advanceSummary.previousDue ? [`${L.previousDue}: ${d.advanceSummary.previousDue}`] : []), `${d.advanceSummary.label}: ${d.advanceSummary.amount}`]
      : d.balanceSummary ? ([[L.previousDue, d.balanceSummary.previousDue], [L.amount, d.balanceSummary.amount], [L.currentDue, d.balanceSummary.currentDue]]).flatMap(([label, value]) => value ? [`${label}: ${value}`] : []) : []),
    ...(d.hidePay || d.itemizedSummary ? [] : [`${L.paid}: ${d.paid}`, d.fullyPaid ? L.fullyPaid : `${L.totalDue}: ${d.due}`]),
    ...(d.extra ?? []).map(e => `${e.label}: ${e.value}`),
    d.next ? `${L.payDate}: ${d.next}` : '',
    '', '----------------------------------', '', L.thanks,
  );
  return out.filter(x => x !== undefined).join('\n');
}

export function buildInvoiceHTML(d: InvData): string {
  const L = d.labels;
  const hasTabularCols = d.lines.some(l => l.bags !== undefined || l.kg !== undefined || l.rate !== undefined);
  const rows = hasTabularCols
    ? d.lines.map(l => `<tr><td class="product">${esc(l.name)}</td><td class="num">${esc(l.bags ?? '')}</td><td class="num">${esc(l.kg ?? '')}</td><td class="num">${esc(l.rate ?? '')}</td><td class="amount">${esc(l.total)}</td></tr>`).join('')
    : d.lines.map(l => `<tr><td class="product">${esc(l.name)}</td><td class="details">${esc(l.detail)}</td><td class="amount">${esc(l.total)}</td></tr>`).join('');
  const totalsFooter = hasTabularCols && d.quantityTotals
    ? `<tfoot><tr><th scope="row">${esc(L.total)}</th><th class="num">${esc(d.quantityTotals.bags)}</th><th class="num">${esc(d.quantityTotals.kg)}</th><th></th><th class="amount">${esc(d.total)}</th></tr>${d.otherExpense ? `<tr><th scope="row" colspan="4">${esc(d.otherExpense.label)}</th><th class="amount">${esc(d.otherExpense.amount)}</th></tr><tr><th scope="row" colspan="4">${esc(L.total)}</th><th class="amount">${esc(d.otherExpense.total)}</th></tr>` : ''}</tfoot>`
    : '';
  const itemsTable = hasTabularCols
    ? `<table class="items-5"><colgroup>${invoiceColumnWidths.map(width => `<col style="width:${width}%">`).join('')}</colgroup><thead><tr><th>${esc(L.product)}</th><th class="num">${esc(L.bags ?? 'বস্তা')}</th><th class="num">${esc(L.kg ?? 'কেজি')}</th><th class="num">${esc(L.rate)}</th><th class="amount">${esc(L.total)}</th></tr></thead><tbody>${rows}</tbody>${totalsFooter}</table>`
    : `<table class="items"><thead><tr><th>${esc(L.product)}</th><th>${esc(L.description)}</th><th class="amount">${esc(L.total)}</th></tr></thead><tbody>${rows}</tbody></table>`;
  const paidRows = d.paidRows?.length || d.itemizedSummary ? d.paidRows ?? [] : [{ label: L.paid, amount: d.paid }];
  return `<!DOCTYPE html><html><head><meta charset="utf-8" />
<meta name="viewport" content="width=device-width, initial-scale=1" />
<title>${esc(d.no)}</title>
<style>
  body { font-family: sans-serif; margin: 0; padding: 16px; color: #111; }
  .sheet { max-width: 440px; margin: 0 auto; }
  h1 { font-size: 22px; text-align: center; margin: 0 0 4px; }
  h2 { font-size: 17px; text-align: center; margin: 0 0 12px; }
  hr { border: none; border-top: 1px dashed #888; margin: 10px 0; }
  .row { display: flex; justify-content: space-between; padding: 2px 0; font-size: 15px; }
  .row.loss { color: #DC2626; font-weight: 700; }
  table { width: 100%; border-collapse: collapse; table-layout: fixed; }
  th, td { padding: 7px 5px; border-bottom: 1px solid #D1D5DB; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
  th { background: #F3F4F6; font-size: 12px; font-weight: 700; }
  td { font-size: 12px; }
  .items th:first-child, .items td:first-child { width: 27%; }
  .items th:nth-child(2), .items td:nth-child(2) { width: 48%; }
  .items th:last-child, .items td:last-child { width: 25%; }
  .items-5 th.num { white-space: normal; }
  .num { text-align: right; white-space: nowrap; }
  .amount { text-align: right; white-space: nowrap; font-weight: 700; }
  .summary { margin-top: 8px; border-top: 1px solid #888; }
  .summary .row { border-bottom: 1px solid #D1D5DB; padding: 6px 2px; }
  .big { font-size: 17px; font-weight: 700; }
  .center { text-align: center; margin-top: 12px; font-size: 16px; }
  @media print { body { padding: 0; } }
</style></head><body><div class="sheet">
<h1>${esc(L.shop)}</h1><h2>${esc(L.docTitle)}</h2>
<div class="row"><span>${esc(L.invoiceNo)}</span><span>${esc(d.no)}</span></div>
<div class="row"><span>${esc(L.date)}</span><span>${esc(d.date)}</span></div>
<div class="row"><span>${esc(L.time)}</span><span>${esc(d.time)}</span></div>
<div class="row"><span>${esc(L.partyLabel)}</span><span>${esc(d.partyName)}</span></div>
${d.partyMobile ? `<div class="row"><span>${esc(L.mobile)}</span><span>${esc(d.partyMobile)}</span></div>` : ''}
${itemsTable}
${totalsFooter ? '' : `<div class="summary"><div class="row big"><span>${esc(L.total)}</span><span>${esc(d.total)}</span></div></div>`}
${d.hidePay ? '' : `<div class="summary">${paidRows.map(row => `<div class="row"><span>${esc(row.label)}</span><span>${esc(row.amount)}</span></div>`).join('')}
${d.fullyPaid ? `<div class="row"><span>${esc(L.fullyPaid)}</span><span>✓</span></div>` : d.due ? `<div class="row"><span>${esc(L.totalDue)}</span><span>${esc(d.due)}</span></div>` : ''}</div>`}
${d.advanceSummary ? `<div class="summary">${d.advanceSummary.previousDue ? `<div class="row"><span>${esc(L.previousDue)}</span><span>${esc(d.advanceSummary.previousDue)}</span></div>` : ''}<div class="row big"><span>${esc(d.advanceSummary.label)}</span><span>${esc(d.advanceSummary.amount)}</span></div></div>` : d.balanceSummary && (d.balanceSummary.previousDue || d.balanceSummary.currentDue) ? `<div class="summary">${d.balanceSummary.previousDue ? `<div class="row"><span>${esc(L.previousDue)}</span><span>${esc(d.balanceSummary.previousDue)}</span></div>` : ''}${d.balanceSummary.amount ? `<div class="row"><span>${esc(L.amount)}</span><span>${esc(d.balanceSummary.amount)}</span></div>` : ''}${d.balanceSummary.currentDue ? `<div class="row big"><span>${esc(L.currentDue)}</span><span>${esc(d.balanceSummary.currentDue)}</span></div>` : ''}</div>` : ''}
${(d.extra ?? []).map(e => `<div class="row${e.tone === 'loss' ? ' loss' : ''}"><span>${esc(e.label)}</span><span>${esc(e.value)}</span></div>`).join('')}
${d.next ? `<div class="row"><span>${esc(L.payDate)}</span><span>${esc(d.next)}</span></div>` : ''}
<hr /><div class="center">${esc(L.thanks)}</div>
</div></body></html>`;
}
