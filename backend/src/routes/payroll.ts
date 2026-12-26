import { randomUUID } from 'crypto';
import { Router, Request, Response } from 'express';
import { db } from '../db';
import { accountBalance, isAccountType, lockAccount, recordMovement, resolveAccount } from '../money';
import { seedChart } from './accounting';
import { businessToday } from '../units';
import type { TxClient } from './transactions';

export const payroll = Router();

const round2 = (n: number) => Math.round(n * 100) / 100;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const validDate = (v: unknown): v is string =>
  typeof v === 'string' && DATE_RE.test(v) && Number.isFinite(Date.parse(v)) && new Date(v).toISOString().slice(0, 10) === v;
const toEnDigits = (s: string) =>
  s.replace(/[\u09E6-\u09EF]/g, ch => String(ch.charCodeAt(0) - 0x09e6));
const normalizePhone = (v: unknown): string =>
  typeof v === 'string' ? toEnDigits(v).trim() : '';
const isValidPhone = (phone: string): boolean => /^[+0-9 ()-]{6,25}$/.test(phone);
const num = (v: unknown): number => {
  const n = typeof v === 'number' ? v : Number(typeof v === 'string' ? toEnDigits(v).trim() : NaN);
  return Number.isFinite(n) ? n : NaN;
};

const fail = (res: Response, status: number, error: string, code: string, extra?: Record<string, unknown>) =>
  res.status(status).json({ error, code, ...extra });

async function nextSequenceNumber(t: TxClient, prefix: string, existingMax: string | null | undefined, digits = 4): Promise<string> {
  const m = existingMax?.match(/(\d+)$/);
  const next = (m ? parseInt(m[1], 10) : 0) + 1;
  return `${prefix}${String(next).padStart(digits, '0')}`;
}

async function nextEmployeeCode(t: TxClient): Promise<string> {
  const last = await t.employee.findFirst({ orderBy: { employeeCode: 'desc' }, select: { employeeCode: true } });
  return nextSequenceNumber(t, 'EMP-', last?.employeeCode, 4);
}

async function nextLoanNumbers(t: TxClient, year: string): Promise<{ loanNumber: string; invoiceNumber: string }> {
  const loanPrefix = `LN-${year}-`;
  const invPrefix = `ELV-${year}-`;
  const [lastLoan, lastInv] = await Promise.all([
    t.employeeLoan.findFirst({ where: { loanNumber: { startsWith: loanPrefix } }, orderBy: { loanNumber: 'desc' }, select: { loanNumber: true } }),
    t.employeeLoan.findFirst({ where: { invoiceNumber: { startsWith: invPrefix } }, orderBy: { invoiceNumber: 'desc' }, select: { invoiceNumber: true } }),
  ]);
  return {
    loanNumber: await nextSequenceNumber(t, loanPrefix, lastLoan?.loanNumber, 4),
    invoiceNumber: await nextSequenceNumber(t, invPrefix, lastInv?.invoiceNumber, 4),
  };
}

async function nextPayrollNumber(t: TxClient, year: number, month: number): Promise<string> {
  const prefix = `PR-${year}${String(month).padStart(2, '0')}-`;
  const last = await t.payroll.findFirst({ where: { payrollNumber: { startsWith: prefix } }, orderBy: { payrollNumber: 'desc' }, select: { payrollNumber: true } });
  return nextSequenceNumber(t, prefix, last?.payrollNumber, 4);
}

async function nextPaymentVoucherNo(t: TxClient, year: number, month: number): Promise<string> {
  const prefix = `SPV-${year}${String(month).padStart(2, '0')}-`;
  const last = await t.payroll.findFirst({ where: { paymentVoucherNo: { startsWith: prefix } }, orderBy: { paymentVoucherNo: 'desc' }, select: { paymentVoucherNo: true } });
  return nextSequenceNumber(t, prefix, last?.paymentVoucherNo, 4);
}

async function nextBatchNumber(t: TxClient, year: number, month: number): Promise<string> {
  const prefix = `PB-${year}${String(month).padStart(2, '0')}-`;
  const last = await t.payrollPaymentBatch.findFirst({ where: { batchNumber: { startsWith: prefix } }, orderBy: { batchNumber: 'desc' }, select: { batchNumber: true } });
  return nextSequenceNumber(t, prefix, last?.batchNumber, 4);
}

/**
 * FIFO loan installment plan for an employee, capped so total deduction never
 * exceeds the employee's basic salary (netSalary >= 0) and each loan deduction
 * never exceeds that loan's remainingBalance.
 */
function planLoanAdjustments(
  activeLoans: Array<{ id: string; loanNumber: string; monthlyInstallment: number; remainingBalance: number }>,
  maxDeduction: number,
  useInstallments = true,
): { totalAdjustment: number; allocations: Array<{ loanId: string; loanNumber: string; amount: number }> } {
  let cap = Math.max(0, round2(maxDeduction));
  let totalAdjustment = 0;
  const allocations: Array<{ loanId: string; loanNumber: string; amount: number }> = [];
  for (const loan of activeLoans) {
    if (cap <= 0) break;
    const eligible = round2(useInstallments ? Math.min(loan.monthlyInstallment, loan.remainingBalance) : loan.remainingBalance);
    if (eligible <= 0) continue;
    const take = round2(Math.min(eligible, cap));
    if (take <= 0) continue;
    allocations.push({ loanId: loan.id, loanNumber: loan.loanNumber, amount: take });
    totalAdjustment = round2(totalAdjustment + take);
    cap = round2(cap - take);
  }
  return { totalAdjustment, allocations };
}

type SalaryTerms = { basicSalary: number; bonus: number; extraArrears: number; salaryAdvance: number; advanceCorrection: number; manualLoan: number | null };

function settlementPlan(record: SalaryTerms, loans: Parameters<typeof planLoanAdjustments>[0]) {
  const available = round2(record.basicSalary + record.bonus + record.extraArrears - record.salaryAdvance - record.advanceCorrection);
  const plan = planLoanAdjustments(loans, record.manualLoan ?? available, record.manualLoan === null);
  const loanAdjustment = record.manualLoan ?? plan.totalAdjustment;
  const netSalary = round2(available - loanAdjustment);
  if (netSalary < 0) throw Object.assign(new Error('বেতন থেকে মোট কর্তন এই মাসের প্রদেয় টাকার চেয়ে বেশি।'), { status: 400 });
  return { loanAdjustment, netSalary, allocations: plan.allocations };
}

// ---------------------------------------------------------------------------
// SALARY BY MONTH
// ---------------------------------------------------------------------------

type SalaryHistory = { basicSalary: number; salaryChanges: { effectivePeriod: number; newSalary: number }[] };
const bySeq = { orderBy: { seq: 'asc' as const } };
const periodOf = (year: number, month: number) => year * 100 + month;
const currentPeriod = () => { const [year, month] = businessToday().split('-').map(Number); return periodOf(year, month); };
const nextPeriod = (period: number) => (period % 100 === 12 ? period + 89 : period + 1);

