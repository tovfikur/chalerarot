import type { BusinessSettings, EmployeeLoanRow, PayrollRecordRow } from './api';
import { printedAtStamp } from './report';
import { toBnDigits } from './bn';

const esc = (s: unknown) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

const MONTH_NAMES_EN = [
  'January', 'February', 'March', 'April', 'May', 'June',
  'July', 'August', 'September', 'October', 'November', 'December',
];

const MONTH_NAMES_BN = [
  'জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন',
  'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর',
];

export function formatMonthYear(month: number, year: number, lang: 'bn' | 'en'): string {
  const m = lang === 'bn' ? (MONTH_NAMES_BN[month - 1] ?? String(month)) : (MONTH_NAMES_EN[month - 1] ?? String(month));
  const y = lang === 'bn' ? toBnDigits(String(year)) : String(year);
  return `${m} ${y}`;
}

function openIframePrint(html: string): boolean {
  if (typeof window === 'undefined' || typeof document === 'undefined') return false;
  const frame = document.createElement('iframe');
  frame.style.position = 'fixed';
  frame.style.right = '0';
  frame.style.bottom = '0';
  frame.style.width = '0';
  frame.style.height = '0';
  frame.style.border = '0';
  document.body.appendChild(frame);

  let cleaned = false;
  const cleanup = () => {
    if (cleaned) return;
    cleaned = true;
    window.setTimeout(() => {
      try { frame.parentNode?.removeChild(frame); } catch { /* noop */ }
    }, 1000);
  };

  try {
    const doc = frame.contentDocument;
    if (!doc) { cleanup(); return false; }
    doc.open();
    doc.write(html);
    doc.close();
    const win = frame.contentWindow as (Window & { focus?: () => void }) | null;
    frame.onload = () => {
      try { win?.focus(); win?.print(); } catch { /* noop */ }
      cleanup();
    };
    window.setTimeout(() => { try { win?.print(); } catch { /* noop */ } cleanup(); }, 350);
    return true;
  } catch {
    cleanup();
    return false;
  }
}

export function openPreviewTab(html: string): boolean {
  if (typeof window === 'undefined') return false;
  const w = window.open('', '_blank');
  if (!w) return false;
  try {
    w.document.open();
    w.document.write(html);
    w.document.close();
    return true;
  } catch {
    w.close();
    return false;
  }
}

export const VOUCHER_CSS = `
  @page { size: A4 portrait; margin: 14mm; }
  * { box-sizing: border-box; }
  body {
    font-family: 'Noto Sans Bengali', 'Segoe UI', system-ui, sans-serif;
    color: #0F172A;
    margin: 0;
    padding: 20px;
    background: #FFFFFF;
  }
  .sheet { max-width: 720px; margin: 0 auto; border: 1px solid #CBD5E1; border-radius: 10px; padding: 24px 28px; }
  .header { text-align: center; border-bottom: 2px solid #1E3A8A; padding-bottom: 12px; margin-bottom: 18px; }
  .shop { font-size: 22px; font-weight: 800; color: #0F172A; margin: 0; }
  .sub { font-size: 12px; color: #475569; margin-top: 4px; }
  .doc-title {
    display: inline-block; margin-top: 10px; padding: 4px 14px; border-radius: 999px;
    background: #EFF6FF; color: #1D4ED8; font-size: 13px; font-weight: 700; letter-spacing: 0.3px;
  }
  .grid { display: grid; grid-template-columns: 1fr 1fr; gap: 10px 24px; margin-bottom: 18px; font-size: 13px; }
  .kv { display: flex; justify-content: space-between; border-bottom: 1px dashed #E2E8F0; padding: 5px 0; gap: 12px; }
  .kv .k { color: #64748B; font-weight: 500; }
  .kv .v { color: #0F172A; font-weight: 700; text-align: right; }
  table { width: 100%; border-collapse: collapse; margin: 14px 0; font-size: 13px; }
  th, td { border: 1px solid #CBD5E1; padding: 8px 10px; text-align: left; }
  th { background: #F1F5F9; font-weight: 700; color: #1E293B; }
  td.r, th.r { text-align: right; font-variant-numeric: tabular-nums; }
  tr.total-row td { background: #EFF6FF; font-weight: 800; font-size: 14px; border-top: 2px solid #1E3A8A; }
  .note-box { background: #F8FAFC; border: 1px solid #E2E8F0; border-radius: 8px; padding: 10px 12px; font-size: 13px; margin-top: 12px; }
  .sigs { display: flex; justify-content: space-between; margin-top: 56px; padding-top: 8px; gap: 40px; }
  .sig { flex: 1; text-align: center; }
  .sig-line { border-top: 1px solid #334155; padding-top: 6px; font-size: 12px; font-weight: 600; color: #334155; }
  .footer { margin-top: 20px; text-align: center; font-size: 11px; color: #64748B; border-top: 1px dashed #CBD5E1; padding-top: 8px; }
  .no-print { margin-top: 18px; text-align: center; }
  .btn { background: #2563EB; color: #fff; border: 0; border-radius: 8px; padding: 8px 18px; font-size: 13px; font-weight: 700; cursor: pointer; }
  @media print { .no-print { display: none; } body { padding: 0; } .sheet { border: 0; padding: 0; } }
`;

