import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  ActivityIndicator,
  Modal,
  Platform,
  ScrollView,
  Switch,
  Text,
  TextInput,
  TouchableOpacity,
  View,
  useWindowDimensions,
} from 'react-native';
import {
  api,
  type EmployeeLoanRow,
  type EmployeeRow,
  type PayrollMonthlyRes,
  type PayrollRecordRow,
  type SalaryChangesRes,
} from '../api';
import { useApp, today } from '../store';
import { color, ListTable, Screen, useMoney } from '../ui';
import { toBnDigits, toEnDigits } from '../bn';
import { AppIcon, icons } from '../icons';
import { showEntryError } from '../entryDialog';
import { downloadReportXLSX, printedAtStamp, type ReportDoc } from '../report';
import {
  formatMonthYear,
  previewEmployeeLoanVoucher,
  previewPayrollHistoryA4,
  previewSalaryPaymentVoucher,
  printEmployeeLoanVoucher,
  printPayrollHistoryA4,
  printSalaryPaymentVoucher,
} from '../payrollPrint';

// The browser sizes each column from its heading and all of its rendered values.
const monthlyPayrollTableCss = `
  #monthly-payroll-table {
    display: table;
    table-layout: auto;
    border-collapse: collapse;
    flex: none;
    min-width: 100% !important;
    width: auto !important;
  }
  #monthly-payroll-table > div { display: table-row; }
  #monthly-payroll-table > div > div {
    display: table-cell;
    width: auto !important;
    min-width: 0 !important;
    vertical-align: middle;
    padding: 8px 6px;
    white-space: nowrap;
  }
  #monthly-payroll-table > div > div:nth-child(4),
  #monthly-payroll-table > div > div:nth-child(5) { width: 1% !important; }
  #monthly-payroll-table > div > div:first-child { padding-left: 12px; }
  #monthly-payroll-table > div > div:last-child { padding-right: 12px; }
  #monthly-payroll-table > div > div:nth-child(3) {
    white-space: normal;
    overflow-wrap: anywhere;
    max-width: 20ch;
  }
`;

const todayISO = today;

const makeRequestId = (prefix: string) =>
  `${prefix}-${Date.now()}-${Math.random().toString(36).slice(2, 10)}`;

const MONTHS = [
  { value: 1, en: 'January', bn: 'জানুয়ারি' },
  { value: 2, en: 'February', bn: 'ফেব্রুয়ারি' },
  { value: 3, en: 'March', bn: 'মার্চ' },
  { value: 4, en: 'April', bn: 'এপ্রিল' },
  { value: 5, en: 'May', bn: 'মে' },
  { value: 6, en: 'June', bn: 'জুন' },
  { value: 7, en: 'July', bn: 'জুলাই' },
  { value: 8, en: 'August', bn: 'আগস্ট' },
  { value: 9, en: 'September', bn: 'সেপ্টেম্বর' },
  { value: 10, en: 'October', bn: 'অক্টোবর' },
  { value: 11, en: 'November', bn: 'নভেম্বর' },
  { value: 12, en: 'December', bn: 'ডিসেম্বর' },
];

type PayrollAmount = 'bonus' | 'salaryArrears' | 'salaryAdvance' | 'loanAdjustment';
type PayrollDraft = Partial<Record<PayrollAmount, string>>;

type SectionTab = 'payroll' | 'employees' | 'loans' | 'arrears' | 'advances';

function LabeledInput({
  label,
  value,
  onChangeText,
  placeholder,
  keyboardType,
  multiline,
  editable = true,
}: {
  label: string;
  value: string;
  onChangeText: (v: string) => void;
  placeholder?: string;
  keyboardType?: 'default' | 'numeric' | 'phone-pad';
  multiline?: boolean;
  editable?: boolean;
}) {
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={{ fontSize: 13, fontWeight: '700', color: color.text, marginBottom: 5 }}>{label}</Text>
      <TextInput
        value={value}
        onChangeText={onChangeText}
        placeholder={placeholder}
        placeholderTextColor={color.muted}
        keyboardType={keyboardType}
        multiline={multiline}
        editable={editable}
        style={{
          minHeight: multiline ? 72 : 42,
          borderWidth: 1,
          borderColor: color.line,
          borderRadius: 10,
          paddingHorizontal: 12,
          paddingVertical: multiline ? 10 : 8,
          fontSize: 14,
          color: editable ? color.text : color.muted,
          backgroundColor: editable ? '#FFFFFF' : '#F8FAFC',
          textAlignVertical: multiline ? 'top' : 'center',
        }}
      />
    </View>
  );
}

function LabeledDate({ label, value, onChange }: { label: string; value: string; onChange: (v: string) => void }) {
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={{ fontSize: 13, fontWeight: '700', color: color.text, marginBottom: 5 }}>{label}</Text>
      {Platform.OS === 'web' ? (
        <input
          type="date"
          value={value}
          onChange={e => onChange(e.target.value)}
          style={{
            height: 42,
            width: '100%',
            borderRadius: 10,
            border: `1px solid ${color.line}`,
            padding: '0 12px',
            fontSize: 14,
            color: color.text,
            backgroundColor: '#FFFFFF',
            boxSizing: 'border-box',
          }}
        />
      ) : (
        <TextInput
          value={value}
          onChangeText={onChange}
          placeholder="YYYY-MM-DD"
          placeholderTextColor={color.muted}
          style={{ height: 42, borderWidth: 1, borderColor: color.line, borderRadius: 10, paddingHorizontal: 12, fontSize: 14, color: color.text }}
        />
      )}
    </View>
  );
}

function LabeledSelect({
  label,
  value,
  options,
  onSelect,
  placeholder,
}: {
  label: string;
  value: string;
  options: { value: string; label: string; subtitle?: string }[];
  onSelect: (v: string) => void;
  placeholder?: string;
}) {
  return (
    <View style={{ marginBottom: 12 }}>
      <Text style={{ fontSize: 13, fontWeight: '700', color: color.text, marginBottom: 5 }}>{label}</Text>
      {Platform.OS === 'web' ? (
        <select
          value={value}
          onChange={e => onSelect(e.target.value)}
          style={{
            height: 42,
            width: '100%',
            borderRadius: 10,
            border: `1px solid ${color.line}`,
            padding: '0 12px',
            fontSize: 14,
            color: color.text,
            backgroundColor: '#FFFFFF',
            boxSizing: 'border-box',
          }}
        >
          <option value="">{placeholder || 'Select...'}</option>
          {options.map(opt => (
            <option key={opt.value} value={opt.value}>
              {opt.subtitle ? `${opt.label} (${opt.subtitle})` : opt.label}
            </option>
          ))}
        </select>
      ) : (
        <View style={{ gap: 6 }}>
          {options.map(opt => (
            <TouchableOpacity
              key={opt.value}
              onPress={() => onSelect(opt.value)}
              style={{
                padding: 10,
                borderRadius: 10,
                borderWidth: 1,
                borderColor: value === opt.value ? color.primary : color.line,
                backgroundColor: value === opt.value ? '#EFF6FF' : '#FFFFFF',
              }}
            >
              <Text style={{ fontSize: 13, fontWeight: '700', color: color.text }}>{opt.label}</Text>
              {opt.subtitle ? <Text style={{ fontSize: 11, color: color.muted }}>{opt.subtitle}</Text> : null}
            </TouchableOpacity>
          ))}
        </View>
      )}
    </View>
  );
}

/** Raise or cut a salary from a chosen month, with the employee's salary history. */
function SalaryChangeModal({ employee, onClose, onSaved }: { employee: EmployeeRow; onClose: () => void; onSaved: (message: string) => Promise<void> }) {
  const { lang } = useApp();
  const L = (en: string, bn: string) => (lang === 'bn' ? bn : en);
  const money = useMoney();
  const periodLabel = (period: number) => formatMonthYear(period % 100, Math.floor(period / 100), lang);
  const [nowYear, nowMonth] = today().split('-').map(Number);
  const [data, setData] = useState<SalaryChangesRes | null>(null);
  const [type, setType] = useState<'increment' | 'decrement'>('increment');
  const [amount, setAmount] = useState('');
  const [period, setPeriod] = useState('');
  const [note, setNote] = useState('');
  const [error, setError] = useState('');
  const [saving, setSaving] = useState(false);
  const [confirmCancel, setConfirmCancel] = useState(false);
  const [requestId, setRequestId] = useState(() => makeRequestId('salary'));

  useEffect(() => {
    api.salaryChanges(employee.id).then(res => {
      setData(res);
      setPeriod(String(Math.max(nowYear * 100 + nowMonth, res.earliestPeriod ?? 0)));
    }, e => setError(e?.message || 'Could not load salary history.'));
  }, [employee.id]);

  // From a year back (or the first month still open) to two years ahead.
  const periods: { value: string; label: string }[] = [];
  if (data) {
    const last = Math.max(nowYear * 12 + nowMonth + 23, data.earliestPeriod ? Math.floor(data.earliestPeriod / 100) * 12 + (data.earliestPeriod % 100) - 1 : 0);
    for (let i = nowYear * 12 + nowMonth - 13; i <= last; i++) {
      const value = Math.floor(i / 12) * 100 + (i % 12) + 1;
      if (value >= (data.earliestPeriod ?? 0)) periods.push({ value: String(value), label: periodLabel(value) });
    }
  }
  const value = Number(toEnDigits(amount).trim());
  const validAmount = Number.isFinite(value) && value > 0;
  const newSalary = data && validAmount ? Math.round((data.latestSalary + (type === 'increment' ? value : -value)) * 100) / 100 : null;
  const canSave = !!period && newSalary !== null && newSalary > 0 && !saving;
  // A retry of the same entry keeps its id; an edited entry is a new request.
  const edit = <T,>(set: (v: T) => void) => (v: T) => { set(v); setError(''); setRequestId(makeRequestId('salary')); };

  const run = async (work: () => Promise<string>) => {
    setSaving(true);
    setError('');
    try {
      await onSaved(await work());
    } catch (e: any) {
      setError(e?.message || 'Salary change failed.');
      setSaving(false);
    }
  };
  const save = () => run(async () => {
    const p = Number(period);
    const saved = await api.createSalaryChange(employee.id, { type, amount: value, month: p % 100, year: Math.floor(p / 100), note: note.trim() || undefined, requestId });
    return L(`${employee.name}: salary is ${money(saved.newSalary)} from ${periodLabel(p)}.`, `${employee.name}: ${periodLabel(p)} থেকে বেতন ${money(saved.newSalary)}।`);
  });
  const cancelLatest = () => run(async () => {
    await api.cancelSalaryChange(employee.id, data!.changes[0].id);
    return L('Salary change cancelled.', 'বেতন পরিবর্তন বাতিল হয়েছে।');
  });

  return (
    <Modal visible transparent animationType="fade" onRequestClose={() => !saving && onClose()}>
      <View style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'center', alignItems: 'center', padding: 16 }}>
        <View testID="salary-change-modal" style={{ width: '100%', maxWidth: 520, maxHeight: '92%', backgroundColor: '#FFFFFF', borderRadius: 16, overflow: 'hidden' }}>
          <View style={{ backgroundColor: color.primary, paddingHorizontal: 18, paddingVertical: 14, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
            <Text style={{ fontSize: 17, fontWeight: '800', color: '#FFFFFF' }}>{L('Change salary', 'বেতন পরিবর্তন')} · {employee.employeeCode} {employee.name}</Text>
            <TouchableOpacity disabled={saving} onPress={onClose} accessibilityLabel={L('Close', 'বন্ধ করুন')}><AppIcon name={icons.cancel} size={22} iconColor="#FFFFFF" /></TouchableOpacity>
          </View>
          <ScrollView contentContainerStyle={{ padding: 18 }}>
            {error ? <Text accessibilityRole="alert" style={{ color: '#B91C1C', fontWeight: '700', marginBottom: 12 }}>{error}</Text> : null}
            {!data ? (error ? null : <ActivityIndicator color={color.primary} />) : <>
              <View style={{ flexDirection: 'row', gap: 8, marginBottom: 12 }}>
                {([['increment', L('Increment (+)', 'বৃদ্ধি (+)'), '#15803D'], ['decrement', L('Decrement (−)', 'হ্রাস (−)'), '#B91C1C']] as const).map(([key, label, tint]) => (
                  <TouchableOpacity key={key} testID={`salary-${key}`} accessibilityRole="radio" accessibilityState={{ checked: type === key }} onPress={() => edit(setType)(key)}
                    style={{ flex: 1, alignItems: 'center', paddingVertical: 11, borderRadius: 10, borderWidth: 1, borderColor: type === key ? tint : color.line, backgroundColor: type === key ? tint : '#FFFFFF' }}>
                    <Text style={{ fontWeight: '700', color: type === key ? '#FFFFFF' : color.text }}>{label}</Text>
                  </TouchableOpacity>
                ))}
              </View>
              <LabeledInput label={`${L('Amount (৳)', 'পরিমাণ (৳)')} *`} value={amount} onChangeText={edit(setAmount)} keyboardType="numeric" placeholder="500" />
              <LabeledSelect label={`${L('Applies from', 'যে মাস থেকে কার্যকর')} *`} value={period} options={periods} onSelect={edit(setPeriod)} placeholder={L('Select month', 'মাস নির্বাচন করুন')} />
              <LabeledInput label={L('Reason (optional)', 'কারণ (ঐচ্ছিক)')} value={note} onChangeText={edit(setNote)} />
              <View testID="salary-preview" style={{ backgroundColor: '#F8FAFC', borderRadius: 10, borderWidth: 1, borderColor: color.line, padding: 12, marginBottom: 12 }}>
                <Text style={{ fontSize: 14, fontWeight: '700', color: newSalary !== null && newSalary <= 0 ? '#B91C1C' : color.text }}>
                  {newSalary === null ? `${L('Salary', 'বেতন')}: ${money(data.latestSalary)}`
                    : newSalary <= 0 ? L('The new salary must be above zero.', 'নতুন বেতন ০-এর বেশি হতে হবে।')
                      : `${money(data.latestSalary)} ${type === 'increment' ? '+' : '−'} ${money(value)} = ${money(newSalary)}`}
                </Text>
                <Text style={{ fontSize: 12, color: color.muted, marginTop: 4 }}>{L('Unpaid payrolls from this month are recalculated. Paid months do not change.', 'এই মাস থেকে অপরিশোধিত বেতন নতুন করে হিসাব হবে। পরিশোধিত মাস বদলাবে না।')}</Text>
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10 }}>
                <TouchableOpacity disabled={saving} onPress={onClose} style={{ paddingHorizontal: 18, paddingVertical: 11, borderRadius: 10, backgroundColor: '#F1F5F9' }}><Text style={{ fontWeight: '700', color: color.text }}>{L('Close', 'বন্ধ করুন')}</Text></TouchableOpacity>
                <TouchableOpacity testID="salary-save" disabled={!canSave} onPress={save} style={{ paddingHorizontal: 20, paddingVertical: 11, borderRadius: 10, backgroundColor: color.primary, opacity: canSave ? 1 : 0.5 }}><Text style={{ fontWeight: '700', color: '#FFFFFF' }}>{saving ? L('Saving...', 'সংরক্ষণ হচ্ছে...') : L('Save', 'সংরক্ষণ করুন')}</Text></TouchableOpacity>
              </View>

              <Text style={{ fontSize: 14, fontWeight: '800', color: color.text, marginTop: 18, marginBottom: 8 }}>{L('Salary history', 'বেতন পরিবর্তনের ইতিহাস')}</Text>
              {data.changes.length === 0 ? <Text style={{ fontSize: 13, color: color.muted }}>{L('No salary changes yet.', 'এখনো কোনো পরিবর্তন নেই।')}</Text> : data.changes.map((c, i) => {
                const diff = Math.round((c.newSalary - c.previousSalary) * 100) / 100;
                return (
                  <View key={c.id} testID="salary-history-row" style={{ padding: 10, borderRadius: 10, borderWidth: 1, borderColor: color.line, marginBottom: 8, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 13, fontWeight: '700', color: color.text }}>{periodLabel(c.effectivePeriod)} · <Text style={{ color: diff >= 0 ? '#15803D' : '#B91C1C' }}>{diff >= 0 ? '+' : '−'}{money(Math.abs(diff))}</Text></Text>
                      <Text style={{ fontSize: 12, color: color.muted, marginTop: 3 }}>{money(c.previousSalary)} → {money(c.newSalary)}{c.note ? ` · ${c.note}` : ''}</Text>
                    </View>
                    {i === 0 && data.canCancelLatest ? (
                      <TouchableOpacity testID="salary-cancel-latest" disabled={saving} onPress={() => (confirmCancel ? cancelLatest() : setConfirmCancel(true))} style={{ paddingHorizontal: 9, paddingVertical: 6, borderRadius: 7, backgroundColor: confirmCancel ? '#B91C1C' : '#FEF2F2' }}>
                        <Text style={{ fontSize: 12, fontWeight: '600', color: confirmCancel ? '#FFFFFF' : '#B91C1C' }}>{confirmCancel ? L('Confirm cancel', 'বাতিল নিশ্চিত করুন') : L('Cancel change', 'বাতিল করুন')}</Text>
                      </TouchableOpacity>
                    ) : null}
                  </View>
                );
              })}
            </>}
          </ScrollView>
        </View>
      </View>
    </Modal>
  );
}