/** The basic salary for a YYYYMM month. `salaryChanges` must be in seq order. */
const salaryFor = (employee: SalaryHistory, period: number) =>
  employee.salaryChanges.filter(change => change.effectivePeriod <= period).at(-1)?.newSalary ?? employee.basicSalary;

const salaryError = (message: string, code: string, status = 400) => Object.assign(new Error(message), { status, code });

async function lastPaidPeriod(t: TxClient, employeeId: string): Promise<number | null> {
  const slip = await t.payroll.findFirst({
    where: { employeeId, paymentStatus: 'paid' },
    orderBy: [{ payrollYear: 'desc' }, { payrollMonth: 'desc' }],
    select: { payrollYear: true, payrollMonth: true },
  });
  return slip && periodOf(slip.payrollYear, slip.payrollMonth);
}

/** Put a new basic salary on every unpaid slip from a month onward, keeping its other amounts. */
async function repriceUnpaidSlips(t: TxClient, employeeId: string, from: number, basicSalary: number) {
  const year = Math.floor(from / 100);
  const slips = await t.payroll.findMany({ where: { employeeId, paymentStatus: 'pending',
    OR: [{ payrollYear: { gt: year } }, { payrollYear: year, payrollMonth: { gte: from % 100 } }] } });
  const loans = await t.employeeLoan.findMany({ where: { employeeId, status: 'disbursed', remainingBalance: { gt: 0 } }, orderBy: [{ loanDate: 'asc' }, { createdAt: 'asc' }] });
  for (const slip of slips) {
    const { loanAdjustment, netSalary } = settlementPlan({ ...slip, basicSalary }, loans);
    await t.payroll.update({ where: { id: slip.id }, data: { basicSalary, loanAdjustment, netSalary } });
  }
  return slips.length;
}

/** Record a salary change. The caller holds the payroll lock. */
async function addSalaryChange(t: TxClient, change: { id: string; employeeId: string; effectivePeriod: number; previousSalary: number; newSalary: number; note: string | null }) {
  const { employeeId, effectivePeriod, newSalary } = change;
  if (!(newSalary > 0) || newSalary >= 1e12) throw salaryError('নতুন বেতন ০-এর বেশি হতে হবে।', 'INVALID_SALARY');
  const paid = await lastPaidPeriod(t, employeeId);
  if (paid !== null && effectivePeriod <= paid) throw salaryError('এই মাস বা পরের কোনো মাসের বেতন পরিশোধ হয়ে গেছে। পরের মাস নির্বাচন করুন।', 'PERIOD_PAID', 409);
  const saved = await t.salaryChange.create({ data: change });
  const updatedSlips = await repriceUnpaidSlips(t, employeeId, effectivePeriod, newSalary);
  return { ...saved, updatedSlips };
}

// ---------------------------------------------------------------------------
// 1. EMPLOYEES
// ---------------------------------------------------------------------------

payroll.get('/employees', async (_req: Request, res: Response) => {
  const [year, month] = businessToday().split('-').map(Number);
  const employees = await db.employee.findMany({
    orderBy: [{ isActive: 'desc' }, { employeeCode: 'asc' }],
    include: {
      loans: {
        where: { status: 'disbursed', remainingBalance: { gt: 0 } },
        select: { id: true, loanNumber: true, loanAmount: true, monthlyInstallment: true, remainingBalance: true },
        orderBy: [{ loanDate: 'asc' }, { createdAt: 'asc' }],
      },
      salaryChanges: bySeq,
      payrolls: { where: { payrollYear: year, payrollMonth: month }, select: { salaryAdvance: true, basicSalary: true, paymentStatus: true } },
      _count: { select: { loans: true, payrolls: true } },
    },
  });
  const unpaid = await db.payroll.groupBy({
    by: ['employeeId'],
    where: {
      paymentStatus: 'pending',
      netSalary: { gt: 0 },
      OR: [{ payrollYear: { lt: year } }, { payrollYear: year, payrollMonth: { lt: month } }],
    },
    _sum: { netSalary: true },
    _count: { _all: true },
  });
  const unpaidByEmployee = new Map(unpaid.map(row => [row.employeeId, row]));
  res.json(employees.map(emp => {
    const unpaidSalary = unpaidByEmployee.get(emp.id);
    const basicSalary = salaryFor(emp, periodOf(year, month));
    const upcoming = emp.salaryChanges.filter(change => change.effectivePeriod > periodOf(year, month)).at(-1);
    const outstandingLoan = round2(emp.loans.reduce((s, l) => s + l.remainingBalance, 0));
    const totalMonthlyInstallment = round2(emp.loans.reduce((s, l) => s + Math.min(l.monthlyInstallment, l.remainingBalance), 0));
    return {
      id: emp.id,
      employeeCode: emp.employeeCode,
      name: emp.name,
      phone: emp.phone,
      address: emp.address ?? '',
      basicSalary,
      upcomingSalary: upcoming ? { effectivePeriod: upcoming.effectivePeriod, newSalary: upcoming.newSalary } : null,
      isActive: emp.isActive,
      currentSalaryAdvance: emp.payrolls[0]?.salaryAdvance ?? 0,
      advanceAvailable: emp.payrolls[0] && emp.payrolls[0].paymentStatus !== 'pending' ? 0
        : round2((emp.payrolls[0]?.basicSalary ?? basicSalary) - (emp.payrolls[0]?.salaryAdvance ?? 0)),
      unpaidSalary: round2(unpaidSalary?._sum.netSalary ?? 0),
      unpaidMonths: unpaidSalary?._count._all ?? 0,
      outstandingLoan,
      activeLoansCount: emp.loans.length,
      totalMonthlyInstallment,
      hasRecords: emp._count.loans > 0 || emp._count.payrolls > 0,
      createdAt: emp.createdAt,
      updatedAt: emp.updatedAt,
    };
  }));
});