export function buildEmployeeLoanVoucherHTML(
  loan: EmployeeLoanRow,
  business: BusinessSettings,
  money: (n: number) => string,
  lang: 'bn' | 'en',
): string {
  const isBn = lang === 'bn';
  const d = (v: unknown) => (isBn ? toBnDigits(String(v ?? '')) : String(v ?? ''));
  const title = isBn ? 'কর্মচারী লোন ভাউচার' : 'Employee Loan Voucher';
  const duration = loan.loanDurationMonths ?? Math.ceil(loan.loanAmount / Math.max(1, loan.monthlyInstallment));
  const bizMeta = [business.address, business.phone].filter(Boolean).join(' • ');

  return `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8" />
  <title>${esc(loan.invoiceNumber)} — ${esc(title)}</title>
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
      <div class="kv"><span class="k">${isBn ? 'লোন ভাউচার নং' : 'Loan Voucher No'}</span><span class="v">${esc(loan.invoiceNumber)}</span></div>
      <div class="kv"><span class="k">${isBn ? 'লোন আইডি' : 'Loan ID'}</span><span class="v">${esc(loan.loanNumber)}</span></div>
      <div class="kv"><span class="k">${isBn ? 'কর্মচারী আইডি' : 'Employee ID'}</span><span class="v">${esc(loan.employee.employeeCode)}</span></div>
      <div class="kv"><span class="k">${isBn ? 'লোনের তারিখ' : 'Loan Date'}</span><span class="v">${esc(d(loan.loanDate))}</span></div>
      <div class="kv"><span class="k">${isBn ? 'কর্মচারীর নাম' : 'Employee Name'}</span><span class="v">${esc(loan.employee.name)}</span></div>
      <div class="kv"><span class="k">${isBn ? 'মোবাইল নম্বর' : 'Phone Number'}</span><span class="v">${esc(d(loan.employee.phone))}</span></div>
      <div class="kv"><span class="k">${isBn ? 'বিতরণ অ্যাকাউন্ট' : 'Disbursement Account'}</span><span class="v">${esc(loan.disbursementAccount.name)}</span></div>
      <div class="kv"><span class="k">${isBn ? 'লেনদেন রেফারেন্স' : 'Transaction Ref'}</span><span class="v">${esc(loan.movementTransactionNo || '—')}</span></div>
    </div>

    <table>
      <thead>
        <tr>
          <th>${isBn ? 'বিবরণ' : 'Particulars'}</th>
          <th class="r">${isBn ? 'তথ্য / পরিমাণ' : 'Details / Amount'}</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>${isBn ? 'মোট লোনের পরিমাণ' : 'Total Loan Amount'}</td>
          <td class="r"><strong>${esc(money(loan.loanAmount))}</strong></td>
        </tr>
        <tr>
          <td>${isBn ? 'মাসিক কিস্তি (বেতন থেকে সমন্বয়)' : 'Monthly Installment (Salary Deduction)'}</td>
          <td class="r">${esc(money(loan.monthlyInstallment))}</td>
        </tr>
        <tr>
          <td>${isBn ? 'আনুমানিক মেয়াদ' : 'Estimated Duration'}</td>
          <td class="r">${esc(d(duration))} ${isBn ? 'মাস' : 'month(s)'}</td>
        </tr>
        <tr>
          <td>${isBn ? 'মোট সমন্বয়কৃত' : 'Total Adjusted'}</td>
          <td class="r">${esc(money(loan.totalAdjusted))}</td>
        </tr>
        <tr class="total-row">
          <td>${isBn ? 'অবশিষ্ট লোন ব্যালেন্স' : 'Remaining Loan Balance'}</td>
          <td class="r">${esc(money(loan.remainingBalance))}</td>
        </tr>
      </tbody>
    </table>

    ${loan.description ? `<div class="note-box"><strong>${isBn ? 'বিবরণ / উদ্দেশ্য:' : 'Description / Purpose:'}</strong> ${esc(loan.description)}</div>` : ''}

    <div class="sigs">
      <div class="sig"><div class="sig-line">${isBn ? 'কর্মচারীর স্বাক্ষর' : 'Employee Signature'}</div></div>
      <div class="sig"><div class="sig-line">${isBn ? 'অনুমোদিত স্বাক্ষর' : 'Authorized Signature'}</div></div>
    </div>

    <div class="footer">${isBn ? 'প্রিন্টের সময়:' : 'Printed at:'} ${esc(printedAtStamp(lang))}</div>
    <div class="no-print"><button class="btn" onclick="window.print()">${isBn ? 'প্রিন্ট করুন' : 'Print'}</button></div>
  </div>
</body>
</html>`;
}