export function PayrollDashboard() {
  const { lang, business, moneyAccounts, refresh: refreshApp } = useApp();
  const isBn = lang === 'bn';
  const L = useCallback((en: string, bn: string) => (isBn ? bn : en), [isBn]);
  const money = useMoney();
  const numStr = useCallback((v: number | string | null | undefined) => {
    const s = v === null || v === undefined ? '' : String(v);
    return isBn ? toBnDigits(s) : s;
  }, [isBn]);
  const errDialog = useCallback((_title: string, message: string) => showEntryError(lang, message), [lang]);

  // Payroll month starts on the working date's month.
  const now = useMemo(() => new Date(`${today()}T00:00:00`), []);
  const [month, setMonth] = useState<number>(now.getMonth() + 1);
  const [year, setYear] = useState<number>(now.getFullYear());
  const [activeTab, setActiveTab] = useState<SectionTab>('payroll');

  const [employees, setEmployees] = useState<EmployeeRow[]>([]);
  const [loans, setLoans] = useState<EmployeeLoanRow[]>([]);
  const [savedMonthly, setMonthly] = useState<PayrollMonthlyRes | null>(null);
  const [drafts, setDrafts] = useState<Record<string, PayrollDraft>>({});
  const { width: windowWidth } = useWindowDimensions();
  // Phones and small tablets get one card per employee instead of the wide table.
  const compactPayroll = windowWidth < 900;
  const [savingAmounts, setSavingAmounts] = useState(false);
  const monthly = useMemo(() => {
    if (!savedMonthly) return null;
    const summary = { ...savedMonthly.summary };
    const records = savedMonthly.records.map(record => {
      const draft = drafts[record.id];
      if (!draft || record.paymentStatus !== 'pending') return record;
      const amount = (key: PayrollAmount) => Number(draft[key] ?? record[key] ?? 0);
      const bonus = amount('bonus');
      const salaryArrears = amount('salaryArrears');
      const salaryAdvance = amount('salaryAdvance');
      const loanAdjustment = amount('loanAdjustment');
      const netWithArrears = Math.round((record.basicSalary + salaryArrears + bonus - salaryAdvance - loanAdjustment) * 100) / 100;
      const diff = netWithArrears - (record.netWithArrears ?? record.netSalary);
      const extraArrears = draft.salaryArrears === undefined ? record.extraArrears ?? 0
        : Math.max(0, salaryArrears - (record.previousUnpaidSalary ?? 0));
      const arrearsDiff = salaryArrears - extraArrears - (record.salaryArrears ?? 0) + (record.extraArrears ?? 0);
      summary.totalSalaryArrears = (summary.totalSalaryArrears ?? 0) + arrearsDiff;
      summary.totalSalaryAdvance = (summary.totalSalaryAdvance ?? 0) + salaryAdvance - (record.salaryAdvance ?? 0);
      summary.totalLoanAdjustment += loanAdjustment - record.loanAdjustment;
      summary.totalNetSalary += diff - arrearsDiff;
      summary.totalPending += diff - arrearsDiff;
      return { ...record, bonus, salaryArrears, extraArrears, salaryAdvance, loanAdjustment, netWithArrears, netSalary: netWithArrears - salaryArrears + extraArrears };
    });
    return { ...savedMonthly, records, summary };
  }, [savedMonthly, drafts]);
  const [loading, setLoading] = useState<boolean>(true);
  const [busy, setBusy] = useState<boolean>(false);
  const [notice, setNotice] = useState<{ kind: 'success' | 'info' | 'error'; text: string } | null>(null);

  // Employee list filters
  const [empSearch, setEmpSearch] = useState('');
  const [showInactiveEmp, setShowInactiveEmp] = useState(true);
  const [loanFilter, setLoanFilter] = useState<'all' | 'disbursed' | 'completed'>('all');

  // Add / Edit Employee modal
  const [empModalOpen, setEmpModalOpen] = useState(false);
  const [editingEmp, setEditingEmp] = useState<EmployeeRow | null>(null);
  const [empName, setEmpName] = useState('');
  const [empPhone, setEmpPhone] = useState('');
  const [empAddress, setEmpAddress] = useState('');
  const [empSalary, setEmpSalary] = useState('');
  const [empActive, setEmpActive] = useState(true);
  const [empSaving, setEmpSaving] = useState(false);

  // Salary increment / decrement modal
  const [salaryEmp, setSalaryEmp] = useState<EmployeeRow | null>(null);

  // View Employee modal
  const [viewingEmp, setViewingEmp] = useState<EmployeeRow | null>(null);

  const [advanceForm, setAdvanceForm] = useState<{ employeeId: string; accountId: string; amount: string; requestId: string } | null>(null);
  const [advanceSaving, setAdvanceSaving] = useState(false);
  const advanceEmployee = employees.find(e => e.id === advanceForm?.employeeId);
  const employeesWithAdvances = employees.filter(e => e.currentSalaryAdvance > 0);

  // Employee Loan modal
  const [loanModalOpen, setLoanModalOpen] = useState(false);
  const [loanEmpId, setLoanEmpId] = useState('');
  const [loanDate, setLoanDate] = useState(todayISO());
  const [loanAmount, setLoanAmount] = useState('');
  const [loanAccountId, setLoanAccountId] = useState('');
  const [loanInstallment, setLoanInstallment] = useState('');
  const [loanDesc, setLoanDesc] = useState('');
  const [loanRequestId, setLoanRequestId] = useState('');
  const [loanSaving, setLoanSaving] = useState(false);
  const [createdLoanVoucher, setCreatedLoanVoucher] = useState<EmployeeLoanRow | null>(null);

  // Individual Pay modal
  const [payingRecord, setPayingRecord] = useState<PayrollRecordRow | null>(null);
  const [payAccountId, setPayAccountId] = useState('');
  const [payDate, setPayDate] = useState(todayISO());
  const [paySaving, setPaySaving] = useState(false);
  const [paidVoucher, setPaidVoucher] = useState<PayrollRecordRow | null>(null);

  // Pay All modal
  const [payAllOpen, setPayAllOpen] = useState(false);
  const [payAllAccountId, setPayAllAccountId] = useState('');
  const [payAllDate, setPayAllDate] = useState(todayISO());
  const [payAllRequestId, setPayAllRequestId] = useState('');
  const [payAllSaving, setPayAllSaving] = useState(false);

  // Payroll record details modal
  const [detailRecord, setDetailRecord] = useState<PayrollRecordRow | null>(null);

  // Payroll History modal
  const [historyOpen, setHistoryOpen] = useState(false);
  const [histMonth, setHistMonth] = useState<number>(now.getMonth() + 1);
  const [histYear, setHistYear] = useState<number>(now.getFullYear());
  const [histData, setHistData] = useState<PayrollMonthlyRes | null>(null);
  const [histLoading, setHistLoading] = useState(false);

  const activeMoneyAccounts = useMemo(
    () => moneyAccounts.filter(a => a.active),
    [moneyAccounts],
  );

  const advanceAccount = activeMoneyAccounts.find(account => account.id === advanceForm?.accountId);
  const advanceAmount = Number(toEnDigits(advanceForm?.amount ?? ''));
  const hasAdvanceLimit = Number.isFinite(advanceEmployee?.advanceAvailable) && Number.isFinite(advanceEmployee?.currentSalaryAdvance);
  const insufficientAdvanceFunds = advanceAccount && (advanceAccount.balance <= 0 || advanceAmount > advanceAccount.balance);

  const yearOptions = useMemo(() => {
    const cur = new Date().getFullYear();
    const list: number[] = [];
    for (let y = cur - 3; y <= cur + 2; y++) list.push(y);
    return list;
  }, []);

  const flash = useCallback((kind: 'success' | 'info' | 'error', text: string) => {
    setNotice({ kind, text });
  }, []);

  const loadAll = useCallback(async (m = month, y = year) => {
    setLoading(true);
    try {
      const [emps, lns, mon] = await Promise.all([
        api.payrollEmployees(),
        api.payrollLoans(),
        api.payrollMonthly(m, y),
      ]);
      setEmployees(emps);
      setLoans(lns);
      setMonthly(mon);
    } catch (e: any) {
      errDialog(L('Load Failed', 'তথ্য লোড করা যায়নি'), e?.message || 'Could not load payroll data.');
    } finally {
      setLoading(false);
    }
  }, [month, year, L]);

  useEffect(() => {
    loadAll(month, year);
  }, [month, year, loadAll]);

  // Default account selection when accounts load
  useEffect(() => {
    if (activeMoneyAccounts.length > 0) {
      const firstId = activeMoneyAccounts[0].id;
      if (!loanAccountId) setLoanAccountId(firstId);
      if (!payAccountId) setPayAccountId(firstId);
      if (!payAllAccountId) setPayAllAccountId(firstId);
    }
  }, [activeMoneyAccounts, loanAccountId, payAccountId, payAllAccountId]);

  const loadHistory = useCallback(async (m: number, y: number) => {
    setHistLoading(true);
    try {
      const data = await api.payrollHistory(m, y);
      setHistData(data);
    } catch (e: any) {
      errDialog(L('History Error', 'ইতিহাস লোড ব্যর্থ'), e?.message || 'Could not load payroll history.');
    } finally {
      setHistLoading(false);
    }
  }, [L]);

  const openHistory = () => {
    setHistMonth(month);
    setHistYear(year);
    setHistoryOpen(true);
    loadHistory(month, year);
  };

  // --- Employee CRUD ---
  const openAddEmployee = () => {
    setEditingEmp(null);
    setEmpName('');
    setEmpPhone('');
    setEmpAddress('');
    setEmpSalary('');
    setEmpActive(true);
    setEmpModalOpen(true);
  };

  const openEditEmployee = (emp: EmployeeRow) => {
    setEditingEmp(emp);
    setEmpName(emp.name);
    setEmpPhone(emp.phone);
    setEmpAddress(emp.address || '');
    setEmpSalary(String(emp.basicSalary));
    setEmpActive(emp.isActive);
    setEmpModalOpen(true);
  };

  const saveEmployee = async () => {
    const name = empName.trim();
    const phone = empPhone.trim();
    const salaryNum = Number(empSalary);
    if (!name) return errDialog(L('Validation Error', 'তথ্য ত্রুটি'), L('Employee name is required.', 'কর্মচারীর নাম আবশ্যক।'));
    if (!phone || !/^[+0-9 ()-]{6,25}$/.test(phone)) {
      return errDialog(L('Validation Error', 'তথ্য ত্রুটি'), L('Please enter a valid phone number.', 'সঠিক মোবাইল নম্বর দিন।'));
    }
    if (!Number.isFinite(salaryNum) || salaryNum <= 0) {
      return errDialog(L('Validation Error', 'তথ্য ত্রুটি'), L('Basic salary must be a positive amount.', 'মূল বেতন ০-এর বেশি হতে হবে।'));
    }

    setEmpSaving(true);
    try {
      if (editingEmp) {
        const saved = await api.updateEmployee(editingEmp.id, {
          name,
          phone,
          address: empAddress.trim(),
          basicSalary: salaryNum === editingEmp.basicSalary ? undefined : salaryNum,
          isActive: empActive,
        });
        const from = saved.salaryChange && formatMonthYear(saved.salaryChange.effectivePeriod % 100, Math.floor(saved.salaryChange.effectivePeriod / 100), lang);
        flash('success', L('Employee updated successfully.', 'কর্মচারীর তথ্য হালনাগাদ হয়েছে।')
          + (from ? L(` The new salary applies from ${from}.`, ` নতুন বেতন ${from} থেকে কার্যকর।`) : ''));
      } else {
        await api.createEmployee({
          name,
          phone,
          address: empAddress.trim(),
          basicSalary: salaryNum,
          isActive: empActive,
        });
        flash('success', L('Employee added successfully.', 'নতুন কর্মচারী যোগ করা হয়েছে।'));
      }
      setEmpModalOpen(false);
      await loadAll();
    } catch (e: any) {
      errDialog(L('Save Failed', 'সংরক্ষণ ব্যর্থ'), e?.message || 'Could not save employee.');
    } finally {
      setEmpSaving(false);
    }
  };

  const toggleEmployeeActive = async (emp: EmployeeRow) => {
    setBusy(true);
    try {
      await api.toggleEmployeeStatus(emp.id, !emp.isActive);
      flash(
        'success',
        !emp.isActive
          ? L(`${emp.name} activated.`, `${emp.name} সক্রিয় করা হয়েছে।`)
          : L(`${emp.name} deactivated. They will be excluded from new payrolls.`, `${emp.name} নিষ্ক্রিয় করা হয়েছে। নতুন বেতন তালিকায় অন্তর্ভুক্ত হবে না।`),
      );
      await loadAll();
    } catch (e: any) {
      errDialog(L('Update Failed', 'হালনাগাদ ব্যর্থ'), e?.message || 'Could not update status.');
    } finally {
      setBusy(false);
    }
  };

  const saveAdvance = async () => {
    if (!advanceForm || advanceSaving) return;
    const amount = advanceAmount;
    if (!advanceEmployee || !hasAdvanceLimit || !advanceAccount || insufficientAdvanceFunds || !Number.isFinite(amount) || amount <= 0 || amount > advanceEmployee.advanceAvailable) {
      return errDialog('', L('Select an employee and account and enter an amount within the available salary.', 'কর্মচারী ও অ্যাকাউন্ট বেছে অবশিষ্ট সীমার মধ্যে অগ্রিমের পরিমাণ দিন।'));
    }
    setAdvanceSaving(true);
    try {
      await api.createSalaryAdvance({ ...advanceForm, amount });
      setAdvanceForm(null);
      setActiveTab('advances');
      flash('success', L('Salary advance paid.', 'অগ্রিম বেতন দেওয়া হয়েছে।'));
      await Promise.all([loadAll(), refreshApp()]);
    } catch (e: any) {
      errDialog('', e?.message || L('Salary advance failed.', 'অগ্রিম বেতন দেওয়া যায়নি।'));
    } finally {
      setAdvanceSaving(false);
    }
  };

  // --- Employee Loan ---
  const openLoanModal = () => {
    const activeEmps = employees.filter(e => e.isActive);
    setLoanEmpId(activeEmps[0]?.id ?? '');
    setLoanDate(todayISO());
    setLoanAmount('');
    setLoanInstallment('');
    setLoanDesc('');
    setLoanAccountId(activeMoneyAccounts[0]?.id ?? '');
    setLoanRequestId(makeRequestId('loan'));
    setLoanModalOpen(true);
  };

  const computedLoanDuration = useMemo(() => {
    const amt = Number(loanAmount);
    const inst = Number(loanInstallment);
    if (!Number.isFinite(amt) || amt <= 0 || !Number.isFinite(inst) || inst <= 0) return null;
    return Math.ceil(amt / inst);
  }, [loanAmount, loanInstallment]);

  const selectedLoanAccount = useMemo(
    () => activeMoneyAccounts.find(a => a.id === loanAccountId) ?? null,
    [activeMoneyAccounts, loanAccountId],
  );

  const submitLoan = async () => {
    const amt = Number(loanAmount);
    const inst = Number(loanInstallment);
    if (!loanEmpId) return errDialog(L('Validation Error', 'তথ্য ত্রুটি'), L('Please select an employee.', 'কর্মচারী নির্বাচন করুন।'));
    if (!loanAccountId) return errDialog(L('Validation Error', 'তথ্য ত্রুটি'), L('Please select a disbursement account.', 'বিতরণ অ্যাকাউন্ট নির্বাচন করুন।'));
    if (!Number.isFinite(amt) || amt <= 0) return errDialog(L('Validation Error', 'তথ্য ত্রুটি'), L('Loan amount must be positive.', 'লোনের পরিমাণ ০-এর বেশি হতে হবে।'));
    if (!Number.isFinite(inst) || inst <= 0) return errDialog(L('Validation Error', 'তথ্য ত্রুটি'), L('Monthly installment must be positive.', 'মাসিক কিস্তি ০-এর বেশি হতে হবে।'));
    if (inst > amt) return errDialog(L('Validation Error', 'তথ্য ত্রুটি'), L('Monthly installment cannot exceed loan amount.', 'মাসিক কিস্তি মোট লোনের বেশি হতে পারে না।'));
    if (selectedLoanAccount && selectedLoanAccount.balance < amt) {
      return errDialog(
        L('Insufficient Account Balance', 'অ্যাকাউন্টে পর্যাপ্ত টাকা নেই'),
        L(
          `${selectedLoanAccount.name} has ${money(selectedLoanAccount.balance)}, which is less than ${money(amt)}.`,
          `${selectedLoanAccount.name} অ্যাকাউন্টে ${money(selectedLoanAccount.balance)} আছে, যা ${money(amt)}-এর কম।`,
        ),
      );
    }

    setLoanSaving(true);
    try {
      const created = await api.createEmployeeLoan({
        employeeId: loanEmpId,
        disbursementAccountId: loanAccountId,
        loanDate: loanDate || todayISO(),
        loanAmount: amt,
        monthlyInstallment: inst,
        description: loanDesc.trim() || undefined,
        requestId: loanRequestId || makeRequestId('loan'),
      });
      setLoanModalOpen(false);
      setCreatedLoanVoucher(created);
      flash('success', L(`Loan ${created.loanNumber} disbursed (${created.invoiceNumber}).`, `লোন ${created.loanNumber} বিতরণ সম্পন্ন (${created.invoiceNumber})।`));
      await Promise.all([loadAll(), refreshApp()]);
    } catch (e: any) {
      errDialog(L('Loan Disbursement Failed', 'লোন বিতরণ ব্যর্থ'), e?.message || 'Could not disburse loan.');
    } finally {
      setLoanSaving(false);
    }
  };

  // --- Generate Monthly Payroll ---
  const handleGeneratePayroll = async () => {
    setBusy(true);
    try {
      const res = await api.generatePayroll(month, year);
      await loadAll();
      setActiveTab('payroll');
      flash(
        'success',
        L(
          `Generated payroll for ${res.createdCount} active employee(s) for ${formatMonthYear(month, year, 'en')}.`,
          `${formatMonthYear(month, year, 'bn')}-এর জন্য ${toBnDigits(String(res.createdCount))} জন সক্রিয় কর্মচারীর বেতন তৈরি হয়েছে।`,
        ),
      );
    } catch (e: any) {
      errDialog(L('Payroll Generation', 'বেতন তৈরি'), e?.message || 'Could not generate payroll.');
    } finally {
      setBusy(false);
    }
  };

  const saveAmounts = async (record: PayrollRecordRow) => {
    const draft = drafts[record.id];
    const original = savedMonthly?.records.find(row => row.id === record.id);
    if (!draft || !original || savingAmounts) return;
    setSavingAmounts(true);
    try {
      await api.updatePayrollAmounts(record.id, {
        amounts: Object.fromEntries(Object.entries(draft).map(([key, value]) => [key, Number(value)])),
        updatedAt: original.updatedAt,
        previousArrears: original.salaryArrears ?? 0,
      });
      await loadAll();
      setDrafts(previous => {
        const next = { ...previous };
        delete next[record.id];
        return next;
      });
    } catch (e: any) {
      errDialog('', e.message);
    } finally {
      setSavingAmounts(false);
    }
  };

  const amountCell = (record: PayrollRecordRow, key: PayrollAmount, label: string, fill = false) => {
    const value = drafts[record.id]?.[key] ?? String(record[key] ?? 0);
    // The outer View becomes a CSS table cell on web (flex is ignored there), so the
    // inner row View does the right-alignment and keeps the input under its header.
    return <View style={fill ? undefined : { width: 84 }}>
      <View style={{ flexDirection: 'row', justifyContent: fill ? 'flex-start' : 'flex-end' }}>
      {record.paymentStatus === 'pending' ? <TextInput
        accessibilityLabel={`${record.employee.name} · ${label}`}
        value={numStr(value)} selectTextOnFocus keyboardType="decimal-pad" editable={!savingAmounts}
        onChangeText={text => {
          const input = toEnDigits(text);
          if (/^\d{0,12}(?:\.\d{0,2})?$/.test(input) && input !== '.') {
            setDrafts(previous => ({ ...previous, [record.id]: { ...previous[record.id], [key]: input } }));
          }
        }}
        style={{ borderWidth: 1, borderColor: color.line, borderRadius: 5, paddingHorizontal: 6, paddingVertical: fill ? 7 : 4, fontSize: 13, color: color.text, textAlign: 'right', ...(fill ? { flex: 1, minWidth: 0 } : { width: Math.max(72, (value.length + 1) * 9) }) }}
      /> : <Text style={{ fontSize: 13, textAlign: 'right', color: color.text }}>{money(record[key] ?? 0)}</Text>}
      </View>
    </View>;
  };

  const recordActions = (r: PayrollRecordRow) => (
    <>
      <TouchableOpacity
        onPress={() => setDetailRecord(r)}
        style={{ paddingHorizontal: 9, paddingVertical: 6, borderRadius: 7, backgroundColor: '#F1F5F9', borderWidth: 1, borderColor: '#CBD5E1' }}
      >
        <Text style={{ fontSize: 12, fontWeight: '600', color: '#334155' }}>{L('Details', 'বিস্তারিত')}</Text>
      </TouchableOpacity>
      {drafts[r.id] && r.paymentStatus === 'pending' ? (
        <TouchableOpacity disabled={savingAmounts} onPress={() => saveAmounts(r)} style={{ paddingHorizontal: 11, paddingVertical: 6, backgroundColor: color.primary, borderRadius: 7, opacity: savingAmounts ? 0.6 : 1 }}>
          <Text style={{ fontSize: 12, fontWeight: '700', color: '#FFFFFF' }}>{L('Save', 'সংরক্ষণ')}</Text>
        </TouchableOpacity>
      ) : r.paymentStatus === 'pending' ? (
        <TouchableOpacity
          onPress={() => openIndividualPay(r)}
          style={{ paddingHorizontal: 11, paddingVertical: 6, borderRadius: 7, backgroundColor: '#16A34A' }}
        >
          <Text style={{ fontSize: 12, fontWeight: '700', color: '#FFFFFF' }}>{r.salaryArrears ? L('Pay this month', 'এই মাস পরিশোধ') : L('Pay', 'পরিশোধ')}</Text>
        </TouchableOpacity>
      ) : (
        <TouchableOpacity
          onPress={() => printSalaryPaymentVoucher(r, business, money, lang)}
          style={{ paddingHorizontal: 10, paddingVertical: 6, borderRadius: 7, backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#93C5FD' }}
        >
          <Text style={{ fontSize: 12, fontWeight: '700', color: '#1D4ED8' }}>{L('Print', 'প্রিন্ট')}</Text>
        </TouchableOpacity>
      )}
    </>
  );

  // --- Individual Pay ---
  const openIndividualPay = (rec: PayrollRecordRow) => {
    setPayingRecord(rec);
    setPayAccountId(activeMoneyAccounts[0]?.id ?? '');
    setPayDate(todayISO());
  };

  const selectedPayAccount = useMemo(
    () => activeMoneyAccounts.find(a => a.id === payAccountId) ?? null,
    [activeMoneyAccounts, payAccountId],
  );

  const confirmIndividualPay = async () => {
    if (!payingRecord) return;
    if (!payAccountId) return errDialog(L('Validation Error', 'তথ্য ত্রুটি'), L('Please select a payment account.', 'পেমেন্ট অ্যাকাউন্ট নির্বাচন করুন।'));
    if (selectedPayAccount && payingRecord.netSalary > 0 && selectedPayAccount.balance < payingRecord.netSalary) {
      return errDialog(
        L('Insufficient Account Balance', 'অ্যাকাউন্টে পর্যাপ্ত টাকা নেই'),
        L(
          `${selectedPayAccount.name} has ${money(selectedPayAccount.balance)}, required ${money(payingRecord.netSalary)}.`,
          `${selectedPayAccount.name} অ্যাকাউন্টে ${money(selectedPayAccount.balance)} আছে, প্রয়োজন ${money(payingRecord.netSalary)}।`,
        ),
      );
    }

    setPaySaving(true);
    try {
      const paid = await api.payPayroll(payingRecord.id, {
        paymentAccountId: payAccountId,
        paymentDate: payDate || todayISO(),
      });
      setPayingRecord(null);
      setPaidVoucher(paid);
      flash('success', L(`Salary paid to ${paid.employee.name} (${paid.paymentVoucherNo}).`, `${paid.employee.name}-এর বেতন পরিশোধ হয়েছে (${paid.paymentVoucherNo})।`));
      await Promise.all([loadAll(), refreshApp()]);
    } catch (e: any) {
      errDialog(L('Salary Payment Failed', 'বেতন পরিশোধ ব্যর্থ'), e?.message || 'Could not pay salary.');
    } finally {
      setPaySaving(false);
    }
  };

  // --- Pay All ---
  const openPayAll = () => {
    if (!monthly || monthly.summary.pendingCount === 0) {
      return errDialog(L('Nothing to Pay', 'বকেয়া বেতন নেই'), L('There are no pending payroll records for this month.', 'এই মাসে কোনো অপরিশোধিত বেতন নেই।'));
    }
    setPayAllAccountId(activeMoneyAccounts[0]?.id ?? '');
    setPayAllDate(todayISO());
    setPayAllRequestId(makeRequestId('payall'));
    setPayAllOpen(true);
  };

  const selectedPayAllAccount = useMemo(
    () => activeMoneyAccounts.find(a => a.id === payAllAccountId) ?? null,
    [activeMoneyAccounts, payAllAccountId],
  );

  const confirmPayAll = async () => {
    if (!monthly) return;
    if (!payAllAccountId) return errDialog(L('Validation Error', 'তথ্য ত্রুটি'), L('Please select a payment account.', 'পেমেন্ট অ্যাকাউন্ট নির্বাচন করুন।'));
    if (selectedPayAllAccount && monthly.summary.totalPending > 0 && selectedPayAllAccount.balance < monthly.summary.totalPending) {
      return errDialog(
        L('Insufficient Account Balance', 'অ্যাকাউন্টে পর্যাপ্ত টাকা নেই'),
        L(
          `${selectedPayAllAccount.name} has ${money(selectedPayAllAccount.balance)}, required ${money(monthly.summary.totalPending)} for all pending salaries.`,
          `${selectedPayAllAccount.name} অ্যাকাউন্টে ${money(selectedPayAllAccount.balance)} আছে, সব বকেয়া বেতনের জন্য প্রয়োজন ${money(monthly.summary.totalPending)}।`,
        ),
      );
    }

    setPayAllSaving(true);
    try {
      const res = await api.payAllPayroll({
        month,
        year,
        paymentAccountId: payAllAccountId,
        paymentDate: payAllDate || todayISO(),
        requestId: payAllRequestId || makeRequestId('payall'),
      });
      setPayAllOpen(false);
      setMonthly(res);
      flash(
        'success',
        L(
          `Paid ${res.paidCount} employee(s) (${money(res.totalPaid)}) in batch ${res.batch.batchNumber}.`,
          `ব্যাচ ${res.batch.batchNumber}-এ ${toBnDigits(String(res.paidCount))} জন কর্মচারীর ${money(res.totalPaid)} বেতন পরিশোধ হয়েছে।`,
        ),
      );
      await Promise.all([loadAll(), refreshApp()]);
    } catch (e: any) {
      errDialog(L('Bulk Payment Failed', 'বাল্ক পেমেন্ট ব্যর্থ'), e?.message || 'Bulk salary payment failed.');
    } finally {
      setPayAllSaving(false);
    }
  };

  // --- Export Payroll History Excel ---
  const exportHistoryExcel = () => {
    if (!histData || histData.records.length === 0) return;
    const periodLabel = formatMonthYear(histMonth, histYear, lang);
    const doc: ReportDoc = {
      language: lang,
      landscape: true,
      shop: business.name || 'Chaler Arot',
      title: L('Monthly Payroll History', 'মাসিক বেতন পরিশোধের ইতিহাস'),
      period: periodLabel,
      sections: [
        {
          columns: [
            L('SL', 'ক্রম'),
            L('Employee ID', 'কর্মচারী আইডি'),
            L('Employee Name', 'কর্মচারীর নাম'),
            L('Phone', 'মোবাইল'),
            L('Basic Salary', 'মূল বেতন'),
            L('Bonus', 'বোনাস'),
            L('Additional arrears', 'অতিরিক্ত বকেয়া'),
            L('Salary advance', 'অগ্রিম বেতন'),
            L('Loan Adjustment', 'লোন সমন্বয়'),
            L('Net Salary', 'নিট বেতন'),
            L('Payment Account', 'পেমেন্ট অ্যাকাউন্ট'),
            L('Payment Date', 'পরিশোধের তারিখ'),
            L('Voucher No', 'ভাউচার নং'),
            L('Status', 'অবস্থা'),
          ],
          rightAlignColumns: [4, 5, 6, 7, 8, 9],
          rows: histData.records.map((r, i) => ({
            label: r.employee.name,
            right: money(r.netSalary),
            cells: [
              numStr(i + 1),
              r.employee.employeeCode,
              r.employee.name,
              numStr(r.employee.phone),
              money(r.basicSalary),
              money(r.bonus ?? 0),
              money(r.extraArrears ?? 0),
              money(r.salaryAdvance ?? 0),
              money(r.loanAdjustment),
              money(r.netSalary),
              r.paymentAccount?.name || '—',
              r.paymentDate ? numStr(r.paymentDate) : '—',
              r.paymentVoucherNo || '—',
              L('Paid', 'পরিশোধিত'),
            ],
          })),
        },
      ],
      total: {
        label: L('Total Net Salary Paid', 'মোট নিট বেতন পরিশোধ'),
        value: money(histData.summary.totalPaid),
      },
      printedAt: printedAtStamp(lang),
      printLabel: L('Print', 'প্রিন্ট'),
    };
    downloadReportXLSX(doc, `payroll_history_${histYear}_${String(histMonth).padStart(2, '0')}.xlsx`);
  };

  // Filtered lists
  const filteredEmployees = useMemo(() => {
    const q = empSearch.trim().toLowerCase();
    return employees.filter(e => {
      if (!showInactiveEmp && !e.isActive) return false;
      if (!q) return true;
      return (
        e.employeeCode.toLowerCase().includes(q) ||
        e.name.toLowerCase().includes(q) ||
        e.phone.toLowerCase().includes(q)
      );
    });
  }, [employees, empSearch, showInactiveEmp]);

  const employeesWithArrears = employees.filter(employee => employee.unpaidSalary > 0);
  const filteredLoans = useMemo(() => {
    if (loanFilter === 'all') return loans;
    return loans.filter(l => l.status === loanFilter);
  }, [loans, loanFilter]);

  const activeEmployeeOptions = useMemo(
    () =>
      employees
        .filter(e => e.isActive)
        .map(e => ({
          value: e.id,
          label: `${e.employeeCode} — ${e.name}`,
          subtitle: `${e.phone} • ${L('Salary', 'বেতন')}: ${money(e.basicSalary)}`,
        })),
    [employees, L, money],
  );

  const accountOptions = useMemo(
    () =>
      activeMoneyAccounts.map(a => ({
        value: a.id,
        label: a.name,
        subtitle: `${L('Balance', 'ব্যালেন্স')}: ${money(a.balance)}`,
      })),
    [activeMoneyAccounts, L, money],
  );

  const statusBadge = (status: string) => {
    const s = status.toLowerCase();
    if (s === 'paid' || s === 'completed' || s === 'active') {
      return { bg: '#DCFCE7', fg: '#15803D', label: s === 'paid' ? L('Paid', 'পরিশোধিত') : s === 'completed' ? L('Completed', 'সম্পন্ন') : L('Active', 'সক্রিয়') };
    }
    if (s === 'pending' || s === 'disbursed') {
      return { bg: '#FEF3C7', fg: '#B45309', label: s === 'pending' ? L('Pending', 'বকেয়া') : L('Disbursed', 'বিতরণকৃত') };
    }
    return { bg: '#FEE2E2', fg: '#B91C1C', label: s === 'inactive' ? L('Inactive', 'নিষ্ক্রিয়') : status };
  };

  const summary = monthly?.summary;
  const activeCount = employees.filter(e => e.isActive).length;
  const totalOutstandingLoans = employees.reduce((s, e) => s + e.outstandingLoan, 0);

  return (
    <Screen maxWidth={1280}>
      {/* Top Header */}
      <View
        style={{
          backgroundColor: '#FFFFFF',
          borderRadius: 16,
          padding: 18,
          borderWidth: 1,
          borderColor: color.line,
          marginBottom: 14,
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 12,
        }}
      >
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View
            style={{
              width: 44,
              height: 44,
              borderRadius: 12,
              backgroundColor: '#EFF6FF',
              alignItems: 'center',
              justifyContent: 'center',
              borderWidth: 1,
              borderColor: '#BFDBFE',
            }}
          >
            <AppIcon name={icons.payroll} size={24} iconColor={color.primary} />
          </View>
          <View>
            <Text style={{ fontSize: 22, fontWeight: '800', color: color.text }}>
              {L('Employee Payroll', 'কর্মচারী বেতন')}
            </Text>
            <Text style={{ fontSize: 13, color: color.muted }}>
              {L('Manage employees, loans, monthly salaries & vouchers', 'কর্মচারী, লোন, মাসিক বেতন ও ভাউচার ব্যবস্থাপনা')}
            </Text>
          </View>
        </View>

        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'center' }}>
          <TouchableOpacity
            onPress={openLoanModal}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              paddingHorizontal: 14,
              paddingVertical: 10,
              borderRadius: 10,
              backgroundColor: '#FFF7ED',
              borderWidth: 1,
              borderColor: '#FDBA74',
            }}
          >
            <AppIcon name={icons.pay} size={18} iconColor="#C2410C" />
            <Text style={{ color: '#C2410C', fontWeight: '700', fontSize: 13 }}>
              {L('Employee Loan', 'কর্মচারী লোন')}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={() => setAdvanceForm({ employeeId: employees.find(e => e.isActive && e.advanceAvailable > 0)?.id ?? '', accountId: activeMoneyAccounts.find(account => account.balance > 0)?.id ?? activeMoneyAccounts[0]?.id ?? '', amount: '', requestId: makeRequestId('salary-advance') })}
            style={{ backgroundColor: '#EFF6FF', borderRadius: 10, paddingHorizontal: 14, paddingVertical: 10, borderWidth: 1, borderColor: '#93C5FD' }}>
            <Text style={{ color: '#1D4ED8', fontWeight: '700' }}>{L('Salary advance', 'অগ্রিম বেতন')}</Text>
          </TouchableOpacity>
          <TouchableOpacity
            onPress={handleGeneratePayroll}
            disabled={busy}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              paddingHorizontal: 14,
              paddingVertical: 10,
              borderRadius: 10,
              backgroundColor: '#ECFDF5',
              borderWidth: 1,
              borderColor: '#6EE7B7',
              opacity: busy ? 0.6 : 1,
            }}
          >
            <AppIcon name={icons.calc} size={18} iconColor="#047857" />
            <Text style={{ color: '#047857', fontWeight: '700', fontSize: 13 }}>
              {L('Generate Payroll', 'বেতন তৈরি করুন')}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={openHistory}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              paddingHorizontal: 14,
              paddingVertical: 10,
              borderRadius: 10,
              backgroundColor: '#F1F5F9',
              borderWidth: 1,
              borderColor: '#CBD5E1',
            }}
          >
            <AppIcon name={icons.history} size={18} iconColor="#334155" />
            <Text style={{ color: '#334155', fontWeight: '700', fontSize: 13 }}>
              {L('History', 'ইতিহাস')}
            </Text>
          </TouchableOpacity>

          <TouchableOpacity
            onPress={openAddEmployee}
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              gap: 6,
              paddingHorizontal: 16,
              paddingVertical: 10,
              borderRadius: 10,
              backgroundColor: color.primary,
            }}
          >
            <AppIcon name={icons.add} size={18} iconColor="#FFFFFF" />
            <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 13 }}>
              {L('Add Employee', 'কর্মচারী যোগ করুন')}
            </Text>
          </TouchableOpacity>
        </View>
      </View>

      {/* Notice Banner */}
      {notice ? (
        <View
          style={{
            backgroundColor: notice.kind === 'success' ? '#ECFDF5' : notice.kind === 'error' ? '#FEF2F2' : '#EFF6FF',
            borderColor: notice.kind === 'success' ? '#6EE7B7' : notice.kind === 'error' ? '#FCA5A5' : '#93C5FD',
            borderWidth: 1,
            borderRadius: 12,
            paddingHorizontal: 14,
            paddingVertical: 10,
            marginBottom: 12,
            flexDirection: 'row',
            alignItems: 'center',
            justifyContent: 'space-between',
            gap: 10,
          }}
        >
          <Text
            style={{
              flex: 1,
              fontSize: 13,
              fontWeight: '600',
              color: notice.kind === 'success' ? '#065F46' : notice.kind === 'error' ? '#991B1B' : '#1E40AF',
            }}
          >
            {notice.text}
          </Text>
          <TouchableOpacity onPress={() => setNotice(null)}>
            <AppIcon name={icons.cancel} size={18} iconColor={color.muted} />
          </TouchableOpacity>
        </View>
      ) : null}

      {/* KPI Summary Strip */}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 14 }}>
        {[
          {
            label: L('Active Employees', 'সক্রিয় কর্মচারী'),
            value: numStr(activeCount),
            sub: `${numStr(employees.length)} ${L('total', 'মোট')}`,
            tint: '#2563EB',
            bg: '#EFF6FF',
          },
          {
            label: L('Outstanding Loans', 'বকেয়া লোন'),
            value: money(totalOutstandingLoans),
            sub: `${numStr(loans.filter(l => l.status === 'disbursed').length)} ${L('active loans', 'সক্রিয় লোন')}`,
            tint: '#C2410C',
            bg: '#FFF7ED',
          },
          {
            label: `${L('Net Payroll', 'নিট বেতন')} (${formatMonthYear(month, year, lang)})`,
            value: money((summary?.totalNetSalary ?? 0) + (summary?.totalSalaryArrears ?? 0)),
            sub: `${L('Loan Adj.', 'লোন সমন্বয়')}: ${money(summary?.totalLoanAdjustment ?? 0)}`,
            tint: '#0F766E',
            bg: '#F0FDFA',
          },
          {
            label: L('Paid / Pending', 'পরিশোধিত / বকেয়া'),
            value: `${money(summary?.totalPaid ?? 0)} / ${money((summary?.totalPending ?? 0) + (summary?.totalSalaryArrears ?? 0))}`,
            sub: `${numStr(summary?.paidCount ?? 0)} ${L('paid', 'পরিশোধিত')} • ${numStr(summary?.pendingCount ?? 0)} ${L('pending', 'বকেয়া')}`,
            tint: '#4338CA',
            bg: '#EEF2FF',
          },
        ].map((k, idx) => (
          <View
            key={idx}
            style={{
              flex: 1,
              minWidth: 200,
              backgroundColor: '#FFFFFF',
              borderRadius: 14,
              padding: 14,
              borderWidth: 1,
              borderColor: color.line,
            }}
          >
            <Text style={{ fontSize: 12, fontWeight: '600', color: color.muted }}>{k.label}</Text>
            <Text style={{ fontSize: 19, fontWeight: '800', color: k.tint, marginTop: 4 }}>{k.value}</Text>
            <Text style={{ fontSize: 12, color: color.muted, marginTop: 2 }}>{k.sub}</Text>
          </View>
        ))}
      </View>

      {/* Section Tabs */}
      <View
        style={{
          flexDirection: 'row',
          flexWrap: 'wrap',
          alignItems: 'center',
          justifyContent: 'space-between',
          gap: 10,
          marginBottom: 12,
        }}
      >
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', maxWidth: '100%', gap: 6, backgroundColor: '#FFFFFF', padding: 4, borderRadius: 12, borderWidth: 1, borderColor: color.line }}>
          {(
            [
              { id: 'payroll', label: L('Monthly Payroll', 'মাসিক বেতন') },
              { id: 'employees', label: `${L('Employees', 'কর্মচারী তালিকা')} (${numStr(employees.length)})` },
              { id: 'loans', label: `${L('Employee Loans', 'কর্মচারী লোন')} (${numStr(loans.length)})` },
              { id: 'advances', label: `${L('Salary advances', 'অগ্রিম বেতন')} (${numStr(employeesWithAdvances.length)})` },
              { id: 'arrears', label: `${L('Employee salary arrears', 'কর্মচারীর বকেয়া বেতন')} (${numStr(employeesWithArrears.length)})` },
            ] as { id: SectionTab; label: string }[]
          ).map(tab => {
            const on = activeTab === tab.id;
            return (
              <TouchableOpacity
                key={tab.id}
                onPress={() => setActiveTab(tab.id)}
                style={{
                  paddingHorizontal: 14,
                  paddingVertical: 8,
                  borderRadius: 9,
                  backgroundColor: on ? color.primary : 'transparent',
                }}
              >
                <Text style={{ fontSize: 13, fontWeight: '700', color: on ? '#FFFFFF' : color.text }}>
                  {tab.label}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>

        {activeTab === 'payroll' ? (
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
            {/* Month picker */}
            <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFFFFF', borderRadius: 10, borderWidth: 1, borderColor: color.line, paddingHorizontal: 8, height: 38 }}>
              {Platform.OS === 'web' ? (
                <select
                  value={month}
                  onChange={e => setMonth(Number(e.target.value))}
                  style={{ border: 'none', outline: 'none', background: 'transparent', fontSize: 13, fontWeight: 700, color: '#0F172A', cursor: 'pointer' }}
                >
                  {MONTHS.map(m => (
                    <option key={m.value} value={m.value}>
                      {isBn ? m.bn : m.en}
                    </option>
                  ))}
                </select>
              ) : (
                <Text style={{ fontSize: 13, fontWeight: '700', color: color.text }}>{formatMonthYear(month, year, lang)}</Text>
              )}
            </View>
            <View style={{ flexDirection: 'row', alignItems: 'center', backgroundColor: '#FFFFFF', borderRadius: 10, borderWidth: 1, borderColor: color.line, paddingHorizontal: 8, height: 38 }}>
              {Platform.OS === 'web' ? (
                <select
                  value={year}
                  onChange={e => setYear(Number(e.target.value))}
                  style={{ border: 'none', outline: 'none', background: 'transparent', fontSize: 13, fontWeight: 700, color: '#0F172A', cursor: 'pointer' }}
                >
                  {yearOptions.map(y => (
                    <option key={y} value={y}>{numStr(y)}</option>
                  ))}
                </select>
              ) : null}
            </View>

            <TouchableOpacity
              onPress={openPayAll}
              disabled={!monthly || monthly.summary.pendingCount === 0 || savingAmounts || monthly.records.some(r => drafts[r.id])}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                paddingHorizontal: 14,
                height: 38,
                borderRadius: 10,
                backgroundColor: monthly && monthly.summary.pendingCount > 0 ? '#16A34A' : '#CBD5E1',
              }}
            >
              <AppIcon name={icons.done} size={18} iconColor="#FFFFFF" />
              <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 13 }}>
                {L('Pay all for this month', 'এই মাসের বেতন সবাইকে পরিশোধ করুন')}
                {monthly && monthly.summary.pendingCount > 0 ? ` (${numStr(monthly.summary.pendingCount)})` : ''}
              </Text>
            </TouchableOpacity>
          </View>
        ) : null}
      </View>

      {/* Main Content Area */}
      {loading ? (
        <View style={{ padding: 48, alignItems: 'center' }}>
          <ActivityIndicator size="large" color={color.primary} />
        </View>
      ) : activeTab === 'payroll' ? (
        <View style={{ backgroundColor: '#FFFFFF', borderRadius: 14, borderWidth: 1, borderColor: color.line, overflow: 'hidden' }}>
          <View style={{ padding: 14, borderBottomWidth: 1, borderColor: color.line, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8 }}>
            <Text style={{ fontSize: 16, fontWeight: '800', color: color.text }}>
              {L('Monthly Payroll', 'মাসিক বেতন তালিকা')} — {formatMonthYear(month, year, lang)}
            </Text>
            <Text style={{ fontSize: 12, color: color.muted }}>
              {L('Loan deductions apply only when salary payment is confirmed.', 'বেতন পরিশোধ নিশ্চিত হলেই লোন ব্যালেন্স ও অ্যাকাউন্ট থেকে টাকা কাটা হবে।')}
            </Text>
          </View>

          {!monthly || monthly.records.length === 0 ? (
            <View style={{ padding: 36, alignItems: 'center', gap: 10 }}>
              <AppIcon name={icons.payroll} size={36} iconColor={color.muted} />
              <Text style={{ fontSize: 15, fontWeight: '700', color: color.text }}>
                {L('No payroll generated for this month yet.', 'এই মাসের বেতন এখনো তৈরি করা হয়নি।')}
              </Text>
              <Text style={{ fontSize: 13, color: color.muted, textAlign: 'center' }}>
                {L('Click "Generate Payroll" to calculate salaries for all active employees.', 'সকল সক্রিয় কর্মচারীর বেতন তৈরি করতে "বেতন তৈরি করুন" বাটনে ক্লিক করুন।')}
              </Text>
            </View>
          ) : (
            <>
              {compactPayroll ? (
                <View style={{ padding: 10, gap: 10 }}>
                  {monthly.records.map((r, idx) => {
                    const badge = statusBadge(r.paymentStatus);
                    const field = (label: string, content: React.ReactNode) => (
                      <View style={{ flexGrow: 1, flexBasis: 130, minWidth: 120, gap: 4 }}>
                        <Text style={{ fontSize: 11, fontWeight: '700', color: color.muted }}>{label}</Text>
                        {content}
                      </View>
                    );
                    return (
                      <View key={r.id} style={{ borderWidth: 1, borderColor: color.line, borderRadius: 12, padding: 12, gap: 10, backgroundColor: '#FFFFFF' }}>
                        <View style={{ flexDirection: 'row', alignItems: 'flex-start', justifyContent: 'space-between', gap: 8 }}>
                          <View style={{ flex: 1, minWidth: 0 }}>
                            <Text style={{ fontSize: 14, fontWeight: '800', color: color.text }} numberOfLines={2}>
                              {numStr(idx + 1)}. {r.employee.name}
                            </Text>
                            <Text style={{ fontSize: 12, color: color.muted, marginTop: 2 }}>
                              <Text style={{ fontWeight: '700', color: color.primary }}>{r.employee.employeeCode}</Text>
                              {r.employee.phone ? ` · ${numStr(r.employee.phone)}` : ''}
                            </Text>
                          </View>
                          <View style={{ alignItems: 'flex-end', gap: 4 }}>
                            <View style={{ backgroundColor: badge.bg, paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999 }}>
                              <Text style={{ fontSize: 11, fontWeight: '700', color: badge.fg }}>{badge.label}</Text>
                            </View>
                            {r.paymentDate ? <Text style={{ fontSize: 11, color: color.muted }}>{numStr(r.paymentDate)}</Text> : null}
                          </View>
                        </View>

                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
                          {field(L('Basic Salary', 'মূল বেতন'), <Text style={{ fontSize: 14, fontWeight: '700', color: color.text, paddingVertical: 4 }}>{money(r.basicSalary)}</Text>)}
                          {field(L('Salary arrears', 'বকেয়া বেতন'), amountCell(r, 'salaryArrears', L('Salary arrears', 'বকেয়া বেতন'), true))}
                          {field(L('Bonus', 'বোনাস'), amountCell(r, 'bonus', L('Bonus', 'বোনাস'), true))}
                          {field(L('Salary advance', 'অগ্রিম বেতন'), amountCell(r, 'salaryAdvance', L('Salary advance', 'অগ্রিম বেতন'), true))}
                          {field(L('Loan Adj.', 'লোন সমন্বয়'), amountCell(r, 'loanAdjustment', L('Loan adjustment', 'লোন সমন্বয়'), true))}
                        </View>

                        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 8, borderTopWidth: 1, borderColor: '#F1F5F9', paddingTop: 10 }}>
                          <View>
                            <Text style={{ fontSize: 11, color: color.muted }}>{L('Net Salary', 'নিট বেতন')}</Text>
                            <Text style={{ fontSize: 16, fontWeight: '800', color: color.text }}>{money(r.netWithArrears ?? r.netSalary)}</Text>
                          </View>
                          <View style={{ flexDirection: 'row', gap: 6 }}>{recordActions(r)}</View>
                        </View>
                      </View>
                    );
                  })}
                </View>
              ) : (
              <ScrollView horizontal showsHorizontalScrollIndicator contentContainerStyle={{ flexGrow: 1, minWidth: '100%' }}>
                {Platform.OS === 'web' && <style>{monthlyPayrollTableCss}</style>}
                <View nativeID="monthly-payroll-table" style={{ flex: 1, minWidth: 1370, width: '100%' }}>
                  {/* Table Header */}
                  <View style={{ flexDirection: 'row', backgroundColor: '#F8FAFC', borderBottomWidth: 1, borderColor: color.line, paddingVertical: 10, paddingHorizontal: 12 }}>
                    <Text style={{ width: 42, fontSize: 12, fontWeight: '700', color: color.muted }}>{L('SL', 'ক্রম')}</Text>
                    <Text style={{ width: 96, fontSize: 12, fontWeight: '700', color: color.muted }}>{L('Employee ID', 'আইডি')}</Text>
                    <Text style={{ flex: 1.4, minWidth: 150, fontSize: 12, fontWeight: '700', color: color.muted }}>{L('Employee Name', 'কর্মচারীর নাম')}</Text>
                    <Text style={{ width: 120, fontSize: 12, fontWeight: '700', color: color.muted }}>{L('Phone', 'মোবাইল')}</Text>
                    <Text style={{ width: 105, fontSize: 12, fontWeight: '700', color: color.muted, textAlign: 'right' }}>{L('Salary arrears', 'বকেয়া বেতন')}</Text>
                    <Text style={{ width: 110, fontSize: 12, fontWeight: '700', color: color.muted, textAlign: 'right' }}>{L('Basic Salary', 'মূল বেতন')}</Text>
                    <Text style={{ width: 84, fontSize: 12, fontWeight: '700', color: color.muted, textAlign: 'right' }}>{L('Bonus', 'বোনাস')}</Text>
                    <Text style={{ width: 110, fontSize: 12, fontWeight: '700', color: color.muted, textAlign: 'right' }}>{L('Salary advance', 'অগ্রিম বেতন')}</Text>
                    <Text style={{ width: 115, fontSize: 12, fontWeight: '700', color: color.muted, textAlign: 'right' }}>{L('Loan Adj.', 'লোন সমন্বয়')}</Text>
                    <Text style={{ width: 115, fontSize: 12, fontWeight: '700', color: color.muted, textAlign: 'right' }}>{L('Net Salary', 'নিট বেতন')}</Text>
                    <Text style={{ width: 95, fontSize: 12, fontWeight: '700', color: color.muted, textAlign: 'center' }}>{L('Status', 'অবস্থা')}</Text>
                    <Text style={{ width: 105, fontSize: 12, fontWeight: '700', color: color.muted }}>{L('Payment Date', 'তারিখ')}</Text>
                    <Text style={{ width: 165, fontSize: 12, fontWeight: '700', color: color.muted, textAlign: 'right' }}>{L('Actions', 'অ্যাকশন')}</Text>
                  </View>

                  {monthly.records.map((r, idx) => {
                    const badge = statusBadge(r.paymentStatus);
                    return (
                      <View
                        key={r.id}
                        style={{
                          flexDirection: 'row',
                          alignItems: 'center',
                          paddingVertical: 11,
                          paddingHorizontal: 12,
                          borderBottomWidth: 1,
                          borderColor: '#F1F5F9',
                          backgroundColor: idx % 2 === 1 ? '#FAFCFF' : '#FFFFFF',
                        }}
                      >
                        <Text style={{ width: 42, fontSize: 13, color: color.muted }}>{numStr(idx + 1)}</Text>
                        <Text style={{ width: 96, fontSize: 13, fontWeight: '700', color: color.primary }}>{r.employee.employeeCode}</Text>
                        <Text style={{ flex: 1.4, minWidth: 150, fontSize: 13, fontWeight: '700', color: color.text }}>{r.employee.name}</Text>
                        <Text style={{ width: 120, fontSize: 13, color: color.text }}>{numStr(r.employee.phone)}</Text>
                        {amountCell(r, 'salaryArrears', L('Salary arrears', 'বকেয়া বেতন'))}
                        <Text style={{ width: 110, fontSize: 13, color: color.text, textAlign: 'right' }}>{money(r.basicSalary)}</Text>
                        {amountCell(r, 'bonus', L('Bonus', 'বোনাস'))}
                        {amountCell(r, 'salaryAdvance', L('Salary advance', 'অগ্রিম বেতন'))}
                        {amountCell(r, 'loanAdjustment', L('Loan adjustment', 'লোন সমন্বয়'))}
                        <Text style={{ width: 115, fontSize: 13, fontWeight: '800', color: color.text, textAlign: 'right' }}>{money(r.netWithArrears ?? r.netSalary)}</Text>
                        <View style={{ width: 95 }}>
                          <View style={{ alignItems: 'center' }}>
                            <View style={{ backgroundColor: badge.bg, paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999 }}>
                              <Text style={{ fontSize: 11, fontWeight: '700', color: badge.fg }}>{badge.label}</Text>
                            </View>
                          </View>
                        </View>
                        <Text style={{ width: 105, fontSize: 12, color: color.muted }}>{r.paymentDate ? numStr(r.paymentDate) : '—'}</Text>
                        <View style={{ width: 165 }}>
                          <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 6 }}>
                            {recordActions(r)}
                          </View>
                        </View>
                      </View>
                    );
                  })}
                </View>
              </ScrollView>
              )}

              {/* Footer Totals */}
              <View style={{ backgroundColor: '#F8FAFC', borderTopWidth: 2, borderColor: '#CBD5E1', padding: 14, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 }}>
                <View><Text style={{ fontSize: 11, color: color.muted }}>{L('Salary arrears', 'বকেয়া বেতন')}</Text><Text style={{ fontSize: 15, fontWeight: '800', color: color.text }}>{money(monthly.records.reduce((sum, row) => sum + (row.salaryArrears ?? 0), 0))}</Text></View>
                <View><Text style={{ fontSize: 11, color: color.muted }}>{L('Total Basic Salary', 'মোট মূল বেতন')}</Text><Text style={{ fontSize: 15, fontWeight: '800', color: color.text }}>{money(monthly.summary.totalBasicSalary)}</Text></View>
                <View><Text style={{ fontSize: 11, color: color.muted }}>{L('Total bonus', 'মোট বোনাস')}</Text><Text style={{ fontWeight: '700' }}>{money(monthly.records.reduce((sum, row) => sum + (row.bonus ?? 0), 0))}</Text></View>
                <View><Text style={{ fontSize: 11, color: color.muted }}>{L('Total advances', 'মোট অগ্রিম বেতন')}</Text><Text style={{ fontSize: 15, fontWeight: '800', color: '#B91C1C' }}>{money(monthly.summary.totalSalaryAdvance ?? 0)}</Text></View>
                <View><Text style={{ fontSize: 11, color: color.muted }}>{L('Total Loan Adjustment', 'মোট লোন সমন্বয়')}</Text><Text style={{ fontSize: 15, fontWeight: '800', color: '#B91C1C' }}>{money(monthly.summary.totalLoanAdjustment)}</Text></View>
                <View><Text style={{ fontSize: 11, color: color.muted }}>{L('Total Net Salary', 'মোট নিট বেতন')}</Text><Text style={{ fontSize: 15, fontWeight: '800', color: color.primary }}>{money(monthly.summary.totalNetSalary + (monthly.summary.totalSalaryArrears ?? 0))}</Text></View>
                <View><Text style={{ fontSize: 11, color: color.muted }}>{L('Total Paid', 'মোট পরিশোধিত')}</Text><Text style={{ fontSize: 15, fontWeight: '800', color: '#15803D' }}>{money(monthly.summary.totalPaid)}</Text></View>
                <View><Text style={{ fontSize: 11, color: color.muted }}>{L('Total Pending', 'মোট বকেয়া')}</Text><Text style={{ fontSize: 15, fontWeight: '800', color: '#B45309' }}>{money(monthly.summary.totalPending + (monthly.summary.totalSalaryArrears ?? 0))}</Text></View>
              </View>
            </>
          )}
        </View>
      ) : activeTab === 'employees' ? (
        <View style={{ backgroundColor: '#FFFFFF', borderRadius: 14, borderWidth: 1, borderColor: color.line, overflow: 'hidden' }}>
          <View style={{ padding: 14, borderBottomWidth: 1, borderColor: color.line, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
            <TextInput
              value={empSearch}
              onChangeText={setEmpSearch}
              placeholder={L('Search employee ID, name or phone...', 'কর্মচারী আইডি, নাম বা মোবাইল খুঁজুন...')}
              placeholderTextColor={color.muted}
              style={{ flex: 1, minWidth: 220, height: 40, borderWidth: 1, borderColor: color.line, borderRadius: 10, paddingHorizontal: 12, fontSize: 13, color: color.text }}
            />
            <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
              <Text style={{ fontSize: 13, color: color.muted }}>{L('Show Inactive', 'নিষ্ক্রিয় দেখুন')}</Text>
              <Switch value={showInactiveEmp} onValueChange={setShowInactiveEmp} />
            </View>
          </View>

          {filteredEmployees.length === 0 ? (
            <View style={{ padding: 36, alignItems: 'center', gap: 8 }}>
              <Text style={{ fontSize: 14, fontWeight: '600', color: color.muted }}>
                {L('No employees found. Click "Add Employee" to add your first employee.', 'কোনো কর্মচারী পাওয়া যায়নি।')}
              </Text>
            </View>
          ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator contentContainerStyle={{ flexGrow: 1, minWidth: '100%' }}>
              <View style={{ flex: 1, minWidth: 1060, width: '100%' }}>
                <View style={{ flexDirection: 'row', backgroundColor: '#F8FAFC', borderBottomWidth: 1, borderColor: color.line, paddingVertical: 10, paddingHorizontal: 12 }}>
                  <Text style={{ width: 96, fontSize: 12, fontWeight: '700', color: color.muted }}>{L('Employee ID', 'আইডি')}</Text>
                  <Text style={{ flex: 1.3, minWidth: 150, fontSize: 12, fontWeight: '700', color: color.muted }}>{L('Employee Name', 'কর্মচারীর নাম')}</Text>
                  <Text style={{ width: 125, fontSize: 12, fontWeight: '700', color: color.muted }}>{L('Phone', 'মোবাইল')}</Text>
                  <Text style={{ flex: 1.2, minWidth: 140, fontSize: 12, fontWeight: '700', color: color.muted }}>{L('Address', 'ঠিকানা')}</Text>
                  <Text style={{ width: 130, fontSize: 12, fontWeight: '700', color: color.muted, textAlign: 'right' }}>{L('Basic Salary', 'মূল বেতন')}</Text>
                  <Text style={{ width: 115, fontSize: 12, fontWeight: '700', color: color.muted, textAlign: 'right' }}>{L('Loan Due', 'বকেয়া লোন')}</Text>
                  <Text style={{ width: 90, fontSize: 12, fontWeight: '700', color: color.muted, textAlign: 'center' }}>{L('Status', 'অবস্থা')}</Text>
                  <Text style={{ width: 320, fontSize: 12, fontWeight: '700', color: color.muted, textAlign: 'right' }}>{L('Actions', 'অ্যাকশন')}</Text>
                </View>

                {filteredEmployees.map((emp, idx) => {
                  const badge = statusBadge(emp.isActive ? 'active' : 'inactive');
                  return (
                    <View
                      key={emp.id}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        paddingVertical: 11,
                        paddingHorizontal: 12,
                        borderBottomWidth: 1,
                        borderColor: '#F1F5F9',
                        backgroundColor: idx % 2 === 1 ? '#FAFCFF' : '#FFFFFF',
                      }}
                    >
                      <Text style={{ width: 96, fontSize: 13, fontWeight: '700', color: color.primary }}>{emp.employeeCode}</Text>
                      <Text style={{ flex: 1.3, minWidth: 150, fontSize: 13, fontWeight: '700', color: color.text }}>{emp.name}</Text>
                      <Text style={{ width: 125, fontSize: 13, color: color.text }}>{numStr(emp.phone)}</Text>
                      <Text numberOfLines={1} style={{ flex: 1.2, minWidth: 140, fontSize: 13, color: color.muted }}>{emp.address || '—'}</Text>
                      <View style={{ width: 130, alignItems: 'flex-end' }}>
                        <Text style={{ fontSize: 13, fontWeight: '700', color: color.text }}>{money(emp.basicSalary)}</Text>
                        {emp.upcomingSalary ? <Text style={{ fontSize: 11, color: '#C2410C', textAlign: 'right' }}>{formatMonthYear(emp.upcomingSalary.effectivePeriod % 100, Math.floor(emp.upcomingSalary.effectivePeriod / 100), lang)}: {money(emp.upcomingSalary.newSalary)}</Text> : null}
                      </View>
                      <Text style={{ width: 115, fontSize: 13, fontWeight: emp.outstandingLoan > 0 ? '700' : '400', color: emp.outstandingLoan > 0 ? '#C2410C' : color.muted, textAlign: 'right' }}>
                        {money(emp.outstandingLoan)}
                      </Text>
                      <View style={{ width: 90, alignItems: 'center' }}>
                        <View style={{ backgroundColor: badge.bg, paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999 }}>
                          <Text style={{ fontSize: 11, fontWeight: '700', color: badge.fg }}>{badge.label}</Text>
                        </View>
                      </View>
                      <View style={{ width: 320, flexDirection: 'row', justifyContent: 'flex-end', gap: 6 }}>
                        <TouchableOpacity onPress={() => setViewingEmp(emp)} style={{ paddingHorizontal: 9, paddingVertical: 6, borderRadius: 7, backgroundColor: '#F1F5F9' }}>
                          <Text style={{ fontSize: 12, fontWeight: '600', color: '#334155' }}>{L('View', 'দেখুন')}</Text>
                        </TouchableOpacity>
                        {emp.isActive ? <TouchableOpacity testID={`salary-change-${emp.employeeCode}`} onPress={() => setSalaryEmp(emp)} style={{ paddingHorizontal: 9, paddingVertical: 6, borderRadius: 7, backgroundColor: '#FFF7ED' }}>
                          <Text style={{ fontSize: 12, fontWeight: '600', color: '#C2410C' }}>{L('Change salary', 'বেতন পরিবর্তন')}</Text>
                        </TouchableOpacity> : null}
                        <TouchableOpacity onPress={() => openEditEmployee(emp)} style={{ paddingHorizontal: 9, paddingVertical: 6, borderRadius: 7, backgroundColor: '#EFF6FF' }}>
                          <Text style={{ fontSize: 12, fontWeight: '600', color: '#1D4ED8' }}>{L('Edit', 'সম্পাদনা')}</Text>
                        </TouchableOpacity>
                        <TouchableOpacity
                          onPress={() => toggleEmployeeActive(emp)}
                          style={{ paddingHorizontal: 9, paddingVertical: 6, borderRadius: 7, backgroundColor: emp.isActive ? '#FEF2F2' : '#ECFDF5' }}
                        >
                          <Text style={{ fontSize: 12, fontWeight: '600', color: emp.isActive ? '#B91C1C' : '#047857' }}>
                            {emp.isActive ? L('Deactivate', 'নিষ্ক্রিয়') : L('Activate', 'সক্রিয়')}
                          </Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })}
              </View>
            </ScrollView>
          )}
        </View>
      ) : activeTab === 'advances' ? (
        <View style={{ gap: 10 }}>
          <Text style={{ fontSize: 16, fontWeight: '800', color: color.text }}>{L('Total advances this month', 'চলতি মাসের মোট অগ্রিম বেতন')} · {money(employeesWithAdvances.reduce((sum, e) => sum + e.currentSalaryAdvance, 0))}</Text>
          <ListTable<EmployeeRow> rows={employeesWithAdvances} rowKey={e => e.id} columns={[
            { key: 'code', label: L('Employee ID', 'কর্মচারী আইডি'), render: e => <Text>{e.employeeCode}</Text> },
            { key: 'name', label: L('Employee', 'কর্মচারী'), render: e => <Text>{e.name}</Text> },
            { key: 'advance', label: L('Total advance', 'মোট অগ্রিম বেতন'), align: 'right', render: e => <Text>{money(e.currentSalaryAdvance)}</Text> },
          ]} empty={<Text>{L('No advances paid this month.', 'চলতি মাসে কোনো অগ্রিম বেতন দেওয়া হয়নি।')}</Text>} />
        </View>
      ) : activeTab === 'arrears' ? (
        <View style={{ gap: 10 }}>
          <Text style={{ fontSize: 16, fontWeight: '800', color: color.text }}>
            {L('Total unpaid salary through last month', 'গত মাস পর্যন্ত মোট বকেয়া বেতন')} · {money(employeesWithArrears.reduce((sum, employee) => sum + employee.unpaidSalary, 0))}
          </Text>
          <ScrollView horizontal contentContainerStyle={{ flexGrow: 1 }}>
            <View style={{ flex: 1, minWidth: 620 }}>
              <ListTable<EmployeeRow>
                rows={employeesWithArrears}
                rowKey={employee => employee.id}
                columns={[
                  { key: 'code', label: L('Employee ID', 'কর্মচারী আইডি'), render: e => <Text>{e.employeeCode}</Text> },
                  { key: 'name', label: L('Employee name', 'কর্মচারীর নাম'), flex: 1.5, render: e => <Text>{e.name}</Text> },
                  { key: 'phone', label: L('Phone', 'মোবাইল'), render: e => <Text>{numStr(e.phone)}</Text> },
                  { key: 'months', label: L('Unpaid months', 'বকেয়া মাস'), align: 'right', render: e => <Text>{numStr(e.unpaidMonths)}</Text> },
                  { key: 'salary', label: L('Unpaid salary', 'বকেয়া বেতন'), align: 'right', render: e => <Text style={{ fontWeight: '700' }}>{money(e.unpaidSalary)}</Text> },
                ]}
                empty={<Text style={{ color: color.muted }}>{L('No outstanding salary.', 'কোনো কর্মচারীর বেতন বকেয়া নেই।')}</Text>}
              />
            </View>
          </ScrollView>
        </View>
      ) : (
        <View style={{ backgroundColor: '#FFFFFF', borderRadius: 14, borderWidth: 1, borderColor: color.line, overflow: 'hidden' }}>
          <View style={{ padding: 14, borderBottomWidth: 1, borderColor: color.line, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', flexWrap: 'wrap', gap: 8 }}>
            <Text style={{ fontSize: 16, fontWeight: '800', color: color.text }}>{L('Employee Loans', 'কর্মচারী লোনের তালিকা')}</Text>
            <View style={{ flexDirection: 'row', gap: 6 }}>
              {(['all', 'disbursed', 'completed'] as const).map(f => (
                <TouchableOpacity
                  key={f}
                  onPress={() => setLoanFilter(f)}
                  style={{
                    paddingHorizontal: 12,
                    paddingVertical: 6,
                    borderRadius: 8,
                    backgroundColor: loanFilter === f ? color.primary : '#F1F5F9',
                  }}
                >
                  <Text style={{ fontSize: 12, fontWeight: '700', color: loanFilter === f ? '#FFFFFF' : color.text }}>
                    {f === 'all' ? L('All', 'সব') : f === 'disbursed' ? L('Active / Disbursed', 'চলমান') : L('Completed', 'সম্পন্ন')}
                  </Text>
                </TouchableOpacity>
              ))}
            </View>
          </View>

          {filteredLoans.length === 0 ? (
            <View style={{ padding: 36, alignItems: 'center' }}>
              <Text style={{ fontSize: 14, fontWeight: '600', color: color.muted }}>
                {L('No employee loans recorded yet.', 'কোনো কর্মচারী লোন নেই।')}
              </Text>
            </View>
          ) : (
            <ScrollView horizontal showsHorizontalScrollIndicator contentContainerStyle={{ flexGrow: 1, minWidth: '100%' }}>
              <View style={{ flex: 1, minWidth: 1020, width: '100%' }}>
                <View style={{ flexDirection: 'row', backgroundColor: '#F8FAFC', borderBottomWidth: 1, borderColor: color.line, paddingVertical: 10, paddingHorizontal: 12 }}>
                  <Text style={{ width: 110, fontSize: 12, fontWeight: '700', color: color.muted }}>{L('Loan ID', 'লোন আইডি')}</Text>
                  <Text style={{ width: 120, fontSize: 12, fontWeight: '700', color: color.muted }}>{L('Voucher No', 'ভাউচার নং')}</Text>
                  <Text style={{ flex: 1.3, minWidth: 150, fontSize: 12, fontWeight: '700', color: color.muted }}>{L('Employee', 'কর্মচারী')}</Text>
                  <Text style={{ width: 96, fontSize: 12, fontWeight: '700', color: color.muted }}>{L('Date', 'তারিখ')}</Text>
                  <Text style={{ width: 105, fontSize: 12, fontWeight: '700', color: color.muted, textAlign: 'right' }}>{L('Loan Amount', 'লোন পরিমাণ')}</Text>
                  <Text style={{ width: 105, fontSize: 12, fontWeight: '700', color: color.muted, textAlign: 'right' }}>{L('Installment', 'মাসিক কিস্তি')}</Text>
                  <Text style={{ width: 100, fontSize: 12, fontWeight: '700', color: color.muted, textAlign: 'right' }}>{L('Adjusted', 'সমন্বয়কৃত')}</Text>
                  <Text style={{ width: 105, fontSize: 12, fontWeight: '700', color: color.muted, textAlign: 'right' }}>{L('Remaining', 'অবশিষ্ট')}</Text>
                  <Text style={{ width: 115, fontSize: 12, fontWeight: '700', color: color.muted }}>{L('Account', 'অ্যাকাউন্ট')}</Text>
                  <Text style={{ width: 90, fontSize: 12, fontWeight: '700', color: color.muted, textAlign: 'center' }}>{L('Status', 'অবস্থা')}</Text>
                  <Text style={{ width: 135, fontSize: 12, fontWeight: '700', color: color.muted, textAlign: 'right' }}>{L('Voucher', 'ভাউচার')}</Text>
                </View>

                {filteredLoans.map((ln, idx) => {
                  const badge = statusBadge(ln.status);
                  return (
                    <View
                      key={ln.id}
                      style={{
                        flexDirection: 'row',
                        alignItems: 'center',
                        paddingVertical: 11,
                        paddingHorizontal: 12,
                        borderBottomWidth: 1,
                        borderColor: '#F1F5F9',
                        backgroundColor: idx % 2 === 1 ? '#FAFCFF' : '#FFFFFF',
                      }}
                    >
                      <Text style={{ width: 110, fontSize: 12, fontWeight: '700', color: color.primary }}>{ln.loanNumber}</Text>
                      <Text style={{ width: 120, fontSize: 12, color: color.text }}>{ln.invoiceNumber}</Text>
                      <View style={{ flex: 1.3, minWidth: 150 }}>
                        <Text style={{ fontSize: 13, fontWeight: '700', color: color.text }}>{ln.employee.name}</Text>
                        <Text style={{ fontSize: 11, color: color.muted }}>{ln.employee.employeeCode} • {numStr(ln.employee.phone)}</Text>
                      </View>
                      <Text style={{ width: 96, fontSize: 12, color: color.muted }}>{numStr(ln.loanDate)}</Text>
                      <Text style={{ width: 105, fontSize: 13, fontWeight: '700', color: color.text, textAlign: 'right' }}>{money(ln.loanAmount)}</Text>
                      <Text style={{ width: 105, fontSize: 13, color: color.text, textAlign: 'right' }}>{money(ln.monthlyInstallment)}</Text>
                      <Text style={{ width: 100, fontSize: 13, color: '#15803D', textAlign: 'right' }}>{money(ln.totalAdjusted)}</Text>
                      <Text style={{ width: 105, fontSize: 13, fontWeight: '800', color: ln.remainingBalance > 0 ? '#C2410C' : '#15803D', textAlign: 'right' }}>{money(ln.remainingBalance)}</Text>
                      <Text numberOfLines={1} style={{ width: 115, fontSize: 12, color: color.text }}>{ln.disbursementAccount.name}</Text>
                      <View style={{ width: 90, alignItems: 'center' }}>
                        <View style={{ backgroundColor: badge.bg, paddingHorizontal: 9, paddingVertical: 3, borderRadius: 999 }}>
                          <Text style={{ fontSize: 11, fontWeight: '700', color: badge.fg }}>{badge.label}</Text>
                        </View>
                      </View>
                      <View style={{ width: 135, flexDirection: 'row', justifyContent: 'flex-end', gap: 6 }}>
                        <TouchableOpacity onPress={() => previewEmployeeLoanVoucher(ln, business, money, lang)} style={{ paddingHorizontal: 8, paddingVertical: 6, borderRadius: 7, backgroundColor: '#F1F5F9' }}>
                          <Text style={{ fontSize: 12, fontWeight: '600', color: '#334155' }}>{L('View', 'দেখুন')}</Text>
                        </TouchableOpacity>
                        <TouchableOpacity onPress={() => printEmployeeLoanVoucher(ln, business, money, lang)} style={{ paddingHorizontal: 9, paddingVertical: 6, borderRadius: 7, backgroundColor: '#EFF6FF' }}>
                          <Text style={{ fontSize: 12, fontWeight: '700', color: '#1D4ED8' }}>{L('Print', 'প্রিন্ট')}</Text>
                        </TouchableOpacity>
                      </View>
                    </View>
                  );
                })}
              </View>
            </ScrollView>
          )}
        </View>
      )}

      {/* ================= MODALS ================= */}

      {/* 1. Add / Edit Employee Modal */}
      <Modal visible={empModalOpen} transparent animationType="fade" onRequestClose={() => setEmpModalOpen(false)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'center', alignItems: 'center', padding: 16 }}>
          <View style={{ width: '100%', maxWidth: 500, backgroundColor: '#FFFFFF', borderRadius: 16, overflow: 'hidden' }}>
            <View style={{ backgroundColor: color.primary, paddingHorizontal: 18, paddingVertical: 14, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ fontSize: 17, fontWeight: '800', color: '#FFFFFF' }}>
                {editingEmp ? L('Edit Employee', 'কর্মচারী সম্পাদনা') : L('Add Employee', 'নতুন কর্মচারী যোগ করুন')}
              </Text>
              <TouchableOpacity onPress={() => setEmpModalOpen(false)}>
                <AppIcon name={icons.cancel} size={22} iconColor="#FFFFFF" />
              </TouchableOpacity>
            </View>
            <ScrollView style={{ padding: 18, maxHeight: 540 }}>
              <LabeledInput
                label={L('Employee ID', 'কর্মচারী আইডি')}
                value={editingEmp ? editingEmp.employeeCode : L('Auto-generated on save (e.g. EMP-0001)', 'সংরক্ষণের সাথে স্বয়ংক্রিয়ভাবে তৈরি হবে')}
                onChangeText={() => {}}
                editable={false}
              />
              <LabeledInput label={`${L('Employee Name', 'কর্মচারীর নাম')} *`} value={empName} onChangeText={setEmpName} placeholder={L('Enter full name', 'কর্মচারীর নাম লিখুন')} />
              <LabeledInput label={`${L('Phone Number', 'মোবাইল নম্বর')} *`} value={empPhone} onChangeText={setEmpPhone} keyboardType="phone-pad" placeholder="01XXXXXXXXX" />
              <LabeledInput label={L('Address', 'ঠিকানা')} value={empAddress} onChangeText={setEmpAddress} multiline placeholder={L('Employee address', 'ঠিকানা লিখুন')} />
              <LabeledInput label={`${L('Basic Salary (৳)', 'মূল বেতন (৳)')} *`} value={empSalary} onChangeText={setEmpSalary} keyboardType="numeric" placeholder="30000" />
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingVertical: 8, marginBottom: 8 }}>
                <Text style={{ fontSize: 14, fontWeight: '700', color: color.text }}>{L('Active Status', 'সক্রিয় অবস্থা')}</Text>
                <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <Text style={{ fontSize: 13, color: empActive ? '#15803D' : '#B91C1C', fontWeight: '700' }}>
                    {empActive ? L('Active', 'সক্রিয়') : L('Inactive', 'নিষ্ক্রিয়')}
                  </Text>
                  <Switch value={empActive} onValueChange={setEmpActive} />
                </View>
              </View>
              <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 8 }}>
                <TouchableOpacity onPress={() => setEmpModalOpen(false)} style={{ paddingHorizontal: 18, paddingVertical: 11, borderRadius: 10, backgroundColor: '#F1F5F9' }}>
                  <Text style={{ fontWeight: '700', color: color.text }}>{L('Cancel', 'বাতিল')}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={saveEmployee} disabled={empSaving} style={{ paddingHorizontal: 20, paddingVertical: 11, borderRadius: 10, backgroundColor: color.primary, opacity: empSaving ? 0.6 : 1 }}>
                  <Text style={{ fontWeight: '700', color: '#FFFFFF' }}>{empSaving ? L('Saving...', 'সংরক্ষণ হচ্ছে...') : L('Save', 'সংরক্ষণ করুন')}</Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {salaryEmp ? <SalaryChangeModal employee={salaryEmp} onClose={() => setSalaryEmp(null)} onSaved={async message => {
        setSalaryEmp(null);
        flash('success', message);
        await loadAll();
      }} /> : null}

      {/* 2. View Employee Details Modal */}
      <Modal visible={!!viewingEmp} transparent animationType="fade" onRequestClose={() => setViewingEmp(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'center', alignItems: 'center', padding: 16 }}>
          {viewingEmp ? (
            <View style={{ width: '100%', maxWidth: 520, backgroundColor: '#FFFFFF', borderRadius: 16, overflow: 'hidden' }}>
              <View style={{ backgroundColor: color.primary, paddingHorizontal: 18, paddingVertical: 14, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ fontSize: 17, fontWeight: '800', color: '#FFFFFF' }}>
                  {viewingEmp.employeeCode} — {viewingEmp.name}
                </Text>
                <TouchableOpacity onPress={() => setViewingEmp(null)}>
                  <AppIcon name={icons.cancel} size={22} iconColor="#FFFFFF" />
                </TouchableOpacity>
              </View>
              <ScrollView style={{ padding: 18, maxHeight: 500 }}>
                <View style={{ gap: 8 }}>
                  <Text style={{ fontSize: 13, color: color.muted }}>{L('Phone', 'মোবাইল')}: <Text style={{ color: color.text, fontWeight: '700' }}>{numStr(viewingEmp.phone)}</Text></Text>
                  <Text style={{ fontSize: 13, color: color.muted }}>{L('Address', 'ঠিকানা')}: <Text style={{ color: color.text, fontWeight: '700' }}>{viewingEmp.address || '—'}</Text></Text>
                  <Text style={{ fontSize: 13, color: color.muted }}>{L('Basic Salary', 'মূল বেতন')}: <Text style={{ color: color.text, fontWeight: '700' }}>{money(viewingEmp.basicSalary)}</Text></Text>
                  <Text style={{ fontSize: 13, color: color.muted }}>{L('Outstanding Loan', 'বকেয়া লোন')}: <Text style={{ color: '#C2410C', fontWeight: '700' }}>{money(viewingEmp.outstandingLoan)}</Text></Text>
                  <Text style={{ fontSize: 13, color: color.muted }}>{L('Monthly Loan Installment', 'মাসিক কিস্তি')}: <Text style={{ color: color.text, fontWeight: '700' }}>{money(viewingEmp.totalMonthlyInstallment)}</Text></Text>
                  <Text style={{ fontSize: 13, color: color.muted }}>{L('Status', 'অবস্থা')}: <Text style={{ color: viewingEmp.isActive ? '#15803D' : '#B91C1C', fontWeight: '700' }}>{viewingEmp.isActive ? L('Active', 'সক্রিয়') : L('Inactive', 'নিষ্ক্রিয়')}</Text></Text>
                </View>

                <Text style={{ fontSize: 14, fontWeight: '800', color: color.text, marginTop: 18, marginBottom: 8 }}>
                  {L('Loans History', 'লোনের ইতিহাস')}
                </Text>
                {loans.filter(l => l.employeeId === viewingEmp.id).length === 0 ? (
                  <Text style={{ fontSize: 13, color: color.muted }}>{L('No loans found.', 'কোনো লোন নেই।')}</Text>
                ) : (
                  loans.filter(l => l.employeeId === viewingEmp.id).map(l => (
                    <View key={l.id} style={{ padding: 10, borderRadius: 10, borderWidth: 1, borderColor: color.line, marginBottom: 8 }}>
                      <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                        <Text style={{ fontWeight: '700', color: color.primary }}>{l.loanNumber} ({l.invoiceNumber})</Text>
                        <Text style={{ fontWeight: '700', color: l.status === 'completed' ? '#15803D' : '#C2410C' }}>{statusBadge(l.status).label}</Text>
                      </View>
                      <Text style={{ fontSize: 12, color: color.muted, marginTop: 3 }}>
                        {L('Loan', 'লোন')}: {money(l.loanAmount)} • {L('Installment', 'কিস্তি')}: {money(l.monthlyInstallment)} • {L('Remaining', 'অবশিষ্ট')}: {money(l.remainingBalance)}
                      </Text>
                    </View>
                  ))
                )}
              </ScrollView>
            </View>
          ) : null}
        </View>
      </Modal>

      <Modal visible={!!advanceForm} transparent animationType="fade" onRequestClose={() => !advanceSaving && setAdvanceForm(null)}>
        {advanceForm && <View style={{ flex: 1, justifyContent: 'center', alignItems: 'center', backgroundColor: 'rgba(15,23,42,0.45)', padding: 16 }}>
          <ScrollView style={{ width: '100%', maxWidth: 480, maxHeight: '90%', flexGrow: 0, backgroundColor: '#FFFFFF', borderRadius: 14 }} contentContainerStyle={{ padding: 18 }}>
            <Text style={{ fontSize: 18, fontWeight: '800', marginBottom: 14 }}>{L('Salary advance for this month', 'চলতি মাসের অগ্রিম বেতন')}</Text>
            <LabeledSelect label={L('Employee', 'কর্মচারী')} options={activeEmployeeOptions} value={advanceForm.employeeId} onSelect={employeeId => setAdvanceForm({ ...advanceForm, employeeId })} />
            {advanceEmployee && !hasAdvanceLimit && <Text style={{ marginBottom: 12, color: '#B91C1C' }}>{L('Advance limits are unavailable. Reload payroll after updating the server.', 'অগ্রিমের সীমা পাওয়া যায়নি। সার্ভার আপডেটের পর পেরোল আবার খুলুন।')}</Text>}
            {advanceEmployee && hasAdvanceLimit && <Text style={{ marginBottom: 12 }}>{L('Already advanced', 'ইতোমধ্যে অগ্রিম')} {money(advanceEmployee.currentSalaryAdvance)} · {L('Available', 'আরও দেওয়া যাবে')} {money(advanceEmployee.advanceAvailable)}</Text>}
            <LabeledSelect label={L('Payment account', 'পেমেন্ট অ্যাকাউন্ট')} options={accountOptions} value={advanceForm.accountId} onSelect={accountId => setAdvanceForm({ ...advanceForm, accountId })} />
            {insufficientAdvanceFunds && <Text style={{ marginBottom: 10, color: '#B91C1C' }}>{L('This account has insufficient funds. Select a funded account or add funds first.', 'এই অ্যাকাউন্টে পর্যাপ্ত টাকা নেই। পর্যাপ্ত ব্যালেন্সসহ অ্যাকাউন্ট বাছুন অথবা আগে টাকা জমা দিন।')}</Text>}
            <LabeledInput label={L('Advance amount (৳)', 'অগ্রিমের পরিমাণ (৳)')} value={advanceForm.amount} onChangeText={amount => setAdvanceForm({ ...advanceForm, amount })} keyboardType="numeric" />
            <View style={{ flexDirection: 'row', gap: 10, justifyContent: 'flex-end' }}>
              <TouchableOpacity disabled={advanceSaving} onPress={() => setAdvanceForm(null)} style={{ padding: 10 }}><Text>{L('Cancel', 'বাতিল')}</Text></TouchableOpacity>
              <TouchableOpacity disabled={advanceSaving || !hasAdvanceLimit || !!insufficientAdvanceFunds} onPress={saveAdvance} style={{ padding: 10, backgroundColor: advanceSaving || !hasAdvanceLimit || insufficientAdvanceFunds ? color.muted : color.primary, borderRadius: 8 }}><Text style={{ color: '#FFFFFF', fontWeight: '700' }}>{L('Pay advance', 'অগ্রিম দিন')}</Text></TouchableOpacity>
            </View>
          </ScrollView>
        </View>}
      </Modal>

      {/* 3. Employee Loan Modal */}
      <Modal visible={loanModalOpen} transparent animationType="fade" onRequestClose={() => setLoanModalOpen(false)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'center', alignItems: 'center', padding: 16 }}>
          <View style={{ width: '100%', maxWidth: 540, backgroundColor: '#FFFFFF', borderRadius: 16, overflow: 'hidden' }}>
            <View style={{ backgroundColor: '#C2410C', paddingHorizontal: 18, paddingVertical: 14, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <Text style={{ fontSize: 17, fontWeight: '800', color: '#FFFFFF' }}>
                {L('Employee Loan Disbursement', 'কর্মচারী লোন বিতরণ')}
              </Text>
              <TouchableOpacity onPress={() => setLoanModalOpen(false)}>
                <AppIcon name={icons.cancel} size={22} iconColor="#FFFFFF" />
              </TouchableOpacity>
            </View>
            <ScrollView style={{ padding: 18, maxHeight: 580 }}>
              <LabeledInput
                label={L('Loan ID & Voucher No', 'লোন আইডি ও ভাউচার নং')}
                value={L('Auto-generated on disbursement (LN-YYYY-XXXX / ELV-YYYY-XXXX)', 'বিতরণের সাথে স্বয়ংক্রিয়ভাবে তৈরি হবে')}
                onChangeText={() => {}}
                editable={false}
              />
              <LabeledSelect
                label={`${L('Select Employee', 'কর্মচারী নির্বাচন করুন')} *`}
                value={loanEmpId}
                options={activeEmployeeOptions}
                onSelect={setLoanEmpId}
                placeholder={L('Choose active employee', 'সক্রিয় কর্মচারী বাছুন')}
              />
              <LabeledDate label={L('Loan Date', 'লোনের তারিখ')} value={loanDate} onChange={setLoanDate} />
              <LabeledInput label={`${L('Loan Amount (৳)', 'লোনের পরিমাণ (৳)')} *`} value={loanAmount} onChangeText={setLoanAmount} keyboardType="numeric" placeholder="30000" />
              <LabeledSelect
                label={`${L('Disbursement Account', 'বিতরণ অ্যাকাউন্ট (অ্যাকাউন্টসমূহ)')} *`}
                value={loanAccountId}
                options={accountOptions}
                onSelect={setLoanAccountId}
                placeholder={L('Select Cash / Bank account', 'ক্যাশ বা ব্যাংক অ্যাকাউন্ট বাছুন')}
              />
              <LabeledInput label={`${L('Monthly Installment (৳)', 'মাসিক কিস্তি (৳)')} *`} value={loanInstallment} onChangeText={setLoanInstallment} keyboardType="numeric" placeholder="3000" />
              {computedLoanDuration ? (
                <View style={{ backgroundColor: '#FFF7ED', borderRadius: 10, padding: 10, marginBottom: 12, borderWidth: 1, borderColor: '#FDBA74' }}>
                  <Text style={{ fontSize: 13, fontWeight: '700', color: '#9A3412' }}>
                    {L('Estimated Loan Duration', 'আনুমানিক মেয়াদ')}: {numStr(computedLoanDuration)} {L('month(s)', 'মাস')}
                  </Text>
                </View>
              ) : null}
              <LabeledInput label={L('Description / Purpose', 'বিবরণ / উদ্দেশ্য')} value={loanDesc} onChangeText={setLoanDesc} multiline placeholder={L('Optional purpose of loan', 'লোনের উদ্দেশ্য (ঐচ্ছিক)')} />

              <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 8 }}>
                <TouchableOpacity onPress={() => setLoanModalOpen(false)} style={{ paddingHorizontal: 18, paddingVertical: 11, borderRadius: 10, backgroundColor: '#F1F5F9' }}>
                  <Text style={{ fontWeight: '700', color: color.text }}>{L('Cancel', 'বাতিল')}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={submitLoan} disabled={loanSaving} style={{ paddingHorizontal: 20, paddingVertical: 11, borderRadius: 10, backgroundColor: '#C2410C', opacity: loanSaving ? 0.6 : 1 }}>
                  <Text style={{ fontWeight: '700', color: '#FFFFFF' }}>{loanSaving ? L('Disbursing...', 'প্রক্রিয়াধীন...') : L('Confirm & Disburse Loan', 'লোন নিশ্চিত ও বিতরণ করুন')}</Text>
                </TouchableOpacity>
              </View>
            </ScrollView>
          </View>
        </View>
      </Modal>

      {/* 3b. Loan Created Voucher Confirmation Modal */}
      <Modal visible={!!createdLoanVoucher} transparent animationType="fade" onRequestClose={() => setCreatedLoanVoucher(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'center', alignItems: 'center', padding: 16 }}>
          {createdLoanVoucher ? (
            <View style={{ width: '100%', maxWidth: 460, backgroundColor: '#FFFFFF', borderRadius: 16, padding: 20, gap: 12 }}>
              <Text style={{ fontSize: 18, fontWeight: '800', color: '#15803D' }}>
                {L('Loan Disbursed Successfully', 'লোন বিতরণ সম্পন্ন হয়েছে')}
              </Text>
              <Text style={{ fontSize: 13, color: color.text }}>
                {L('Voucher No', 'ভাউচার নং')}: <Text style={{ fontWeight: '800' }}>{createdLoanVoucher.invoiceNumber}</Text> ({createdLoanVoucher.loanNumber})
              </Text>
              <Text style={{ fontSize: 13, color: color.text }}>
                {L('Employee', 'কর্মচারী')}: <Text style={{ fontWeight: '700' }}>{createdLoanVoucher.employee.name}</Text> • {L('Amount', 'পরিমাণ')}: <Text style={{ fontWeight: '800' }}>{money(createdLoanVoucher.loanAmount)}</Text>
              </Text>
              <Text style={{ fontSize: 13, color: color.muted }}>
                {L('Deducted from', 'কর্তনকৃত অ্যাকাউন্ট')}: {createdLoanVoucher.disbursementAccount.name}
              </Text>
              <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                <TouchableOpacity onPress={() => previewEmployeeLoanVoucher(createdLoanVoucher, business, money, lang)} style={{ paddingHorizontal: 14, paddingVertical: 10, borderRadius: 9, backgroundColor: '#F1F5F9' }}>
                  <Text style={{ fontWeight: '700', color: color.text }}>{L('Preview Voucher', 'প্রিভিউ')}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => printEmployeeLoanVoucher(createdLoanVoucher, business, money, lang)} style={{ paddingHorizontal: 14, paddingVertical: 10, borderRadius: 9, backgroundColor: color.primary }}>
                  <Text style={{ fontWeight: '700', color: '#FFFFFF' }}>{L('Print Loan Voucher', 'ভাউচার প্রিন্ট')}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setCreatedLoanVoucher(null)} style={{ paddingHorizontal: 14, paddingVertical: 10, borderRadius: 9, backgroundColor: '#E2E8F0' }}>
                  <Text style={{ fontWeight: '700', color: color.text }}>{L('Close', 'বন্ধ')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : null}
        </View>
      </Modal>

      {/* 4. Individual Salary Payment Modal */}
      <Modal visible={!!payingRecord} transparent animationType="fade" onRequestClose={() => setPayingRecord(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'center', alignItems: 'center', padding: 16 }}>
          {payingRecord ? (
            <View style={{ width: '100%', maxWidth: 480, backgroundColor: '#FFFFFF', borderRadius: 16, overflow: 'hidden' }}>
              <View style={{ backgroundColor: '#16A34A', paddingHorizontal: 18, paddingVertical: 14, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ fontSize: 17, fontWeight: '800', color: '#FFFFFF' }}>
                  {L('Pay Employee Salary', 'কর্মচারীর বেতন পরিশোধ')}
                </Text>
                <TouchableOpacity onPress={() => setPayingRecord(null)}>
                  <AppIcon name={icons.cancel} size={22} iconColor="#FFFFFF" />
                </TouchableOpacity>
              </View>
              <View style={{ padding: 18, gap: 10 }}>
                <View style={{ backgroundColor: '#F8FAFC', borderRadius: 10, padding: 12, borderWidth: 1, borderColor: color.line, gap: 5 }}>
                  <Text style={{ fontSize: 14, fontWeight: '800', color: color.text }}>
                    {payingRecord.employee.employeeCode} — {payingRecord.employee.name}
                  </Text>
                  <Text style={{ fontSize: 12, color: color.muted }}>{formatMonthYear(payingRecord.payrollMonth, payingRecord.payrollYear, lang)}</Text>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', marginTop: 6 }}>
                    <Text style={{ fontSize: 13, color: color.muted }}>{L('Basic Salary', 'মূল বেতন')}</Text>
                    <Text style={{ fontSize: 13, fontWeight: '700', color: color.text }}>{money(payingRecord.basicSalary)}</Text>
                  </View>
                  {!!payingRecord.extraArrears && <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text>{L('Additional arrears', 'অতিরিক্ত বকেয়া')}</Text><Text>{money(payingRecord.extraArrears)}</Text></View>}
                  {!!payingRecord.bonus && <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text>{L('Bonus', 'বোনাস')}</Text><Text>{money(payingRecord.bonus)}</Text></View>}
                  {!!payingRecord.salaryAdvance && <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text>{L('Salary advance', 'অগ্রিম বেতন')}</Text><Text>-{money(payingRecord.salaryAdvance)}</Text></View>}
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text style={{ fontSize: 13, color: color.muted }}>{L('Loan Adjustment', 'লোন সমন্বয়')}</Text>
                    <Text style={{ fontSize: 13, fontWeight: '700', color: '#B91C1C' }}>-{money(payingRecord.loanAdjustment)}</Text>
                  </View>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderColor: color.line, paddingTop: 6, marginTop: 4 }}>
                    <Text style={{ fontSize: 14, fontWeight: '800', color: color.text }}>{L('Net pay for this month', 'এই মাসের নিট প্রদেয় বেতন')}</Text>
                    <Text style={{ fontSize: 16, fontWeight: '800', color: '#15803D' }}>{money(payingRecord.netSalary)}</Text>
                  </View>
                </View>

                <LabeledSelect
                  label={`${L('Payment Account', 'পেমেন্ট অ্যাকাউন্ট')} *`}
                  value={payAccountId}
                  options={accountOptions}
                  onSelect={setPayAccountId}
                  placeholder={L('Select Cash / Bank account', 'অ্যাকাউন্ট নির্বাচন করুন')}
                />
                <LabeledDate label={L('Payment Date', 'পরিশোধের তারিখ')} value={payDate} onChange={setPayDate} />

                <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 6 }}>
                  <TouchableOpacity onPress={() => setPayingRecord(null)} style={{ paddingHorizontal: 18, paddingVertical: 11, borderRadius: 10, backgroundColor: '#F1F5F9' }}>
                    <Text style={{ fontWeight: '700', color: color.text }}>{L('Cancel', 'বাতিল')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={confirmIndividualPay} disabled={paySaving} style={{ paddingHorizontal: 20, paddingVertical: 11, borderRadius: 10, backgroundColor: '#16A34A', opacity: paySaving ? 0.6 : 1 }}>
                    <Text style={{ fontWeight: '700', color: '#FFFFFF' }}>{paySaving ? L('Paying...', 'পরিশোধ হচ্ছে...') : L('Confirm Payment', 'পরিশোধ নিশ্চিত করুন')}</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          ) : null}
        </View>
      </Modal>

      {/* 4b. Salary Paid Voucher Prompt Modal */}
      <Modal visible={!!paidVoucher} transparent animationType="fade" onRequestClose={() => setPaidVoucher(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'center', alignItems: 'center', padding: 16 }}>
          {paidVoucher ? (
            <View style={{ width: '100%', maxWidth: 460, backgroundColor: '#FFFFFF', borderRadius: 16, padding: 20, gap: 10 }}>
              <Text style={{ fontSize: 18, fontWeight: '800', color: '#15803D' }}>
                {L('Salary Payment Completed', 'বেতন পরিশোধ সম্পন্ন হয়েছে')}
              </Text>
              <Text style={{ fontSize: 13, color: color.text }}>
                {L('Voucher No', 'ভাউচার নং')}: <Text style={{ fontWeight: '800' }}>{paidVoucher.paymentVoucherNo}</Text>
              </Text>
              <Text style={{ fontSize: 13, color: color.text }}>
                {paidVoucher.employee.name} • {L('Net Paid', 'নিট পরিশোধ')}: <Text style={{ fontWeight: '800' }}>{money(paidVoucher.netSalary)}</Text>
                {paidVoucher.loanAdjustment > 0 ? ` (${L('Loan Adjusted', 'লোন সমন্বয়')}: ${money(paidVoucher.loanAdjustment)})` : ''}
              </Text>
              <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 8 }}>
                <TouchableOpacity onPress={() => previewSalaryPaymentVoucher(paidVoucher, business, money, lang)} style={{ paddingHorizontal: 14, paddingVertical: 10, borderRadius: 9, backgroundColor: '#F1F5F9' }}>
                  <Text style={{ fontWeight: '700', color: color.text }}>{L('Preview', 'প্রিভিউ')}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => printSalaryPaymentVoucher(paidVoucher, business, money, lang)} style={{ paddingHorizontal: 14, paddingVertical: 10, borderRadius: 9, backgroundColor: color.primary }}>
                  <Text style={{ fontWeight: '700', color: '#FFFFFF' }}>{L('Print Voucher', 'ভাউচার প্রিন্ট')}</Text>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setPaidVoucher(null)} style={{ paddingHorizontal: 14, paddingVertical: 10, borderRadius: 9, backgroundColor: '#E2E8F0' }}>
                  <Text style={{ fontWeight: '700', color: color.text }}>{L('Close', 'বন্ধ')}</Text>
                </TouchableOpacity>
              </View>
            </View>
          ) : null}
        </View>
      </Modal>

      {/* 5. Pay All Confirmation Modal */}
      <Modal visible={payAllOpen} transparent animationType="fade" onRequestClose={() => setPayAllOpen(false)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'center', alignItems: 'center', padding: 16 }}>
          {monthly ? (
            <View style={{ width: '100%', maxWidth: 500, backgroundColor: '#FFFFFF', borderRadius: 16, overflow: 'hidden' }}>
              <View style={{ backgroundColor: '#16A34A', paddingHorizontal: 18, paddingVertical: 14, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ fontSize: 17, fontWeight: '800', color: '#FFFFFF' }}>
                  {L('Confirm Pay All', 'সবাইকে বেতন পরিশোধ নিশ্চিত করুন')}
                </Text>
                <TouchableOpacity onPress={() => setPayAllOpen(false)}>
                  <AppIcon name={icons.cancel} size={22} iconColor="#FFFFFF" />
                </TouchableOpacity>
              </View>
              <View style={{ padding: 18, gap: 10 }}>
                <View style={{ backgroundColor: '#F8FAFC', borderRadius: 10, padding: 12, borderWidth: 1, borderColor: color.line, gap: 6 }}>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text style={{ color: color.muted, fontSize: 13 }}>{L('Payroll Month', 'বেতনের মাস')}</Text>
                    <Text style={{ fontWeight: '800', color: color.text, fontSize: 13 }}>{formatMonthYear(month, year, lang)}</Text>
                  </View>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text style={{ color: color.muted, fontSize: 13 }}>{L('Total Employees', 'মোট কর্মচারী')}</Text>
                    <Text style={{ fontWeight: '700', color: color.text, fontSize: 13 }}>{numStr(monthly.summary.totalEmployees)}</Text>
                  </View>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text style={{ color: color.muted, fontSize: 13 }}>{L('Total Basic Salary', 'মোট মূল বেতন')}</Text>
                    <Text style={{ fontWeight: '700', color: color.text, fontSize: 13 }}>{money(monthly.summary.totalBasicSalary)}</Text>
                  </View>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text>{L('Total advances', 'মোট অগ্রিম বেতন')}</Text><Text>{money(monthly.summary.totalSalaryAdvance ?? 0)}</Text>
                  </View>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text style={{ color: color.muted, fontSize: 13 }}>{L('Total Loan Adjustment', 'মোট লোন সমন্বয়')}</Text>
                    <Text style={{ fontWeight: '700', color: '#B91C1C', fontSize: 13 }}>{money(monthly.summary.totalLoanAdjustment)}</Text>
                  </View>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text style={{ color: color.muted, fontSize: 13 }}>{L('Total Net Salary', 'মোট নিট বেতন')}</Text>
                    <Text style={{ fontWeight: '700', color: color.text, fontSize: 13 }}>{money(monthly.summary.totalNetSalary)}</Text>
                  </View>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}>
                    <Text style={{ color: color.muted, fontSize: 13 }}>{L('Already Paid', 'ইতোমধ্যে পরিশোধিত')}</Text>
                    <Text style={{ fontWeight: '700', color: '#15803D', fontSize: 13 }}>{numStr(monthly.summary.paidCount)} ({money(monthly.summary.totalPaid)})</Text>
                  </View>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderColor: color.line, paddingTop: 6, marginTop: 2 }}>
                    <Text style={{ fontWeight: '800', color: color.text, fontSize: 14 }}>
                      {L('Pending to Pay Now', 'এখন পরিশোধযোগ্য')} ({numStr(monthly.summary.pendingCount)})
                    </Text>
                    <Text style={{ fontWeight: '800', color: '#15803D', fontSize: 16 }}>{money(monthly.summary.totalPending)}</Text>
                  </View>
                </View>

                <LabeledSelect
                  label={`${L('Payment Account', 'পেমেন্ট অ্যাকাউন্ট')} *`}
                  value={payAllAccountId}
                  options={accountOptions}
                  onSelect={setPayAllAccountId}
                  placeholder={L('Select Cash / Bank account', 'অ্যাকাউন্ট নির্বাচন করুন')}
                />
                <LabeledDate label={L('Payment Date', 'পরিশোধের তারিখ')} value={payAllDate} onChange={setPayAllDate} />

                <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 10, marginTop: 6 }}>
                  <TouchableOpacity onPress={() => setPayAllOpen(false)} style={{ paddingHorizontal: 18, paddingVertical: 11, borderRadius: 10, backgroundColor: '#F1F5F9' }}>
                    <Text style={{ fontWeight: '700', color: color.text }}>{L('Cancel', 'বাতিল')}</Text>
                  </TouchableOpacity>
                  <TouchableOpacity onPress={confirmPayAll} disabled={payAllSaving} style={{ paddingHorizontal: 20, paddingVertical: 11, borderRadius: 10, backgroundColor: '#16A34A', opacity: payAllSaving ? 0.6 : 1 }}>
                    <Text style={{ fontWeight: '700', color: '#FFFFFF' }}>{payAllSaving ? L('Processing...', 'প্রক্রিয়াধীন...') : L('Confirm Pay All', 'সবাইকে পরিশোধ করুন')}</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          ) : null}
        </View>
      </Modal>

      {/* 6. Payroll Record Details Modal */}
      <Modal visible={!!detailRecord} transparent animationType="fade" onRequestClose={() => setDetailRecord(null)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.45)', justifyContent: 'center', alignItems: 'center', padding: 16 }}>
          {detailRecord ? (
            <View style={{ width: '100%', maxWidth: 480, backgroundColor: '#FFFFFF', borderRadius: 16, overflow: 'hidden' }}>
              <View style={{ backgroundColor: color.primary, paddingHorizontal: 18, paddingVertical: 14, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
                <Text style={{ fontSize: 17, fontWeight: '800', color: '#FFFFFF' }}>
                  {L('Payroll Details', 'বেতনের বিস্তারিত')} • {detailRecord.payrollNumber}
                </Text>
                <TouchableOpacity onPress={() => setDetailRecord(null)}>
                  <AppIcon name={icons.cancel} size={22} iconColor="#FFFFFF" />
                </TouchableOpacity>
              </View>
              <View style={{ padding: 18, gap: 8 }}>
                <Text style={{ fontSize: 15, fontWeight: '800', color: color.text }}>{detailRecord.employee.employeeCode} — {detailRecord.employee.name}</Text>
                <Text style={{ fontSize: 13, color: color.muted }}>{detailRecord.employee.phone} • {formatMonthYear(detailRecord.payrollMonth, detailRecord.payrollYear, lang)}</Text>
                <View style={{ backgroundColor: '#F8FAFC', borderRadius: 10, padding: 12, borderWidth: 1, borderColor: color.line, gap: 6, marginTop: 6 }}>
                  {(detailRecord.salaryArrears ?? 0) > 0 && <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={{ color: color.muted }}>{L('Salary arrears', 'বকেয়া বেতন')}</Text><Text style={{ fontWeight: '700' }}>{money(detailRecord.salaryArrears ?? 0)}</Text></View>}
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={{ color: color.muted }}>{L('Basic Salary', 'মূল বেতন')}</Text><Text style={{ fontWeight: '700' }}>{money(detailRecord.basicSalary)}</Text></View>
                  {!!detailRecord.bonus && <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text>{L('Bonus', 'বোনাস')}</Text><Text>{money(detailRecord.bonus)}</Text></View>}
                  {!!detailRecord.salaryAdvance && <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text>{L('Salary advance', 'অগ্রিম বেতন')}</Text><Text>-{money(detailRecord.salaryAdvance)}</Text></View>}
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between' }}><Text style={{ color: color.muted }}>{L('Loan Adjustment', 'লোন সমন্বয়')}</Text><Text style={{ fontWeight: '700', color: '#B91C1C' }}>-{money(detailRecord.loanAdjustment)}</Text></View>
                  <View style={{ flexDirection: 'row', justifyContent: 'space-between', borderTopWidth: 1, borderColor: color.line, paddingTop: 6 }}><Text style={{ fontWeight: '800' }}>{L('Net Salary', 'নিট বেতন')}</Text><Text style={{ fontWeight: '800', color: color.primary }}>{money(detailRecord.netWithArrears ?? detailRecord.netSalary)}</Text></View>
                </View>

                {detailRecord.paymentStatus === 'paid' ? (
                  <View style={{ gap: 4, marginTop: 4 }}>
                    <Text style={{ fontSize: 13, color: color.muted }}>{L('Voucher No', 'ভাউচার নং')}: <Text style={{ color: color.text, fontWeight: '700' }}>{detailRecord.paymentVoucherNo || '—'}</Text></Text>
                    <Text style={{ fontSize: 13, color: color.muted }}>{L('Payment Account', 'অ্যাকাউন্ট')}: <Text style={{ color: color.text, fontWeight: '700' }}>{detailRecord.paymentAccount?.name || '—'}</Text></Text>
                    <Text style={{ fontSize: 13, color: color.muted }}>{L('Payment Date', 'তারিখ')}: <Text style={{ color: color.text, fontWeight: '700' }}>{detailRecord.paymentDate ? numStr(detailRecord.paymentDate) : '—'}</Text></Text>
                    <Text style={{ fontSize: 13, color: color.muted }}>{L('Transaction Ref', 'লেনদেন রেফারেন্স')}: <Text style={{ color: color.text, fontWeight: '700' }}>{detailRecord.paymentReference || '—'}</Text></Text>
                  </View>
                ) : null}

                {(detailRecord.loanAdjustments ?? []).length > 0 ? (
                  <View style={{ marginTop: 6 }}>
                    <Text style={{ fontSize: 12, fontWeight: '700', color: color.muted, marginBottom: 4 }}>{L('Loan Adjustments Applied:', 'প্রয়োগকৃত লোন সমন্বয়:')}</Text>
                    {detailRecord.loanAdjustments!.map(a => (
                      <Text key={a.id} style={{ fontSize: 12, color: color.text }}>
                        • {a.employeeLoan?.loanNumber}: {money(a.installmentAmount)} ({L('Remaining', 'অবশিষ্ট')}: {money(a.employeeLoan?.remainingBalance ?? 0)})
                      </Text>
                    ))}
                  </View>
                ) : null}

                <View style={{ flexDirection: 'row', justifyContent: 'flex-end', gap: 8, marginTop: 10 }}>
                  {detailRecord.paymentStatus === 'paid' ? (
                    <>
                      <TouchableOpacity onPress={() => previewSalaryPaymentVoucher(detailRecord, business, money, lang)} style={{ paddingHorizontal: 14, paddingVertical: 9, borderRadius: 9, backgroundColor: '#F1F5F9' }}>
                        <Text style={{ fontWeight: '700', color: color.text }}>{L('View Voucher', 'ভাউচার দেখুন')}</Text>
                      </TouchableOpacity>
                      <TouchableOpacity onPress={() => printSalaryPaymentVoucher(detailRecord, business, money, lang)} style={{ paddingHorizontal: 14, paddingVertical: 9, borderRadius: 9, backgroundColor: color.primary }}>
                        <Text style={{ fontWeight: '700', color: '#FFFFFF' }}>{L('Print Voucher', 'প্রিন্ট')}</Text>
                      </TouchableOpacity>
                    </>
                  ) : null}
                  <TouchableOpacity onPress={() => setDetailRecord(null)} style={{ paddingHorizontal: 14, paddingVertical: 9, borderRadius: 9, backgroundColor: '#E2E8F0' }}>
                    <Text style={{ fontWeight: '700', color: color.text }}>{L('Close', 'বন্ধ')}</Text>
                  </TouchableOpacity>
                </View>
              </View>
            </View>
          ) : null}
        </View>
      </Modal>

      {/* 7. Payroll History Modal */}
      <Modal visible={historyOpen} transparent animationType="fade" onRequestClose={() => setHistoryOpen(false)}>
        <View style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.50)', justifyContent: 'center', alignItems: 'center', padding: 14 }}>
          <View style={{ width: '100%', maxWidth: 1180, maxHeight: '92%', backgroundColor: '#FFFFFF', borderRadius: 16, overflow: 'hidden' }}>
            <View style={{ backgroundColor: '#1E3A8A', paddingHorizontal: 18, paddingVertical: 14, flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' }}>
              <View>
                <Text style={{ fontSize: 18, fontWeight: '800', color: '#FFFFFF' }}>
                  {L('Monthly Payroll Payment History', 'মাসিক বেতন পরিশোধের ইতিহাস')}
                </Text>
                <Text style={{ fontSize: 12, color: '#BFDBFE' }}>
                  {L('Displays completed (paid) salary payments for the selected month', 'নির্বাচিত মাসের শুধুমাত্র পরিশোধিত বেতনের তথ্য দেখানো হচ্ছে')}
                </Text>
              </View>
              <TouchableOpacity onPress={() => setHistoryOpen(false)}>
                <AppIcon name={icons.cancel} size={22} iconColor="#FFFFFF" />
              </TouchableOpacity>
            </View>

            {/* Filter & Print Bar */}
            <View style={{ padding: 14, backgroundColor: '#F8FAFC', borderBottomWidth: 1, borderColor: color.line, flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: 10 }}>
              <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 }}>
                {Platform.OS === 'web' ? (
                  <>
                    <select
                      value={histMonth}
                      onChange={e => setHistMonth(Number(e.target.value))}
                      style={{ height: 38, borderRadius: 8, border: '1px solid #CBD5E1', padding: '0 10px', fontSize: 13, fontWeight: 700, background: '#fff' }}
                    >
                      {MONTHS.map(m => <option key={m.value} value={m.value}>{isBn ? m.bn : m.en}</option>)}
                    </select>
                    <select
                      value={histYear}
                      onChange={e => setHistYear(Number(e.target.value))}
                      style={{ height: 38, borderRadius: 8, border: '1px solid #CBD5E1', padding: '0 10px', fontSize: 13, fontWeight: 700, background: '#fff' }}
                    >
                      {yearOptions.map(y => <option key={y} value={y}>{numStr(y)}</option>)}
                    </select>
                  </>
                ) : null}
                <TouchableOpacity
                  onPress={() => loadHistory(histMonth, histYear)}
                  style={{ height: 38, paddingHorizontal: 16, borderRadius: 8, backgroundColor: color.primary, justifyContent: 'center' }}
                >
                  <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 13 }}>{L('Search / View', 'খুঁজুন / দেখুন')}</Text>
                </TouchableOpacity>
              </View>

              <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                <TouchableOpacity
                  disabled={!histData || histData.records.length === 0}
                  onPress={() => histData && previewPayrollHistoryA4(histData.records, histMonth, histYear, business, money, lang)}
                  style={{ height: 38, paddingHorizontal: 12, borderRadius: 8, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#CBD5E1', justifyContent: 'center', opacity: !histData || histData.records.length === 0 ? 0.5 : 1 }}
                >
                  <Text style={{ color: color.text, fontWeight: '700', fontSize: 12 }}>{L('Preview A4', 'প্রিভিউ')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  disabled={!histData || histData.records.length === 0}
                  onPress={exportHistoryExcel}
                  style={{ height: 38, paddingHorizontal: 12, borderRadius: 8, backgroundColor: '#ECFDF5', borderWidth: 1, borderColor: '#6EE7B7', justifyContent: 'center', opacity: !histData || histData.records.length === 0 ? 0.5 : 1 }}
                >
                  <Text style={{ color: '#047857', fontWeight: '700', fontSize: 12 }}>{L('Excel (.xlsx)', 'এক্সেল (.xlsx)')}</Text>
                </TouchableOpacity>
                <TouchableOpacity
                  disabled={!histData || histData.records.length === 0}
                  onPress={() => histData && printPayrollHistoryA4(histData.records, histMonth, histYear, business, money, lang)}
                  style={{ height: 38, paddingHorizontal: 14, borderRadius: 8, backgroundColor: '#1D4ED8', flexDirection: 'row', alignItems: 'center', gap: 6, opacity: !histData || histData.records.length === 0 ? 0.5 : 1 }}
                >
                  <AppIcon name={icons.print} size={16} iconColor="#FFFFFF" />
                  <Text style={{ color: '#FFFFFF', fontWeight: '700', fontSize: 12 }}>{L('Print Monthly Payroll History', 'মাসিক ইতিহাস প্রিন্ট')}</Text>
                </TouchableOpacity>
              </View>
            </View>

            <ScrollView style={{ flex: 1 }}>
              {histLoading ? (
                <View style={{ padding: 48, alignItems: 'center' }}><ActivityIndicator size="large" color={color.primary} /></View>
              ) : !histData || !histData.hasAnyPayroll ? (
                <View style={{ margin: 24, padding: 24, borderRadius: 12, backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#93C5FD', alignItems: 'center', gap: 6 }}>
                  <Text style={{ fontSize: 15, fontWeight: '800', color: '#1E40AF' }}>
                    {L('No payroll records found for the selected month.', 'নির্বাচিত মাসের জন্য কোনো বেতন রেকর্ড পাওয়া যায়নি।')}
                  </Text>
                </View>
              ) : histData.records.length === 0 ? (
                <View style={{ margin: 24, padding: 24, borderRadius: 12, backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FCD34D', alignItems: 'center', gap: 6 }}>
                  <Text style={{ fontSize: 15, fontWeight: '800', color: '#92400E' }}>
                    {L('No salary payments have been completed for this month.', 'এই মাসের কোনো বেতন এখনো পরিশোধ করা হয়নি।')}
                  </Text>
                </View>
              ) : (
                <>
                  <ScrollView horizontal showsHorizontalScrollIndicator contentContainerStyle={{ flexGrow: 1, minWidth: '100%' }}>
                    <View style={{ flex: 1, minWidth: 1380, width: '100%' }}>
                      <View style={{ flexDirection: 'row', backgroundColor: '#F1F5F9', borderBottomWidth: 1, borderColor: color.line, paddingVertical: 10, paddingHorizontal: 12 }}>
                        <Text style={{ width: 38, fontSize: 12, fontWeight: '700', color: color.muted }}>{L('SL', 'ক্রম')}</Text>
                        <Text style={{ width: 90, fontSize: 12, fontWeight: '700', color: color.muted }}>{L('Employee ID', 'আইডি')}</Text>
                        <Text style={{ flex: 1.2, minWidth: 135, fontSize: 12, fontWeight: '700', color: color.muted }}>{L('Employee Name', 'নাম')}</Text>
                        <Text style={{ width: 110, fontSize: 12, fontWeight: '700', color: color.muted }}>{L('Phone', 'মোবাইল')}</Text>
                        <Text style={{ width: 98, fontSize: 12, fontWeight: '700', color: color.muted, textAlign: 'right' }}>{L('Basic', 'মূল বেতন')}</Text>
                        <Text style={{ width: 98, fontSize: 12, fontWeight: '700', color: color.muted, textAlign: 'right' }}>{L('Advance', 'অগ্রিম বেতন')}</Text>
                        <Text style={{ width: 98, fontSize: 12, fontWeight: '700', color: color.muted, textAlign: 'right' }}>{L('Loan Adj.', 'লোন সমন্বয়')}</Text>
                        <Text style={{ width: 102, fontSize: 12, fontWeight: '700', color: color.muted, textAlign: 'right' }}>{L('Net Salary', 'নিট বেতন')}</Text>
                        <Text style={{ width: 120, fontSize: 12, fontWeight: '700', color: color.muted }}>{L('Account', 'অ্যাকাউন্ট')}</Text>
                        <Text style={{ width: 96, fontSize: 12, fontWeight: '700', color: color.muted }}>{L('Date', 'তারিখ')}</Text>
                        <Text style={{ width: 125, fontSize: 12, fontWeight: '700', color: color.muted }}>{L('Voucher No', 'ভাউচার নং')}</Text>
                        <Text style={{ width: 78, fontSize: 12, fontWeight: '700', color: color.muted, textAlign: 'center' }}>{L('Status', 'অবস্থা')}</Text>
                        <Text style={{ width: 150, fontSize: 12, fontWeight: '700', color: color.muted, textAlign: 'right' }}>{L('Actions', 'অ্যাকশন')}</Text>
                      </View>

                      {histData.records.map((r, idx) => (
                        <View key={r.id} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, paddingHorizontal: 12, borderBottomWidth: 1, borderColor: '#F1F5F9', backgroundColor: idx % 2 === 1 ? '#FAFCFF' : '#FFFFFF' }}>
                          <Text style={{ width: 38, fontSize: 12, color: color.muted }}>{numStr(idx + 1)}</Text>
                          <Text style={{ width: 90, fontSize: 12, fontWeight: '700', color: color.primary }}>{r.employee.employeeCode}</Text>
                          <Text style={{ flex: 1.2, minWidth: 135, fontSize: 12, fontWeight: '700', color: color.text }}>{r.employee.name}</Text>
                          <Text style={{ width: 110, fontSize: 12, color: color.text }}>{numStr(r.employee.phone)}</Text>
                          <Text style={{ width: 98, fontSize: 12, color: color.text, textAlign: 'right' }}>{money(r.basicSalary)}</Text>
                          <Text style={{ width: 98, fontSize: 12, color: color.text, textAlign: 'right' }}>{money(r.salaryAdvance ?? 0)}</Text>
                          <Text style={{ width: 98, fontSize: 12, color: r.loanAdjustment > 0 ? '#B91C1C' : color.muted, textAlign: 'right' }}>{money(r.loanAdjustment)}</Text>
                          <Text style={{ width: 102, fontSize: 12, fontWeight: '800', color: '#15803D', textAlign: 'right' }}>{money(r.netSalary)}</Text>
                          <Text numberOfLines={1} style={{ width: 120, fontSize: 12, color: color.text }}>{r.paymentAccount?.name || '—'}</Text>
                          <Text style={{ width: 96, fontSize: 12, color: color.muted }}>{r.paymentDate ? numStr(r.paymentDate) : '—'}</Text>
                          <Text style={{ width: 125, fontSize: 11.5, fontWeight: '700', color: color.text }}>{r.paymentVoucherNo || '—'}</Text>
                          <View style={{ width: 78, alignItems: 'center' }}>
                            <View style={{ backgroundColor: '#DCFCE7', paddingHorizontal: 8, paddingVertical: 2, borderRadius: 999 }}>
                              <Text style={{ fontSize: 11, fontWeight: '700', color: '#15803D' }}>{L('Paid', 'পরিশোধিত')}</Text>
                            </View>
                          </View>
                          <View style={{ width: 150, flexDirection: 'row', justifyContent: 'flex-end', gap: 5 }}>
                            <TouchableOpacity onPress={() => setDetailRecord(r)} style={{ paddingHorizontal: 7, paddingVertical: 5, borderRadius: 6, backgroundColor: '#F1F5F9' }}>
                              <Text style={{ fontSize: 11, fontWeight: '600', color: '#334155' }}>{L('Details', 'বিস্তারিত')}</Text>
                            </TouchableOpacity>
                            <TouchableOpacity onPress={() => previewSalaryPaymentVoucher(r, business, money, lang)} style={{ paddingHorizontal: 7, paddingVertical: 5, borderRadius: 6, backgroundColor: '#EFF6FF' }}>
                              <Text style={{ fontSize: 11, fontWeight: '600', color: '#1D4ED8' }}>{L('Voucher', 'ভাউচার')}</Text>
                            </TouchableOpacity>
                            <TouchableOpacity onPress={() => printSalaryPaymentVoucher(r, business, money, lang)} style={{ paddingHorizontal: 7, paddingVertical: 5, borderRadius: 6, backgroundColor: '#1D4ED8' }}>
                              <Text style={{ fontSize: 11, fontWeight: '700', color: '#FFFFFF' }}>{L('Print', 'প্রিন্ট')}</Text>
                            </TouchableOpacity>
                          </View>
                        </View>
                      ))}
                    </View>
                  </ScrollView>

                  <View style={{ padding: 14, backgroundColor: '#EFF6FF', borderTopWidth: 2, borderColor: '#1E3A8A', flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 12 }}>
                    <View><Text style={{ fontSize: 11, color: color.muted }}>{L('Total Basic Salary', 'মোট মূল বেতন')}</Text><Text style={{ fontSize: 15, fontWeight: '800', color: color.text }}>{money(histData.summary.totalBasicSalary)}</Text></View>
                    <View><Text style={{ fontSize: 11, color: color.muted }}>{L('Total advances', 'মোট অগ্রিম বেতন')}</Text><Text style={{ fontSize: 15, fontWeight: '800', color: '#B91C1C' }}>{money(histData.summary.totalSalaryAdvance ?? 0)}</Text></View>
                    <View><Text style={{ fontSize: 11, color: color.muted }}>{L('Total Loan Adjustment', 'মোট লোন সমন্বয়')}</Text><Text style={{ fontSize: 15, fontWeight: '800', color: '#B91C1C' }}>{money(histData.summary.totalLoanAdjustment)}</Text></View>
                    <View><Text style={{ fontSize: 11, color: color.muted }}>{L('Total Net Salary Paid', 'মোট নিট বেতন পরিশোধ')}</Text><Text style={{ fontSize: 16, fontWeight: '800', color: '#15803D' }}>{money(histData.summary.totalPaid)}</Text></View>
                  </View>
                </>
              )}
            </ScrollView>
          </View>
        </View>
      </Modal>
    </Screen>
  );
}