payroll.post('/employees', async (req: Request, res: Response) => {
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const phone = normalizePhone(req.body?.phone);
  const address = typeof req.body?.address === 'string' ? req.body.address.trim() : '';
  const basicSalary = round2(num(req.body?.basicSalary));
  const isActive = req.body?.isActive === undefined ? true : Boolean(req.body.isActive);

  if (!name || name.length > 120) return fail(res, 400, 'Employee name is required.', 'INVALID_NAME');
  if (!phone || !isValidPhone(phone)) return fail(res, 400, 'A valid phone number is required.', 'INVALID_PHONE');
  if (!Number.isFinite(basicSalary) || basicSalary <= 0) return fail(res, 400, 'Basic salary must be a positive amount.', 'INVALID_SALARY');

  try {
    const created = await db.$transaction(async t => {
      await t.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('chalarot-employee-create'))`;
      const dup = await t.employee.findFirst({ where: { phone } });
      if (dup) throw Object.assign(new Error('An employee with this phone number already exists.'), { status: 409, code: 'DUPLICATE_PHONE' });
      const employeeCode = await nextEmployeeCode(t);
      return t.employee.create({
        data: { employeeCode, name, phone, address: address || null, basicSalary, isActive },
      });
    });
    res.status(201).json(created);
  } catch (e) {
    const err = e as { status?: number; message?: string; code?: string };
    fail(res, err.status ?? 500, err.message ?? 'Could not create employee.', err.code ?? 'INTERNAL_ERROR');
  }
});

payroll.put('/employees/:id', async (req: Request, res: Response) => {
  const id = String(req.params.id);
  const name = typeof req.body?.name === 'string' ? req.body.name.trim() : '';
  const phone = normalizePhone(req.body?.phone);
  const address = typeof req.body?.address === 'string' ? req.body.address.trim() : '';
  // Left out when the salary field was not edited.
  const basicSalary = req.body?.basicSalary === undefined ? undefined : round2(num(req.body.basicSalary));
  const isActive = req.body?.isActive === undefined ? undefined : Boolean(req.body.isActive);

  if (!name || name.length > 120) return fail(res, 400, 'Employee name is required.', 'INVALID_NAME');
  if (!phone || !isValidPhone(phone)) return fail(res, 400, 'A valid phone number is required.', 'INVALID_PHONE');
  if (basicSalary !== undefined && (!Number.isFinite(basicSalary) || basicSalary <= 0)) return fail(res, 400, 'Basic salary must be a positive amount.', 'INVALID_SALARY');

  try {
    const updated = await db.$transaction(async t => {
      const existing = await t.employee.findUnique({ where: { id } });
      if (!existing) throw Object.assign(new Error('Employee not found.'), { status: 404, code: 'NOT_FOUND' });
      const dup = await t.employee.findFirst({ where: { phone, id: { not: id } } });
      if (dup) throw Object.assign(new Error('Another employee already uses this phone number.'), { status: 409, code: 'DUPLICATE_PHONE' });
      await lockPayroll(t);
      const employee = await t.employee.findUniqueOrThrow({ where: { id }, include: { salaryChanges: bySeq, _count: { select: { payrolls: true } } } });
      const period = currentPeriod();
      let startingSalary = employee.basicSalary;
      let salaryChange = null;
      if (basicSalary !== undefined && basicSalary !== salaryFor(employee, period)) {
        const latest = employee.salaryChanges.at(-1);
        if (!latest && !employee._count.payrolls) startingSalary = basicSalary; // never on a slip: just correct it
        else {
          if (latest && latest.effectivePeriod > period) throw salaryError('সামনের মাসের জন্য একটি বেতন পরিবর্তন নির্ধারিত আছে। আগে সেটি বাতিল করুন।', 'CHANGE_SCHEDULED', 409);
          const paid = await lastPaidPeriod(t, id);
          salaryChange = await addSalaryChange(t, {
            id: randomUUID(), employeeId: id, effectivePeriod: paid !== null && paid >= period ? nextPeriod(paid) : period,
            previousSalary: latest?.newSalary ?? employee.basicSalary, newSalary: basicSalary, note: null,
          });
        }
      }
      const saved = await t.employee.update({
        where: { id },
        data: { name, phone, address: address || null, basicSalary: startingSalary, ...(isActive === undefined ? {} : { isActive }) },
        include: { salaryChanges: bySeq },
      });
      return { ...saved, basicSalary: salaryFor(saved, period), salaryChange };
    });
    res.json(updated);
  } catch (e) {
    const err = e as { status?: number; message?: string; code?: string };
    fail(res, err.status ?? 500, err.message ?? 'Could not update employee.', err.code ?? 'INTERNAL_ERROR');
  }
});

payroll.get('/employees/:id/salary-changes', async (req: Request, res: Response) => {
  const id = String(req.params.id);
  const employee = await db.employee.findUnique({ where: { id }, include: { salaryChanges: bySeq } });
  if (!employee) return fail(res, 404, 'Employee not found.', 'NOT_FOUND');
  const latest = employee.salaryChanges.at(-1);
  const paid = await lastPaidPeriod(db, id);
  const earliest = Math.max(paid === null ? 0 : nextPeriod(paid), latest?.effectivePeriod ?? 0);
  res.json({
    latestSalary: latest?.newSalary ?? employee.basicSalary,
    earliestPeriod: earliest || null,
    canCancelLatest: !!latest && (paid === null || latest.effectivePeriod > paid),
    changes: [...employee.salaryChanges].reverse(),
  });
});

payroll.post('/employees/:id/salary-changes', async (req: Request, res: Response) => {
  const employeeId = String(req.params.id);
  const { type, requestId } = req.body ?? {};
  const amount = round2(num(req.body?.amount));
  const parsed = req.body?.month && req.body?.year ? parseMonthYear(req.body.month, req.body.year) : null;
  const note = typeof req.body?.note === 'string' ? req.body.note.trim().slice(0, 300) || null : null;
  if ((type !== 'increment' && type !== 'decrement') || !Number.isFinite(amount) || amount <= 0) return fail(res, 400, 'সঠিক টাকার পরিমাণ দিন।', 'INVALID_AMOUNT');
  if (!parsed) return fail(res, 400, 'কোন মাস থেকে কার্যকর হবে তা নির্বাচন করুন।', 'INVALID_PERIOD');
  if (typeof requestId !== 'string' || requestId.length < 8 || requestId.length > 120) return fail(res, 400, 'A request id is required.', 'INVALID_REQUEST');
  const effectivePeriod = periodOf(parsed.year, parsed.month);
  try {
    const change = await db.$transaction(async t => {
      await lockPayroll(t);
      const existing = await t.salaryChange.findUnique({ where: { id: requestId } });
      if (existing) {
        const signed = round2(existing.newSalary - existing.previousSalary);
        if (existing.employeeId !== employeeId || existing.effectivePeriod !== effectivePeriod || signed !== (type === 'increment' ? amount : -amount))
          throw salaryError('This request has already been used.', 'REQUEST_REUSED', 409);
        return { ...existing, updatedSlips: 0 };
      }
      const employee = await t.employee.findUnique({ where: { id: employeeId }, include: { salaryChanges: bySeq } });
      if (!employee) throw salaryError('Employee not found.', 'NOT_FOUND', 404);
      if (!employee.isActive) throw salaryError('নিষ্ক্রিয় কর্মচারীর বেতন পরিবর্তন করা যাবে না।', 'EMPLOYEE_INACTIVE');
      const latest = employee.salaryChanges.at(-1);
      if (latest && effectivePeriod < latest.effectivePeriod) throw salaryError('সর্বশেষ বেতন পরিবর্তনের আগের মাস নির্বাচন করা যাবে না।', 'BEFORE_LATEST_CHANGE', 409);
      const previousSalary = latest?.newSalary ?? employee.basicSalary;
      return addSalaryChange(t, { id: requestId, employeeId, effectivePeriod, previousSalary,
        newSalary: round2(previousSalary + (type === 'increment' ? amount : -amount)), note });
    });
    res.status(201).json(change);
  } catch (e) {
    const err = e as { status?: number; message?: string; code?: string };
    fail(res, err.status ?? 500, err.message ?? 'Salary change failed.', err.code ?? 'SALARY_CHANGE_FAILED');
  }
});

payroll.delete('/employees/:id/salary-changes/:changeId', async (req: Request, res: Response) => {
  const employeeId = String(req.params.id);
  const id = String(req.params.changeId);
  try {
    await db.$transaction(async t => {
      await lockPayroll(t);
      const latest = await t.salaryChange.findFirst({ where: { employeeId }, orderBy: { seq: 'desc' } });
      if (latest?.id !== id) throw salaryError('শুধু সর্বশেষ বেতন পরিবর্তন বাতিল করা যায়।', 'NOT_LATEST_CHANGE', 409);
      const paid = await lastPaidPeriod(t, employeeId);
      if (paid !== null && latest.effectivePeriod <= paid) throw salaryError('এই পরিবর্তন অনুযায়ী বেতন পরিশোধ হয়ে গেছে, তাই বাতিল করা যাবে না।', 'PERIOD_PAID', 409);
      await t.salaryChange.delete({ where: { id } });
      await repriceUnpaidSlips(t, employeeId, latest.effectivePeriod, latest.previousSalary);
    });
    res.json({ id });
  } catch (e) {
    const err = e as { status?: number; message?: string; code?: string };
    fail(res, err.status ?? 500, err.message ?? 'Could not cancel the salary change.', err.code ?? 'SALARY_CHANGE_FAILED');
  }
});

payroll.patch('/employees/:id/status', async (req: Request, res: Response) => {
  const id = String(req.params.id);
  if (typeof req.body?.isActive !== 'boolean') return fail(res, 400, 'isActive boolean is required.', 'INVALID_INPUT');
  const existing = await db.employee.findUnique({ where: { id } });
  if (!existing) return fail(res, 404, 'Employee not found.', 'NOT_FOUND');
  const updated = await db.employee.update({ where: { id }, data: { isActive: req.body.isActive } });
  res.json(updated);
});

// ---------------------------------------------------------------------------
// 2. EMPLOYEE LOANS
// ---------------------------------------------------------------------------

payroll.get('/loans', async (req: Request, res: Response) => {
  const employeeId = typeof req.query.employeeId === 'string' && req.query.employeeId.trim() ? req.query.employeeId.trim() : undefined;
  const status = typeof req.query.status === 'string' && req.query.status.trim() ? req.query.status.trim() : undefined;
  const loans = await db.employeeLoan.findMany({
    where: {
      ...(employeeId ? { employeeId } : {}),
      ...(status ? { status } : {}),
    },
    orderBy: [{ loanDate: 'desc' }, { createdAt: 'desc' }],
    include: {
      employee: { select: { id: true, employeeCode: true, name: true, phone: true, isActive: true } },
      disbursementAccount: { select: { id: true, name: true, type: true } },
      adjustments: {
        orderBy: [{ adjustmentDate: 'desc' }, { createdAt: 'desc' }],
        include: { payroll: { select: { payrollNumber: true, payrollMonth: true, payrollYear: true, paymentVoucherNo: true } } },
      },
    },
  });
  res.json(loans);
});

payroll.post('/loans', async (req: Request, res: Response) => {
  const employeeId = typeof req.body?.employeeId === 'string' ? req.body.employeeId.trim() : '';
  const disbursementAccountId = typeof req.body?.disbursementAccountId === 'string' ? req.body.disbursementAccountId.trim() : '';
  const loanDate = validDate(req.body?.loanDate) ? req.body.loanDate : businessToday();
  const loanAmount = round2(num(req.body?.loanAmount));
  const monthlyInstallment = round2(num(req.body?.monthlyInstallment));
  const description = typeof req.body?.description === 'string' ? req.body.description.trim() : '';
  const requestId = typeof req.body?.requestId === 'string' && req.body.requestId.trim().length >= 8 ? req.body.requestId.trim() : undefined;

  if (!employeeId) return fail(res, 400, 'Employee is required.', 'INVALID_EMPLOYEE');
  if (!disbursementAccountId) return fail(res, 400, 'Disbursement account is required.', 'INVALID_ACCOUNT');
  if (!Number.isFinite(loanAmount) || loanAmount <= 0) return fail(res, 400, 'Loan amount must be positive.', 'INVALID_AMOUNT');
  if (!Number.isFinite(monthlyInstallment) || monthlyInstallment <= 0) return fail(res, 400, 'Monthly installment must be positive.', 'INVALID_INSTALLMENT');
  if (monthlyInstallment > loanAmount) return fail(res, 400, 'Monthly installment cannot exceed the total loan amount.', 'INSTALLMENT_EXCEEDS_LOAN');

  try {
    await seedChart();
    const created = await db.$transaction(async t => {
      await t.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('chalarot-employee-loan-create'))`;
      if (requestId) {
        const existing = await t.employeeLoan.findUnique({
          where: { requestId },
          include: {
            employee: { select: { id: true, employeeCode: true, name: true, phone: true, isActive: true } },
            disbursementAccount: { select: { id: true, name: true, type: true } },
          },
        });
        if (existing) return existing;
      }

      const employee = await t.employee.findUnique({ where: { id: employeeId } });
      if (!employee) throw Object.assign(new Error('Employee not found.'), { status: 404, code: 'NOT_FOUND' });
      if (!employee.isActive) throw Object.assign(new Error('Cannot disburse loan to an inactive employee.'), { status: 400, code: 'EMPLOYEE_INACTIVE' });

      await lockAccount(t, disbursementAccountId);
      const account = await t.moneyAccount.findUnique({ where: { id: disbursementAccountId } });
      if (!account || !account.active) throw Object.assign(new Error('Selected account is unavailable.'), { status: 400, code: 'ACCOUNT_UNAVAILABLE' });
      if (!isAccountType(account.type)) throw Object.assign(new Error('Only cash and bank accounts can be used.'), { status: 400, code: 'ACCOUNT_UNAVAILABLE' });

      const available = round2(await accountBalance(t, disbursementAccountId));
      if (available < loanAmount) {
        throw Object.assign(new Error(`Insufficient account balance. Available: ৳${available.toFixed(2)}, Required: ৳${loanAmount.toFixed(2)}`), {
          status: 400,
          code: 'INSUFFICIENT_FUNDS',
          available,
          required: loanAmount,
        });
      }

      const year = loanDate.slice(0, 4);
      const { loanNumber, invoiceNumber } = await nextLoanNumbers(t, year);
      const loanDurationMonths = Math.ceil(loanAmount / monthlyInstallment);

      const loan = await t.employeeLoan.create({
        data: {
          loanNumber,
          invoiceNumber,
          employeeId: employee.id,
          loanDate,
          loanAmount,
          monthlyInstallment,
          loanDurationMonths,
          disbursementAccountId: account.id,
          totalAdjusted: 0,
          remainingBalance: loanAmount,
          status: 'disbursed',
          description: description || null,
          requestId: requestId ?? null,
        },
      });

      await recordMovement(t, {
        accountId: account.id,
        method: account.type,
        direction: 'out',
        amount: loanAmount,
        date: loanDate,
        sourceType: 'employeeLoan',
        sourceId: loan.id,
        note: `${invoiceNumber} · ${employee.employeeCode} ${employee.name}${description ? ` · ${description}` : ''}`,
      });
      const movement = await t.moneyMovement.findUnique({
        where: { sourceType_sourceId: { sourceType: 'employeeLoan', sourceId: loan.id } },
        select: { transactionNo: true },
      });

      return t.employeeLoan.update({
        where: { id: loan.id },
        data: { movementTransactionNo: movement?.transactionNo ?? null },
        include: {
          employee: { select: { id: true, employeeCode: true, name: true, phone: true, isActive: true } },
          disbursementAccount: { select: { id: true, name: true, type: true } },
          adjustments: true,
        },
      });
    });

    res.status(201).json(created);
  } catch (e) {
    const err = e as { status?: number; message?: string; code?: string; available?: number; required?: number };
    fail(res, err.status ?? 500, err.message ?? 'Could not disburse employee loan.', err.code ?? 'INTERNAL_ERROR',
      err.available !== undefined ? { available: err.available, required: err.required } : undefined);
  }
});