export function buildSalaryPaymentVoucherHTML(
  rec: PayrollRecordRow,
  business: BusinessSettings,
  money: (n: number) => string,
  lang: 'bn' | 'en',
): string {
  const isBn = lang === 'bn';
  const d = (v: unknown) => (isBn ? toBnDigits(String(v ?? '')) : String(v ?? ''));
  const title = isBn ? 'বেতন পরিশোধ ভাউচার' : 'Salary Payment Voucher';
  const periodLabel = formatMonthYear(rec.payrollMonth, rec.payrollYear, lang);
  const bizMeta = [business.address, business.phone].filter(Boolean).join(' • ');
  const adjLines = (rec.loanAdjustments ?? []).map(a => `
    <tr>
      <td style="padding-left:22px;color:#475569;">↳ ${isBn ? 'লোন সমন্বয়' : 'Loan Adjustment'} (${esc(a.employeeLoan?.loanNumber || '')})</td>
      <td class="r" style="color:#B91C1C;">-${esc(money(a.installmentAmount))}</td>
    </tr>
  `).join('');

  return `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8" />
  <title>${esc(rec.paymentVoucherNo || rec.payrollNumber)} — ${esc(title)}</title>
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
      <div class="kv"><span class="k">${isBn ? 'ভাউচার নং' : 'Payment Voucher No'}</span><span class="v">${esc(rec.paymentVoucherNo || '—')}</span></div>
      <div class="kv"><span class="k">${isBn ? 'পেরোল মাস' : 'Payroll Period'}</span><span class="v">${esc(periodLabel)}</span></div>
      <div class="kv"><span class="k">${isBn ? 'কর্মচারী আইডি' : 'Employee ID'}</span><span class="v">${esc(rec.employee.employeeCode)}</span></div>
      <div class="kv"><span class="k">${isBn ? 'পরিশোধের তারিখ' : 'Payment Date'}</span><span class="v">${esc(d(rec.paymentDate || '—'))}</span></div>
      <div class="kv"><span class="k">${isBn ? 'কর্মচারীর নাম' : 'Employee Name'}</span><span class="v">${esc(rec.employee.name)}</span></div>
      <div class="kv"><span class="k">${isBn ? 'মোবাইল নম্বর' : 'Phone Number'}</span><span class="v">${esc(d(rec.employee.phone))}</span></div>
      <div class="kv"><span class="k">${isBn ? 'পেমেন্ট অ্যাকাউন্ট' : 'Payment Account'}</span><span class="v">${esc(rec.paymentAccount?.name || '—')}</span></div>
      <div class="kv"><span class="k">${isBn ? 'লেনদেন রেফারেন্স' : 'Transaction Ref'}</span><span class="v">${esc(rec.paymentReference || '—')}</span></div>
    </div>

    <table>
      <thead>
        <tr>
          <th>${isBn ? 'বেতন বিবরণ' : 'Salary Breakdown'}</th>
          <th class="r">${isBn ? 'পরিমাণ' : 'Amount'}</th>
        </tr>
      </thead>
      <tbody>
        <tr>
          <td>${isBn ? 'মূল বেতন' : 'Basic Salary'}</td>
          <td class="r">${esc(money(rec.basicSalary))}</td>
        </tr>
        <tr>
          <td>${isBn ? 'মোট লোন সমন্বয়' : 'Total Loan Adjustment'}</td>
          <td class="r" style="color:${rec.loanAdjustment > 0 ? '#B91C1C' : '#0F172A'};">${rec.loanAdjustment > 0 ? '-' : ''}${esc(money(rec.loanAdjustment))}</td>
        </tr>
        ${rec.extraArrears ? `<tr><td>${isBn ? 'অতিরিক্ত বকেয়া' : 'Additional arrears'}</td><td class="r">${esc(money(rec.extraArrears))}</td></tr>` : ''}
        ${rec.bonus ? `<tr><td>${isBn ? 'বোনাস' : 'Bonus'}</td><td class="r">${esc(money(rec.bonus))}</td></tr>` : ''}
        ${rec.salaryAdvance ? `<tr><td>${isBn ? 'অগ্রিম বেতন' : 'Salary advance'}</td><td class="r">-${esc(money(rec.salaryAdvance))}</td></tr>` : ''}
        ${adjLines}
        <tr class="total-row">
          <td>${isBn ? 'নিট পরিশোধিত বেতন' : 'Net Salary Paid'}</td>
          <td class="r">${esc(money(rec.netSalary))}</td>
        </tr>
      </tbody>
    </table>

    <div class="sigs">
      <div class="sig"><div class="sig-line">${isBn ? 'কর্মচারীর স্বাক্ষর' : 'Employee Signature'}</div></div>
      <div class="sig"><div class="sig-line">${isBn ? 'অনুমোদিত স্বাক্ষর' : 'Authorized Signature'}</div></div>
    </div>

    <div class="footer">${isBn ? 'প্রিন্টের সময়:' : 'Printed at:'} ${esc(printedAtStamp(lang))}</div>
    <div class="no-print"><button class="btn" onclick="window.print()">${isBn ? 'প্রিন্ট করুন' : 'Print'}</button></div>
  </div>
</body>
</html>`;
}

