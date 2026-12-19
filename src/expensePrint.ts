import type { BusinessSettings, Expense } from './api';
import { printedAtStamp } from './report';
import { toBnDigits } from './bn';
import { openPreviewTab, VOUCHER_CSS } from './payrollPrint';

const esc = (s: unknown) =>
  String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

export type ExpenseVoucherInfo = {
  expense: Expense;
  category: string;
  accountName: string;
  /** cash | bank, or undefined when no money moved (stock adjustment, unpaid landing cost). */
  paidVia?: 'cash' | 'bank';
};

/** One expense as an A4 voucher, in the same layout as the salary voucher. */
export function buildExpenseVoucherHTML(info: ExpenseVoucherInfo, business: BusinessSettings, money: (n: number) => string, lang: 'bn' | 'en'): string {
  const isBn = lang === 'bn';
  const L = (bn: string, en: string) => (isBn ? bn : en);
  const d = (v: unknown) => (isBn ? toBnDigits(String(v ?? '')) : String(v ?? ''));
  const { expense: e } = info;
  const isCredit = e.amount < 0; // stock gains are recorded as negative expense
  const title = e.stockAdjustment ? L('স্টক সমন্বয় ভাউচার', 'Stock Adjustment Voucher') : L('খরচ ভাউচার', 'Expense Voucher');
  const bizMeta = [business.address, business.phone].filter(Boolean).join(' • ');
  const method = info.paidVia === 'cash' ? L('ক্যাশ', 'Cash') : info.paidVia === 'bank' ? L('ব্যাংক', 'Bank') : L('নগদ/ব্যাংক লেনদেন নয়', 'No cash/bank payment');
  const treatment = e.capitalized ? L('মজুদের মূল্যে যোগ (ল্যান্ডিং খরচ)', 'Capitalized into inventory (landing cost)') : e.stockAdjustment ? L('স্টক সমন্বয়', 'Stock adjustment') : L('পরিচালন খরচ', 'Operating expense');
  const amount = `${isCredit ? '+' : ''}${money(Math.abs(e.amount))}`;
  return `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8" />
  <title>${esc(e.voucherNo || e.id)} — ${esc(title)}</title>
  <style>${VOUCHER_CSS}</style>
</head>
<body>
  <div class="sheet">
    <div class="header">
      <div class="shop">${esc(business.name || 'Chaler Arot')}</div>
      ${bizMeta ? `<div class="sub">${esc(bizMeta)}</div>` : ''}
      <div class="doc-title">${esc(title)}</div>
    </div>

    <div class="grid">
      <div class="kv"><span class="k">${L('লেনদেন আইডি', 'Transaction ID')}</span><span class="v">${esc(e.voucherNo || '—')}</span></div>
      <div class="kv"><span class="k">${L('তারিখ', 'Date')}</span><span class="v">${esc(d(e.date))}</span></div>
      <div class="kv"><span class="k">${L('ক্যাটাগরি', 'Category')}</span><span class="v">${esc(info.category)}</span></div>
      <div class="kv"><span class="k">${L('হিসাবের ধরন', 'Treatment')}</span><span class="v">${esc(treatment)}</span></div>
      <div class="kv"><span class="k">${L('পরিশোধের মাধ্যম', 'Paid via')}</span><span class="v">${esc(method)}</span></div>
      <div class="kv"><span class="k">${L('অ্যাকাউন্ট', 'Account')}</span><span class="v">${esc(info.accountName || '—')}</span></div>
    </div>

    <table>
      <thead>
        <tr>
          <th>${L('বিবরণ', 'Description')}</th>
          <th class="r">${L('ক্যাশ পরিমাণ', 'Cash amount')}</th>
          <th class="r">${L('ব্যাংক পরিমাণ', 'Bank amount')}</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>${esc(e.note || info.category)}</td>
          <td class="r">${info.paidVia === 'cash' ? esc(amount) : '—'}</td>
          <td class="r">${info.paidVia === 'bank' ? esc(amount) : '—'}</td>
        </tr>
        <tr class="total-row">
          <td>${L('মোট', 'Total')}</td>
          <td class="r" colspan="2">${esc(amount)}</td>
        </tr>
      </tbody>
    </table>

    <div class="sigs">
      <div class="sig"><div class="sig-line">${L('গ্রহীতার স্বাক্ষর', 'Receiver Signature')}</div></div>
      <div class="sig"><div class="sig-line">${L('অনুমোদিত স্বাক্ষর', 'Authorized Signature')}</div></div>
    </div>

    <div class="footer">${L('প্রিন্টের সময়:', 'Printed at:')} ${esc(printedAtStamp(lang))}</div>
    <div class="no-print"><button class="btn" onclick="window.print()">${L('প্রিন্ট করুন', 'Print')}</button></div>
  </div>
</body>
</html>`;
}

/** Opens the voucher in a new browser tab. Returns false if the popup was blocked. */
export function previewExpenseVoucher(info: ExpenseVoucherInfo, business: BusinessSettings, money: (n: number) => string, lang: 'bn' | 'en'): boolean {
  return openPreviewTab(buildExpenseVoucherHTML(info, business, money, lang));
}