// ---------------------------------------------------------------------------
// 3. MONTHLY PAYROLL GENERATION & LISTING
// ---------------------------------------------------------------------------

function parseMonthYear(qMonth: unknown, qYear: unknown): { month: number; year: number } | null {
  const today = businessToday();
  const month = qMonth === undefined || qMonth === '' ? parseInt(today.slice(5, 7), 10) : parseInt(String(qMonth), 10);
  const year = qYear === undefined || qYear === '' ? parseInt(today.slice(0, 4), 10) : parseInt(String(qYear), 10);
  if (!Number.isInteger(month) || month < 1 || month > 12) return null;
  if (!Number.isInteger(year) || year < 2000 || year > 2100) return null;
  return { month, year };
}

async function fetchMonthlyPayrollView(month: number, year: number, onlyPaid = false) {
  const [allRecords, activeEmployeesCount] = await Promise.all([
    db.payroll.findMany({
      where: { payrollMonth: month, payrollYear: year },
      orderBy: [{ employee: { employeeCode: 'asc' } }],
      include: {
        employee: { select: { id: true, employeeCode: true, name: true, phone: true, address: true, isActive: true } },
        paymentAccount: { select: { id: true, name: true, type: true } },
        batch: { select: { id: true, batchNumber: true } },
        loanAdjustments: {
          include: { employeeLoan: { select: { id: true, loanNumber: true, invoiceNumber: true, remainingBalance: true } } },
        },
      },
    }),
    db.employee.count({ where: { isActive: true } }),
  ]);

  // Use each original month's net once. A paid or cancelled slip carries no arrears.
  const priorPending = !onlyPaid && allRecords.length ? await db.payroll.groupBy({
    by: ['employeeId'],
    where: {
      employeeId: { in: allRecords.map(record => record.employeeId) },
      paymentStatus: 'pending',
      OR: [{ payrollYear: { lt: year } }, { payrollYear: year, payrollMonth: { lt: month } }],
    },
    _sum: { netSalary: true },
  }) : [];
  const arrearsByEmployee = new Map(priorPending.map(row => [row.employeeId, round2(row._sum.netSalary ?? 0)]));
  const records = (onlyPaid ? allRecords.filter(r => r.paymentStatus === 'paid') : allRecords).map(record => {
    const prior = arrearsByEmployee.get(record.employeeId) ?? 0;
    const carried = Math.min(prior, record.priorArrearsCap ?? prior);
    const salaryArrears = round2(carried + record.extraArrears);
    return { ...record, previousUnpaidSalary: prior, salaryAdvance: round2(record.salaryAdvance + record.advanceCorrection), salaryArrears, netWithArrears: round2(record.netSalary + carried) };
  });
  const totalSalaryArrears = round2(records.reduce((sum, record) => sum + record.salaryArrears - record.extraArrears, 0));
  const totalBasicSalary = round2(records.reduce((s, r) => s + r.basicSalary, 0));
  const totalLoanAdjustment = round2(records.reduce((s, r) => s + r.loanAdjustment, 0));
  const totalNetSalary = round2(records.reduce((s, r) => s + r.netSalary, 0));
  const totalPaid = round2(records.filter(r => r.paymentStatus === 'paid').reduce((s, r) => s + r.netSalary, 0));
  const totalPending = round2(records.filter(r => r.paymentStatus === 'pending').reduce((s, r) => s + r.netSalary, 0));
  const paidCount = records.filter(r => r.paymentStatus === 'paid').length;
  const pendingCount = records.filter(r => r.paymentStatus === 'pending').length;

  return {
    month,
    year,
    hasAnyPayroll: allRecords.length > 0,
    activeEmployeesCount,
    records,
    summary: {
      totalEmployees: records.length,
      paidCount,
      pendingCount,
      totalBasicSalary,
      totalSalaryArrears,
      totalSalaryAdvance: round2(records.reduce((sum, record) => sum + record.salaryAdvance, 0)),
      totalLoanAdjustment,
      totalNetSalary,
      totalPaid,
      totalPending,
    },
  };
}