export function buildPayrollHistoryA4HTML(
  records: PayrollRecordRow[],
  month: number,
  year: number,
  business: BusinessSettings,
  money: (n: number) => string,
  lang: 'bn' | 'en',
): string {
  const isBn = lang === 'bn';
  const d = (v: unknown) => (isBn ? toBnDigits(String(v ?? '')) : String(v ?? ''));
  const periodLabel = formatMonthYear(month, year, lang);
  const title = isBn ? 'মাসিক বেতন পরিশোধের ইতিহাস' : 'Monthly Payroll History';
  const bizMeta = [business.address, business.phone].filter(Boolean).join(' • ');

  const totalBasic = records.reduce((s, r) => s + r.basicSalary, 0);
  const totalLoan = records.reduce((s, r) => s + r.loanAdjustment, 0);
  const totalNet = records.reduce((s, r) => s + r.netSalary, 0);

  const rowsHtml = records.map((r, idx) => `
    <tr>
      <td class="c">${esc(d(idx + 1))}</td>
      <td>${esc(r.employee.employeeCode)}</td>
      <td><strong>${esc(r.employee.name)}</strong></td>
      <td>${esc(d(r.employee.phone))}</td>
      <td class="r">${esc(money(r.basicSalary))}</td>
      <td class="r">${esc(money(r.bonus ?? 0))}</td>
      <td class="r">${esc(money(r.extraArrears ?? 0))}</td>
      <td class="r">${esc(money(r.salaryAdvance ?? 0))}</td>
      <td class="r">${esc(money(r.loanAdjustment))}</td>
      <td class="r"><strong>${esc(money(r.netSalary))}</strong></td>
      <td>${esc(r.paymentAccount?.name || '—')}</td>
      <td>${esc(d(r.paymentDate || '—'))}</td>
      <td>${esc(r.paymentVoucherNo || '—')}</td>
      <td class="c">${isBn ? 'পরিশোধিত' : 'Paid'}</td>
    </tr>
  `).join('');

  return `<!doctype html>
<html lang="${lang}">
<head>
  <meta charset="utf-8" />
  <title>${esc(title)} — ${esc(periodLabel)}</title>
  <style>
    @page { size: A4 landscape; margin: 12mm; }
    * { box-sizing: border-box; }
    body { font-family: 'Noto Sans Bengali', 'Segoe UI', system-ui, sans-serif; color: #0F172A; margin: 0; padding: 16px; background: #fff; }
    .header { text-align: center; border-bottom: 2px solid #1E3A8A; padding-bottom: 10px; margin-bottom: 14px; }
    .shop { font-size: 20px; font-weight: 800; }
    .sub { font-size: 12px; color: #475569; margin-top: 2px; }
    .title { font-size: 16px; font-weight: 700; color: #1D4ED8; margin-top: 6px; }
    .period { font-size: 13px; font-weight: 600; color: #334155; margin-top: 4px; }
    table { width: 100%; border-collapse: collapse; font-size: 11.5px; margin-top: 10px; }
    th, td { border: 1px solid #CBD5E1; padding: 6px 7px; text-align: left; }
    th { background: #F1F5F9; font-weight: 700; color: #1E293B; }
    td.r, th.r { text-align: right; font-variant-numeric: tabular-nums; white-space: nowrap; }
    td.c, th.c { text-align: center; }
    tfoot td { background: #EFF6FF; font-weight: 800; border-top: 2px solid #1E3A8A; font-size: 12px; }
    .summary { display: flex; justify-content: flex-end; gap: 24px; margin-top: 14px; font-size: 12.5px; }
    .summary-item { background: #F8FAFC; border: 1px solid #CBD5E1; border-radius: 6px; padding: 8px 14px; }
    .sigs { display: flex; justify-content: space-between; margin-top: 44px; gap: 40px; }
    .sig { flex: 1; text-align: center; max-width: 240px; }
    .sig-line { border-top: 1px solid #334155; padding-top: 5px; font-size: 12px; font-weight: 600; }
    .footer { margin-top: 16px; display: flex; justify-content: space-between; font-size: 11px; color: #64748B; border-top: 1px dashed #CBD5E1; padding-top: 6px; }
    .no-print { margin-top: 14px; text-align: center; }
    .btn { background: #2563EB; color: #fff; border: 0; border-radius: 8px; padding: 8px 18px; font-size: 13px; font-weight: 700; cursor: pointer; }
    @media print { .no-print { display: none; } body { padding: 0; } }
  </style>
</head>
<body>
  <div class="header">
    <div class="shop">${esc(business.name || 'Chaler Arot')}</div>
    ${bizMeta ? `<div class="sub">${esc(bizMeta)}</div>` : ''}
    <div class="title">${esc(title)}</div>
    <div class="period">${isBn ? 'বেতনের মাস:' : 'Payroll Month:'} ${esc(periodLabel)} • ${isBn ? 'মোট পরিশোধিত কর্মচারী:' : 'Paid Employees:'} ${esc(d(records.length))}</div>
  </div>

  <table>
    <thead>
      <tr>
        <th class="c">${isBn ? 'ক্রম' : 'SL'}</th>
        <th>${isBn ? 'কর্মচারী আইডি' : 'Employee ID'}</th>
        <th>${isBn ? 'কর্মচারীর নাম' : 'Employee Name'}</th>
        <th>${isBn ? 'মোবাইল' : 'Phone'}</th>
        <th class="r">${isBn ? 'মূল বেতন' : 'Basic Salary'}</th>
        <th class="r">${isBn ? 'বোনাস' : 'Bonus'}</th>
        <th class="r">${isBn ? 'অতিরিক্ত বকেয়া' : 'Additional arrears'}</th>
        <th class="r">${isBn ? 'অগ্রিম বেতন' : 'Salary Advance'}</th>
        <th class="r">${isBn ? 'লোন সমন্বয়' : 'Loan Adjustment'}</th>
        <th class="r">${isBn ? 'নিট বেতন' : 'Net Salary'}</th>
        <th>${isBn ? 'পেমেন্ট অ্যাকাউন্ট' : 'Payment Account'}</th>
        <th>${isBn ? 'তারিখ' : 'Payment Date'}</th>
        <th>${isBn ? 'ভাউচার নং' : 'Voucher No'}</th>
        <th class="c">${isBn ? 'অবস্থা' : 'Status'}</th>
      </tr>
    </thead>
    <tbody>${rowsHtml}</tbody>
    <tfoot>
      <tr>
        <td colspan="4" class="r">${isBn ? 'সর্বমোট' : 'Grand Total'}</td>
        <td class="r">${esc(money(totalBasic))}</td>
        <td class="r">${esc(money(records.reduce((sum, r) => sum + (r.bonus ?? 0), 0)))}</td>
        <td class="r">${esc(money(records.reduce((sum, r) => sum + (r.extraArrears ?? 0), 0)))}</td>
        <td class="r">${esc(money(records.reduce((sum, r) => sum + (r.salaryAdvance ?? 0), 0)))}</td>
        <td class="r">${esc(money(totalLoan))}</td>
        <td class="r">${esc(money(totalNet))}</td>
        <td colspan="4"></td>
      </tr>
    </tfoot>
  </table>

  <div class="sigs">
    <div class="sig"><div class="sig-line">${isBn ? 'প্রস্তুতকারী' : 'Prepared By'}</div></div>
    <div class="sig"><div class="sig-line">${isBn ? 'অনুমোদিত স্বাক্ষর' : 'Authorized Signature'}</div></div>
  </div>

  <div class="footer">
    <span>${esc(business.name || 'Chaler Arot')}</span>
    <span>${isBn ? 'প্রিন্টের সময়:' : 'Printed at:'} ${esc(printedAtStamp(lang))}</span>
  </div>
  <div class="no-print"><button class="btn" onclick="window.print()">${isBn ? 'প্রিন্ট করুন' : 'Print A4 Report'}</button></div>
</body>
</html>`;
}