payroll.get('/monthly', async (req: Request, res: Response) => {
  const parsed = parseMonthYear(req.query.month, req.query.year);
  if (!parsed) return fail(res, 400, 'Valid month (1-12) and year are required.', 'INVALID_PERIOD');
  res.json(await fetchMonthlyPayrollView(parsed.month, parsed.year, false));
});

payroll.get('/history', async (req: Request, res: Response) => {
  const parsed = parseMonthYear(req.query.month, req.query.year);
  if (!parsed) return fail(res, 400, 'Valid month (1-12) and year are required.', 'INVALID_PERIOD');
  res.json(await fetchMonthlyPayrollView(parsed.month, parsed.year, true));
});

// A salary change can touch many months, so every payroll write takes this lock first.
async function lockPayroll(t: TxClient) {
  await t.$executeRaw`SELECT pg_advisory_xact_lock(hashtext('chalarot-payroll'))`;
}

// One period lock orders generation, advances and salary settlements before account locks.
async function lockPayrollPeriod(t: TxClient, year: number, month: number) {
  await lockPayroll(t);
  await t.$executeRaw`SELECT pg_advisory_xact_lock(hashtext(${`chalarot-payroll-gen:${year}-${month}`}))`;
}

payroll.patch('/:id/amounts', async (req, res) => {
  const id = String(req.params.id);
  const { amounts, updatedAt, previousArrears } = req.body ?? {};
  const allowed = ['bonus', 'salaryArrears', 'salaryAdvance', 'loanAdjustment'];
  if (!amounts || !Object.keys(amounts).length || Object.entries(amounts).some(([key, value]) =>
    !allowed.includes(key) || typeof value !== 'number' || !Number.isFinite(value) || value < 0 || value >= 1e12 || round2(value) !== value)) {
    return fail(res, 400, 'সঠিক টাকার পরিমাণ দিন।', 'INVALID_AMOUNT');
  }
  try {
    await db.$transaction(async t => {
      const period = await t.payroll.findUniqueOrThrow({ where: { id }, select: { payrollMonth: true, payrollYear: true } });
      await lockPayrollPeriod(t, period.payrollYear, period.payrollMonth);
      const record = await t.payroll.findUniqueOrThrow({ where: { id } });
      if (record.paymentStatus !== 'pending' || record.updatedAt.toISOString() !== updatedAt) {
        throw Object.assign(new Error('বেতনের তথ্য বদলেছে। তালিকা রিফ্রেশ করে আবার চেষ্টা করুন।'), { status: 409 });
      }
      let { extraArrears, priorArrearsCap, advanceCorrection, manualLoan, bonus } = record;
      if (amounts.salaryArrears !== undefined) {
        const prior = await t.payroll.aggregate({ where: { employeeId: record.employeeId, paymentStatus: 'pending',
          OR: [{ payrollYear: { lt: period.payrollYear } }, { payrollYear: period.payrollYear, payrollMonth: { lt: period.payrollMonth } }] }, _sum: { netSalary: true } });
        const balance = round2(prior._sum.netSalary ?? 0);
        if (round2(extraArrears + Math.min(balance, priorArrearsCap ?? balance)) !== previousArrears)
          throw Object.assign(new Error('আগের মাসের বকেয়া বদলেছে। তালিকা রিফ্রেশ করুন।'), { status: 409 });
        priorArrearsCap = amounts.salaryArrears < balance ? amounts.salaryArrears : null;
        extraArrears = round2(Math.max(0, amounts.salaryArrears - balance));
      }
      bonus = amounts.bonus ?? bonus;
      manualLoan = amounts.loanAdjustment ?? manualLoan;
      if (amounts.salaryAdvance !== undefined) advanceCorrection = round2(amounts.salaryAdvance - record.salaryAdvance);
      const loans = await t.employeeLoan.findMany({ where: { employeeId: record.employeeId, status: 'disbursed', remainingBalance: { gt: 0 } }, orderBy: [{ loanDate: 'asc' }, { createdAt: 'asc' }] });
      const { netSalary, loanAdjustment } = settlementPlan({ ...record, extraArrears, bonus, advanceCorrection, manualLoan }, loans);
      await t.payroll.update({ where: { id }, data: { priorArrearsCap, extraArrears, bonus, advanceCorrection, manualLoan, loanAdjustment, netSalary } });
    });
    res.json({ id });
  } catch (e) {
    const error = e as { status?: number; message: string };
    fail(res, error.status ?? 500, error.message, 'PAYROLL_EDIT_FAILED');
  }
});

payroll.post('/advances', async (req: Request, res: Response) => {
  const { employeeId, accountId, requestId } = req.body ?? {};
  const amount = round2(num(req.body?.amount));
  if (typeof employeeId !== 'string' || !employeeId || typeof accountId !== 'string' || !accountId ||
      typeof requestId !== 'string' || requestId.length < 8 || requestId.length > 120 || !Number.isFinite(amount) || amount <= 0) {
    return fail(res, 400, 'Select an employee and account and enter a positive advance.', 'INVALID_ADVANCE');
  }
  const date = businessToday();
  const [year, month] = date.split('-').map(Number);
  try {
    await seedChart();
    const advance = await db.$transaction(async t => {
      await lockPayrollPeriod(t, year, month);
      const existing = await t.salaryAdvance.findUnique({ where: { id: requestId }, include: { payroll: { select: { employeeId: true } } } });
      if (existing) {
        if (existing.payroll.employeeId !== employeeId || existing.amount !== amount || existing.accountId !== accountId)
          throw Object.assign(new Error('This request has already been used.'), { status: 409 });
        return existing;
      }
      const employee = await t.employee.findUnique({ where: { id: employeeId }, include: { salaryChanges: bySeq } });
      if (!employee?.isActive) throw Object.assign(new Error('Select an active employee.'), { status: 400 });
      const slip = await t.payroll.findUnique({ where: { employeeId_payrollMonth_payrollYear: { employeeId, payrollMonth: month, payrollYear: year } } });
      if (slip && slip.paymentStatus !== 'pending') throw Object.assign(new Error('Salary for this month is already closed.'), { status: 409 });
      const basicSalary = slip?.basicSalary ?? salaryFor(employee, periodOf(year, month));
      const salaryAdvance = round2((slip?.salaryAdvance ?? 0) + amount);
      if (salaryAdvance > basicSalary) throw Object.assign(new Error('Total advances exceed this month’s basic salary.'), { status: 400 });
      await lockAccount(t, accountId);
      const account = await resolveAccount(t, { accountId });
      if (round2(await accountBalance(t, accountId)) < amount) throw Object.assign(new Error('Insufficient account balance.'), { status: 400 });
      const loans = await t.employeeLoan.findMany({ where: { employeeId, status: 'disbursed', remainingBalance: { gt: 0 } }, orderBy: [{ loanDate: 'asc' }, { createdAt: 'asc' }] });
      const { loanAdjustment, netSalary } = settlementPlan({ basicSalary, salaryAdvance, extraArrears: slip?.extraArrears ?? 0, bonus: slip?.bonus ?? 0, advanceCorrection: slip?.advanceCorrection ?? 0, manualLoan: slip?.manualLoan ?? null }, loans);
      const amounts = { salaryAdvance, loanAdjustment, netSalary };
      const payroll = slip ? await t.payroll.update({ where: { id: slip.id }, data: amounts })
        : await t.payroll.create({ data: { employeeId, payrollMonth: month, payrollYear: year, basicSalary,
          payrollNumber: await nextPayrollNumber(t, year, month), ...amounts } });
      const result = await t.salaryAdvance.create({ data: { id: requestId, payrollId: payroll.id, date, amount, accountId } });
      await recordMovement(t, { accountId, method: account.type, direction: 'out', amount, date, sourceType: 'salaryAdvance', sourceId: requestId,
        note: `${employee.employeeCode} · ${employee.name} · ${payroll.payrollNumber}` });
      return result;
    });
    res.status(201).json({ id: advance.id });
  } catch (error) {
    const e = error as { status?: number; message?: string };
    fail(res, e.status ?? 500, e.message ?? 'Salary advance failed.', 'SALARY_ADVANCE_FAILED');
  }
});