export const printEmployeeLoanVoucher = (loan: EmployeeLoanRow, business: BusinessSettings, money: (n: number) => string, lang: 'bn' | 'en') =>
  openIframePrint(buildEmployeeLoanVoucherHTML(loan, business, money, lang));

export const previewEmployeeLoanVoucher = (loan: EmployeeLoanRow, business: BusinessSettings, money: (n: number) => string, lang: 'bn' | 'en') =>
  openPreviewTab(buildEmployeeLoanVoucherHTML(loan, business, money, lang));

export const printSalaryPaymentVoucher = (rec: PayrollRecordRow, business: BusinessSettings, money: (n: number) => string, lang: 'bn' | 'en') =>
  openIframePrint(buildSalaryPaymentVoucherHTML(rec, business, money, lang));

export const previewSalaryPaymentVoucher = (rec: PayrollRecordRow, business: BusinessSettings, money: (n: number) => string, lang: 'bn' | 'en') =>
  openPreviewTab(buildSalaryPaymentVoucherHTML(rec, business, money, lang));

export const printPayrollHistoryA4 = (records: PayrollRecordRow[], month: number, year: number, business: BusinessSettings, money: (n: number) => string, lang: 'bn' | 'en') =>
  openIframePrint(buildPayrollHistoryA4HTML(records, month, year, business, money, lang));

export const previewPayrollHistoryA4 = (records: PayrollRecordRow[], month: number, year: number, business: BusinessSettings, money: (n: number) => string, lang: 'bn' | 'en') =>
  openPreviewTab(buildPayrollHistoryA4HTML(records, month, year, business, money, lang));