payroll.post('/generate', async (req: Request, res: Response) => {
  const parsed = parseMonthYear(req.body?.month, req.body?.year);
  if (!parsed) return fail(res, 400, 'Valid month (1-12) and year are required.', 'INVALID_PERIOD');
  const { month, year } = parsed;

  try {
    const result = await db.$transaction(async t => {
      await lockPayrollPeriod(t, year, month);
      const activeEmployees = await t.employee.findMany({
        where: { isActive: true },
        orderBy: { employeeCode: 'asc' },
        include: {
          salaryChanges: bySeq,
          loans: {
            where: { status: 'disbursed', remainingBalance: { gt: 0 } },
            orderBy: [{ loanDate: 'asc' }, { createdAt: 'asc' }],
          },
        },
      });
      if (activeEmployees.length === 0) {
        throw Object.assign(new Error('No active employees found.'), { status: 400, code: 'NO_ACTIVE_EMPLOYEES' });
      }

      const existing = await t.payroll.findMany({
        where: { payrollMonth: month, payrollYear: year },
        select: { employeeId: true },
      });
      const existingIds = new Set(existing.map(e => e.employeeId));
      const toGenerate = activeEmployees.filter(emp => !existingIds.has(emp.id));

      if (toGenerate.length === 0) {
        throw Object.assign(new Error('Payroll has already been generated for all active employees for this month.'), {
          status: 409,
          code: 'ALREADY_GENERATED',
        });
      }

      let createdCount = 0;
      for (const emp of toGenerate) {
        const basicSalary = salaryFor(emp, periodOf(year, month));
        const { totalAdjustment } = planLoanAdjustments(emp.loans, basicSalary);
        const netSalary = round2(Math.max(0, basicSalary - totalAdjustment));
        const payrollNumber = await nextPayrollNumber(t, year, month);
        await t.payroll.create({
          data: {
            payrollNumber,
            employeeId: emp.id,
            payrollMonth: month,
            payrollYear: year,
            basicSalary,
            loanAdjustment: totalAdjustment,
            netSalary,
            paymentStatus: 'pending',
          },
        });
        createdCount++;
      }

      return { createdCount, skippedCount: activeEmployees.length - createdCount };
    });

    const view = await fetchMonthlyPayrollView(month, year, false);
    res.status(201).json({ ...view, ...result });
  } catch (e) {
    const err = e as { status?: number; message?: string; code?: string };
    fail(res, err.status ?? 500, err.message ?? 'Could not generate payroll.', err.code ?? 'INTERNAL_ERROR');
  }
});

// ---------------------------------------------------------------------------
// 4. INDIVIDUAL SALARY PAYMENT & PAY ALL (ATOMIC TRANSACTIONS)
// ---------------------------------------------------------------------------

async function executePayrollPaymentInTx(
  t: TxClient,
  payrollId: string,
  account: { id: string; name: string; type: string },
  paymentDate: string,
  batchId?: string,
) {
  const record = await t.payroll.findUnique({
    where: { id: payrollId },
    include: { employee: true },
  });
  if (!record) throw Object.assign(new Error('Payroll record not found.'), { status: 404, code: 'NOT_FOUND' });
  if (record.paymentStatus === 'paid') throw Object.assign(new Error('Salary has already been paid.'), { status: 409, code: 'ALREADY_PAID' });
  if (record.paymentStatus !== 'pending') throw Object.assign(new Error('Only pending payroll records can be paid.'), { status: 400, code: 'INVALID_STATUS' });

  if (record.salaryAdvance > 0 && await t.salaryAdvance.count({ where: { payrollId, date: { gt: paymentDate } } })) {
    throw Object.assign(new Error('Payment date cannot precede a salary advance.'), { status: 400 });
  }

  // Re-evaluate live active loans FIFO inside the transaction so loan balances
  // are never over-deducted even if loans changed since payroll generation.
  const activeLoans = await t.employeeLoan.findMany({
    where: { employeeId: record.employeeId, status: 'disbursed', remainingBalance: { gt: 0 } },
    orderBy: [{ loanDate: 'asc' }, { createdAt: 'asc' }],
  });

  const { loanAdjustment: totalAdjustment, allocations, netSalary } = settlementPlan(record, activeLoans);
  const paymentVoucherNo = await nextPaymentVoucherNo(t, record.payrollYear, record.payrollMonth);

  let paymentReference: string | null = null;
  if (netSalary > 0) {
    await recordMovement(t, {
      accountId: account.id,
      method: account.type,
      direction: 'out',
      amount: netSalary,
      date: paymentDate,
      sourceType: 'payrollPayment',
      sourceId: record.id,
      note: `${paymentVoucherNo} · ${record.employee.employeeCode} ${record.employee.name} (${record.payrollYear}-${String(record.payrollMonth).padStart(2, '0')})`,
    });
    const movement = await t.moneyMovement.findUnique({
      where: { sourceType_sourceId: { sourceType: 'payrollPayment', sourceId: record.id } },
      select: { transactionNo: true },
    });
    paymentReference = movement?.transactionNo ?? null;
  }

  for (const alloc of allocations) {
    const loan = activeLoans.find(l => l.id === alloc.loanId)!;
    const newTotalAdjusted = round2(loan.totalAdjusted + alloc.amount);
    const newRemaining = round2(Math.max(0, loan.loanAmount - newTotalAdjusted));
    const newStatus = newRemaining <= 0.005 ? 'completed' : 'disbursed';

    await t.employeeLoan.update({
      where: { id: loan.id },
      data: {
        totalAdjusted: newTotalAdjusted,
        remainingBalance: newRemaining <= 0.005 ? 0 : newRemaining,
        status: newStatus,
      },
    });

    await t.employeeLoanAdjustment.create({
      data: {
        employeeId: record.employeeId,
        employeeLoanId: loan.id,
        payrollId: record.id,
        installmentAmount: alloc.amount,
        adjustmentDate: paymentDate,
        accountingReference: paymentVoucherNo,
      },
    });
  }

  return t.payroll.update({
    where: { id: record.id },
    data: {
      loanAdjustment: totalAdjustment,
      netSalary,
      paymentStatus: 'paid',
      paymentAccountId: account.id,
      paymentDate,
      paymentVoucherNo,
      paymentReference,
      batchId: batchId ?? null,
    },
    include: {
      employee: { select: { id: true, employeeCode: true, name: true, phone: true, address: true, isActive: true } },
      paymentAccount: { select: { id: true, name: true, type: true } },
      loanAdjustments: {
        include: { employeeLoan: { select: { id: true, loanNumber: true, invoiceNumber: true, remainingBalance: true } } },
      },
    },
  });
}

payroll.post('/:id/pay', async (req: Request, res: Response) => {
  const id = String(req.params.id);
  const paymentAccountId = typeof req.body?.paymentAccountId === 'string' ? req.body.paymentAccountId.trim() : '';
  const paymentDate = validDate(req.body?.paymentDate) ? req.body.paymentDate : businessToday();

  if (!paymentAccountId) return fail(res, 400, 'Payment account is required.', 'INVALID_ACCOUNT');

  try {
    await seedChart();
    const paid = await db.$transaction(async t => {
      const period = await t.payroll.findUnique({ where: { id }, select: { payrollYear: true, payrollMonth: true } });
      if (!period) throw Object.assign(new Error('Payroll record not found.'), { status: 404 });
      await lockPayrollPeriod(t, period.payrollYear, period.payrollMonth);
      await lockAccount(t, paymentAccountId);

      const account = await t.moneyAccount.findUnique({ where: { id: paymentAccountId } });
      if (!account || !account.active) throw Object.assign(new Error('Selected account is unavailable.'), { status: 400, code: 'ACCOUNT_UNAVAILABLE' });
      if (!isAccountType(account.type)) throw Object.assign(new Error('Only cash and bank accounts can be used.'), { status: 400, code: 'ACCOUNT_UNAVAILABLE' });

      const current = await t.payroll.findUnique({ where: { id } });
      if (!current) throw Object.assign(new Error('Payroll record not found.'), { status: 404, code: 'NOT_FOUND' });
      if (current.paymentStatus === 'paid') throw Object.assign(new Error('Salary has already been paid.'), { status: 409, code: 'ALREADY_PAID' });
      if (current.paymentStatus !== 'pending') throw Object.assign(new Error('Only pending payroll records can be paid.'), { status: 400, code: 'INVALID_STATUS' });

      const activeLoans = await t.employeeLoan.findMany({
        where: { employeeId: current.employeeId, status: 'disbursed', remainingBalance: { gt: 0 } },
        orderBy: [{ loanDate: 'asc' }, { createdAt: 'asc' }],
      });
      const { netSalary: requiredNet } = settlementPlan(current, activeLoans);

      if (requiredNet > 0) {
        const available = round2(await accountBalance(t, paymentAccountId));
        if (available < requiredNet) {
          throw Object.assign(new Error(`Insufficient account balance. Available: ৳${available.toFixed(2)}, Required: ৳${requiredNet.toFixed(2)}`), {
            status: 400,
            code: 'INSUFFICIENT_FUNDS',
            available,
            required: requiredNet,
          });
        }
      }

      return executePayrollPaymentInTx(t, id, account, paymentDate);
    });

    res.json({ ...paid, salaryAdvance: round2(paid.salaryAdvance + paid.advanceCorrection) });
  } catch (e) {
    const err = e as { status?: number; message?: string; code?: string; available?: number; required?: number };
    fail(res, err.status ?? 500, err.message ?? 'Salary payment failed.', err.code ?? 'INTERNAL_ERROR',
      err.available !== undefined ? { available: err.available, required: err.required } : undefined);
  }
});

payroll.post('/pay-all', async (req: Request, res: Response) => {
  const parsed = parseMonthYear(req.body?.month, req.body?.year);
  if (!parsed) return fail(res, 400, 'Valid month (1-12) and year are required.', 'INVALID_PERIOD');
  const { month, year } = parsed;
  const paymentAccountId = typeof req.body?.paymentAccountId === 'string' ? req.body.paymentAccountId.trim() : '';
  const paymentDate = validDate(req.body?.paymentDate) ? req.body.paymentDate : businessToday();
  const requestId = typeof req.body?.requestId === 'string' && req.body.requestId.trim().length >= 8 ? req.body.requestId.trim() : undefined;

  if (!paymentAccountId) return fail(res, 400, 'Payment account is required.', 'INVALID_ACCOUNT');

  try {
    await seedChart();
    const batchResult = await db.$transaction(async t => {
      await lockPayrollPeriod(t, year, month);
      if (requestId) {
        const existingBatch = await t.payrollPaymentBatch.findUnique({ where: { requestId } });
        if (existingBatch) return { batch: existingBatch, paidCount: existingBatch.totalEmployees, totalPaid: existingBatch.totalAmount };
      }

      await lockAccount(t, paymentAccountId);
      const account = await t.moneyAccount.findUnique({ where: { id: paymentAccountId } });
      if (!account || !account.active) throw Object.assign(new Error('Selected account is unavailable.'), { status: 400, code: 'ACCOUNT_UNAVAILABLE' });
      if (!isAccountType(account.type)) throw Object.assign(new Error('Only cash and bank accounts can be used.'), { status: 400, code: 'ACCOUNT_UNAVAILABLE' });

      const pending = await t.payroll.findMany({
        where: { payrollMonth: month, payrollYear: year, paymentStatus: 'pending' },
        orderBy: [{ employee: { employeeCode: 'asc' } }],
      });
      if (pending.length === 0) {
        throw Object.assign(new Error('No pending payroll records found for this month.'), { status: 400, code: 'NO_PENDING_PAYROLL' });
      }

      // Pre-compute exact required net salary across all pending employees
      let totalRequiredNet = 0;
      for (const rec of pending) {
        const activeLoans = await t.employeeLoan.findMany({
          where: { employeeId: rec.employeeId, status: 'disbursed', remainingBalance: { gt: 0 } },
          orderBy: [{ loanDate: 'asc' }, { createdAt: 'asc' }],
        });
        totalRequiredNet = round2(totalRequiredNet + settlementPlan(rec, activeLoans).netSalary);
      }

      if (totalRequiredNet > 0) {
        const available = round2(await accountBalance(t, paymentAccountId));
        if (available < totalRequiredNet) {
          throw Object.assign(new Error(`Insufficient account balance. Available: ৳${available.toFixed(2)}, Required: ৳${totalRequiredNet.toFixed(2)}`), {
            status: 400,
            code: 'INSUFFICIENT_FUNDS',
            available,
            required: totalRequiredNet,
          });
        }
      }

      const batchNumber = await nextBatchNumber(t, year, month);
      const batch = await t.payrollPaymentBatch.create({
        data: {
          batchNumber,
          payrollMonth: month,
          payrollYear: year,
          paymentDate,
          paymentAccountId: account.id,
          totalAmount: totalRequiredNet,
          totalEmployees: pending.length,
          status: 'completed',
          requestId: requestId ?? null,
        },
      });

      let actualTotalPaid = 0;
      for (const rec of pending) {
        const paidRec = await executePayrollPaymentInTx(t, rec.id, account, paymentDate, batch.id);
        actualTotalPaid = round2(actualTotalPaid + paidRec.netSalary);
      }

      const finalBatch = actualTotalPaid !== batch.totalAmount
        ? await t.payrollPaymentBatch.update({ where: { id: batch.id }, data: { totalAmount: actualTotalPaid } })
        : batch;

      return { batch: finalBatch, paidCount: pending.length, totalPaid: actualTotalPaid };
    });

    const view = await fetchMonthlyPayrollView(month, year, false);
    res.json({ ...view, ...batchResult });
  } catch (e) {
    const err = e as { status?: number; message?: string; code?: string; available?: number; required?: number };
    fail(res, err.status ?? 500, err.message ?? 'Bulk salary payment failed.', err.code ?? 'INTERNAL_ERROR',
      err.available !== undefined ? { available: err.available, required: err.required } : undefined);
  }
});
