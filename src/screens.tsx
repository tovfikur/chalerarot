import React, { useState, useEffect, useRef, useCallback, useMemo } from 'react';
import { View, Text, TextInput, Alert, TouchableOpacity, Pressable, Modal, ActivityIndicator, ScrollView, Share, Platform } from 'react-native';
import { useApp, today, Party, Product, Tx, type PeriodFinance } from './store';
import { BagUnit, CartLine, kgPerUnit, toKg, lineTotal } from './bags';
import { Card, Title, Muted, Btn, Field, RequiredLabel, Chips, Row, Empty, Screen, SectionHead, PageHeader, ListPageHeader, ListTable, type TableColumn, type TableSort, AccountPicker, ACCOUNT_TYPES, methodIcon, methodName, useMoney, useMoneyExact, useNum, useDateStr, color } from './ui';
import { AppIcon, icons } from './icons';
import { RGrid, TwoPanel, FormGrid, useFs, useBreakpoint } from './responsive';
import { SearchToggle, SearchableSelect, SearchDropdown, NoResult, matchProduct, matchParty, codeStartsWith } from './search';
import { api, ApiError, type TxnPayment, type SettlementStatus, DetailItem, RecvDetail, PayDetail, TrashItem, SaleDetail, PurchaseDetail, ReturnDetail, ReturnableTxn, type ServiceLine, type AccountType, type Expense, type MoneyBalance, type MoneyMethod, type MoneyMovementRow, type ChartAccountRow, type SavedJournalEntry, type JournalWrite } from './api';
import { unitDetail, savedInvoicePaidEntries, savedExtraPaid, tradeInvoiceSummary, invoiceProductColumns, invoiceQuantityTotals, fmtTime, buildInvoiceText, buildInvoiceHTML, invoicePaymentAmount, invoicePaymentDescription, InvData, UnitNames, invoiceServiceLine } from './invoice';
import { tp, Key } from './i18n';
import { toEnDigits, toBnDigits, parseNum, localeDigits } from './bn';
import { printReport, printedAtStamp, downloadReportXLSX, downloadReportHTML, buildReportHTML, reportText, type ReportDoc, type ReportRow } from './report';
import { partyBalanceSnapshot } from './partyBalance';
import { downloadXlsxRows } from './stockReport';
import { showEntryError } from './entryDialog';
import { EntryReportButtons } from './EntryReportButtons';
import { InvoiceProductRow } from './InvoiceProductRow';
import { TradeDashboardForm } from './screens/TradeDashboardForm';
import { StockDashboard } from './screens/StockDashboard';
import { ExpenseDashboard } from './screens/ExpenseDashboard';
import { HomeDashboard } from './screens/HomeDashboard';
import { AccountsDashboard } from './screens/AccountsDashboard';
import { BulkUploadModal } from './BulkUploadModal';
export { TradeDashboardForm, StockDashboard, ExpenseDashboard, HomeDashboard, AccountsDashboard, BulkUploadModal };

export type Nav = (r: string) => void;
const num = (v: string) => parseNum(v);

// Shop-friendly unit labels. Never expose technical UOM terms.
const useUnitLabel = () => {
  const { t } = useApp(); const kg = t('kg');
  const label = (u: BagUnit) => (u === 'kg' ? kg : u === 'ton' ? t('ton') : u === 'small' ? t('smallBag') : u === 'medium' ? t('mediumBag') : t('largeBag'));
  return { kg, label };
};

// [ কেজি ] [ ছোট বস্তা ] [ মাঝারি বস্তা ] [ বড় বস্তা ] [ টন ]
function UnitChips({ value, onPick }: { value: BagUnit; onPick: (u: BagUnit) => void }) {
  const { label } = useUnitLabel();
  const fs = useFs(15, 14);
  const opts: BagUnit[] = ['kg', 'small', 'medium', 'large', 'ton'];
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 6 }}>
      {opts.map(u => (
        <TouchableOpacity key={u} onPress={() => onPick(u)} style={{ paddingHorizontal: 14, minHeight: 44, justifyContent: 'center', borderRadius: 22, backgroundColor: value === u ? color.primary : color.primaryLight }}>
          <Text style={{ color: value === u ? '#fff' : color.text, fontSize: fs, fontWeight: value === u ? '700' : '400' }}>{label(u)}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

// KG → decimal input, bags/ton → simple integer stepper. Shared by Sales and Purchase.
function QtyInput({ unit, value, onChange }: { unit: BagUnit; value: string; onChange: (v: string) => void }) {
  const { t } = useApp(); const { kg, label } = useUnitLabel();
  const fs = useFs(20, 16);
  const isKg = unit === 'kg';
  // KG allows decimals, bags/ton stay whole numbers.
  const clean = (v: string) => {
    const s = toEnDigits(v);
    if (isKg) {
      const c = s.replace(/[^0-9.]/g, '');
      const i = c.indexOf('.');
      return i === -1 ? c : c.slice(0, i + 1) + c.slice(i + 1).replace(/\./g, '');
    }
    return s.replace(/[^0-9]/g, '');
  };
  const cur = isKg ? parseNum(value) : parseInt(toEnDigits(value || '0'), 10);
  const bump = (d: number) => {
    const next = cur + d;
    onChange(String(next <= 0 ? 0 : isKg ? Math.round(next * 100) / 100 : Math.floor(next)));
  };
  return (
    <View style={{ marginBottom: 10 }}>
      <Muted>{t('qty')} ({isKg ? kg : label(unit)})</Muted>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 12, marginTop: 6, width: '100%' }}>
        <TouchableOpacity onPress={() => bump(-1)} style={{ minHeight: 52, minWidth: 52, flexShrink: 0, alignItems: 'center', justifyContent: 'center', borderRadius: 14, backgroundColor: '#fff', borderWidth: 1.5, borderColor: color.primary }}>
          <AppIcon name={icons.minus} size={24} iconColor={color.primary} />
        </TouchableOpacity>
        <TextInput
          value={value}
          onChangeText={v => onChange(clean(v))}
          keyboardType="numeric"
          textAlign="center"
          selectionColor={color.primary}
          style={{ width: 72, minHeight: 52, fontSize: fs, fontWeight: '700', color: color.text, backgroundColor: color.bg, borderRadius: 14, paddingHorizontal: 4, outlineStyle: 'none' } as any}
        />
        <TouchableOpacity onPress={() => bump(1)} style={{ minHeight: 52, minWidth: 52, flexShrink: 0, alignItems: 'center', justifyContent: 'center', borderRadius: 14, backgroundColor: color.primary }}>
          <AppIcon name={icons.plus} size={24} iconColor="#fff" />
        </TouchableOpacity>
      </View>
    </View>
  );
}

export function Home({ go }: { go?: (r: string) => void } = {}) {
  const { t, lang, stats, customers, sales, cTx, expenses, returns, financeToday } = useApp();
  const m = useMoney(); const n = useNum(); const fd = useDateStr(); const s = stats();
  const [view, setView] = useState<null | 'sale' | 'due' | 'collect' | 'profit' | 'cogs' | 'pexp'>(null);
  const [cgroup, setCgroup] = useState<string | null>(null);
  const [inv, setInv] = useState<string | null>(null);
  const [rc, setRc] = useState<string | null>(null);
  const [retV, setRetV] = useState<string | null>(null);
  const td = today();
  const tSales = sales.filter(x => x.date === td);
  const tRet = returns.filter(r => r.kind === 'sale' && r.date === td);
  const tPays = cTx.filter(x => x.kind === 'payment' && x.date === td);
  const tExp = expenses.filter(e => e.date === td);
  const custName = (id?: string) => {
    if (!id || id === 'cash') return t('cashSale');
    return customers.find(c => c.id === id)?.name ?? t('cashSale');
  };
  const Stat = ({ l, v, icon, iconColor, iconBg, onPress }: { l: string; v: number; icon: React.ComponentProps<typeof AppIcon>['name']; iconColor: string; iconBg: string; onPress: () => void }) => {
    return (
      <TouchableOpacity onPress={onPress} activeOpacity={0.8} style={{ flex: 1, minWidth: 220, backgroundColor: '#fff', borderRadius: 12, padding: 16, borderWidth: 1, borderColor: '#E2E8E4', flexDirection: 'row', alignItems: 'center', gap: 14 }}>
        <View style={{ width: 50, height: 50, borderRadius: 25, backgroundColor: iconBg, alignItems: 'center', justifyContent: 'center' }}>
          <AppIcon name={icon} size={24} iconColor={iconColor} />
        </View>
        <View style={{ flex: 1 }}>
          <Text style={{ fontSize: 13, color: '#64748B', fontWeight: '500', marginBottom: 4 }}>{l}</Text>
          <Text style={{ fontSize: 20, fontWeight: '700', color: '#0F172A' }}>{m(v)}</Text>
        </View>
      </TouchableOpacity>
    );
  };
  const Head = ({ title, back }: { title: string; back: () => void }) => (
    <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginBottom: 10 }}>
      <TouchableOpacity onPress={back} style={{ minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' }}>
        <AppIcon name={icons.back} size={22} iconColor={color.primary} />
      </TouchableOpacity>
      <Title>{title}</Title>
    </View>
  );
  const dash = (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
      <Stat l={t('todaySale')} v={s.todaySale} icon={icons.sale} iconColor="#1B7F4B" iconBg="#E8F5E9" onPress={() => setView('sale')} />
      <Stat l={t('todayDue')} v={s.todayDue} icon={icons.collect} iconColor="#DC2626" iconBg="#FEE2E2" onPress={() => setView('due')} />
      <Stat l={t('todayCollect')} v={s.todayCollect} icon={icons.collect} iconColor="#2563EB" iconBg="#EFF6FF" onPress={() => setView('collect')} />
      <Stat l={t('todayProfit')} v={s.todayProfit} icon={icons.profit} iconColor="#D97706" iconBg="#FEF3C7" onPress={() => setView('profit')} />
    </View>
  );
  const detail = () => {
    if (view === 'sale') {
      return (
        <View>
          <Head title={t('todaySale')} back={() => setView(null)} />
          <Card>
            <Row left={t('totalSales')} right={m(s.todaySale)} />
            {tSales.map(x => (
              <TouchableOpacity key={x.id} onPress={() => setInv(x.id)}>
                <Row left={x.invoiceNo ?? t('sale')} sub={`${custName(x.customerId)} • ${x.createdAt ? fmtTime(x.createdAt, lang === 'bn') : fd(x.date)}`} right={m(x.total)} />
              </TouchableOpacity>
            ))}
            {tRet.map(r => (
              <TouchableOpacity key={r.id} onPress={() => setRetV(r.id)}>
                <Row left={r.returnNo ?? t('saleReturn')} sub={fd(r.date)} right={m(-r.amount)} neg />
              </TouchableOpacity>
            ))}
            {!tSales.length && !tRet.length ? <Empty /> : null}
          </Card>
        </View>
      );
    }
    if (view === 'due') {
      const dueSales = tSales.filter(x => x.total - x.paid > 0);
      return (
        <View>
          <Head title={t('todayDue')} back={() => setView(null)} />
          <Card>
            <Row left={t('totalDue')} right={m(s.todayDue)} neg={s.todayDue > 0} />
            {s.todayDue <= 0 ? <Muted>{t('noNewDue')}</Muted> : null}
            {dueSales.map(x => (
              <TouchableOpacity key={x.id} onPress={() => setInv(x.id)}>
                <View>
                  <Row left={x.invoiceNo ?? t('sale')} sub={custName(x.customerId)} right={m(x.total - x.paid)} neg />
                  <Muted>{t('total')}: {m(x.total)} • {t('paid')}: {m(x.paid)} • {t('due')}: {m(x.total - x.paid)}</Muted>
                </View>
              </TouchableOpacity>
            ))}
          </Card>
        </View>
      );
    }
    if (view === 'collect') {
      const groups = new Map<string, typeof tPays>();
      for (const x of tPays) {
        const g = groups.get(x.partyId) ?? [];
        g.push(x);
        groups.set(x.partyId, g);
      }
      const sorted = [...groups.entries()].sort((a, b) => {
        const last = (g: typeof tPays) => g.map(x => x.createdAt ?? x.date).sort().reverse()[0] ?? '';
        return last(b[1]) < last(a[1]) ? -1 : 1;
      });
      if (cgroup) {
        const items = [...(groups.get(cgroup) ?? [])].sort((a, b) => {
          const ka = a.createdAt ?? a.date, kb = b.createdAt ?? b.date;
          return ka < kb ? 1 : -1;
        });
        const gTotal = items.reduce((s, x) => s + x.amount, 0);
        return (
          <View>
            <Head title={custName(cgroup)} back={() => setCgroup(null)} />
            <Card>
              <Row left={t('totalPaid')} right={m(gTotal)} />
              {items.map(x => (
                <TouchableOpacity
                  key={x.id}
                  onPress={() => {
                    if (x.saleId && tSales.some(y => y.id === x.saleId)) setInv(x.saleId!);
                    else if (x.partyId !== 'cash') setRc(x.partyId);
                  }}
                >
                  <Row left={x.saleId ? (tSales.find(y => y.id === x.saleId)?.invoiceNo ?? t('sale')) : t('payment')} sub={x.createdAt ? fmtTime(x.createdAt, lang === 'bn') : fd(x.date)} right={m(x.amount)} />
                </TouchableOpacity>
              ))}
            </Card>
          </View>
        );
      }
      return (
        <View>
          <Head title={t('todayCollect')} back={() => setView(null)} />
          <Card>
            <Row left={t('totalPaid')} right={m(s.todayCollect)} />
            {sorted.length ? sorted.map(([pid, items]) => (
              <TouchableOpacity key={pid} onPress={() => setCgroup(pid)}>
                <View style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: color.line }}>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 16, fontWeight: '600', color: color.text }}>{custName(pid)}</Text>
                  </View>
                  <Text style={{ fontSize: 16, fontWeight: '600', color: color.primary }}>{m(items.reduce((a, x) => a + x.amount, 0))}</Text>
                  <AppIcon name={icons.chevR} size={22} iconColor={color.muted} />
                </View>
              </TouchableOpacity>
            )) : <Empty />}
          </Card>
        </View>
      );
    }
    if (view === 'profit') {
      // Canonical figures only: Net Sales - COGS = Gross Profit - Expenses.
      const f = financeToday;
      return (
        <View>
          <Head title={t('todayProfit')} back={() => setView(null)} />
          <Card>
            <SectionHead icon={icons.profit}>{t('todayProfit')}</SectionHead>
            {f ? <ProfitBreakdown f={f} onOpenCogs={() => setView('cogs')} />
              : <Muted>{t('wait')}</Muted>}
            <TouchableOpacity onPress={() => setView('sale')}><Row icon={icons.sale} left={t('totalSales')} right={m(s.todaySale)} /></TouchableOpacity>
            <TouchableOpacity onPress={() => setView('pexp')}><Row icon={icons.calc} left={t('todayExpense')} right={m(s.todayExpense)} neg={s.todayExpense > 0} /></TouchableOpacity>
          </Card>
        </View>
      );
    }
    if (view === 'cogs') {
      // Per-invoice COGS from the stored historical cost snapshot.
      const f = financeToday;
      return (
        <View>
          <Head title={t('cogs')} back={() => setView('profit')} />
          <Card>
            <SectionHead icon={icons.calc}>{t('cogs')}</SectionHead>
            <Row left={t('openingStock')} right={m(f?.openingStockValue ?? 0)} />
            <Row left={t('purchase')} right={m(f?.purchase ?? 0)} />
            {f?.purchaseReturn ? <Row left={`(${t('purchaseReturnLabel')})`} right={m(f.purchaseReturn)} neg /> : null}
            <Row left={`(${t('closingStock')})`} right={m(f?.closingStockValue ?? 0)} neg />
            <Row left={t('cogs')} right={m(f?.cogs ?? 0)} neg={(f?.cogs ?? 0) > 0} />
            {tSales.map(x => (
              <TouchableOpacity key={x.id} onPress={() => setInv(x.id)}>
                <Row left={x.invoiceNo ?? t('sale')} sub={custName(x.customerId)} right={m(x.total - x.profit)} neg />
              </TouchableOpacity>
            ))}
            {!tSales.length ? <Empty /> : null}
          </Card>
        </View>
      );
    }
    if (view === 'pexp') {
      return (
        <View>
          <Head title={t('todayExpense')} back={() => setView('profit')} />
          <Card>
            {tExp.map(e => <Row key={e.id} left={e.stockAdjustment ? (lang === 'bn' ? 'স্টক সমন্বয়' : 'Inventory adjustment') : e.category === 'other' && e.customName ? e.customName : t(exKey(e.category))} sub={fd(e.date)} right={m(e.amount)} neg />)}
            {!tExp.length ? <Empty /> : null}
          </Card>
        </View>
      );
    }
    return null;
  };
  if (!view) {
    return (
      <View style={{ flex: 1, backgroundColor: color.bg }}>
        <HomeDashboard
          go={go}
          onOpenInvoice={(id) => setInv(id)}
          onOpenRecv={(id) => setRc(id)}
          onOpenReturn={(id) => setRetV(id)}
          onDrillDown={(v) => setView(v)}
        />
        {inv ? <InvoiceModal kind="sale" id={inv} onClose={() => setInv(null)} /> : null}
        {rc ? <ReceivableModal id={rc} onClose={() => setRc(null)} /> : null}
        {retV ? <ReturnModal id={retV} onClose={() => setRetV(null)} /> : null}
      </View>
    );
  }
  return (
    <Screen>
      {detail()}
      {inv ? <InvoiceModal kind="sale" id={inv} onClose={() => setInv(null)} /> : null}
      {rc ? <ReceivableModal id={rc} onClose={() => setRc(null)} /> : null}
      {retV ? <ReturnModal id={retV} onClose={() => setRetV(null)} /> : null}
    </Screen>
  );
}

// Reusable POS product card with a fixed content sequence:
// 1. icon + name (reserved 2-line height) → 2. price/kg → 3. stock (KG) → unit + qty → 4. action pinned at bottom.
// Equal-height rows come from the grid (stretch) + Card flex:1 + spacer below.
const NAME_LINES = 2;
const NAME_LINE_HEIGHT = 30;
/**
 * One POS product tile.
 *
 * Memoized on purpose: the product grid must stay visually stable while the cart
 * changes, so a tile only re-renders when its own product / in-cart quantity
 * changes. `onAdd` is a stable callback and `inCartKg` is a plain number, so
 * adding to the cart re-renders exactly one tile instead of the whole grid.
 *
 * `inCartKg` is only cart state (unsaved), so the "available" figure is derived
 * locally - the Products list is never refetched while building a sale.
 */
export const ProductCard = React.memo(function ProductCard({
  p,
  cartLine,
  inCartKg,
  onAdd,
}: {
  p: Product;
  cartLine?: CartLine;
  inCartKg: number;
  /** Returns true when the quantity actually landed in the cart. */
  onAdd: (p: Product, unit: BagUnit, enteredQty: number) => boolean;
}) {
  const { t } = useApp(); const m = useMoney(); const n = useNum();
  const { kg, label } = useUnitLabel();
  const nameFs = useFs(20, 16);
  const priceFs = useFs(18, 15);
  const totalFs = useFs(16, 14);
  // Draft state (this tile only): the quantity being prepared with -/+.
  // It is deliberately NOT the cart quantity - the cart lives in QuickSale - and
  // it is cleared after a successful add so the next add starts from 0.
  const [unit, setUnit] = useState<BagUnit>('kg');
  const [qv, setQv] = useState('0');
  const per = kgPerUnit(p, unit);
  const entered = parseNum(qv);
  const wKg = entered * per;
  const shown = unit === 'kg' ? n(entered) : n(Math.floor(entered));
  const bump = (d: number) => {
    const next = unit === 'kg' ? entered + d : Math.floor(entered) + d;
    setQv(String(next <= 0 ? 0 : unit === 'kg' ? Math.round(next * 100) / 100 : next));
  };
  // Add hands the draft quantity to the cart, then clears only the draft. The
  // chosen UOM is kept so repeat adds of the same product/UOM merge into one
  // cart line. Stock, cart and product data are untouched here.
  const addToCart = () => {
    if (onAdd(p, unit, entered)) setQv('0');
  };
  return (
    <Card style={{ flex: 1 }}>
      <View style={{ minHeight: NAME_LINES * NAME_LINE_HEIGHT, marginBottom: 8 }}>
        <View style={{ flexDirection: 'row', alignItems: 'flex-start', gap: 8 }}>
          <View style={{ marginTop: 4 }}>
            <AppIcon name={icons.products} size={22} iconColor={color.muted} />
          </View>
          <Text numberOfLines={NAME_LINES} style={{ flex: 1, flexWrap: 'wrap', fontSize: nameFs, fontWeight: '700', color: color.text, lineHeight: NAME_LINE_HEIGHT }}>
            {p.name}
          </Text>
        </View>
      </View>
      <Text style={{ fontSize: priceFs, fontWeight: '700', color: color.primary }}>{m(p.price)} / {kg}</Text>
      <Muted>{t('currentStock')}: {n(p.qty)} {kg}</Muted>
      {cartLine ? <Muted>{t('inCart')}: {label(cartLine.unit)} × {n(cartLine.enteredQty)} ({n(cartLine.qtyKg)} {kg})</Muted> : null}
      {inCartKg > 0 ? <Muted>{t('available')}: {n(Math.max(0, p.qty - inCartKg))} {kg}</Muted> : null}
      <Muted>{t('saleType')}</Muted>
      <UnitChips value={unit} onPick={u => { setUnit(u); setQv(''); }} />
      {unit !== 'kg' ? <Muted>{n(per)} {kg} / {label(unit)}</Muted> : null}
      {entered > 0 ? <Text style={{ fontSize: totalFs, fontWeight: '700', color: color.primary }}>{t('totalWeight')}: {n(wKg)} {kg} = {m(wKg * p.price)}</Text> : null}
      <View style={{ flex: 1, minHeight: 8 }} />
      <Muted>{t('qty')}</Muted>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginTop: 6, marginBottom: 8 }}>
        <TouchableOpacity onPress={() => bump(-1)} style={{ minHeight: 52, minWidth: 52, alignItems: 'center', justifyContent: 'center', borderRadius: 14, backgroundColor: '#fff', borderWidth: 1.5, borderColor: color.primary }}>
          <AppIcon name={icons.minus} size={24} iconColor={color.primary} />
        </TouchableOpacity>
        <Text style={{ fontSize: 20, fontWeight: '700', flex: 1, textAlign: 'center' }}>{shown}</Text>
        <TouchableOpacity onPress={() => bump(1)} style={{ minHeight: 52, minWidth: 52, alignItems: 'center', justifyContent: 'center', borderRadius: 14, backgroundColor: color.primary }}>
          <AppIcon name={icons.plus} size={24} iconColor="#fff" />
        </TouchableOpacity>
      </View>
      <Btn kind="ghost" icon={icons.add} label={t('tapAdd')} onPress={addToCart} />
    </Card>
  );
});

// Product grid itself is the simple POS: tap to add, +/- quantity, multi-product cart.
export function QuickSale({ done }: { done?: () => void }) {
  const { t, lang, products, customers, bal, sale, business } = useApp(); const m = useMoney(); const n = useNum();
  const { kg, label } = useUnitLabel();
  const { isMobile } = useBreakpoint();
  const [sheetOpen, setSheetOpen] = useState(false);
  const [cart, setCart] = useState<CartLine[]>([]);
  const [party, setParty] = useState<string>();
  const [paid, setPaid] = useState(''); const [next, setNext] = useState(''); const [query, setQuery] = useState('');
  const [accountId, setAccountId] = useState<string>();
  const [success, setSuccess] = useState<{ invoiceNo: string; total: number; id: string } | null>(null);
  // Cart-only state. `cartRef` mirrors it synchronously so `addItem` can stay a
  // stable callback (stable props => memoized tiles don't re-render).
  const cartRef = useRef<CartLine[]>(cart);
  const total = cart.reduce((s, l) => s + lineTotal(l), 0);
  const due = total - num(paid);
  const paidAmt = num(paid);
  const q = query.trim();
  const visible = products.filter(p => matchProduct(p, q));

  const addItem = useCallback((p: Product, unit: BagUnit, enteredQty: number) => {
    if (!(enteredQty > 0)) { showEntryError(lang, lang === 'bn' ? 'পণ্যের পরিমাণ ০-এর বেশি দিন।' : 'Enter a quantity greater than zero.'); return false; }
    // Cart identity is product + sale type: same product + same type merges by
    // adding quantities, same product + different type stays a separate line.
    const qs = cartRef.current;
    const i = qs.findIndex(l => l.productId === p.id && l.unit === unit);
    const sum = (i === -1 ? 0 : qs[i].enteredQty) + enteredQty;
    const qtyKg = toKg(p, unit, sum);
    const othersKg = qs.reduce((s, l, j) => (l.productId === p.id && j !== i ? s + l.qtyKg : s), 0);
    if (!business.allowNegativeStock && othersKg + qtyKg > p.qty) { showEntryError(lang, `${t('outOfStock')}: ${p.name} · ${n(p.qty)} ${kg}`); return false; }
    // Keep the rate captured when the line was first added; only a brand new
    // line takes today's price.
    const line: CartLine = { productId: p.id, unit, enteredQty: sum, qtyKg, rate: i === -1 ? p.price : qs[i].rate };
    const next = i === -1 ? [...qs, line] : qs.map((l, j) => (j === i ? line : l));
    cartRef.current = next;
    setCart(next);
    return true;
  }, [t, n, kg, business.allowNegativeStock]);

  // Total KG already in the (unsaved) cart per product. Local cart state only -
  // no Products refetch, so the grid never reloads while a sale is being built.
  const inCartByProduct = useMemo(() => {
    const m: Record<string, number> = {};
    for (const l of cart) m[l.productId] = (m[l.productId] ?? 0) + l.qtyKg;
    return m;
  }, [cart]);

  const confirm = () => {
    if (!cart.length || total <= 0 || due < 0) return showEntryError(lang, lang === 'bn' ? 'ইনভয়েসে পণ্য যোগ করুন এবং পরিমাণ ও মূল্য যাচাই করুন।' : 'Add an item to the invoice and check its quantity and amount.');
    if (due > 0 && !party) return showEntryError(lang, t('needCustomer'));
    // Money only moves for the amount actually received, so the method is
    // only asked for then.
    if (paidAmt > 0 && !accountId) return showEntryError(lang, t('needAccount'));
    // Validate combined KG across all lines of the same product.
    const need: Record<string, number> = {};
    for (const l of cart) need[l.productId] = (need[l.productId] ?? 0) + l.qtyKg;
    for (const pid of Object.keys(need)) {
      const p = products.find(x => x.id === pid)!;
      if (!business.allowNegativeStock && need[pid] > p.qty) return showEntryError(lang, `${t('outOfStock')}: ${p.name}`);
    }
    (async () => {
      try {
        const r = await sale({ customerId: party, lines: cart.map(l => ({ productId: l.productId, unit: l.unit, enteredQty: l.enteredQty, rate: l.rate })), discount: 0, paid: paidAmt, accountId, next: next || undefined });
        cartRef.current = [];
        setCart([]); setPaid(''); setParty(undefined); setNext(''); setAccountId(undefined);
        setSheetOpen(false);
        setSuccess({ invoiceNo: r.invoiceNo ?? '', total: r.total, id: r.id });
      } catch (e) {
        showEntryError(lang, e instanceof Error ? e.message : t('invalid'));
      }
    })();
  };

  const searchBar = (
    <SearchDropdown items={products} query={query} setQuery={setQuery} placeholder={t('searchProducts')} match={matchProduct}
      subOf={p => `${m(p.price)} / ${kg} · ${t('currentStock')}: ${n(p.qty)} ${kg}`} emptyText={t('noProduct')} onSelect={p => setQuery(p.name)} />
  );
  const productGrid = (
    <View>
      <RGrid mobile={2} tablet={3} desktop={3}>
        {visible.map(p => (
          <ProductCard
            key={p.id}
            p={p}
            cartLine={cart.find(l => l.productId === p.id)}
            inCartKg={inCartByProduct[p.id] ?? 0}
            onAdd={addItem}
          />
        ))}
      </RGrid>
      {!visible.length ? <Card><NoResult /></Card> : null}
    </View>
  );
  const cartItems = cart.length ? cart.map(l => {
    const p = products.find(x => x.id === l.productId)!;
    const per = kgPerUnit(p, l.unit);
    const sub = l.unit === 'kg'
      ? `${n(l.enteredQty)} ${kg} × ${m(l.rate)}`
      : `${label(l.unit)} × ${n(l.enteredQty)} • ${n(per)} ${kg} / ${label(l.unit)} • ${t('totalWeight')} ${n(l.qtyKg)} ${kg}`;
    return (
      <View key={`${l.productId}:${l.unit}`}>
        <Row left={p.name} sub={sub} right={m(lineTotal(l))} />
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
          <TouchableOpacity onPress={() => setCart(qs => qs.filter(x => !(x.productId === l.productId && x.unit === l.unit)))} style={{ minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' }}>
            <AppIcon name={icons.del} size={20} iconColor={color.red} />
          </TouchableOpacity>
        </View>
      </View>
    );
  }) : <Empty />;
  const checkout = (
    <View>
      <Row left={t('total')} right={m(total)} />
      <Field label={t('paid')} value={paid} onChange={setPaid} num />
      {paidAmt > 0 ? <AccountPicker accountId={accountId} onPick={setAccountId} label={t('paymentAccount')} required /> : null}
      <Row left={t('due')} right={m(due)} neg={due > 0} />
      <Muted>{t('customer')} — {t('customerNote')}</Muted>
      <SearchableSelect
        items={customers}
        value={party}
        onPick={id => setParty(id)}
        placeholder={t('searchCustomers')}
        match={matchParty}
        subOf={c => localeDigits(c.mobile, lang)}
        rightOf={c => ({ text: m(bal('c', c.id).balance), sub: t('receivable'), neg: bal('c', c.id).balance > 0 })}
        emptyText={t('noCustomer')}
      />
      <DateField label={t('payDate')} value={next} onChange={setNext} clearable allowPast={false} />
      <Btn icon={icons.sale} label={t('confirmSale')} onPress={confirm} />
    </View>
  );
  // Mobile: products scroll normally; a sticky cart bar opens the cart sheet.
  // Desktop/tablet keep the existing side-by-side arrangement.
  if (isMobile) {
    return (
      <View style={{ flex: 1 }}>
        <View style={{ flex: 1 }}>
          {searchBar}
          {productGrid}
          <View style={{ height: 76 }} />
        </View>
        <View style={{ position: 'sticky', bottom: 0, zIndex: 5 } as any}>
          <TouchableOpacity
            disabled={!cart.length}
            onPress={() => setSheetOpen(true)}
            style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: cart.length ? color.primary : color.muted, borderRadius: 14, minHeight: 56, paddingHorizontal: 16, marginTop: 8 }}
          >
            <AppIcon name={icons.sale} size={24} iconColor="#fff" />
            <Text style={{ color: '#fff', fontSize: 16, fontWeight: '700', flex: 1 }} numberOfLines={1}>
              {cart.length ? `${n(cart.length)} ${t('itemsUnit')}   ${t('total')} ${m(total)}` : `${t('cart')}   ${m(0)}`}
            </Text>
            {cart.length ? <Text style={{ color: '#fff', fontSize: 16, fontWeight: '700' }}>{t('view')}</Text> : null}
          </TouchableOpacity>
        </View>
        <Modal visible={sheetOpen} transparent animationType="slide" onRequestClose={() => setSheetOpen(false)}>
          <TouchableOpacity activeOpacity={1} onPress={() => setSheetOpen(false)} style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', justifyContent: 'flex-end' }}>
            <TouchableOpacity activeOpacity={1} onPress={() => {}} style={{ backgroundColor: color.bg, borderTopLeftRadius: 20, borderTopRightRadius: 20, maxHeight: '85%', overflow: 'hidden' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 14, paddingRight: 4, paddingVertical: 4 }}>
                <Text style={{ fontSize: 20, fontWeight: '700', color: color.text }}>{t('cart')}</Text>
                <TouchableOpacity onPress={() => setSheetOpen(false)} style={{ minHeight: 48, minWidth: 48, alignItems: 'center', justifyContent: 'center' }}>
                  <AppIcon name={icons.cancel} size={22} iconColor={color.muted} />
                </TouchableOpacity>
              </View>
              <ScrollView style={{ paddingHorizontal: 14 }} contentContainerStyle={{ paddingBottom: 8 }} keyboardShouldPersistTaps="handled">
                {cartItems}
              </ScrollView>
              <View style={{ paddingHorizontal: 14, paddingBottom: 20 }}>
                {checkout}
              </View>
            </TouchableOpacity>
          </TouchableOpacity>
        </Modal>
        {success ? (
          <SuccessModal kind="sale" invoiceNo={success.invoiceNo} total={success.total} txnId={success.id} onClose={() => { setSuccess(null); done?.(); }} />
        ) : null}
      </View>
    );
  }
  const grid = (
    <View style={{ flex: 1 }}>
      {searchBar}
      {productGrid}
    </View>
  );
  const cartCard = (
    <Card>
      <SectionHead icon={icons.sale}>{t('cart')}</SectionHead>
      {cartItems}
      {checkout}
    </Card>
  );
  // Desktop ~72/28 split: more room for products, compact cart panel.
  return (
    <View style={{ flex: 1 }}>
      <TwoPanel left={grid} right={cartCard} leftFlex={5} rightFlex={2} />
      {success ? (
        <SuccessModal kind="sale" invoiceNo={success.invoiceNo} total={success.total} txnId={success.id} onClose={() => { setSuccess(null); done?.(); }} />
      ) : null}
    </View>
  );
}

/**
 * ক্রয় / বিক্রয় module. Both already had a creation form; what was missing was
 * any way to see the records they produce, so the module is now list-first:
 * the completed document list, with the existing New form one tap away.
 */
export function Trade({ mode, editId, onEditDone }: { mode: 'sale' | 'purchase'; editId?: string | null; onEditDone?: () => void }) {
  const [view, setView] = useState<'list' | 'new'>('new');
  const [focusId, setFocusId] = useState<string | null>(null);
  if (view === 'new') {
    return <TradeDashboardForm key={editId ?? 'new'} mode={mode} editId={editId} onDone={() => { if (editId) onEditDone?.(); setView('list'); }} onOpenHistory={() => setView('list')} />;
  }
  return <TxnHistory kind={mode} onNew={() => setView('new')} focus={focusId} onFocusDone={() => setFocusId(null)} />;
}

/**
 * Completed Purchase / Sale records for this module.
 *
 * Both read the records the app already keeps in the store (populated by
 * /bootstrap and refreshed by every create), so a finished transaction shows up
 * here without any extra fetch and without a reload. Desktop gets the shared
 * Odoo-style table; mobile keeps the card pattern.
 */
type TxnProductLine = { shortCode: string; productName: string; enteredQty: number; bagRate: number; total: number; totalKg: number };
type TxnRow = { id: string; no: string; date: string; partyId?: string; partyName: string; partyCode?: string; productNames: string[]; productCodes: string[]; productLines: TxnProductLine[]; total: number; paid: number; cashPaid?: number; bankPaid?: number; discount?: number; otherExpense?: number; due: number; previousDue: number; currentDue: number; status: SettlementStatus };
// Canonical status label: paid (due 0) / partial (some paid, due remains) / due.
const statusLabel = (t: (k: Key) => string, r: { due: number; status?: SettlementStatus }) => {
  const st: SettlementStatus = r.status ?? (r.due > 0 ? 'due' : 'paid');
  return st === 'paid' ? t('statusPaid') : st === 'partial' ? t('statusPartial') : t('statusDue');
};
function TxnHistory({ kind, onNew, focus, onFocusDone }: {
  kind: 'sale' | 'purchase'; onNew: () => void; focus?: string | null; onFocusDone?: () => void;
}) {
  const { t, sales, purchases, products, customers, vendors, cTx, vTx, business, lang } = useApp();
  const tx = (bn: string, en: string) => lang === 'bn' ? bn : en;
  const m = useMoney(); const mr = useMoneyExact(); const fd = useDateStr();
  const n = useNum();
  const { isDesktop } = useBreakpoint();
  const isSale = kind === 'sale';
  const productLines = (items: { productId: string; productCode?: string; productName: string; unit: string; enteredQty: number; qtyKg: number; rate: number }[] = []): TxnProductLine[] => items.map(item => {
    const lineTotal = Math.round(item.qtyKg * item.rate * 100) / 100;
    const unitRate = item.enteredQty !== 0 ? lineTotal / item.enteredQty : item.rate;
    const bagRate = item.unit === 'kg' || item.unit === 'ton'
      ? item.rate * kgPerUnit(products.find(product => product.id === item.productId), 'medium')
      : unitRate;
    return {
      shortCode: item.productCode ?? '', productName: item.productName,
      enteredQty: item.enteredQty, bagRate, total: lineTotal, totalKg: item.qtyKg,
    };
  });
  const serviceLines = (list: ServiceLine[] = []): TxnProductLine[] => list.map(s => ({
    shortCode: s.code ?? '', productName: s.name, enteredQty: s.qty, bagRate: s.rate, total: s.amount, totalKg: 0,
  }));
  // List state kept here so it survives opening a document.
  const [q, setQ] = useState('');
  const [period, setPeriod] = useState<'today' | 'all'>('all');
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [productQuery, setProductQuery] = useState('');
  const [memoQuery, setMemoQuery] = useState('');
  const [partyNameQuery, setPartyNameQuery] = useState('');
  const [partyCodeQuery, setPartyCodeQuery] = useState('');
  const [status, setStatus] = useState<'all' | 'paid' | 'due'>('all');
  const [sort, setSort] = useState<TableSort | null>(null);
  const [inv, setInv] = useState<string | null>(focus ?? null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  const scrollY = useRef(0);
  const [restoreTo, setRestoreTo] = useState<number | null>(null);
  const onScrollY = useCallback((y: number) => { scrollY.current = y; }, []);
  useEffect(() => { if (focus) setInv(focus); onFocusDone?.(); }, [focus]);
  // Opening the document is a modal, so the list underneath keeps its search,
  // filter, sort and scroll exactly as they were.
  const closeInv = useCallback(() => {
    setInv(null);
    setRestoreTo(scrollY.current);
  }, []);
  useEffect(() => {
    if (inv || restoreTo === null) return;
    const y = restoreTo;
    setRestoreTo(null);
    const id = setTimeout(() => scrollRef.current?.scrollTo({ y, animated: false }), 0);
    return () => clearTimeout(id);
  }, [inv, restoreTo]);

  const nameOf = (id?: string) => (isSale
    ? (customers.find(c => c.id === id)?.name ?? t('cashSale'))
    : (vendors.find(v => v.id === id)?.name ?? '-'));
  const codeOf = (id?: string) => (isSale
    ? customers.find(c => c.id === id)?.code
    : vendors.find(v => v.id === id)?.code) ?? '';
  const rowsAll: TxnRow[] = useMemo(() => (isSale
    ? sales.map(s => { const snapshot = s.customerId ? partyBalanceSnapshot(cTx, s.customerId, s.id, customers.find(p => p.id === s.customerId)?.opening ?? 0) : undefined; const previousDue = snapshot?.previousDue ?? 0; return { id: s.id, no: s.invoiceNo ?? s.id, date: s.date, partyId: s.customerId, partyName: nameOf(s.customerId), partyCode: codeOf(s.customerId), productNames: [...(s.items ?? []).map(it => it.productName), ...(s.services ?? []).map(it => it.name)], productCodes: [...(s.items ?? []).map(it => it.productCode ?? ''), ...(s.services ?? []).map(it => it.code ?? '')].filter(Boolean), productLines: [...productLines(s.items), ...serviceLines(s.services)], total: s.total, paid: s.paid, cashPaid: s.cashPaid, bankPaid: s.bankPaid, discount: s.discount ?? 0, due: s.due, previousDue, currentDue: Math.round((previousDue + s.total - s.paid - (s.extraPaid ?? 0)) * 100) / 100, status: s.status }; })
    : purchases.map(p => { const snapshot = partyBalanceSnapshot(vTx, p.vendorId, p.id, vendors.find(v => v.id === p.vendorId)?.opening ?? 0); const previousDue = snapshot?.previousDue ?? 0; return { id: p.id, no: p.invoiceNo ?? p.id, date: p.date, partyId: p.vendorId, partyName: nameOf(p.vendorId), partyCode: codeOf(p.vendorId), productNames: [...(p.items ?? []).map(it => it.productName), ...(p.services ?? []).map(it => it.name)], productCodes: [...(p.items ?? []).map(it => it.productCode ?? ''), ...(p.services ?? []).map(it => it.code ?? '')].filter(Boolean), productLines: [...productLines(p.items), ...serviceLines(p.services)], total: p.total, paid: p.paid, cashPaid: p.cashPaid, bankPaid: p.bankPaid, discount: p.discount ?? 0, otherExpense: p.otherExpense ?? 0, due: p.due, previousDue, currentDue: Math.round((previousDue + p.total - p.paid - (p.extraPaid ?? 0)) * 100) / 100, status: p.status }; })),
  // Newest first by default: a transaction just completed is the first row.
  [sales, purchases, products, customers, vendors, cTx, vTx, isSale, t]);

  const todayDate = today();
  const needle = q.trim().toLowerCase();
  const validDate = (value: string) => {
    const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
    if (!match) return false;
    const year = Number(match[1]), month = Number(match[2]), day = Number(match[3]);
    const date = new Date(Date.UTC(year, month - 1, day));
    return date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
  };
  const fromFilter = validDate(dateFrom) ? dateFrom : '';
  const toFilter = validDate(dateTo) ? dateTo : '';
  const rangeError = (dateFrom && !fromFilter) || (dateTo && !toFilter) || (fromFilter && toFilter && fromFilter > toFilter);
  const base = useMemo(() => rowsAll.filter(r => {
    if (period === 'today' && r.date !== todayDate) return false;
    if (fromFilter && r.date < fromFilter) return false;
    if (toFilter && r.date > toFilter) return false;
    if (status === 'paid' && r.status !== 'paid') return false;
    if (status === 'due' && r.status === 'paid') return false;
    return !rangeError;
  }), [rowsAll, period, status, todayDate, fromFilter, toFilter, rangeError]);
  const productNeedle = productQuery.trim().toLowerCase();
  const memoNeedle = memoQuery.trim().toLowerCase();
  const partyNameNeedle = partyNameQuery.trim().toLowerCase();
  const partyCodeNeedle = partyCodeQuery.trim().toLowerCase();
  const shown = base.filter(r =>
    (!needle || (isSale ? r.no.toLowerCase() === needle : r.no.toLowerCase().startsWith(needle)) || r.partyName.toLowerCase().startsWith(needle) || codeStartsWith(r.partyCode, needle) || r.productNames.some(name => name.toLowerCase().startsWith(needle)) || r.productCodes.some(code => codeStartsWith(code, needle)))
    && (!memoNeedle || (isSale ? r.no.toLowerCase() === memoNeedle : r.no.toLowerCase().startsWith(memoNeedle)))
    && (!partyNameNeedle || r.partyName.toLowerCase().startsWith(partyNameNeedle))
    && (!partyCodeNeedle || codeStartsWith(r.partyCode, partyCodeNeedle))
    && (!productNeedle || r.productNames.some(name => name.toLowerCase().startsWith(productNeedle)) || r.productCodes.some(code => codeStartsWith(code, productNeedle)))
  );
  const rows = useMemo(() => [...shown].sort((a, b) => (a.date < b.date ? 1 : a.date > b.date ? -1 : 0)), [shown]);

  const money = (v: number) => <Text style={{ fontSize: 14, fontWeight: '600', color: color.text }}>{m(v)}</Text>;
  const statusCell = (r: TxnRow) => (
    <Text style={{ fontSize: 14, fontWeight: '600', color: r.status === 'paid' ? color.primary : color.red }}>
      {statusLabel(t, r)}
    </Text>
  );
  const productText = (r: TxnRow, key: keyof TxnProductLine) => r.productLines.map(line => String(line[key] ?? '')).join('\n') || '—';
  const lineCell = (r: TxnRow, key: 'quantity' | 'rate' | 'total' | 'totalKg') => r.productLines.map(line => key === 'rate' ? mr(line.bagRate) : key === 'total' ? m(line.total) : key === 'totalKg' ? n(line.totalKg) : n(line.enteredQty)).join('\n') || '—';
  const tc = (value: string, fs: number, bold = false) => <Text style={{ fontSize: Math.min(fs, 12), color: color.text, fontWeight: bold ? '700' : '400', lineHeight: 18 }}>{value}</Text>;
  // Header widths in px (label + padding), so no heading wraps into its neighbour.
  const colMin: Record<string, number> = { partyCode: 155, partyName: 160, no: 145, date: 120, shortCode: 105, productName: 150, quantity: 100, rate: 155, total: 125, totalKg: 110, cashPaid: 135, bankPaid: 140, paid: 135, due: 165, discount: 100, otherExpense: 135, status: 100 };
  const columns: TableColumn<TxnRow>[] = useMemo(() => ([
    { key: 'partyCode', label: isSale ? tx('গ্রাহক কোড', 'Customer code') : tx('সরবরাহকারী কোড', 'Supplier code'), flex: .85, render: (r, fs) => tc(r.partyCode || '—', fs) },
    { key: 'partyName', label: isSale ? tx('গ্রাহক', 'Customer') : tx('সরবরাহকারী', 'Supplier'), flex: 1.05, sort: r => r.partyName, render: (r, fs) => tc(r.partyName, fs, true) },
    { key: 'no', label: tx('মেমো / ইনভয়েস', 'Memo / Invoice'), flex: 1.05, sort: r => r.no, render: (r, fs) => tc(r.no, fs, true) },
    { key: 'date', label: t('date'), flex: .9, sort: r => r.date, render: (r, fs) => tc(fd(r.date), fs) },
    { key: 'shortCode', label: tx('শর্ট কোড', 'Short Code'), flex: .75, render: (r, fs) => tc(productText(r, 'shortCode'), fs) },
    { key: 'productName', label: tx('পণ্যের নাম', 'Product Name'), flex: 1.15, render: (r, fs) => tc(productText(r, 'productName'), fs) },
    { key: 'quantity', label: tx('পরিমাণ', 'Quantity'), flex: .9, render: (r, fs) => tc(lineCell(r, 'quantity'), fs) },
    { key: 'rate', label: tx('দর (প্রতি বস্তা)', 'Rate (per bag)'), flex: 1, align: 'right', render: (r, fs) => tc(lineCell(r, 'rate'), fs) },
    { key: 'total', label: t('total'), flex: .85, align: 'right', sort: r => r.total, render: (r, fs) => tc(lineCell(r, 'total'), fs, true) },
    { key: 'totalKg', label: tx('মোট কেজি', 'Total KG'), flex: .8, align: 'right', render: (r, fs) => tc(lineCell(r, 'totalKg'), fs) },
    { key: 'cashPaid', label: tx('ক্যাশ পরিশোধ', 'Cash paid'), flex: .8, align: 'right', sort: r => r.cashPaid ?? 0, render: r => money(r.cashPaid ?? 0) },
    { key: 'bankPaid', label: tx('ব্যাংক পরিশোধ', 'Bank paid'), flex: .8, align: 'right', sort: r => r.bankPaid ?? 0, render: r => money(r.bankPaid ?? 0) },
    { key: 'paid', label: tx('মোট পরিশোধ', 'Total paid'), flex: .8, align: 'right', sort: r => r.paid, render: r => money(r.paid) },
    { key: 'due', label: tx('মোট ইনভয়েস বাকি', 'Invoice due'), flex: .9, align: 'right', sort: r => r.due, render: r => money(r.due) },
    { key: 'discount', label: tx('ছাড়', 'Discount'), flex: .7, align: 'right', sort: r => r.discount ?? 0, render: r => money(r.discount ?? 0) },
    // Purchase only, memo only: shown, never part of paid or due.
    ...(isSale ? [] : [{ key: 'otherExpense', label: tx('অন্যান্য খরচ', 'Other expense'), flex: .8, align: 'right', sort: (r: TxnRow) => r.otherExpense ?? 0, render: (r: TxnRow) => money(r.otherExpense ?? 0) }]),
    { key: 'status', label: t('status'), flex: .75, render: r => statusCell(r) },
  ] as TableColumn<TxnRow>[]).map(c => ({ ...c, minWidth: colMin[c.key] })), [isSale, t, tx, m, fd, n]);
  const tableMinWidth = Math.max(1720, columns.reduce((sum, c) => sum + (c.minWidth ?? 0), 8));

  // Display-only filter chips.
  const chip = (label: string, on: boolean, onPress: () => void) => (
    <TouchableOpacity key={label} onPress={onPress} accessibilityRole="button" accessibilityState={{ selected: on }}
      style={{ paddingHorizontal: 14, minHeight: 40, justifyContent: 'center', borderRadius: 20, borderWidth: 1, borderColor: color.line, backgroundColor: on ? color.primary : color.card }}>
      <Text style={{ color: on ? '#fff' : color.text, fontSize: 14, fontWeight: on ? '700' : '400' }}>{label}</Text>
    </TouchableOpacity>
  );
  const sums = rows.reduce((s, r) => ({ total: s.total + r.total, paid: s.paid + r.paid, due: s.due + r.due }), { total: 0, paid: 0, due: 0 });
  const dateRangeLabel = `${fromFilter || tx('শুরু থেকে', 'Beginning')} – ${toFilter || tx('আজ পর্যন্ত', 'Today')}`;
  const exportHeaders = isSale
    ? [
      tx('তারিখ', 'Date'), tx('বিক্রয় মেমো নং', 'Sales Memo No'), tx('কাস্টমার কোড', 'Customer Code'), tx('কাস্টমারের নাম', 'Customer Name'),
      tx('মোবাইল নম্বর', 'Mobile Number'), tx('ঠিকানা', 'Address'), tx('পণ্য কোড', 'Product Code'), tx('পণ্যের নাম', 'Product Name'),
      tx('পরিমাণ', 'Quantity'), tx('মোট কেজি', 'Total KG'), tx('বস্তার দর', 'Bag Rate'), tx('মোট', 'Total'),
      tx('ক্যাশ পরিশোধিত', 'Cash Paid'), tx('ব্যাংক পরিশোধিত', 'Bank Paid'), tx('বাকি', 'Due'), tx('অবস্থা', 'Status'),
    ]
    : [
      tx('তারিখ', 'Date'), tx('ক্রয় মেমো নং', 'Purchase Memo No'), tx('সরবরাহকারী কোড', 'Supplier Code'), tx('সরবরাহকারী নাম', 'Supplier Name'),
      tx('মোবাইল নম্বর', 'Mobile Number'), tx('ঠিকানা', 'Address'), tx('পণ্য কোড', 'Product Code'), tx('পণ্যের নাম', 'Product Name'),
      tx('পরিমাণ', 'Quantity'), tx('মোট কেজি', 'Total KG'), tx('বস্তার দর', 'Bag Rate'), tx('মোট', 'Total'),
      tx('ক্যাশ পরিশোধিত', 'Cash Paid'), tx('ব্যাংক পরিশোধিত', 'Bank Paid'), tx('বাকি', 'Due'), tx('অবস্থা', 'Status'),
    ];
  const exportRows = rows.flatMap(r => {
    const invoiceLines = r.productLines.length ? r.productLines : [{ shortCode: '', productName: '', enteredQty: 0, bagRate: 0, total: r.total, totalKg: 0 }];
    const party = isSale ? customers.find(c => c.id === r.partyId) : vendors.find(v => v.id === r.partyId);
    const directPayments = (isSale ? cTx : vTx).filter(txItem => txItem.kind === 'payment' && (isSale ? txItem.saleId === r.id : txItem.purchaseId === r.id));
    const cashPaid = r.cashPaid ?? directPayments.filter(txItem => (txItem.method ?? 'cash') === 'cash').reduce((sum, txItem) => sum + txItem.amount, 0);
    const bankPaid = r.bankPaid ?? directPayments.filter(txItem => txItem.method && txItem.method !== 'cash').reduce((sum, txItem) => sum + txItem.amount, 0);
    return invoiceLines.map((line, index) => [
      fd(r.date), r.no, r.partyCode ?? '', r.partyName, party?.mobile ?? '', party?.address ?? '',
      line.shortCode, line.productName, n(line.enteredQty), n(line.totalKg), mr(line.bagRate), m(line.total),
      index === 0 ? m(cashPaid) : '', index === 0 ? m(bankPaid) : '', index === 0 ? m(r.due) : '', index === 0 ? statusLabel(t, r) : '',
    ]);
  });
  const exportExcel = () => {
    const filename = `${isSale ? 'sales' : 'purchases'}_${fromFilter || 'all'}_${toFilter || todayDate}.xlsx`;
    const reportRows: ReportRow[] = exportRows.map(cells => ({ label: String(cells[1] ?? ''), right: String(cells[11] ?? ''), cells: cells.map(String) }));
    const doc: ReportDoc = {
      language: lang, landscape: true, shop: business.name,
      title: isSale ? tx('বিক্রয় প্রতিবেদন', 'Sales report') : tx('ক্রয় প্রতিবেদন', 'Purchase report'),
      period: dateRangeLabel,
      sections: [{ title: isSale ? tx('বিক্রয়', 'Sales') : tx('ক্রয়', 'Purchases'), columns: exportHeaders, rightAlignColumns: [9, 10, 11, 12, 13, 14], rows: reportRows }],
      printedAt: printedAtStamp(lang), printLabel: t('print'),
    };
    if (!downloadReportXLSX(doc, filename)) {
      Alert.alert(isSale ? tx('বিক্রয় প্রতিবেদন', 'Sales report') : tx('ক্রয় প্রতিবেদন', 'Purchase report'), tx('এক্সেল (.xlsx) ফাইল তৈরি করা যায়নি।', 'Could not create the Excel (.xlsx) file.'));
    }
  };
  const exportPdf = () => {
    const lines: ReportRow[] = exportRows.map((cells, rowIdx) => {
      const dueStr = String(cells[14] ?? '');
      return {
        label: String(cells[1] ?? rowIdx),
        right: String(cells[11] ?? ''),
        neg: Boolean(dueStr && dueStr !== m(0)),
        cells: cells.map(String),
      };
    });
    const doc: ReportDoc = {
      language: lang, landscape: true, shop: business.name,
      title: isSale ? tx('বিক্রয় প্রতিবেদন', 'Sales report') : tx('ক্রয় প্রতিবেদন', 'Purchase report'),
      period: dateRangeLabel,
      meta: [
        { label: tx('পণ্য', 'Product'), value: productQuery || tx('সব', 'All') },
        { label: tx('মেমো / ইনভয়েস', 'Memo / Invoice'), value: memoQuery || tx('সব', 'All') },
        { label: isSale ? t('customer') : t('vendor'), value: partyNameQuery || tx('সব', 'All') },
        { label: isSale ? tx('গ্রাহক কোড', 'Customer code') : tx('সরবরাহকারী কোড', 'Supplier code'), value: partyCodeQuery || tx('সব', 'All') },
      ],
      sections: [{ title: tx('ফিল্টার করা লেনদেন', 'Filtered transactions'), columns: exportHeaders, rightAlignColumns: [9, 10, 11, 12, 13, 14], rows: lines }],
      total: { label: tx('মোট / পরিশোধিত / বাকি', 'Total / Paid / Due'), value: `${m(sums.total)} / ${m(sums.paid)} / ${m(sums.due)}` },
      printedAt: printedAtStamp(lang), printLabel: lang === 'bn' ? 'প্রিন্ট / PDF হিসেবে সংরক্ষণ' : 'Print / Save as PDF',
    };
    if (!printReport(doc)) Alert.alert(isSale ? tx('বিক্রয় প্রতিবেদন', 'Sales report') : tx('ক্রয় প্রতিবেদন', 'Purchase report'), tx('PDF প্রতিবেদন ওয়েব অ্যাপে পাওয়া যাবে।', 'PDF export is available in the web app.'));
  };
  const filterInput = (label: string, value: string, onChangeText: (value: string) => void, placeholder: string, width: number) => (
    <View style={{ flex: 1, minWidth: width }}>
      <Text style={{ color: '#475569', fontSize: 12, fontWeight: '700', marginBottom: 5 }}>{label}</Text>
      <TextInput value={value} onChangeText={onChangeText} placeholder={placeholder} accessibilityLabel={label} style={{ minHeight: 42, borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 8, backgroundColor: '#FFFFFF', color: '#0F172A', paddingHorizontal: 10, paddingVertical: 8 }} />
    </View>
  );

  if (editingId) return <TradeDashboardForm mode={kind} editId={editingId} onDone={() => setEditingId(null)} onOpenHistory={() => setEditingId(null)} />;
  return (
    <Screen scrollRef={scrollRef} onScrollY={onScrollY}>
      <ListPageHeader title={isSale ? t('saleHistory') : t('purchaseHistory')} addLabel={isSale ? t('newSale') : t('newPurchase')} onAdd={onNew} />
      <Card>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', flexWrap: 'wrap', gap: 8, marginBottom: 10 }}>
          <Title>{lang === 'bn' ? 'বিস্তারিত ফিল্টার' : 'Detailed filters'}</Title>
          <View style={{ flexDirection: 'row', gap: 8, flexWrap: 'wrap' }}>
            <Btn kind="ghost" icon={icons.excel} label={lang === 'bn' ? 'এক্সেল (.xlsx)' : 'Excel (.xlsx)'} onPress={exportExcel} />
            <Btn kind="ghost" icon={icons.print} label="PDF" onPress={exportPdf} />
            <Btn kind="ghost" label={lang === 'bn' ? 'ফিল্টার মুছুন' : 'Clear filters'} onPress={() => { setDateFrom(''); setDateTo(''); setProductQuery(''); setMemoQuery(''); setPartyNameQuery(''); setPartyCodeQuery(''); setQ(''); setPeriod('all'); setStatus('all'); }} />
          </View>
        </View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
          <View style={{ flex: 1, minWidth: 150 }}><DateField label={lang === 'bn' ? 'শুরুর তারিখ' : 'Date from'} value={dateFrom} onChange={setDateFrom} clearable /></View>
          <View style={{ flex: 1, minWidth: 150 }}><DateField label={lang === 'bn' ? 'শেষ তারিখ' : 'Date to'} value={dateTo} onChange={setDateTo} clearable minDate={dateFrom || undefined} /></View>
          {filterInput(lang === 'bn' ? 'পণ্যের নাম বা কোড' : 'Product name or code', productQuery, setProductQuery, 'Search products…', 210)}
          {filterInput(lang === 'bn' ? 'মেমো / ইনভয়েস নম্বর' : 'Memo / invoice number', memoQuery, setMemoQuery, 'Search memo…', 190)}
          {filterInput(isSale ? (lang === 'bn' ? 'গ্রাহকের নাম' : 'Customer name') : (lang === 'bn' ? 'সরবরাহকারীর নাম' : 'Supplier name'), partyNameQuery, setPartyNameQuery, isSale ? 'Search customer…' : 'Search supplier…', 190)}
          {filterInput(isSale ? (lang === 'bn' ? 'গ্রাহক কোড' : 'Customer code') : (lang === 'bn' ? 'সরবরাহকারী কোড' : 'Supplier code'), partyCodeQuery, setPartyCodeQuery, 'Search code…', 160)}
        </View>
        {rangeError ? <Text style={{ color: color.red, fontSize: 12, fontWeight: '600', marginTop: 8 }}>Enter valid YYYY-MM-DD dates and make sure the start date is not after the end date.</Text> : null}
      </Card>
      <SearchDropdown
        items={shown as (TxnRow & { name: string })[]}
        query={q}
        setQuery={setQ}
        placeholder={isSale ? t('searchSales') : t('searchPurchases')}
        match={(r, _n) => {
          const n = q.trim().toLowerCase();
          return !n || (isSale ? r.no.toLowerCase() === n : r.no.toLowerCase().startsWith(n)) || r.partyName.toLowerCase().startsWith(n) || (r.partyCode ?? '').toLowerCase().startsWith(n) || r.productNames.some(product => product.toLowerCase().startsWith(n));
        }}
        titleOf={r => r.no}
        subOf={r => `${fd(r.date)} • ${r.partyName}`}
        rightOf={r => ({ text: m(r.total), sub: statusLabel(t, r), neg: r.status !== 'paid' })}
        emptyText={isSale ? t('noSale') : t('noPurchase')}
        onSelect={r => setInv(r.id)}
      />
      <View style={{ flexDirection: 'row', gap: 8, marginBottom: 10, flexWrap: 'wrap' }}>
        {chip(t('today'), period === 'today', () => setPeriod(period === 'today' ? 'all' : 'today'))}
        {chip(t('all'), period === 'all', () => setPeriod('all'))}
        {chip(t('statusPaid'), status === 'paid', () => setStatus(status === 'paid' ? 'all' : 'paid'))}
        {chip(t('statusDue'), status === 'due', () => setStatus(status === 'due' ? 'all' : 'due'))}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
        <View style={{ flex: 1, minWidth: 200, backgroundColor: '#fff', borderRadius: 12, padding: 14, borderWidth: 1, borderColor: '#E2E8E4', flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: '#E8F5E9', alignItems: 'center', justifyContent: 'center' }}>
            <AppIcon name={icons.calc} size={22} iconColor="#1B7F4B" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 13, color: '#64748B', fontWeight: '500' }}>{t('total')}</Text>
            <Text style={{ fontSize: 18, fontWeight: '700', color: '#0F172A' }}>{m(sums.total)}</Text>
          </View>
        </View>

        <View style={{ flex: 1, minWidth: 200, backgroundColor: '#fff', borderRadius: 12, padding: 14, borderWidth: 1, borderColor: '#E2E8E4', flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: '#EFF6FF', alignItems: 'center', justifyContent: 'center' }}>
            <AppIcon name={icons.collect} size={22} iconColor="#2563EB" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 13, color: '#64748B', fontWeight: '500' }}>{t('paid')}</Text>
            <Text style={{ fontSize: 18, fontWeight: '700', color: '#1B7F4B' }}>{m(sums.paid)}</Text>
          </View>
        </View>

        <View style={{ flex: 1, minWidth: 200, backgroundColor: '#fff', borderRadius: 12, padding: 14, borderWidth: 1, borderColor: '#E2E8E4', flexDirection: 'row', alignItems: 'center', gap: 12 }}>
          <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: '#FEE2E2', alignItems: 'center', justifyContent: 'center' }}>
            <AppIcon name={icons.pay} size={22} iconColor="#DC2626" />
          </View>
          <View style={{ flex: 1 }}>
            <Text style={{ fontSize: 13, color: '#64748B', fontWeight: '500' }}>{t('due')}</Text>
            <Text style={{ fontSize: 18, fontWeight: '700', color: sums.due > 0 ? '#DC2626' : '#1B7F4B' }}>{m(sums.due)}</Text>
          </View>
        </View>
      </View>
      {isDesktop ? (
        <ScrollView horizontal><View style={{ minWidth: tableMinWidth, flex: 1 }}><ListTable<TxnRow>
          columns={columns}
          rows={rows}
          rowKey={r => r.id}
          sort={sort}
          onSortChange={setSort}
          onRowPress={r => setInv(r.id)}
          empty={<View style={{ padding: 8 }}>{needle ? <NoResult /> : <Empty />}</View>}
        /></View></ScrollView>
      ) : (
        rows.length ? rows.map(r => (
          <Card key={r.id}>
            <Row left={r.no} sub={`${fd(r.date)} • ${r.partyName}`} right={m(r.total)} />
            <Row left={t('paid')} right={m(r.paid)} />
            <Row left={t('due')} right={m(r.due)} neg={r.due > 0} />
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ flex: 1 }}><Btn kind="ghost" icon={icons.history} label={t('view')} onPress={() => setInv(r.id)} /></View>
            </View>
          </Card>
        )) : <Card>{needle ? <NoResult /> : <Empty />}</Card>
      )}
      {inv ? <InvoiceModal kind={isSale ? 'sale' : 'purchase'} id={inv} onClose={closeInv} onBack={closeInv} onEdit={() => { setEditingId(inv); setInv(null); }} /> : null}
    </Screen>
  );
}

/** New Purchase form (existing behaviour, unchanged). */
function NewPurchase({ onDone }: { onDone: () => void }) {
  const { t, lang, products, vendors, bal, purchase } = useApp(); const m = useMoney(); const n = useNum();
  const { kg, label } = useUnitLabel();
  const [party, setParty] = useState<string>(); const [pid, setPid] = useState<string>();
  const [unit, setUnit] = useState<BagUnit>('kg'); const [qv, setQv] = useState(''); const [rate, setRate] = useState('');
  const [cart, setCart] = useState<CartLine[]>([]); const [paid, setPaid] = useState(''); const [next, setNext] = useState('');
  const [accountId, setAccountId] = useState<string>();
  const [success, setSuccess] = useState<{ invoiceNo: string; total: number; id: string } | null>(null);
  const sel = products.find(x => x.id === pid);
  const paidAmt = num(paid);
  const total = cart.reduce((s, l) => s + lineTotal(l), 0), due = total - paidAmt;
  const pick = (id: string) => { setPid(id); setRate(''); setUnit('kg'); setQv(''); };
  const entered = parseNum(qv);
  const addItem = () => {
    if (!sel) return showEntryError(lang, lang === 'bn' ? 'তালিকা থেকে একটি পণ্য নির্বাচন করুন।' : 'Select a product from the list.');
    if (!(entered > 0)) return showEntryError(lang, lang === 'bn' ? 'পণ্যের পরিমাণ ০-এর বেশি দিন।' : 'Enter a quantity greater than zero.');
    if (!(num(rate) > 0)) return showEntryError(lang, lang === 'bn' ? 'পণ্যের ক্রয়দর ০-এর বেশি দিন।' : 'Enter a purchase rate greater than zero.');
    const qtyKg = toKg(sel, unit, entered);
    const line: CartLine = { productId: sel.id, unit, enteredQty: entered, qtyKg, rate: num(rate) };
    setCart(cs => cs.some(l => l.productId === sel.id) ? cs.map(l => (l.productId === sel.id ? line : l)) : [...cs, line]);
    setQv(''); setPid(undefined); setUnit('kg');
  };
  const confirm = () => {
    if (!cart.length) return showEntryError(lang, lang === 'bn' ? 'ইনভয়েসে অন্তত একটি পণ্য যোগ করুন।' : 'Add at least one product to the invoice.');
    if (due < 0) return showEntryError(lang, lang === 'bn' ? 'পরিশোধের পরিমাণ মোট ইনভয়েসের চেয়ে বেশি হতে পারে না।' : 'The payment cannot be greater than the invoice total.');
    if (!party) return showEntryError(lang, lang === 'bn' ? 'ইনভয়েস তৈরির আগে একজন সরবরাহকারী নির্বাচন করুন।' : 'Select a supplier before creating the invoice.');
    if (paidAmt > 0 && !accountId) return showEntryError(lang, t('needAccount'));
    (async () => {
      try {
        const r = await purchase({ vendorId: party!, lines: cart.map(l => ({ productId: l.productId, unit: l.unit, enteredQty: l.enteredQty, rate: l.rate })), paid: paidAmt, accountId, next: next || undefined });
        setCart([]); setPaid(''); setParty(undefined); setNext(''); setAccountId(undefined);
        setSuccess({ invoiceNo: r.invoiceNo ?? '', total: r.total, id: r.id });
      } catch (e) {
        showEntryError(lang, e instanceof Error ? e.message : t('invalid'));
      }
    })();
  };
  return (
    <Screen>
      <TwoPanel
        left={
          <Card>
            <Muted>{t('vendor')}</Muted>
            <SearchableSelect
              items={vendors}
              value={party}
              onPick={id => setParty(id)}
              placeholder={t('searchVendors')}
              match={matchParty}
              subOf={v => localeDigits(v.mobile, lang)}
              rightOf={v => ({ text: m(bal('v', v.id).balance), sub: t('payable'), neg: bal('v', v.id).balance > 0 })}
              emptyText={t('noVendor')}
            />
            <Muted>{t('product')}</Muted>
            <SearchableSelect
              items={products}
              value={pid}
              onPick={id => { if (id) pick(id); else { setPid(undefined); setRate(''); setUnit('kg'); setQv(''); } }}
              placeholder={t('searchProducts')}
              match={matchProduct}
              subOf={p => `${m(p.price)} / ${kg} • ${t('currentStock')}: ${n(p.qty)} ${kg}`}
              emptyText={t('noProduct')}
            />
            {sel ? <Muted>{t('currentStock')}: {n(sel.qty)} {kg}</Muted> : null}
            <Muted>{t('purchaseType')}</Muted>
            <UnitChips value={unit} onPick={u => { setUnit(u); setQv(''); }} />
            {sel && unit !== 'kg' ? <Muted>{n(kgPerUnit(sel, unit))} {kg} / {label(unit)}</Muted> : null}
            <QtyInput unit={unit} value={qv} onChange={setQv} />
            {sel && entered > 0 ? <Muted>{t('totalWeight')}: {n(toKg(sel, unit, entered))} {kg}</Muted> : null}
            <Field label={t('costPerKg')} value={rate} onChange={setRate} num required />
            <Btn kind="ghost" icon={icons.add} label={t('add')} onPress={addItem} />
          </Card>
        }
        right={
          <Card>
            {cart.length ? cart.map(l => {
              const p = products.find(x => x.id === l.productId)!;
              const per = kgPerUnit(p, l.unit);
              const sub = l.unit === 'kg'
                ? `${n(l.enteredQty)} ${kg} × ${m(l.rate)}`
                : `${label(l.unit)} × ${n(l.enteredQty)} • ${n(per)} ${kg} / ${label(l.unit)} • ${t('totalWeight')} ${n(l.qtyKg)} ${kg}`;
              return (
                <View key={l.productId}>
                  <Row left={p.name} sub={sub} right={m(lineTotal(l))} />
                  <View style={{ flexDirection: 'row', justifyContent: 'flex-end' }}>
                    <TouchableOpacity onPress={() => setCart(cs => cs.filter(x => x.productId !== l.productId))} style={{ minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' }}>
                      <AppIcon name={icons.del} size={20} iconColor={color.red} />
                    </TouchableOpacity>
                  </View>
                </View>
              );
            }) : <Empty />}
            <Row left={t('total')} right={m(total)} />
            <Field label={t('paid')} value={paid} onChange={setPaid} num />
            {paidAmt > 0 ? <AccountPicker accountId={accountId} onPick={setAccountId} label={t('paymentAccount')} required /> : null}
            <Row left={t('due')} right={m(due)} neg={due > 0} />
<DateField label={t('payDate')} value={next} onChange={setNext} clearable allowPast={false} />
            <Btn icon={icons.purchase} label={t('confirmPurchase')} onPress={confirm} />
          </Card>
        }
      />
      {success ? (
        <SuccessModal kind="purchase" invoiceNo={success.invoiceNo} total={success.total} txnId={success.id} onClose={() => { setSuccess(null); onDone(); }} />
      ) : null}
    </Screen>
  );
}

export function Products() {
  const { t, lang, products, saveProduct, deleteProduct } = useApp(); const m = useMoney(); const n = useNum();
  const { kg } = useUnitLabel();
  const [f, setF] = useState<Product | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [v, setV] = useState({ code: '', name: '', description: '', cost: '', price: '', opening: '', sb: '25', mb: '', lb: '50' });
  const [productCodeQuery, setProductCodeQuery] = useState('');
  const [productNameQuery, setProductNameQuery] = useState('');
  const listed = products.filter(p =>
    (!productCodeQuery.trim() || codeStartsWith(p.code, productCodeQuery)) &&
    (!productNameQuery.trim() || p.name.toLowerCase().startsWith(productNameQuery.trim().toLowerCase()))
  );
  const open = (p?: Product) => {
    setF(p ?? { id: '', name: '', cost: 0, price: 0, opening: 0, qty: 0, uom: 'kg', smallBagKg: 25, mediumBagKg: 0, largeBagKg: 50 });
    setV(p
      ? { code: p.code ?? '', name: p.name, description: p.description ?? '', cost: String(p.cost), price: String(p.price), opening: String(p.opening || ''), sb: String(p.smallBagKg > 0 ? p.smallBagKg : 25), mb: String(p.mediumBagKg > 0 ? p.mediumBagKg : 40), lb: String(p.largeBagKg > 0 ? p.largeBagKg : 50) }
      : { code: '', name: '', description: '', cost: '', price: '', opening: '', sb: '25', mb: '', lb: '50' });
  };
  const save = () => {
    if (!v.name.trim()) return showEntryError(lang, lang === 'bn' ? 'পণ্যের নাম লিখুন।' : 'Enter a product name.');
    if (!v.code.trim()) return showEntryError(lang, lang === 'bn' ? 'পণ্যের কোড লিখুন।' : 'Enter a product code.');
    if (!(num(v.sb) > 0) || !(num(v.mb) > 0) || !(num(v.lb) > 0)) return showEntryError(lang, t('invalidBag'));
    // New products may be created without a default selling rate. Existing
    // products can still set or clear their sale price here.
    const price = v.price.trim() ? parseNum(v.price) : 0;
    if (v.price.trim() && (!Number.isFinite(price) || !(price > 0))) return showEntryError(lang, t('invalidSalePrice'));
    const o = num(v.opening), id = f!.id || 'p' + Date.now();
    (async () => {
      try {
        await saveProduct({ id, code: v.code.trim(), name: v.name, description: v.description.trim(), cost: num(v.cost), price: Math.round(price * 100) / 100, opening: o, qty: f!.id ? f!.qty + (o - f!.opening) : o, uom: f!.uom || 'kg', smallBagKg: num(v.sb), mediumBagKg: num(v.mb), largeBagKg: num(v.lb) });
        setF(null);
      } catch (e) {
        showEntryError(lang, e instanceof Error ? e.message : t('invalid'));
      }
    })();
  };
  const [confirmDel, setConfirmDel] = useState<string | null>(null);
  const [delError, setDelError] = useState<string | null>(null);
  const remove = (id: string) => setConfirmDel(id);
  const doDelete = async () => {
    if (!confirmDel) return;
    const id = confirmDel;
    setConfirmDel(null);
    try {
      await deleteProduct(id);
    } catch (e) {
      setDelError(e instanceof Error ? e.message : t('invalid'));
    }
  };
  if (f) return <Screen><Card>
    <FormGrid>
      <Field label={t('code')} value={v.code} onChange={x => setV({ ...v, code: x })} required /><Field label={t('productName')} value={v.name} onChange={x => setV({ ...v, name: x })} required />
      <Field label={t('descNote')} value={v.description} onChange={x => setV({ ...v, description: x })} /><Field label={t('costPerKg')} value={v.cost} onChange={x => setV({ ...v, cost: x })} num />
      {f.id ? <Field label={t('pricePerKg')} value={v.price} onChange={x => setV({ ...v, price: x })} num /> : null}<Field label={`${t('openingStock')} (${kg})`} value={v.opening} onChange={x => setV({ ...v, opening: x })} num />
    </FormGrid>
    <Muted>{t('bagWeight')}</Muted>
    <FormGrid>
      <Field label={`${t('smallBag')} (${kg})`} value={v.sb} onChange={x => setV({ ...v, sb: x })} num required />
      <Field label={`${t('mediumBag')} (${kg})`} value={v.mb} onChange={x => setV({ ...v, mb: x })} num required />
      <Field label={`${t('largeBag')} (${kg})`} value={v.lb} onChange={x => setV({ ...v, lb: x })} num required />
    </FormGrid>
    <Btn icon={icons.save} label={t('save')} testID="save-product" onPress={save} /><Btn kind="ghost" icon={icons.cancel} label={t('cancel')} onPress={() => setF(null)} /></Card></Screen>;
  return <Screen>
    <ListPageHeader
      title={t('products')}
      addLabel={t('add')}
      onAdd={() => open()}
      extraActions={
        <TouchableOpacity
          onPress={() => setBulkOpen(true)}
          testID="bulk-product-upload"
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            backgroundColor: '#15803D',
            paddingHorizontal: 12,
            paddingVertical: 9,
            borderRadius: 10,
            borderTopWidth: 1,
            borderTopColor: 'rgba(255, 255, 255, 0.45)',
            borderBottomWidth: 2,
            borderBottomColor: 'rgba(0, 0, 0, 0.25)',
            ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
          }}
          activeOpacity={0.85}
        >
          <AppIcon name={icons.upload} size={18} iconColor="#FFFFFF" />
          <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '700' }}>
            {lang === 'bn' ? 'বাল্ক পণ্য আপলোড' : 'Bulk Products'}
          </Text>
        </TouchableOpacity>
      }
    />
    <FormGrid>
      <Field label={lang === 'bn' ? 'সঠিক পণ্য কোড' : 'Exact product code'} accessibilityLabel="Exact product code" value={productCodeQuery} onChange={setProductCodeQuery} />
      <Field label={lang === 'bn' ? 'পণ্যের নাম খুঁজুন' : 'Search product name'} accessibilityLabel="Search product name" value={productNameQuery} onChange={setProductNameQuery} />
    </FormGrid>
    <RGrid mobile={1} tablet={2} desktop={3}>
      {listed.length ? listed.map(p => <Card key={p.id}><Title>{p.name}</Title>
        {p.code ? <Row left={t('code')} right={p.code} /> : null}<Row icon={icons.stock} left={t('currentStock')} right={`${n(p.qty)} ${kg}`} neg={p.qty <= 0} /><Row left={t('cost')} right={m(p.cost)} /><Row left={t('price')} right={m(p.price)} />
        {p.description ? <Muted>{p.description}</Muted> : null}
        {(p.damagedQty ?? 0) > 0 ? <Row left={t('damagedStock')} right={`${n(p.damagedQty ?? 0)} ${kg}`} neg /> : null}
        <Muted>{t('bagWeight')}: {n(p.smallBagKg)} / {n(p.mediumBagKg)} / {n(p.largeBagKg)} {kg}</Muted>
        <View style={{ flexDirection: 'row', gap: 8 }}><View style={{ flex: 1 }}><Btn kind="ghost" icon={icons.edit} label={t('edit')} onPress={() => open(p)} /></View>
          <View style={{ flex: 1 }}><Btn kind="danger" icon={icons.del} label={t('del')} onPress={() => remove(p.id)} /></View></View></Card>) : <Card>{productCodeQuery.trim() || productNameQuery.trim() ? <NoResult /> : <Empty />}</Card>}
    </RGrid>
    {confirmDel ? (
      <DetailShell title={t('del')} onClose={() => setConfirmDel(null)}>
        <Card>
          <Text style={{ fontSize: 16, color: color.text, marginBottom: 12 }}>{t('trashAskP')}</Text>
          <View style={{ flexDirection: 'row', gap: 8 }}>
            <View style={{ flex: 1 }}><Btn kind="ghost" label={t('cancel')} onPress={() => setConfirmDel(null)} /></View>
            <View style={{ flex: 1 }}><Btn kind="danger" icon={icons.del} label={t('trashMoveBtn')} onPress={doDelete} /></View>
          </View>
        </Card>
      </DetailShell>
    ) : null}
    {delError ? (
      <DetailShell title={t('del')} onClose={() => setDelError(null)}>
        <Card>
          <Text style={{ fontSize: 16, color: color.text, marginBottom: 12 }}>{delError}</Text>
          <Btn label={t('ok')} onPress={() => setDelError(null)} />
        </Card>
      </DetailShell>
    ) : null}
    {bulkOpen ? <BulkUploadModal kind="product" onClose={() => setBulkOpen(false)} /> : null}
  </Screen>;
}

// Shared Customers / Vendors screen
export function Parties({ kind, focus, onFocusDone, onReturn, onEditTransaction }: { kind: 'c' | 'v'; focus?: string | null; onFocusDone?: () => void; onReturn?: (kind: 'sale' | 'purchase', id: string) => void; onEditTransaction?: (kind: 'sale' | 'purchase', id: string) => void }) {
  const { t, lang, business, customers, vendors, saveParty, deleteParty, bal, cTx, vTx } = useApp(); const m = useMoney(); const isC = kind === 'c';
  const fd = useDateStr();
  // Desktop gets the Odoo-style table; mobile/tablet keep the existing cards.
  const { isDesktop } = useBreakpoint();
  const txs = isC ? cTx : vTx;
  const list = isC ? customers : vendors; const [sel, setSel] = useState<Party | null>(null); const [f, setF] = useState<Party | null>(null);
  const [bulkOpen, setBulkOpen] = useState(false);
  const subOpen = sel !== null || f !== null; // a form/detail is showing instead of the list
  const subOpenRef = useRef(subOpen); subOpenRef.current = subOpen;
  const [inv, setInv] = useState<{ kind: 'sale' | 'purchase'; id: string } | null>(null);
  const [retId, setRetId] = useState<string | null>(null);
  const [payOpen, setPayOpen] = useState(false);
  const [txSearch, setTxSearch] = useState('');
  const [txFrom, setTxFrom] = useState('');
  const [txTo, setTxTo] = useState('');
  const [txKind, setTxKind] = useState<'all' | 'invoice' | 'payment' | 'return'>('all');
  const [receiptPreviewDoc, setReceiptPreviewDoc] = useState<ReportDoc | null>(null);
  const openPaymentReceipt = (payment: Tx) => {
    const receiptParty = list.find(p => p.id === payment.partyId);
    if (!receiptParty) return;
    const snapshot = partyBalanceSnapshot(txs, receiptParty.id, payment.id, receiptParty.opening);
    setReceiptPreviewDoc(partyPaymentReceiptDoc({ payment, party: receiptParty, isCustomer: isC, lang, shop: business.name, amount: m(payment.amount), dateLabel: fd, balance: { previousDue: m(snapshot?.previousDue ?? 0), currentDue: m(snapshot?.currentDue ?? 0) } }));
  };
  const [v, setV] = useState({ name: '', mobile: '', address: '', opening: '', code: '' });
  const [pq, setPq] = useState('');
  const getPartyCode = useCallback((p: Party) => {
    return p.code?.trim() ?? '';
  }, []);
  const listed = list.filter(p => {
    const code = getPartyCode(p);
    const codeMatch = codeStartsWith(code, pq);
    return matchParty(p, pq) || codeMatch;
  });
  // Newest transaction date per party, from the same local ledger that backs
  // the detail view. No extra request, no new financial calculation.
  const lastDateOf = useMemo(() => {
    const m2: Record<string, string> = {};
    for (const x of txs) if (!m2[x.partyId] || x.date > m2[x.partyId]) m2[x.partyId] = x.date;
    return m2;
  }, [txs]);
  const searchPh = isC ? t('searchCustomers') : t('searchVendors');
  // ---- List <-> detail navigation -------------------------------------------
  // Search text (pq) and sort live in this component, so they are never lost by
  // opening a row. The scroll offset is captured while the LIST is on screen and
  // restored when Back returns to it, so the user does not jump to the top.
  const [sort, setSort] = useState<TableSort | null>(null);
  const scrollRef = useRef<ScrollView>(null);
  const scrollY = useRef(0);
  const [restoreTo, setRestoreTo] = useState<number | null>(null);
  const onScrollY = useCallback((y: number) => { if (!subOpenRef.current) scrollY.current = y; }, []);
  const isWeb = typeof window !== 'undefined' && typeof window.location !== 'undefined';
  // Web: the detail is deliberately NOT a separate hash route, so no route is
  // duplicated. One history entry per drill-down makes the browser Back button
  // close exactly what the visible Back button closes.
  const pushed = useRef(0);
  const pushSub = () => { if (isWeb) { pushed.current += 1; window.history.pushState({ partySub: true }, ''); } };
  // Which sub-view is on top, readable from the stable popstate handler.
  const fOpenRef = useRef(false); const selOpenRef = useRef(false);
  useEffect(() => { fOpenRef.current = f !== null; selOpenRef.current = sel !== null; }, [f, sel]);
  // Close exactly ONE level, so Back from the edit form returns to the detail it
  // was opened from, while Back from a brand new form returns to the list.
  const closeTop = useCallback(() => {
    setRestoreTo(scrollY.current);
    if (fOpenRef.current) { setF(null); return; }
    setSel(null); setConfirmDel(false); setBlocked(null); setRetId(null); setInv(null);
  }, []);
  const back = () => {
    if (isWeb && pushed.current > 0) { pushed.current -= 1; window.history.back(); return; }
    closeTop();
  };
  useEffect(() => {
    if (!isWeb) return;
    const onPop = () => {
      // Only intercept while a form/detail is open; otherwise the hash router
      // handles the navigation as usual.
      if (!subOpenRef.current) return;
      if (pushed.current > 0) pushed.current -= 1;
      closeTop();
    };
    window.addEventListener('popstate', onPop);
    return () => window.removeEventListener('popstate', onPop);
  }, [isWeb, closeTop]);
  useEffect(() => {
    if (subOpen || restoreTo === null) return;
    const y = restoreTo;
    setRestoreTo(null);
    const id = setTimeout(() => scrollRef.current?.scrollTo({ y, animated: false }), 0);
    return () => clearTimeout(id);
  }, [subOpen, restoreTo]);
  const backLabel = isC ? t('backToCustomers') : t('backToVendors');
  const BackLink = ({ onPress, label }: { onPress: () => void; label: string }) => (
    <TouchableOpacity onPress={onPress} accessibilityRole="button" accessibilityLabel={label}
      style={{ flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start', minHeight: 44, paddingRight: 8, marginBottom: 10 }}>
      <AppIcon name={icons.back} size={22} iconColor={color.primary} />
      <Text style={{ fontSize: 16, fontWeight: '600', color: color.primary }}>{label}</Text>
    </TouchableOpacity>
  );
  // Opening a party by focus (global search / drill-down) is the same
  // navigation as clicking a row, so it gets the same history entry.
  useEffect(() => {
    if (!focus) return;
    const p = list.find(x => x.id === focus);
    if (p) { pushSub(); setSel(p); }
    onFocusDone?.();
  }, [focus]);
  const openDetail = (p: Party) => { pushSub(); setSel(p); };
  const open = (p?: Party) => {
    pushSub();
    setF(p ?? { id: '', name: '', mobile: '', opening: 0 });
    const autoCode = p?.code?.trim() ?? '';
    setV({
      name: p?.name ?? '',
      mobile: p?.mobile ?? '',
      address: p?.address ?? '',
      opening: p ? String(p.opening) : '',
      code: autoCode,
    });
  };
  const [confirmDel, setConfirmDel] = useState(false);
  const [blocked, setBlocked] = useState<{ title: Key; body: string } | null>(null);
  const doDelete = async () => {
    if (!sel) return;
    setConfirmDel(false);
    try {
      await deleteParty(kind, sel.id);
      back();
    } catch (e) {
      if (e instanceof ApiError && (e.code === 'CUSTOMER_HAS_BALANCE' || e.code === 'VENDOR_HAS_BALANCE')) {
        setBlocked({
          title: isC ? 'delCustTitle' : 'delVendTitle',
          body: tp(lang, isC ? 'cantDeleteCustomerDue' : 'cantDeleteVendorDue', { amount: m(e.amount ?? 0) }),
        });
      } else if (e instanceof ApiError && e.code?.endsWith('HAS_TRANSACTIONS')) {
        setBlocked({ title: isC ? 'delCustTitle' : 'delVendTitle', body: t(isC ? 'delCustBody' : 'delVendBody') });
      } else {
        showEntryError(lang, e instanceof Error ? e.message : t('invalid'));
      }
    }
  };
  // Same column architecture for both screens; only labels and the meaning of
  // the last money column differ (Due/Receivable vs Payable).
  const money = (v: number) => <Text style={{ fontSize: 14, fontWeight: '600', color: color.text }}>{m(v)}</Text>;
  const partyColumns: TableColumn<Party>[] = useMemo(() => [
    {
      key: 'code', label: t('code'), flex: 0.8,
      sort: p => p.code?.trim() ?? '',
      render: (p, fs) => {
        const code = getPartyCode(p);
        if (!code) return null;
        return (
          <View style={{
            backgroundColor: '#EFF6FF',
            paddingHorizontal: 8,
            paddingVertical: 3,
            borderRadius: 6,
            borderWidth: 1,
            borderColor: '#BFDBFE',
            alignSelf: 'center',
          }}>
            <Text style={{ fontSize: fs ? fs - 1 : 13, fontWeight: '700', color: '#1D4ED8', fontFamily: 'monospace' }}>
              {code}
            </Text>
          </View>
        );
      },
    },
    {
      key: 'name', label: isC ? t('customers') : t('vendors'), flex: 2.0, sort: p => p.name,
      render: (p, fs) => (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, flex: 1 }}>
          <AppIcon name={isC ? icons.customers : icons.vendors} size={18} iconColor={color.muted} />
          <Text numberOfLines={1} style={{ fontSize: fs, fontWeight: '600', color: color.text, flex: 1 }}>{p.name}</Text>
        </View>
      ),
    },
    { key: 'mobile', label: t('mobile'), flex: 1.3, sort: p => p.mobile, render: (p, fs) => <Text style={{ fontSize: fs, color: color.text }}>{p.mobile ? localeDigits(p.mobile, lang) : '-'}</Text> },
    { key: 'total', label: isC ? t('totalSales') : t('totalPurchase'), flex: 1.1, align: 'right', sort: p => bal(kind, p.id).total, render: p => money(bal(kind, p.id).total) },
    { key: 'paid', label: t('totalPaid'), flex: 1.1, align: 'right', sort: p => bal(kind, p.id).paid, render: p => money(bal(kind, p.id).paid) },
    {
      key: 'balance', label: isC ? t('currentDue') : t('currentPayable'), flex: 1.1, align: 'right',
      sort: p => bal(kind, p.id).balance,
      render: (p, fs) => {
        const b2 = bal(kind, p.id).balance;
        return <View style={{ alignItems: 'flex-end' }}>
          <Text style={{ fontSize: fs, fontWeight: '700', color: b2 > 0 ? color.red : b2 < 0 ? '#047857' : color.primary }}>{m(Math.abs(b2))}</Text>
          {b2 < 0 ? <Text style={{ fontSize: 10, color: '#047857' }}>{lang === 'bn' ? 'অগ্রিম' : 'Advance'}</Text> : null}
        </View>;
      },
    },
    { key: 'last', label: t('lastTransaction'), flex: 1.1, align: 'right', sort: p => lastDateOf[p.id] ?? '', render: p => <Text style={{ fontSize: 14, color: color.muted }}>{fd(lastDateOf[p.id])}</Text> },
  ], [isC, kind, lang, t, m, fd, bal, lastDateOf, list, getPartyCode]);

  if (f) return <Screen scrollRef={scrollRef} onScrollY={onScrollY}><BackLink label={sel ? t('back') : backLabel} onPress={back} />
    <Card>
    <FormGrid>
      <Field label={t('code')} accessibilityLabel="Party code" value={v.code} onChange={x => setV({ ...v, code: x })} required />
      <Field label={t('name')} accessibilityLabel="Party name" value={v.name} onChange={x => setV({ ...v, name: x })} required />
      <Field label={t('mobile')} value={localeDigits(v.mobile, lang)} onChange={x => setV({ ...v, mobile: x })} num />
      <Field label={t('address')} value={v.address} onChange={x => setV({ ...v, address: x })} />
      <Field label={isC ? t('opening') : t('currentPayable')} value={v.opening} onChange={x => setV({ ...v, opening: x })} num />
    </FormGrid>
    <Btn icon={icons.save} label={t('save')} testID="save-party" onPress={() => {
      if (!v.code.trim()) return showEntryError(lang, lang === 'bn' ? (isC ? 'কাস্টমার কোড লিখুন।' : 'সরবরাহকারী কোড লিখুন।') : `Enter the ${isC ? 'customer' : 'supplier'} code.`);
      if (!v.name.trim()) return showEntryError(lang, lang === 'bn' ? (isC ? 'কাস্টমারের নাম লিখুন।' : 'সাপ্লায়ারের নাম লিখুন।') : `Enter the ${isC ? 'customer' : 'supplier'} name.`);
      (async () => {
        try {
          await saveParty(kind, { ...f, id: f.id || kind + Date.now(), code: v.code.trim(), name: v.name, mobile: toEnDigits(v.mobile), address: v.address, opening: num(v.opening) });
          setF(null); setSel(null);
        } catch (e) {
          showEntryError(lang, e instanceof Error ? e.message : t('invalid'));
        }
      })();
    }} />
    <Btn kind="ghost" icon={icons.cancel} label={t('cancel')} onPress={back} /></Card></Screen>;
  if (sel) {
    const b = bal(kind, sel.id), txs = (isC ? cTx : vTx).filter(x => x.partyId === sel.id);
    const kindRank = (k: string) => (k === 'sale' || k === 'purchase' ? 0 : k === 'payment' ? 1 : 2);
    const compareChronological = (a: (typeof txs)[number], b2: (typeof txs)[number]) => {
      const byDate = a.date.localeCompare(b2.date);
      if (byDate !== 0) return byDate;
      // If a payment belongs to a specific invoice on the same date, the invoice always precedes its payment.
      if ((a.kind === 'sale' && b2.saleId === a.id) || (a.kind === 'purchase' && b2.purchaseId === a.id)) return -1;
      if ((b2.kind === 'sale' && a.saleId === b2.id) || (b2.kind === 'purchase' && a.purchaseId === b2.id)) return 1;
      const byCreated = String(a.createdAt ?? '').localeCompare(String(b2.createdAt ?? ''));
      if (byCreated !== 0) return byCreated;
      const byKind = kindRank(a.kind) - kindRank(b2.kind);
      if (byKind !== 0) return byKind;
      return a.id.localeCompare(b2.id);
    };
    const runningBalanceByTx = new Map<string, { previousDue: number; balance: number }>();
    let runningBalance = sel.opening;
    const chronologicalTxs = [...txs].sort(compareChronological);
    for (const transaction of chronologicalTxs) {
      const previousDue = Math.round(runningBalance * 100) / 100;
      const effect = transaction.kind === 'sale' || transaction.kind === 'purchase' ? transaction.amount : -transaction.amount;
      runningBalance = Math.round((runningBalance + effect) * 100) / 100;
      runningBalanceByTx.set(transaction.id, { previousDue, balance: runningBalance });
    }
    const lbl = (k: string) => (k === 'payment' ? t('payment') : k === 'discount' ? (lang === 'bn' ? 'ডিসকাউন্ট' : 'Discount') : k === 'sreturn' ? t('saleReturn') : k === 'preturn' ? t('purchaseReturn') : isC ? t('sale') : t('purchase'));
    // Reverse the exact chronological sequence so every transaction (and same-day invoice + payments)
    // appears strictly in descending order (newest on top -> oldest at bottom) with seamless running balances.
    const descendingTxs = [...chronologicalTxs].reverse();
    const matchingTxs = descendingTxs.filter(x => {
      if (txFrom && x.date < txFrom) return false;
      if (txTo && x.date > txTo) return false;
      if (txKind === 'invoice' && x.kind !== 'sale' && x.kind !== 'purchase') return false;
      if (txKind === 'payment' && x.kind !== 'payment' && x.kind !== 'discount') return false;
      if (txKind === 'return' && x.kind !== 'sreturn' && x.kind !== 'preturn') return false;
      const paymentCode = x.kind === 'payment' ? `${isC ? 'REC' : 'PAY'}-${refNo(x.id)}` : '';
      const q = txSearch.trim().toLowerCase();
      return !q || [x.ref, x.note, paymentCode, x.id].some(value => String(value ?? '').toLowerCase().startsWith(q));
    });
    const latestTx = descendingTxs[0];
    const setFilter = (value: typeof txKind, label: string) => (
      <TouchableOpacity key={value} onPress={() => setTxKind(value)} accessibilityRole="button"
        style={{ minHeight: 42, paddingHorizontal: 14, borderRadius: 22, alignItems: 'center', justifyContent: 'center', backgroundColor: txKind === value ? '#173F35' : '#F1F5F9', borderWidth: 1, borderColor: txKind === value ? '#173F35' : '#E2E8F0' }}>
        <Text style={{ color: txKind === value ? '#FFFFFF' : '#475569', fontSize: 13, fontWeight: '700' }}>{label}</Text>
      </TouchableOpacity>
    );
    return <Screen scrollRef={scrollRef} onScrollY={onScrollY}><BackLink label={backLabel} onPress={back} />
      <Card>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: 4 }}>
          <Title>{sel.name}</Title>
          {(() => {
            const code = getPartyCode(sel);
            return code ? (
              <View style={{ backgroundColor: '#EFF6FF', paddingHorizontal: 8, paddingVertical: 3, borderRadius: 6, borderWidth: 1, borderColor: '#BFDBFE' }}>
                <Text style={{ fontSize: 13, fontWeight: '700', color: '#1D4ED8' }}>কোড: {code}</Text>
              </View>
            ) : null;
          })()}
        </View>
        <Muted>{localeDigits(sel.mobile, lang)}</Muted>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', alignItems: 'stretch', gap: 10, marginTop: 14 }}>
          {[{ label: isC ? 'Total sales' : 'Total purchases', value: b.total, tone: '#1D4ED8' }, { label: 'Payments', value: b.paid, tone: '#047857' }, { label: b.balance < 0 ? 'Advance' : isC ? 'Receivable' : 'Payable', value: Math.abs(b.balance), tone: b.balance > 0 ? '#B91C1C' : '#047857' }].map(tile => (
            <View key={tile.label} style={{ flexGrow: 1, flexBasis: 145, minWidth: 125, padding: 12, borderRadius: 12, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: '#E2E8F0' }}>
              <Text style={{ color: '#64748B', fontSize: 12, fontWeight: '700' }}>{tile.label}</Text>
              <Text style={{ color: tile.tone, fontSize: 19, fontWeight: '900', marginTop: 5 }}>{m(tile.value)}</Text>
            </View>
          ))}
        </View>
        <View style={{ marginTop: 10, flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: 8 }}>
          <Muted>{t('nextDate')}: {fd(sel.next)}</Muted>
          <Muted>Last activity: {latestTx ? fd(latestTx.date) : 'No transactions yet'}</Muted>
        </View>
        <View style={{ marginTop: 14, gap: 10 }}>
          <TouchableOpacity onPress={() => setPayOpen(true)} accessibilityRole="button" style={{ minHeight: 54, borderRadius: 12, backgroundColor: '#173F35', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 10, paddingHorizontal: 16 }}>
            <AppIcon name={isC ? icons.collect : icons.pay} size={21} iconColor="#FFFFFF" />
            <Text style={{ color: '#FFFFFF', fontSize: 16, fontWeight: '800' }}>{t(isC ? 'receivePayment' : 'payPayment')}</Text>
          </TouchableOpacity>
          <View style={{ flexDirection: 'row', gap: 10 }}>
            <TouchableOpacity onPress={() => open(sel)} testID="edit-party" accessibilityRole="button" style={{ flex: 1, minHeight: 50, borderRadius: 11, borderWidth: 1.5, borderColor: '#CBD5E1', backgroundColor: '#FFFFFF', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
              <AppIcon name={icons.edit} size={19} iconColor="#334155" /><Text style={{ color: '#334155', fontSize: 15, fontWeight: '800' }}>{t('edit')}</Text>
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setConfirmDel(true)} accessibilityRole="button" style={{ flex: 1, minHeight: 50, borderRadius: 11, borderWidth: 1, borderColor: '#FECACA', backgroundColor: '#FFF7F7', flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: 8 }}>
              <AppIcon name={icons.del} size={19} iconColor="#B91C1C" /><Text style={{ color: '#B91C1C', fontSize: 15, fontWeight: '800' }}>{t('del')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </Card>
      <Card>
        <SectionHead icon={icons.history}>{t('history')}</SectionHead>
        <Row left={t('prevDue')} right={m(sel.opening)} />
        <TextInput value={txSearch} onChangeText={setTxSearch} placeholder="Search invoice no. or payment code (e.g. REC-001 / PAY-001)" placeholderTextColor="#94A3B8" style={{ minHeight: 48, borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 10, paddingHorizontal: 13, fontSize: 14, color: '#0F172A', backgroundColor: '#FFFFFF', marginTop: 12 }} />
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 7, marginTop: 10 }}>{setFilter('all', 'All')}{setFilter('invoice', 'Invoices')}{setFilter('payment', 'Payments')}{setFilter('return', 'Returns')}</View>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 12 }}>
          <View style={{ flex: 1, minWidth: 150 }}><DateField label="From date" value={txFrom} onChange={setTxFrom} clearable /></View>
          <View style={{ flex: 1, minWidth: 150 }}><DateField label="To date" value={txTo} onChange={setTxTo} clearable /></View>
        </View>
        <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 10 }}>
          <Text style={{ color: '#334155', fontSize: 13, fontWeight: '800' }}>{matchingTxs.length} transactions</Text>
          <TouchableOpacity onPress={() => { setTxSearch(''); setTxFrom(''); setTxTo(''); setTxKind('all'); }} style={{ minHeight: 40, justifyContent: 'center', paddingHorizontal: 10 }}><Text style={{ color: '#1D4ED8', fontSize: 13, fontWeight: '800' }}>Clear filters</Text></TouchableOpacity>
        </View>
        {isDesktop ? <View style={{ width: '100%', alignSelf: 'stretch', borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, overflow: 'hidden' }}>
            <View style={{ flexDirection: 'row', backgroundColor: '#F1F5F9', minHeight: 42, alignItems: 'center', paddingHorizontal: 10 }}>
              {[[lang === 'bn' ? 'তারিখ' : 'Date', 0.75], [lang === 'bn' ? 'ধরন' : 'Type', 0.65], [lang === 'bn' ? 'ইনভয়েস / পেমেন্ট কোড' : 'Invoice / payment code', 1.15], [lang === 'bn' ? 'বিবরণ' : 'Details', 1.35], [lang === 'bn' ? 'আগের বাকি' : 'Previous Due', 0.95], [lang === 'bn' ? 'পরিমাণ' : 'Amount', 0.8], [lang === 'bn' ? 'ব্যালেন্স' : 'Balance', 0.95], [lang === 'bn' ? 'কাজ' : 'Action', 0.65]].map(([h, weight]) => <Text key={String(h)} numberOfLines={1} style={{ flex: Number(weight), minWidth: 0, color: '#475569', fontSize: 11, fontWeight: '900', paddingHorizontal: 4 }}>{String(h)}</Text>)}
            </View>
            {matchingTxs.length ? matchingTxs.map(x => {
              const isDiscount = x.kind === 'discount';
              const isPayment = x.kind === 'payment';
              const isReturn = x.kind === 'sreturn' || x.kind === 'preturn';
              const ref = isPayment || isDiscount ? x.ref ?? `${isC ? 'REC' : 'PAY'}-${refNo(x.id)}` : x.ref ?? `${isC ? 'INV' : 'PUR'}-${refNo(x.id)}`;
              const open = () => isPayment || isDiscount ? null : isReturn && x.returnId ? setRetId(x.returnId) : setInv({ kind: isC ? 'sale' : 'purchase', id: x.id });
              return <View key={x.id} style={{ flexDirection: 'row', alignItems: 'center', minHeight: 56, paddingHorizontal: 10, borderTopWidth: 1, borderTopColor: '#E2E8F0', backgroundColor: '#FFFFFF' }}>
                <Text numberOfLines={1} style={{ flex: 0.75, minWidth: 0, color: '#334155', fontSize: 12, paddingHorizontal: 4 }}>{fd(x.date)}</Text>
                <Text numberOfLines={1} style={{ flex: 0.65, minWidth: 0, color: isPayment ? '#047857' : isDiscount ? '#7C3AED' : isReturn ? '#B45309' : '#1D4ED8', fontSize: 12, fontWeight: '800', paddingHorizontal: 4 }}>{lbl(x.kind)}</Text>
                <Text numberOfLines={1} style={{ flex: 1.15, minWidth: 0, color: '#0F172A', fontSize: 12, fontWeight: '700', paddingHorizontal: 4 }}>{ref}</Text>
                <Text numberOfLines={2} style={{ flex: 1.35, minWidth: 0, color: '#64748B', fontSize: 11, paddingHorizontal: 4 }}>{[x.account, x.method, x.note].filter(Boolean).join(' · ') || (isPayment ? 'Party payment' : 'Invoice transaction')}</Text>
                <Text numberOfLines={1} style={{ flex: 0.95, minWidth: 0, color: '#64748B', fontSize: 12, paddingHorizontal: 4 }}>{m(runningBalanceByTx.get(x.id)?.previousDue ?? 0)}</Text>
                <Text numberOfLines={1} style={{ flex: 0.8, minWidth: 0, color: isPayment ? '#047857' : '#0F172A', fontSize: 12, fontWeight: '800', paddingHorizontal: 4 }}>{m(x.amount)}</Text>
                <Text numberOfLines={1} style={{ flex: 0.95, minWidth: 0, color: (runningBalanceByTx.get(x.id)?.balance ?? 0) > 0 ? '#B91C1C' : '#047857', fontSize: 12, fontWeight: '800', paddingHorizontal: 4 }}>{m(runningBalanceByTx.get(x.id)?.balance ?? 0)}</Text>
                <View style={{ flex: 0.65, minWidth: 0, paddingHorizontal: 3 }}>
                  {isDiscount ? <Text style={{ color: '#94A3B8', textAlign: 'center' }}>—</Text> : !isPayment ? <TouchableOpacity onPress={open} accessibilityRole="button" style={{ minHeight: 40, borderRadius: 8, backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#BFDBFE', alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: '#1D4ED8', fontSize: 12, fontWeight: '800' }}>View</Text></TouchableOpacity> : <TouchableOpacity onPress={() => openPaymentReceipt(x)} accessibilityRole="button" accessibilityLabel="Receipt" style={{ minHeight: 40, borderRadius: 8, backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#BFDBFE', alignItems: 'center', justifyContent: 'center' }}><Text style={{ color: '#1D4ED8', fontSize: 12, fontWeight: '800' }}>Receipt</Text></TouchableOpacity>}
                </View>
              </View>;
            }) : <Text style={{ padding: 18, color: '#64748B', textAlign: 'center' }}>No transactions match these filters.</Text>}
          </View> : <View style={{ gap: 8 }}>
            {matchingTxs.length ? matchingTxs.map(x => {
              const isDiscount = x.kind === 'discount';
              const isPayment = x.kind === 'payment';
              const isReturn = x.kind === 'sreturn' || x.kind === 'preturn';
              const ref = isPayment || isDiscount ? x.ref ?? `${isC ? 'REC' : 'PAY'}-${refNo(x.id)}` : x.ref ?? `${isC ? 'INV' : 'PUR'}-${refNo(x.id)}`;
              const open = () => isPayment || isDiscount ? null : isReturn && x.returnId ? setRetId(x.returnId) : setInv({ kind: isC ? 'sale' : 'purchase', id: x.id });
              return <View key={x.id} style={{ padding: 12, borderWidth: 1, borderColor: '#E2E8F0', borderRadius: 10, backgroundColor: '#FFFFFF' }}><TouchableOpacity onPress={open} disabled={isPayment || isDiscount} activeOpacity={0.75}>
                <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 8 }}><Text style={{ color: '#334155', fontSize: 12 }}>{fd(x.date)} · {lbl(x.kind)}</Text><Text style={{ color: isPayment ? '#047857' : '#0F172A', fontSize: 14, fontWeight: '900' }}>{m(x.amount)}</Text></View>
                <Text style={{ color: '#0F172A', fontSize: 13, fontWeight: '800', marginTop: 5 }}>{ref}</Text>
                <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 14, marginTop: 8 }}>
                  <Text style={{ color: '#64748B', fontSize: 11 }}>{lang === 'bn' ? 'আগের বাকি:' : 'Previous Due:'} <Text style={{ color: color.text, fontWeight: '800' }}>{m(runningBalanceByTx.get(x.id)?.previousDue ?? 0)}</Text></Text>
                  <Text style={{ color: '#64748B', fontSize: 11 }}>{lang === 'bn' ? 'ব্যালেন্স:' : 'Balance:'} <Text style={{ color: (runningBalanceByTx.get(x.id)?.balance ?? 0) > 0 ? '#B91C1C' : '#047857', fontWeight: '800' }}>{m(runningBalanceByTx.get(x.id)?.balance ?? 0)}</Text></Text>
                </View>
                <Text numberOfLines={1} style={{ color: '#64748B', fontSize: 11, marginTop: 3 }}>{[x.account, x.method, x.note].filter(Boolean).join(' · ') || (isPayment ? 'Party payment' : 'Invoice transaction')}</Text>
              </TouchableOpacity>{isPayment ? <TouchableOpacity onPress={() => openPaymentReceipt(x)} accessibilityRole="button" accessibilityLabel="Receipt" style={{ alignSelf: 'flex-start', marginTop: 9, minHeight: 38, paddingHorizontal: 14, borderRadius: 8, backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#BFDBFE', justifyContent: 'center' }}><Text style={{ color: '#1D4ED8', fontSize: 13, fontWeight: '800' }}>Receipt</Text></TouchableOpacity> : null}</View>;
            }) : <Text style={{ padding: 18, color: '#64748B', textAlign: 'center' }}>No transactions match these filters.</Text>}
          </View>}
      </Card>
      {retId ? <ReturnModal id={retId} onClose={() => setRetId(null)} /> : null}
      {receiptPreviewDoc ? <PartyPaymentReceiptPreview doc={receiptPreviewDoc} onClose={() => setReceiptPreviewDoc(null)} /> : null}
      {payOpen && sel ? <QuickPaymentModal kind={kind} partyId={sel.id} partyName={sel.name} onClose={() => setPayOpen(false)} /> : null}
      {inv ? <InvoiceModal kind={inv.kind} id={inv.id} onClose={() => setInv(null)} onEdit={onEditTransaction ? () => { const v2 = inv; setInv(null); onEditTransaction(v2.kind, v2.id); } : undefined} onReturn={onReturn ? () => { const v = inv; setInv(null); onReturn!(v.kind, v.id); } : undefined} /> : null}
      {confirmDel ? (
        <DetailShell title={sel.name} onClose={() => setConfirmDel(false)}>
          <Card>
            <Text style={{ fontSize: 16, color: color.text, marginBottom: 12 }}>{isC ? t('trashAskC') : t('trashAskV')}</Text>
            <View style={{ flexDirection: 'row', gap: 8 }}>
              <View style={{ flex: 1 }}><Btn kind="ghost" label={t('cancel')} onPress={() => setConfirmDel(false)} /></View>
              <View style={{ flex: 1 }}><Btn kind="danger" icon={icons.del} label={t('trashMoveBtn')} onPress={doDelete} /></View>
            </View>
          </Card>
        </DetailShell>
      ) : null}
      {blocked ? (
        <DetailShell title={t(blocked.title)} onClose={() => setBlocked(null)}>
          <Card>
            <Text style={{ fontSize: 16, color: color.text, marginBottom: 12 }}>{blocked.body}</Text>
            <Btn label={t('ok')} onPress={() => setBlocked(null)} />
          </Card>
        </DetailShell>
      ) : null}
    </Screen>;
  }
  return <Screen scrollRef={scrollRef} onScrollY={onScrollY}>
      <ListPageHeader
      title={isC ? t('customers') : t('vendors')}
      
      icon={isC ? icons.customers : icons.vendors}
      badge={lang === 'bn' ? 'সক্রিয়' : 'Active'}
      addLabel={isC ? (lang === 'bn' ? 'নতুন কাস্টমার' : 'New Customer') : (lang === 'bn' ? 'নতুন মহাজন' : 'New Vendor')}
      onAdd={() => open()}
      extraActions={
        <TouchableOpacity
          onPress={() => setBulkOpen(true)}
          testID={isC ? 'bulk-customer-upload' : 'bulk-vendor-upload'}
          style={{
            flexDirection: 'row',
            alignItems: 'center',
            gap: 6,
            backgroundColor: '#15803D',
            paddingHorizontal: 12,
            paddingVertical: 9,
            borderRadius: 10,
            borderTopWidth: 1,
            borderTopColor: 'rgba(255, 255, 255, 0.45)',
            borderBottomWidth: 2,
            borderBottomColor: 'rgba(0, 0, 0, 0.25)',
            ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
          }}
          activeOpacity={0.85}
        >
          <AppIcon name={icons.upload} size={18} iconColor="#FFFFFF" />
          <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '700' }}>
            {isC ? (lang === 'bn' ? 'বাল্ক কাস্টমার' : 'Bulk Customers') : (lang === 'bn' ? 'বাল্ক সরবরাহকারী' : 'Bulk Vendors')}
          </Text>
        </TouchableOpacity>
      }
    />
    {/* Top Summary Cards */}
    {(() => {
      const totalParties = list.length;
      const totalDueBal = list.reduce((sum, p) => sum + Math.max(0, bal(kind, p.id).balance), 0);
      const activeCount = list.filter(p => bal(kind, p.id).balance > 0).length;
      return (
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 12, marginBottom: 14 }}>
          <View style={{ flex: 1, minWidth: 200, backgroundColor: '#fff', borderRadius: 12, padding: 14, borderWidth: 1, borderColor: '#E2E8E4', flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: '#E8F5E9', alignItems: 'center', justifyContent: 'center' }}>
              <AppIcon name={isC ? icons.customers : icons.vendors} size={22} iconColor="#1B7F4B" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 13, color: '#64748B', fontWeight: '500' }}>{isC ? 'মোট কাস্টমার' : 'মোট সরবরাহকারী'}</Text>
              <Text style={{ fontSize: 18, fontWeight: '700', color: '#0F172A' }}>{totalParties} জন</Text>
            </View>
          </View>

          <View style={{ flex: 1, minWidth: 200, backgroundColor: '#fff', borderRadius: 12, padding: 14, borderWidth: 1, borderColor: '#E2E8E4', flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: '#FEE2E2', alignItems: 'center', justifyContent: 'center' }}>
              <AppIcon name={icons.collect} size={22} iconColor="#DC2626" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 13, color: '#64748B', fontWeight: '500' }}>{isC ? 'মোট বাকি' : 'মোট প্রদেয়'}</Text>
              <Text style={{ fontSize: 18, fontWeight: '700', color: '#DC2626' }}>{m(totalDueBal)}</Text>
            </View>
          </View>

          <View style={{ flex: 1, minWidth: 200, backgroundColor: '#fff', borderRadius: 12, padding: 14, borderWidth: 1, borderColor: '#E2E8E4', flexDirection: 'row', alignItems: 'center', gap: 12 }}>
            <View style={{ width: 44, height: 44, borderRadius: 22, backgroundColor: '#EFF6FF', alignItems: 'center', justifyContent: 'center' }}>
              <AppIcon name={icons.calc} size={22} iconColor="#2563EB" />
            </View>
            <View style={{ flex: 1 }}>
              <Text style={{ fontSize: 13, color: '#64748B', fontWeight: '500' }}>বাকি থাকা একাউন্ট</Text>
              <Text style={{ fontSize: 18, fontWeight: '700', color: '#0F172A' }}>{activeCount} টি</Text>
            </View>
          </View>
        </View>
      );
    })()}
    <SearchDropdown
      items={list}
      query={pq}
      setQuery={setPq}
      placeholder={searchPh}
      match={matchParty}
      subOf={p => {
        const code = getPartyCode(p);
        return (code ? `[কোড: ${code}] ` : '') + (p.mobile ? localeDigits(p.mobile, lang) : '');
      }}
      rightOf={p => ({ text: m(bal(kind, p.id).balance), neg: bal(kind, p.id).balance > 0 })}
      emptyText={isC ? t('noCustomer') : t('noVendor')}
      onSelect={p => setPq(p.name)}
    />
    {isDesktop ? (
      // Desktop list view. `bal()` is the app's canonical due/payable source and
      // is used unchanged, so the table can never disagree with the detail card.
      <ListTable<Party>
        columns={partyColumns as TableColumn<Party>[]}
        rows={listed}
        rowKey={p => p.id}
        sort={sort}
        onSortChange={setSort}
        onRowPress={openDetail}
        empty={<View style={{ padding: 8 }}>{pq.trim() ? <NoResult /> : <Empty />}</View>}
      />
    ) : (
      <RGrid mobile={1} tablet={2} desktop={3}>
        {listed.length ? listed.map(p => {
          const code = getPartyCode(p);
          const partyBalance = bal(kind, p.id).balance;
          return (
            <Card key={p.id}>
              <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginBottom: 6 }}>
                {code ? <View style={{ backgroundColor: '#EFF6FF', paddingHorizontal: 7, paddingVertical: 2, borderRadius: 5, borderWidth: 1, borderColor: '#BFDBFE' }}>
                  <Text style={{ fontSize: 12, fontWeight: '700', color: '#1D4ED8' }}>কোড: {code}</Text>
                </View> : null}
              </View>
              <Row icon={isC ? icons.customers : icons.vendors} left={p.name} sub={partyBalance < 0 ? `${p.mobile ? localeDigits(p.mobile, lang) : ''}${p.mobile ? ' · ' : ''}${lang === 'bn' ? 'অগ্রিম' : 'Advance'}` : localeDigits(p.mobile, lang)}
                right={m(Math.abs(partyBalance))} neg={partyBalance > 0} />
              <Btn kind="ghost" icon={icons.history} label={t('history')} onPress={() => openDetail(p)} />
            </Card>
          );
        }) : <Card>{pq.trim() ? <NoResult /> : <Empty />}</Card>}
      </RGrid>
    )}
    {bulkOpen ? <BulkUploadModal kind={isC ? 'customer' : 'vendor'} onClose={() => setBulkOpen(false)} /> : null}
  </Screen>;
}

// Shared date-locked, keyboard-first Cash/Bank collection and supplier payment.
type CollectionReceiptData = {
  partyName: string;
  partyCode?: string;
  date: string;
  note?: string;
  previousDue: number;
  currentDue: number;
  payments: { paymentNo: string; transactionNo?: string; amount: number; accountName: string; accountType?: string }[];
  /** Settlement discount given (customer) or received (supplier) in the same entry. */
  discount?: number;
};

function partyPaymentReceiptDoc({ payment, party, isCustomer, lang, shop, amount, dateLabel, balance }: {
  payment: Tx; party: Party; isCustomer: boolean; lang: 'bn' | 'en'; shop: string;
  amount: string; dateLabel: (date?: string) => string; balance: { previousDue: string; currentDue: string };
}): ReportDoc {
  const receiptNo = payment.ref || `${isCustomer ? 'REC' : 'PAY'}-${refNo(payment.id)}`;
  const paymentLabel = isCustomer ? (lang === 'bn' ? 'আদায়' : 'Received') : (lang === 'bn' ? 'পরিশোধ' : 'Paid');
  return {
    kind: 'receipt',
    language: lang,
    shop,
    title: lang === 'bn' ? (isCustomer ? 'গ্রাহক আদায়ের রসিদ' : 'সরবরাহকারী পেমেন্ট রসিদ') : (isCustomer ? 'Customer Payment Receipt' : 'Supplier Payment Receipt'),
    period: `${lang === 'bn' ? 'তারিখ' : 'Date'}: ${dateLabel(payment.date)}`,
    meta: [
      { label: lang === 'bn' ? (isCustomer ? 'গ্রাহক' : 'সরবরাহকারী') : (isCustomer ? 'Customer' : 'Supplier'), value: party.name },
      ...(party.code ? [{ label: lang === 'bn' ? 'কোড' : 'Code', value: party.code }] : []),
      { label: lang === 'bn' ? (isCustomer ? 'রসিদ নম্বর' : 'পেমেন্ট নম্বর') : (isCustomer ? 'Receipt no.' : 'Payment no.'), value: receiptNo },
      ...(payment.createdAt ? [{ label: lang === 'bn' ? 'সময়' : 'Time', value: fmtTime(payment.createdAt, lang === 'bn') }] : []),
      { label: lang === 'bn' ? 'আগের বাকি' : 'Previous due', value: balance.previousDue },
      { label: lang === 'bn' ? 'পরিমাণ' : 'Amount', value: amount },
      { label: lang === 'bn' ? (isCustomer ? 'বর্তমান বাকি' : 'বর্তমান পাওনা') : (isCustomer ? 'Current due' : 'Current payable'), value: balance.currentDue },
      ...(payment.transactionNo ? [{ label: lang === 'bn' ? 'লেনদেন আইডি' : 'Transaction ID', value: payment.transactionNo }] : []),
      ...(payment.account ? [{ label: lang === 'bn' ? 'অ্যাকাউন্ট' : 'Account', value: payment.account }] : []),
      ...(payment.method ? [{ label: lang === 'bn' ? 'পদ্ধতি' : 'Method', value: payment.method }] : []),
    ],
    sections: [{ title: lang === 'bn' ? 'পেমেন্টের বিবরণ' : 'Payment details', rows: [{ label: paymentLabel, right: amount, bold: true }] }],
    total: { label: lang === 'bn' ? 'মোট' : 'Total', value: amount },
    note: payment.note ? `${lang === 'bn' ? 'বিবরণ' : 'Note'}: ${payment.note}` : undefined,
    printedAt: printedAtStamp(lang),
    printLabel: lang === 'bn' ? 'প্রিন্ট / PDF সংরক্ষণ' : 'Print / Save PDF',
    closeLabel: lang === 'bn' ? 'বন্ধ করুন' : 'Close',
  };
}

function PartyPaymentReceiptPreview({ doc, onClose, footer, heading }: { doc: ReportDoc; onClose: () => void; footer?: React.ReactNode; heading?: string }) {
  const { lang } = useApp();
  const row = doc.sections[0]?.rows[0];
  const amount = doc.total?.value ?? row?.right ?? '';
  const number = doc.meta?.find(item => /no\.?$/i.test(item.label))?.value ?? 'receipt';
  const filename = `receipt_${number.replace(/[^a-zA-Z0-9_-]+/g, '_')}.html`;
  const download = () => { if (!downloadReportHTML(doc, filename)) Alert.alert(lang === 'bn' ? 'ডাউনলোড করা যায়নি' : 'Could not download receipt'); };
  const print = () => { if (!printReport(doc)) Alert.alert(lang === 'bn' ? 'প্রিন্ট খোলা যায়নি' : 'Could not open print dialog'); };
  return <Modal visible transparent animationType="fade" onRequestClose={onClose}>
    <View style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.52)', justifyContent: 'center', padding: 16 }}>
      <View style={{ width: '100%', maxWidth: 480, maxHeight: '92%', alignSelf: 'center', backgroundColor: '#FFFFFF', borderRadius: 14, overflow: 'hidden', borderWidth: 1, borderColor: color.line }}>
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: color.line }}>
          <View><Text style={{ color: color.text, fontSize: 17, fontWeight: '800' }}>{heading ?? (lang === 'bn' ? 'রসিদ প্রিভিউ' : 'Receipt preview')}</Text><Text style={{ color: color.muted, fontSize: 12, marginTop: 2 }}>{doc.title}</Text></View>
          <TouchableOpacity onPress={onClose} accessibilityRole="button" accessibilityLabel={lang === 'bn' ? 'বন্ধ করুন' : 'Close'} style={{ width: 40, height: 40, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: '#F1F5F9' }}><AppIcon name={icons.cancel} size={20} iconColor={color.muted} /></TouchableOpacity>
        </View>
        <ScrollView contentContainerStyle={{ padding: 18 }}>
          <View style={{ alignItems: 'center', paddingBottom: 16, borderBottomWidth: 1, borderBottomColor: color.line }}>
            <View style={{ width: 44, height: 44, borderRadius: 13, backgroundColor: color.primaryLight, alignItems: 'center', justifyContent: 'center', marginBottom: 10 }}><AppIcon name={icons.accounts} size={22} iconColor={color.primary} /></View>
            <Text style={{ color: color.text, fontSize: 20, fontWeight: '800', textAlign: 'center' }}>{doc.shop}</Text>
            <Text style={{ color: color.primaryDark, fontSize: 15, fontWeight: '700', marginTop: 3, textAlign: 'center' }}>{doc.title}</Text>
            <Text style={{ color: color.muted, fontSize: 13, marginTop: 5 }}>{doc.period}</Text>
          </View>
          <View style={{ paddingVertical: 12, gap: 9 }}>
            {doc.meta?.map(item => <View key={`${item.label}-${item.value}`} style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'flex-start', gap: 12 }}><Text style={{ flex: 1, color: color.muted, fontSize: 13 }}>{item.label}</Text><Text style={{ flex: 1.4, color: color.text, fontSize: 13, fontWeight: '700', textAlign: 'right' }}>{item.value}</Text></View>)}
          </View>
          <View style={{ marginTop: 6, paddingVertical: 10, paddingHorizontal: 4, borderTopWidth: 1, borderBottomWidth: 1, borderColor: '#CBD5E1', flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 12 }}>
            <Text style={{ color: color.text, fontSize: 15, fontWeight: '700', flex: 1 }}>{doc.total?.label ?? row?.label}</Text>
            <Text style={{ color: color.text, fontSize: 17, fontWeight: '900' }}>{amount}</Text>
          </View>
          {doc.note ? <Text style={{ color: color.muted, fontSize: 13, marginTop: 14 }}>{doc.note}</Text> : null}
          <Text style={{ textAlign: 'center', color: color.text, fontSize: 15, marginTop: 16 }}>{lang === 'bn' ? 'ধন্যবাদ' : 'Thank you'}</Text>
          <Text style={{ textAlign: 'right', color: color.muted, fontSize: 11, marginTop: 16 }}>{doc.printedAt}</Text>
        </ScrollView>
        {footer ?? <View style={{ flexDirection: 'row', gap: 10, padding: 14, borderTopWidth: 1, borderTopColor: color.line }}>
          <View style={{ flex: 1 }}><Btn kind="ghost" icon={icons.download} label={lang === 'bn' ? 'রসিদ ডাউনলোড' : 'Download receipt'} onPress={download} /></View>
          <View style={{ flex: 1 }}><Btn icon={icons.print} label={lang === 'bn' ? 'প্রিন্ট / PDF' : 'Print / Save PDF'} onPress={print} /></View>
        </View>}
      </View>
    </View>
  </Modal>;
}

export function Money({ kind, done, onEditTransaction }: { kind: 'c' | 'v'; done: () => void; onEditTransaction?: (kind: 'sale' | 'purchase', id: string) => void }) {
  const { t, lang, business, moneyBalances, bal, customers, vendors, cTx, vTx, moneyAccounts, partyPaymentSplit, refresh } = useApp();
  const isC = kind === 'c';
  const { isMobile } = useBreakpoint();
  const m = useMoney(), fd = useDateStr();
  const parties = isC ? customers : vendors;
  const codeOf = (p: Party) => p.code?.trim() ?? '';
  const cashAccounts = moneyAccounts.filter(a => a.active && a.type === 'cash');
  const bankAccounts = moneyAccounts.filter(a => a.active && a.type === 'bank');
  const [date, setDate] = useState(dhakaToday());
  const [reportFrom, setReportFrom] = useState('');
  const [reportTo, setReportTo] = useState('');
  const [reportPartyName, setReportPartyName] = useState('');
  const [reportPartyCode, setReportPartyCode] = useState('');
  const [reportFilterOpen, setReportFilterOpen] = useState(false);
  const [dateLocked, setDateLocked] = useState(false);
  const [codeQuery, setCodeQuery] = useState('');
  const [partyId, setPartyId] = useState<string>();
  const [cashAccountId, setCashAccountId] = useState(cashAccounts[0]?.id ?? '');
  const [bankAccountId, setBankAccountId] = useState(bankAccounts[0]?.id ?? '');
  const [cashAmount, setCashAmount] = useState('');
  const [bankAmount, setBankAmount] = useState('');
  const [discountAmount, setDiscountAmount] = useState('');
  const [draftPreview, setDraftPreview] = useState<ReportDoc | null>(null);
  const [note, setNote] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [receiptPreviewDoc, setReceiptPreviewDoc] = useState<ReportDoc | null>(null);
  const openPaymentReceipt = (payment: Tx) => {
    const txParty = parties.find(p => p.id === payment.partyId);
    if (!txParty) return;
    const snapshot = partyBalanceSnapshot(isC ? cTx : vTx, txParty.id, payment.id, txParty.opening);
    setReceiptPreviewDoc(partyPaymentReceiptDoc({ payment, party: txParty, isCustomer: isC, lang, shop: business.name, amount: m(payment.amount), dateLabel: fd, balance: { previousDue: m(snapshot?.previousDue ?? 0), currentDue: m(snapshot?.currentDue ?? 0) } }));
  };
  const codeRef = useRef<TextInput>(null), cashRef = useRef<TextInput>(null), bankRef = useRef<TextInput>(null), discountRef = useRef<TextInput>(null), noteRef = useRef<TextInput>(null);
  const party = parties.find(p => p.id === partyId);
  const reportPayments = (isC ? cTx : vTx).filter(x => x.kind === 'payment'
    && (!reportFrom || x.date >= reportFrom)
    && (!reportTo || x.date <= reportTo)
    && (!reportPartyName.trim() || (parties.find(p => p.id === x.partyId)?.name ?? '').toLocaleLowerCase().startsWith(reportPartyName.trim().toLocaleLowerCase()))
    && (!reportPartyCode.trim() || (parties.find(p => p.id === x.partyId)?.code ?? '').toLocaleLowerCase().startsWith(reportPartyCode.trim().toLocaleLowerCase())))
    .sort((a, b) => b.date.localeCompare(a.date) || String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
  // The on-screen table shows one row per entry. An entry saved together (cash, bank and discount) is stored as separate
  // payment rows with no shared id, so rows of the same party, day and note saved within a few seconds are joined back.
  type CollectionEntry = { key: string; partyId: string; date: string; createdAt?: string; note?: string; rows: Tx[]; cash: number; bank: number; discount: number };
  const collectionEntries: CollectionEntry[] = (() => {
    const partyOf = (x: Tx) => parties.find(p => p.id === x.partyId);
    const picked = (isC ? cTx : vTx).filter(x => (x.kind === 'payment' || x.kind === 'discount')
      && (!reportFrom || x.date >= reportFrom)
      && (!reportTo || x.date <= reportTo)
      && (!reportPartyName.trim() || (partyOf(x)?.name ?? '').toLocaleLowerCase().startsWith(reportPartyName.trim().toLocaleLowerCase()))
      && (!reportPartyCode.trim() || (partyOf(x)?.code ?? '').toLocaleLowerCase().startsWith(reportPartyCode.trim().toLocaleLowerCase())))
      .sort((a, b) => a.partyId.localeCompare(b.partyId) || a.date.localeCompare(b.date) || String(a.createdAt ?? '').localeCompare(String(b.createdAt ?? '')));
    const out: CollectionEntry[] = [];
    for (const x of picked) {
      const slot: 'cash' | 'bank' | 'discount' = x.kind === 'discount' ? 'discount' : x.method === 'cash' ? 'cash' : 'bank';
      const last = out[out.length - 1];
      const at = Date.parse(x.createdAt ?? ''), lastAt = last ? Date.parse(last.rows[last.rows.length - 1].createdAt ?? '') : NaN;
      const joins = !!last && last.partyId === x.partyId && last.date === x.date && (last.note ?? '') === (x.note ?? '')
        && Number.isFinite(at) && Number.isFinite(lastAt) && Math.abs(at - lastAt) <= 5000 && !last[slot];
      const entry = joins ? last : { key: x.id, partyId: x.partyId, date: x.date, createdAt: x.createdAt, note: x.note, rows: [], cash: 0, bank: 0, discount: 0 };
      entry.rows.push(x);
      entry[slot] += x.amount;
      if (!joins) out.push(entry);
    }
    return out.sort((a, b) => b.date.localeCompare(a.date) || String(b.createdAt ?? '').localeCompare(String(a.createdAt ?? '')));
  })();
  const entryReceipt = (entry: CollectionEntry): CollectionReceiptData | null => {
    const txParty = parties.find(p => p.id === entry.partyId);
    if (!txParty) return null;
    const txs = isC ? cTx : vTx;
    const before = partyBalanceSnapshot(txs, txParty.id, entry.rows[0].id, txParty.opening);
    const after = partyBalanceSnapshot(txs, txParty.id, entry.rows[entry.rows.length - 1].id, txParty.opening);
    return {
      partyName: txParty.name, partyCode: txParty.code, date: entry.date, note: entry.note,
      previousDue: before?.previousDue ?? 0, currentDue: after?.currentDue ?? 0, discount: entry.discount || undefined,
      payments: entry.rows.filter(x => x.kind === 'payment').map(x => ({ paymentNo: x.ref ?? '', transactionNo: x.transactionNo, amount: x.amount, accountName: x.account ?? '', accountType: x.method })),
    };
  };
  const [openEntry, setOpenEntry] = useState<CollectionEntry | null>(null);
  const [editingEntry, setEditingEntry] = useState<CollectionEntry | null>(null);
  const [confirmEntryDelete, setConfirmEntryDelete] = useState(false);
  const [entryBusy, setEntryBusy] = useState(false);
  const [entryError, setEntryError] = useState('');
  // Payments saved with an invoice (or a transport contra) belong to that invoice and are changed there.
  // A payment taken with a sale or purchase can be corrected here (it stays on that invoice). Returns and transport
  // payments are changed through their return or invoice.
  const entryEditable = (entry: CollectionEntry) => entry.rows.every(x => !x.returnId && !(x.note ?? '').includes('[[TRANSPORT'));
  const entrySaleLinked = (entry: CollectionEntry) => entry.rows.some(x => isC ? x.saleId : x.purchaseId);
  const entryDoc = (entry: CollectionEntry) => { const receipt = entryReceipt(entry); return receipt ? collectionReceiptDoc(receipt) : null; };
  const closeEntry = () => { setOpenEntry(null); setConfirmEntryDelete(false); setEntryError(''); };
  const previewEntry = (entry: CollectionEntry) => {
    const doc = entryDoc(entry);
    if (!doc || typeof window === 'undefined') return;
    const w = window.open('', '_blank');
    if (!w) { setEntryError(lang === 'bn' ? 'প্রিভিউ খোলা যায়নি। পপ-আপ চালু করুন।' : 'Could not open the preview. Allow pop-ups.'); return; }
    w.document.write(buildReportHTML(doc, false)); w.document.close(); w.focus();
  };
  const shareEntry = (entry: CollectionEntry) => {
    const doc = entryDoc(entry);
    if (!doc) return;
    try {
      const r = Share.share({ message: reportText(doc) });
      if (r && typeof (r as Promise<unknown>).catch === 'function') (r as Promise<unknown>).catch(() => {});
    } catch { /* share unavailable */ }
  };
  const startEditEntry = (entry: CollectionEntry) => {
    const p = parties.find(x => x.id === entry.partyId);
    if (!p) return;
    const accountOf = (type: 'cash' | 'bank') => {
      const row = entry.rows.find(x => x.kind === 'payment' && (type === 'cash' ? x.method === 'cash' : x.method !== 'cash'));
      return moneyAccounts.find(a => a.active && a.type === type && a.name === row?.account)?.id;
    };
    setEditingEntry(entry); closeEntry(); setDraftPreview(null);
    setPartyId(p.id); setCodeQuery(codeOf(p)); setDate(entry.date);
    setCashAmount(entry.cash ? String(entry.cash) : ''); setBankAmount(entry.bank ? String(entry.bank) : ''); setDiscountAmount(entry.discount ? String(entry.discount) : '');
    setNote(entry.note ?? '');
    const cashId = accountOf('cash'), bankId = accountOf('bank');
    if (cashId) setCashAccountId(cashId);
    if (bankId) setBankAccountId(bankId);
    setMessage(lang === 'bn' ? 'এন্ট্রি এডিট করছেন। পরিবর্তন করে সংরক্ষণ চাপুন।' : 'Editing the entry. Change it and press Record.');
    requestAnimationFrame(() => cashRef.current?.focus());
  };
  const cancelEdit = () => {
    setEditingEntry(null);
    setCashAmount(''); setBankAmount(''); setDiscountAmount(''); setNote(''); setCodeQuery(''); setPartyId(undefined); setMessage('');
  };
  const deleteEntry = async (entry: CollectionEntry) => {
    if (entryBusy) return;
    setEntryBusy(true); setEntryError('');
    try {
      await api.deletePartyEntry({ kind, ids: entry.rows.map(x => x.id) });
      try { await refresh(); } catch {}
      if (editingEntry?.key === entry.key) cancelEdit();
      closeEntry();
      setMessage(lang === 'bn' ? 'এন্ট্রি মুছে ফেলা হয়েছে।' : 'Entry deleted.');
    } catch (e) {
      const err = e as { code?: string; message?: string };
      setEntryError(err.code === 'PAYMENT_FUNDS'
        ? (lang === 'bn' ? 'অ্যাকাউন্টে যথেষ্ট টাকা নেই, তাই এই এন্ট্রি মোছা যাচ্ছে না।' : 'The account does not have enough money to reverse this entry.')
        : err.code === 'PAYMENT_LINKED'
        ? (lang === 'bn' ? 'এই পেমেন্ট ইনভয়েসের সাথে সংরক্ষিত। ইনভয়েস থেকে এডিট বা মুছুন।' : 'This payment belongs to an invoice. Change it from the invoice.')
        : (err.message || (lang === 'bn' ? 'এন্ট্রি মোছা যায়নি।' : 'Could not delete the entry.')));
      setConfirmEntryDelete(false);
    } finally { setEntryBusy(false); }
  };
  const paymentColumns = isC
    ? [
      lang === 'bn' ? 'লেনদেন আইডি' : 'Transaction ID',
      lang === 'bn' ? 'তারিখ' : 'Date',
      lang === 'bn' ? 'কাস্টমার কোড' : 'Customer Code',
      lang === 'bn' ? 'কাস্টমার নাম' : 'Customer Name',
      lang === 'bn' ? 'মোবাইল নম্বর' : 'Mobile Number',
      lang === 'bn' ? 'ঠিকানা' : 'Address',
      lang === 'bn' ? 'মোট বিক্রি' : 'Total Sales',
      lang === 'bn' ? 'ক্যাশ পরিশোধিত' : 'Cash Paid',
      lang === 'bn' ? 'ব্যাংক পরিশোধিত' : 'Bank Paid',
      lang === 'bn' ? 'মোট পরিশোধ' : 'Total Paid',
      lang === 'bn' ? 'বর্তমান বাকি' : 'Current Due',
      lang === 'bn' ? 'নোট (ঐচ্ছিক)' : 'Note (Optional)',
    ]
    : [
      lang === 'bn' ? 'লেনদেন আইডি' : 'Transaction ID',
      lang === 'bn' ? 'তারিখ' : 'Date',
      lang === 'bn' ? 'সরবরাহকারী কোড' : 'Supplier Code',
      lang === 'bn' ? 'সরবরাহকারী নাম' : 'Supplier Name',
      lang === 'bn' ? 'মোবাইল নম্বর' : 'Mobile Number',
      lang === 'bn' ? 'ঠিকানা' : 'Address',
      lang === 'bn' ? 'মোট ক্রয়' : 'Total Purchase',
      lang === 'bn' ? 'ক্যাশ পরিশোধিত' : 'Cash Paid',
      lang === 'bn' ? 'ব্যাংক পরিশোধিত' : 'Bank Paid',
      lang === 'bn' ? 'মোট পরিশোধ' : 'Total Paid',
      lang === 'bn' ? 'বর্তমান দেনা' : 'Current Payable',
      lang === 'bn' ? 'নোট (ঐচ্ছিক)' : 'Note (Optional)',
    ];
  const reportRows: ReportRow[] = reportPayments.map(tx => {
    const txParty = parties.find(p => p.id === tx.partyId);
    const snapshot = txParty ? partyBalanceSnapshot(isC ? cTx : vTx, txParty.id, tx.id, txParty.opening) : undefined;
    const stats = txParty ? bal(isC ? 'c' : 'v', txParty.id) : { total: 0, paid: 0, balance: 0 };
    const isCash = (tx.method ?? 'cash') === 'cash';
    return {
      label: tx.transactionNo ?? tx.ref ?? tx.id,
      right: m(tx.amount),
      cells: [
        tx.transactionNo ?? tx.ref ?? tx.id,
        fd(tx.date),
        txParty?.code ?? '',
        txParty?.name ?? '',
        txParty?.mobile ?? '',
        txParty?.address ?? '',
        m(stats.total),
        m(isCash ? tx.amount : 0),
        m(isCash ? 0 : tx.amount),
        m(tx.amount),
        m(snapshot?.currentDue ?? stats.balance),
        tx.note ?? '',
      ],
    };
  });
  const paymentReportDoc: ReportDoc = {
    language: lang,
    landscape: true,
    shop: business.name,
    title: lang === 'bn' ? (isC ? 'কালেকশন রিপোর্ট' : 'পেমেন্ট রিপোর্ট') : (isC ? 'Collection report' : 'Payment report'),
    period: reportFrom || reportTo ? `${reportFrom ? fd(reportFrom) : (lang === 'bn' ? 'শুরু থেকে' : 'Beginning')} – ${reportTo ? fd(reportTo) : (lang === 'bn' ? 'আজ পর্যন্ত' : 'Today')}` : (lang === 'bn' ? 'সব তারিখ' : 'All dates'),
    meta: [
      { label: lang === 'bn' ? (isC ? 'কাস্টমারের নাম' : 'সাপ্লায়ারের নাম') : (isC ? 'Customer name' : 'Supplier name'), value: reportPartyName || (lang === 'bn' ? 'সব' : 'All') },
      { label: lang === 'bn' ? (isC ? 'কাস্টমার কোড' : 'সাপ্লায়ার কোড') : (isC ? 'Customer code' : 'Supplier code'), value: reportPartyCode || (lang === 'bn' ? 'সব' : 'All') },
    ],
    sections: [{ title: lang === 'bn' ? (isC ? 'গ্রাহক আদায়' : 'সরবরাহকারী পরিশোধ') : (isC ? 'Customer collections' : 'Supplier payments'), columns: paymentColumns, rightAlignColumns: [6, 7, 8, 9, 10], rows: reportRows }],
    total: { label: lang === 'bn' ? 'মোট' : 'Total', value: m(reportPayments.reduce((sum, tx) => sum + tx.amount, 0)) },
    printedAt: printedAtStamp(lang),
    printLabel: lang === 'bn' ? 'প্রিন্ট / PDF সংরক্ষণ' : 'Print / Save PDF',
  };
  const exportPaymentReportPDF = () => {
    if (!printReport(paymentReportDoc)) Alert.alert(lang === 'bn' ? 'রিপোর্ট খোলা যায়নি' : 'Could not open report');
  };
  const exportPaymentReportExcel = () => {
    downloadReportXLSX(paymentReportDoc, `${isC ? 'collection' : 'payment'}_report_${today()}.xlsx`);
  };
  const collectionReceiptDoc = (receipt: CollectionReceiptData, draft = false): ReportDoc => {
    const bn = lang === 'bn';
    // "ক্যাশ পরিশোধ" / "ব্যাংক আদায়" etc., by account type rather than the account's own (often English) name.
    const methodLabel = (type: string | undefined, fallback: string) => {
      const method = type === 'cash' ? (bn ? 'ক্যাশ' : 'Cash') : type === 'bank' ? (bn ? 'ব্যাংক' : 'Bank') : '';
      if (!method) return fallback || (bn ? 'পরিমাণ' : 'Amount');
      return `${method} ${bn ? (isC ? 'আদায়' : 'পরিশোধ') : (isC ? 'received' : 'paid')}`;
    };
    const collected = receipt.payments.reduce((sum, payment) => sum + payment.amount, 0);
    const discount = receipt.discount ?? 0;
    const rows: ReportRow[] = receipt.payments.map(payment => ({
      label: bn ? (isC ? 'আদায়ের পরিমাণ' : 'পরিশোধের পরিমাণ') : (isC ? 'Collection amount' : 'Payment amount'),
      sub: [payment.paymentNo ? `${bn ? 'রসিদ নং' : 'Receipt no.'}: ${payment.paymentNo}` : '', payment.transactionNo ? `${bn ? 'লেনদেন আইডি' : 'Transaction ID'}: ${payment.transactionNo}` : '', payment.accountName].filter(Boolean).join(' · '),
      right: m(payment.amount),
    }));
    if (discount > 0) rows.push({ label: bn ? 'ডিসকাউন্ট' : 'Discount', sub: bn ? 'বাকি থেকে বাদ (টাকা লেনদেন নয়)' : 'Written off the balance (no money moved)', right: m(discount) });
    return {
      language: lang,
      shop: business.name,
      title: (bn ? (isC ? 'গ্রাহক আদায় রসিদ' : 'সরবরাহকারী পেমেন্ট রসিদ') : (isC ? 'Customer Collection Receipt' : 'Supplier Payment Receipt')) + (draft ? (bn ? ' (খসড়া)' : ' (Draft)') : ''),
      period: `${bn ? 'তারিখ' : 'Date'}: ${fd(receipt.date)}`,
      meta: [
        { label: bn ? (isC ? 'গ্রাহকের নাম' : 'সরবরাহকারীর নাম') : (isC ? 'Customer name' : 'Supplier name'), value: receipt.partyName },
        ...(receipt.partyCode ? [{ label: bn ? (isC ? 'গ্রাহক কোড' : 'সরবরাহকারী কোড') : (isC ? 'Customer code' : 'Supplier code'), value: receipt.partyCode }] : []),
        { label: bn ? 'আগের বাকি' : 'Previous due', value: m(receipt.previousDue) },
        ...receipt.payments.map(payment => ({ label: methodLabel(payment.accountType, payment.accountName), value: m(payment.amount) })),
        ...(discount > 0 ? [{ label: bn ? 'ডিসকাউন্ট' : 'Discount', value: m(discount) }] : []),
        { label: bn ? (isC ? 'বর্তমান বাকি' : 'বর্তমান পাওনা') : (isC ? 'Current due' : 'Current payable'), value: m(receipt.currentDue) },
      ],
      sections: [{ title: bn ? 'পেমেন্টের বিবরণ' : 'Payment details', rows }],
      total: { label: bn ? (isC ? 'মোট আদায়' : 'মোট পরিশোধ') : (isC ? 'Total collected' : 'Total paid'), value: m(collected) },
      note: [draft ? (bn ? 'এটি খসড়া প্রিভিউ — এখনো সংরক্ষণ করা হয়নি।' : 'Draft preview — not saved yet.') : '', receipt.note ? `${bn ? 'বিবরণ' : 'Description'}: ${receipt.note}` : ''].filter(Boolean).join(' ') || undefined,
      printedAt: printedAtStamp(lang),
      printLabel: bn ? 'রসিদ প্রিন্ট করুন' : 'Print receipt',
    };
  };
  const printPartyPaymentReceipt = (receipt: CollectionReceiptData) => {
    if (!printReport(collectionReceiptDoc(receipt))) showEntryError(lang, lang === 'bn' ? 'রসিদ প্রিন্ট করা যায়নি।' : 'Could not print receipt.');
  };
  const receiptForPayment = (payment: Tx): CollectionReceiptData | null => {
    const txParty = parties.find(p => p.id === payment.partyId);
    if (!txParty) return null;
    const snapshot = partyBalanceSnapshot(isC ? cTx : vTx, txParty.id, payment.id, txParty.opening);
    return { partyName: txParty.name, partyCode: txParty.code, date: payment.date, note: payment.note, previousDue: snapshot?.previousDue ?? 0, currentDue: snapshot?.currentDue ?? 0, payments: [{ paymentNo: payment.ref ?? '', transactionNo: payment.transactionNo, amount: payment.amount, accountName: payment.account ?? '', accountType: payment.method }] };
  };
  const matches = codeQuery.trim() ? parties.filter(p => {
    const q = codeQuery.trim().toLocaleLowerCase();
    return codeOf(p).toLocaleLowerCase().startsWith(q) || p.name.toLocaleLowerCase().startsWith(q);
  }).slice(0, 8) : [];
  const setParty = (p: Party) => {
    setPartyId(p.id); setCodeQuery(codeOf(p)); setMessage('');
    requestAnimationFrame(() => cashRef.current?.focus());
  };
  const selectByEnter = () => {
    const q = codeQuery.trim().toLocaleLowerCase();
    if (party && codeQuery === codeOf(party)) { cashRef.current?.focus(); return; }
    const exact = parties.find(p => codeOf(p).toLocaleLowerCase() === q || p.name.toLocaleLowerCase() === q);
    if (exact) { setParty(exact); return; }
    if (matches.length === 1) { setParty(matches[0]); return; }
    showEntryError(lang, lang === 'bn' ? 'কোড বা নাম থেকে একজনকে নির্বাচন করুন।' : 'Select one customer or supplier by code or name.');
  };
  useEffect(() => {
    if (!cashAccounts.some(a => a.id === cashAccountId)) setCashAccountId(cashAccounts[0]?.id ?? '');
    if (!bankAccounts.some(a => a.id === bankAccountId)) setBankAccountId(bankAccounts[0]?.id ?? '');
  }, [moneyAccounts]);
  // Live figures for the entry being typed: due before, money in, discount, due after.
  const entryCash = parseNum(cashAmount), entryBank = parseNum(bankAmount), entryDiscount = parseNum(discountAmount);
  // While editing, the saved entry is still in the balance: add it back so the figures show the due before this entry.
  const editingBack = editingEntry && party && editingEntry.partyId === party.id ? editingEntry.cash + editingEntry.bank + editingEntry.discount : 0;
  const entryPreviousDue = party ? Math.round((bal(kind, party.id).balance + editingBack) * 100) / 100 : 0;
  const entryCurrentDue = Math.round((entryPreviousDue - entryCash - entryBank - entryDiscount) * 100) / 100;
  const maxDiscount = Math.max(0, Math.round((entryPreviousDue - entryCash - entryBank) * 100) / 100);
  /** Same checks for Save and Preview; returns the cleaned entry or null after showing the error. */
  const validateEntry = () => {
    const cash = entryCash, bank = entryBank, discount = entryDiscount;
    if (!party) { showEntryError(lang, lang === 'bn' ? 'কাস্টমার বা সাপ্লায়ার নির্বাচন করুন।' : `Select a ${isC ? 'customer' : 'supplier'}.`); codeRef.current?.focus(); return null; }
    if (cash < 0 || bank < 0 || discount < 0) { showEntryError(lang, lang === 'bn' ? 'পরিমাণ ঋণাত্মক হতে পারে না।' : 'Amounts cannot be negative.'); return null; }
    if (editingEntry && entrySaleLinked(editingEntry)) {
      if (party.id !== editingEntry.partyId) { showEntryError(lang, lang === 'bn' ? `ইনভয়েসের টাকা অন্য ${isC ? 'কাস্টমারে' : 'সরবরাহকারীতে'} নেওয়া যাবে না।` : 'An invoice payment stays with its party.'); return null; }
      if (discount > 0) { showEntryError(lang, lang === 'bn' ? 'ইনভয়েসের টাকায় ডিসকাউন্ট দেওয়া যাবে না। ডিসকাউন্ট ইনভয়েসে দিন।' : 'Give the discount on the invoice, not on its payment.'); discountRef.current?.focus(); return null; }
      if (!(cash > 0 || bank > 0)) { showEntryError(lang, lang === 'bn' ? 'ক্যাশ বা ব্যাংকের পরিমাণ লিখুন। পুরোটা বাদ দিতে "এন্ট্রি মুছুন" ব্যবহার করুন।' : 'Enter a cash or bank amount. Use Delete entry to remove it.'); cashRef.current?.focus(); return null; }
    }
    if (!(cash > 0 || bank > 0 || discount > 0)) { showEntryError(lang, lang === 'bn' ? 'ক্যাশ, ব্যাংক বা ডিসকাউন্টের পরিমাণ লিখুন।' : 'Enter a cash, bank or discount amount.'); cashRef.current?.focus(); return null; }
    if (discount > maxDiscount + 0.001) {
      showEntryError(lang, lang === 'bn'
        ? `ডিসকাউন্ট সর্বোচ্চ ${m(maxDiscount)} হতে পারে (আদায়ের পর বাকি পরিমাণ)।`
        : `Discount can be at most ${m(maxDiscount)} (the balance left after this payment).`);
      discountRef.current?.focus(); return null;
    }
    if (cash > 0 && !cashAccountId) { showEntryError(lang, lang === 'bn' ? 'সক্রিয় ক্যাশ অ্যাকাউন্ট নেই। অ্যাকাউন্ট যোগ বা সক্রিয় করুন।' : 'No active cash account. Add or activate a cash account.'); return null; }
    if (bank > 0 && !bankAccountId) { showEntryError(lang, lang === 'bn' ? 'সক্রিয় ব্যাংক অ্যাকাউন্ট নেই। অ্যাকাউন্ট যোগ বা সক্রিয় করুন।' : 'No active bank account. Add or activate a bank account.'); return null; }
    const payments = [
      ...(cash > 0 ? [{ accountId: cashAccountId, amount: cash }] : []),
      ...(bank > 0 ? [{ accountId: bankAccountId, amount: bank }] : []),
    ];
    return { party, payments, discount };
  };
  const accountName = (id: string) => moneyAccounts.find(account => account.id === id)?.name ?? '';
  const accountType = (id: string) => moneyAccounts.find(account => account.id === id)?.type;
  const preview = () => {
    const entry = validateEntry();
    if (!entry) return;
    setDraftPreview(collectionReceiptDoc({
      partyName: entry.party.name,
      partyCode: entry.party.code,
      date,
      note: note.trim() || undefined,
      previousDue: entryPreviousDue,
      currentDue: entryCurrentDue,
      discount: entry.discount,
      payments: entry.payments.map(payment => ({ paymentNo: '', amount: payment.amount, accountName: accountName(payment.accountId), accountType: accountType(payment.accountId) })),
    }, true));
  };
  const submit = async (printReceipt = false) => {
    if (busy) return;
    const entry = validateEntry();
    if (!entry) return;
    const { party, payments, discount } = entry;
    setBusy(true); setMessage(''); setDraftPreview(null);
    try {
      const previousDue = entryPreviousDue;
      const body = { kind, partyId: party.id, payments, discount: discount > 0 ? discount : undefined, date, note: note.trim() || undefined };
      const result = editingEntry
        ? await api.updatePartyEntry({ ...body, ids: editingEntry.rows.map(x => x.id) }).then(async r => { try { await refresh(); } catch {} return r; })
        : await partyPaymentSplit(body);
      const wasEditing = !!editingEntry;
      setEditingEntry(null);
      const refs = [...result.payments.map(p => p.paymentNo), ...(result.discount ? [`${result.discount.paymentNo} (${lang === 'bn' ? 'ডিসকাউন্ট' : 'discount'})`] : [])].join(' / ');
      const savedDiscount = result.discount?.amount ?? 0;
      if (printReceipt) printPartyPaymentReceipt({
        partyName: party.name,
        partyCode: party.code,
        date,
        note: note.trim() || undefined,
        previousDue,
        currentDue: Math.round((previousDue - result.payments.reduce((sum, payment) => sum + payment.amount, 0) - savedDiscount) * 100) / 100,
        discount: savedDiscount,
        payments: result.payments.map(payment => ({
          paymentNo: payment.paymentNo,
          amount: payment.amount,
          accountName: accountName(payment.accountId),
          accountType: accountType(payment.accountId),
        })),
      });
      setCashAmount(''); setBankAmount(''); setDiscountAmount(''); setNote(''); setCodeQuery(''); setPartyId(undefined);
      setMessage(wasEditing
        ? (lang === 'bn' ? `এন্ট্রি আপডেট হয়েছে: ${refs}` : `Entry updated: ${refs}`)
        : (lang === 'bn' ? `সংরক্ষিত: ${refs} · পরের এন্ট্রির জন্য কোড লিখুন` : `Saved ${refs}. Enter the next code.`));
      requestAnimationFrame(() => codeRef.current?.focus());
    } catch (e) {
      const err = e as { code?: string; message?: string; remaining?: number };
      setMessage(err.code === 'PAYMENT_FUNDS'
        ? (lang === 'bn' ? 'নির্বাচিত অ্যাকাউন্টে পর্যাপ্ত ব্যালেন্স নেই।' : 'Insufficient balance in the selected account.')
        : err.code === 'SALE_PAYMENT_OVER'
        ? (lang === 'bn' ? `ইনভয়েসের মোট বাকির চেয়ে বেশি টাকা দেওয়া যাবে না (সর্বোচ্চ ${m(err.remaining ?? 0)})।` : `More than the invoice owes (at most ${m(err.remaining ?? 0)}).`)
        : err.code === 'DISCOUNT_EXCEEDS_DUE'
        ? (lang === 'bn' ? 'ডিসকাউন্ট বাকি পরিমাণের চেয়ে বেশি। পরিমাণ ঠিক করুন।' : 'Discount is more than the remaining balance. Please adjust it.')
        : (err.message || (lang === 'bn' ? 'পেমেন্ট সংরক্ষণ করা যায়নি।' : 'Could not save payment.')));
    } finally { setBusy(false); }
  };
  const accountPicker = (type: 'cash' | 'bank', accountId: string, onPick: (id: string) => void) => {
    const count = type === 'cash' ? cashAccounts.length : bankAccounts.length;
    return count > 1 ? <AccountPicker accountId={accountId} onPick={onPick} accountType={type} label={lang === 'bn' ? (type === 'cash' ? 'ক্যাশ অ্যাকাউন্ট' : 'ব্যাংক অ্যাকাউন্ট') : `${type === 'cash' ? 'Cash' : 'Bank'} account`} required /> : null;
  };
  const fieldStyle = { borderWidth: 1, borderColor: color.line, borderRadius: 12, minHeight: 48, paddingHorizontal: 12, backgroundColor: '#FFFFFF', color: color.text, fontSize: 17 } as const;
  return <Screen>
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 10, marginBottom: 10 }}>
      <TouchableOpacity
        accessibilityRole="button"
        accessibilityLabel={lang === 'bn' ? 'হিসাবে ফিরে যান' : 'Back to Accounts'}
        onPress={done}
        style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 44, paddingHorizontal: 14, borderRadius: 10, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#CBD5E1' }}
      >
        <AppIcon name={icons.back} size={18} iconColor="#1D4ED8" />
        <Text style={{ color: '#1D4ED8', fontSize: 15, fontWeight: '700' }}>{lang === 'bn' ? 'হিসাবে ফিরুন' : 'Back to Accounts'}</Text>
      </TouchableOpacity>
      <Btn kind="ghost" icon={icons.report} label={lang === 'bn' ? 'রিপোর্ট ফিল্টার' : 'Report filters'} onPress={() => setReportFilterOpen(true)} />
    </View>
    <Modal visible={reportFilterOpen} transparent animationType="fade" onRequestClose={() => setReportFilterOpen(false)}>
      <View style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.48)', justifyContent: 'center', padding: 16 }}>
        <View style={{ width: '100%', maxWidth: 560, alignSelf: 'center', maxHeight: '90%', backgroundColor: '#FFFFFF', borderRadius: 18, padding: 18 }}>
          <ScrollView keyboardShouldPersistTaps="handled">
            <SectionHead icon={isC ? icons.collect : icons.pay}>{lang === 'bn' ? (isC ? 'কালেকশন রিপোর্ট ফিল্টার' : 'পেমেন্ট রিপোর্ট ফিল্টার') : (isC ? 'Collection report filters' : 'Payment report filters')}</SectionHead>
            <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
              <View style={{ flex: 1, minWidth: 190 }}><DateField label={lang === 'bn' ? 'শুরুর তারিখ' : 'From date'} value={reportFrom} onChange={setReportFrom} clearable /></View>
              <View style={{ flex: 1, minWidth: 190 }}><DateField label={lang === 'bn' ? 'শেষ তারিখ' : 'To date'} value={reportTo} onChange={setReportTo} clearable minDate={reportFrom || undefined} /></View>
            </View>
            <View style={{ marginTop: 12 }}>
              <Muted>{lang === 'bn' ? (isC ? 'কাস্টমারের নাম' : 'সাপ্লায়ারের নাম') : (isC ? 'Customer name' : 'Supplier name')}</Muted>
              <TextInput value={reportPartyName} onChangeText={setReportPartyName} placeholder={lang === 'bn' ? 'নাম দিয়ে ফিল্টার করুন' : 'Filter by name'} style={fieldStyle} />
            </View>
            <View style={{ marginTop: 10 }}>
              <Muted>{lang === 'bn' ? (isC ? 'কাস্টমার কোড' : 'সাপ্লায়ার কোড') : (isC ? 'Customer code' : 'Supplier code')}</Muted>
              <TextInput value={reportPartyCode} onChangeText={setReportPartyCode} placeholder={lang === 'bn' ? 'কোড দিয়ে ফিল্টার করুন' : 'Filter by code'} style={fieldStyle} />
            </View>
            <Muted>{lang === 'bn' ? `${reportPayments.length}টি লেনদেন মিলে গেছে` : `${reportPayments.length} matching transactions`}</Muted>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 14 }}>
              <View style={{ flex: 1 }}><Btn kind="ghost" icon={icons.print} label={lang === 'bn' ? 'PDF ডাউনলোড' : 'Download PDF'} onPress={() => { setReportFilterOpen(false); exportPaymentReportPDF(); }} /></View>
              <View style={{ flex: 1 }}><Btn kind="ghost" icon={icons.excel} label={lang === 'bn' ? 'এক্সেল ডাউনলোড (.xlsx)' : 'Download Excel (.xlsx)'} onPress={() => { setReportFilterOpen(false); exportPaymentReportExcel(); }} /></View>
            </View>
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
              <View style={{ flex: 1 }}><Btn kind="ghost" label={lang === 'bn' ? 'ফিল্টার মুছুন' : 'Clear filters'} onPress={() => { setReportFrom(''); setReportTo(''); setReportPartyName(''); setReportPartyCode(''); }} /></View>
              <View style={{ flex: 1 }}><Btn label={lang === 'bn' ? 'বন্ধ করুন' : 'Close'} onPress={() => setReportFilterOpen(false)} /></View>
            </View>
          </ScrollView>
        </View>
      </View>
    </Modal>
    <MoneyBalanceCard balances={moneyBalances.filter(b => b.method === 'cash' || b.method === 'bank')} />
    <Card>
      <SectionHead icon={isC ? icons.collect : icons.pay}>{t(isC ? 'receivePayment' : 'payPayment')}</SectionHead>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 10 }}>
        <View style={{ flex: 1 }}>{!dateLocked ? <DateField label={t('date')} value={date} onChange={setDate} allowPast required /> : <><RequiredLabel text={t('date')} required /><Text style={{ minHeight: 48, paddingTop: 12, color: color.text, fontSize: 16 }}>{fd(date)}</Text></>}</View>
        <TouchableOpacity onPress={() => { if (dateLocked && (party || codeQuery || cashAmount || bankAmount || discountAmount || note)) { setMessage(lang === 'bn' ? 'চলমান এন্ট্রি বাতিল করে তারিখ আনলক করুন।' : 'Clear the current entry before unlocking the date.'); return; } setDateLocked(v => !v); setMessage(''); if (!dateLocked) requestAnimationFrame(() => codeRef.current?.focus()); }} accessibilityRole="button" style={{ marginTop: 18, minHeight: 44, paddingHorizontal: 14, borderRadius: 10, justifyContent: 'center', backgroundColor: dateLocked ? '#DCFCE7' : '#EFF6FF', borderWidth: 1, borderColor: dateLocked ? '#86EFAC' : '#BFDBFE' }}>
          <Text style={{ color: dateLocked ? '#166534' : '#1D4ED8', fontWeight: '800' }}>{dateLocked ? (lang === 'bn' ? 'তারিখ লকড · আনলক' : 'Date locked · Unlock') : (lang === 'bn' ? 'তারিখ লক করুন' : 'Lock date')}</Text>
        </TouchableOpacity>
      </View>
      <View style={{ marginTop: 8 }}>
        <RequiredLabel text={lang === 'bn' ? (isC ? 'কাস্টমার কোড / নাম' : 'সাপ্লায়ার কোড / নাম') : `${isC ? 'Customer' : 'Supplier'} code / name`} required />
        <TextInput ref={codeRef} value={codeQuery} onChangeText={v => { setCodeQuery(v); setPartyId(undefined); setMessage(''); }} onSubmitEditing={selectByEnter} returnKeyType="next" editable={!busy} placeholder={lang === 'bn' ? 'কোড লিখে Enter চাপুন' : 'Enter code, then press Enter'} style={fieldStyle} />
        {party ? <Text style={{ color: '#166534', fontWeight: '700', marginTop: 6 }}>{party.name}{party.code ? ` · ${codeOf(party)}` : ''}</Text> : null}
        {!party && matches.length > 0 ? <View style={{ marginTop: 4, borderWidth: 1, borderColor: color.line, borderRadius: 10, overflow: 'hidden' }}>{matches.map(p => <TouchableOpacity key={p.id} onPress={() => setParty(p)} style={{ minHeight: 46, paddingHorizontal: 12, justifyContent: 'center', borderBottomWidth: 1, borderBottomColor: color.line, backgroundColor: '#FFFFFF' }}><Text style={{ color: color.text, fontWeight: '700' }}>{codeOf(p) ? `${codeOf(p)} · ` : ''}{p.name}</Text></TouchableOpacity>)}</View> : null}
      </View>
      {party ? <View style={{ backgroundColor: '#F8FAFC', borderRadius: 12, padding: 12, marginTop: 10 }}><Text style={{ color: color.muted }}>{isC ? t('currentDue') : t('currentPayable')}</Text><Text style={{ color: bal(kind, party.id).balance < 0 ? '#047857' : color.red, fontSize: 20, fontWeight: '800' }}>{m(Math.abs(bal(kind, party.id).balance))}</Text></View> : null}
      <View style={{ marginTop: 12 }}>
        <RequiredLabel text={lang === 'bn' ? 'ক্যাশ বা ব্যাংকের পরিমাণ' : 'Cash or bank amount'} required />
        <Muted>{lang === 'bn' ? 'ক্যাশের পরিমাণ' : 'Cash amount'}</Muted>
        <TextInput ref={cashRef} value={cashAmount} onChangeText={setCashAmount} keyboardType="decimal-pad" returnKeyType="next" onSubmitEditing={() => bankRef.current?.focus()} editable={!!party && !busy} placeholder="0" style={fieldStyle} />
        {accountPicker('cash', cashAccountId, setCashAccountId)}
        <View style={{ height: 10 }} />
        <Muted>{lang === 'bn' ? 'ব্যাংকের পরিমাণ' : 'Bank amount'}</Muted>
        <TextInput ref={bankRef} value={bankAmount} onChangeText={setBankAmount} keyboardType="decimal-pad" returnKeyType="next" onSubmitEditing={() => discountRef.current?.focus()} editable={!!party && !busy} placeholder="0" style={fieldStyle} />
        {accountPicker('bank', bankAccountId, setBankAccountId)}
        <View style={{ height: 10 }} />
        <Muted>{lang === 'bn' ? (isC ? 'ডিসকাউন্ট (ঐচ্ছিক)' : 'প্রাপ্ত ডিসকাউন্ট (ঐচ্ছিক)') : (isC ? 'Discount (optional)' : 'Discount received (optional)')}</Muted>
        <TextInput ref={discountRef} value={discountAmount} onChangeText={setDiscountAmount} keyboardType="decimal-pad" returnKeyType="next" onSubmitEditing={() => noteRef.current?.focus()} editable={!!party && !busy} placeholder="0" style={[fieldStyle, entryDiscount > maxDiscount + 0.001 ? { borderColor: color.red } : null]} />
        <Text style={{ color: entryDiscount > maxDiscount + 0.001 ? color.red : color.muted, fontSize: 12, marginTop: 4 }}>
          {lang === 'bn'
            ? `${isC ? 'গ্রাহকের' : 'সরবরাহকারীর'} বাকি থেকে কমবে, ক্যাশ/ব্যাংকে টাকা যোগ বা বিয়োগ হবে না।${party ? ` সর্বোচ্চ ${m(maxDiscount)}` : ''}`
            : `Reduces the ${isC ? 'customer' : 'supplier'} balance; no cash or bank money moves.${party ? ` Max ${m(maxDiscount)}` : ''}`}
        </Text>
        {party && (entryCash > 0 || entryBank > 0 || entryDiscount > 0) ? (
          <View style={{ marginTop: 10, padding: 12, borderRadius: 12, backgroundColor: '#F8FAFC', borderWidth: 1, borderColor: color.line, gap: 4 }}>
            {[
              [isC ? t('currentDue') : t('currentPayable'), m(entryPreviousDue), color.text],
              ...(entryCash + entryBank > 0 ? [[lang === 'bn' ? (isC ? '(−) আদায়' : '(−) পরিশোধ') : (isC ? '(−) Collected' : '(−) Paid'), m(entryCash + entryBank), '#047857']] : []),
              ...(entryDiscount > 0 ? [[lang === 'bn' ? '(−) ডিসকাউন্ট' : '(−) Discount', m(entryDiscount), '#7C3AED']] : []),
            ].map(([label, value, tint]) => <View key={label} style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10 }}><Text style={{ color: color.muted, fontSize: 13 }}>{label}</Text><Text style={{ color: tint, fontSize: 13, fontWeight: '700' }}>{value}</Text></View>)}
            <View style={{ flexDirection: 'row', justifyContent: 'space-between', gap: 10, borderTopWidth: 1, borderTopColor: color.line, paddingTop: 6, marginTop: 2 }}>
              <Text style={{ color: color.text, fontSize: 14, fontWeight: '800' }}>{lang === 'bn' ? (isC ? 'নতুন বাকি' : 'নতুন পাওনা') : (isC ? 'New due' : 'New payable')}</Text>
              <Text style={{ color: entryCurrentDue > 0 ? color.red : '#047857', fontSize: 15, fontWeight: '900' }}>{m(entryCurrentDue)}</Text>
            </View>
          </View>
        ) : null}
        <View style={{ height: 10 }} />
        <Muted>{t('note')}</Muted>
        <TextInput ref={noteRef} value={note} onChangeText={setNote} returnKeyType="done" onSubmitEditing={() => { void submit(false); }} editable={!!party && !busy} placeholder={lang === 'bn' ? 'ঐচ্ছিক বিবরণ' : 'Optional note'} style={fieldStyle} />
      </View>
      {message ? <Text accessibilityRole="alert" style={{ color: message.startsWith('Saved') || message.startsWith('সংরক্ষিত') ? '#15803D' : color.red, marginTop: 10 }}>{message}</Text> : null}
      {editingEntry ? <View style={{ marginTop: 14, padding: 12, borderRadius: 10, backgroundColor: '#FFFBEB', borderWidth: 1, borderColor: '#FCD34D' }}>
        <Text style={{ color: '#92400E', fontWeight: '800' }}>{lang === 'bn' ? `এডিট করছেন: ${editingEntry.rows.map(x => x.transactionNo || x.ref).filter(Boolean).join(', ')}` : `Editing: ${editingEntry.rows.map(x => x.transactionNo || x.ref).filter(Boolean).join(', ')}`}</Text>
        <Text style={{ color: '#92400E', fontSize: 12, marginTop: 2 }}>{lang === 'bn' ? 'সংরক্ষণ চাপলে আগের এন্ট্রির জায়গায় এটি বসবে।' : 'Record replaces the saved entry.'}</Text>
      </View> : null}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginTop: 14 }}>
        <View style={{ flexGrow: 1, flexBasis: 140 }}><Btn kind="ghost" label={editingEntry ? (lang === 'bn' ? 'এডিট বাতিল' : 'Cancel edit') : t('cancel')} onPress={editingEntry ? cancelEdit : done} /></View>
        <View style={{ flexGrow: 1, flexBasis: 140 }}><Btn kind="ghost" icon={icons.report} label={lang === 'bn' ? 'প্রিভিউ' : 'Preview'} onPress={preview} /></View>
        <View style={{ flexGrow: 1, flexBasis: 140 }}><Btn icon={isC ? icons.collect : icons.pay} label={busy ? t('wait') : lang === 'bn' ? 'সংরক্ষণ' : 'Record'} onPress={() => { void submit(false); }} /></View>
        <View style={{ flexGrow: 1.25, flexBasis: 170 }}><Btn icon={icons.print} label={busy ? t('wait') : lang === 'bn' ? 'সংরক্ষণ ও প্রিন্ট' : 'Record & Print'} onPress={() => { void submit(true); }} /></View>
      </View>
    </Card>
    <Card>
      <SectionHead icon={isC ? icons.collect : icons.pay}>{lang === 'bn' ? (isC ? 'সাম্প্রতিক কালেকশন' : 'সাম্প্রতিক পেমেন্ট') : (isC ? 'Recent collections' : 'Recent payments')}</SectionHead>
      <Muted>{lang === 'bn' ? `${collectionEntries.length}টি ফিল্টার মিলে গেছে` : `${collectionEntries.length} matching entries`}</Muted>
      {collectionEntries.length ? <ScrollView horizontal showsHorizontalScrollIndicator style={{ width: '100%' }} contentContainerStyle={{ minWidth: isMobile ? 1270 : '100%' }}>
        <View style={{ width: isMobile ? 1270 : '100%', minWidth: 1270, alignSelf: 'center' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', minHeight: 42, paddingHorizontal: 10, backgroundColor: '#F1F5F9', borderRadius: 8, marginTop: 10 }}>
            <Text style={{ width: 105, color: '#475569', fontSize: 12, fontWeight: '800' }}>{lang === 'bn' ? 'তারিখ' : 'Date'}</Text>
            <Text style={{ width: 155, color: '#475569', fontSize: 12, fontWeight: '800' }}>{lang === 'bn' ? 'লেনদেন আইডি' : 'Transaction ID'}</Text>
            <Text style={{ width: 120, color: '#475569', fontSize: 12, fontWeight: '800' }}>{lang === 'bn' ? (isC ? 'কাস্টমার কোড' : 'সরবরাহকারী কোড') : (isC ? 'Customer code' : 'Supplier code')}</Text>
            <Text style={{ flex: 1, color: '#475569', fontSize: 12, fontWeight: '800' }}>{lang === 'bn' ? (isC ? 'কাস্টমার নাম' : 'সরবরাহকারীর নাম') : (isC ? 'Customer name' : 'Supplier name')}</Text>
            <Text style={{ width: 125, color: '#475569', fontSize: 12, fontWeight: '800', textAlign: 'right' }}>{lang === 'bn' ? 'ক্যাশের পরিমাণ' : 'Cash amount'}</Text>
            <Text style={{ width: 125, color: '#475569', fontSize: 12, fontWeight: '800', textAlign: 'right' }}>{lang === 'bn' ? 'ব্যাংকের পরিমাণ' : 'Bank amount'}</Text>
            <Text style={{ width: 125, color: '#475569', fontSize: 12, fontWeight: '800', textAlign: 'right' }}>{lang === 'bn' ? 'মোট পরিমাণ' : 'Total amount'}</Text>
            <Text style={{ width: 130, color: '#475569', fontSize: 12, fontWeight: '800', textAlign: 'right' }}>{lang === 'bn' ? 'ডিসকাউন্ট (ঐচ্ছিক)' : 'Discount (optional)'}</Text>
            <Text style={{ width: 140, color: '#475569', fontSize: 12, fontWeight: '800', textAlign: 'right' }}>{lang === 'bn' ? 'বর্তমান ব্যালেন্স' : 'Current balance'}</Text>
            <Text style={{ width: 100, color: '#475569', fontSize: 12, fontWeight: '800', textAlign: 'center' }}>{lang === 'bn' ? 'অ্যাকশন' : 'Action'}</Text>
          </View>
          {collectionEntries.map(entry => {
            const txParty = parties.find(p => p.id === entry.partyId);
            const currentBalance = txParty ? bal(kind, txParty.id).balance : 0;
            const total = entry.cash + entry.bank;
            const open = () => { setEntryError(''); setConfirmEntryDelete(false); setOpenEntry(entry); };
            const amount = (v: number, tone: string) => <Text style={{ width: 125, color: v ? tone : color.muted, fontSize: 13, fontWeight: v ? '800' : '600', textAlign: 'right' }}>{v ? m(v) : '—'}</Text>;
            return <Pressable key={entry.key} onPress={open} accessibilityRole="button" testID={`collection-row-${entry.key}`} style={({ hovered }: any) => ({ flexDirection: 'row', alignItems: 'center', minHeight: 58, paddingHorizontal: 10, borderBottomWidth: 1, borderBottomColor: color.line, backgroundColor: hovered ? '#F8FAFC' : '#FFFFFF', cursor: 'pointer' } as any)}>
              <Text style={{ width: 105, color: color.muted, fontSize: 12 }}>{fd(entry.date)}</Text>
              <TouchableOpacity onPress={open} accessibilityRole="button" style={{ width: 155, paddingRight: 8 }}>{entry.rows.map(x => <Text key={x.id} numberOfLines={1} style={{ color: color.primaryDark, fontSize: 12, fontWeight: '800' }}>{x.transactionNo || x.ref || x.id}</Text>)}</TouchableOpacity>
              <TouchableOpacity onPress={open} accessibilityRole="button" style={{ width: 120, paddingRight: 8 }}><Text numberOfLines={1} style={{ color: color.primaryDark, fontSize: 12, fontWeight: '800' }}>{txParty?.code?.trim() || '—'}</Text></TouchableOpacity>
              <TouchableOpacity onPress={open} accessibilityRole="button" style={{ flex: 1, minWidth: 0, paddingRight: 8 }}>
                <Text numberOfLines={1} style={{ color: color.text, fontSize: 13, fontWeight: '700' }}>{txParty?.name ?? '—'}</Text>
              </TouchableOpacity>
              {amount(entry.cash, isC ? '#047857' : '#B45309')}
              {amount(entry.bank, isC ? '#047857' : '#B45309')}
              <Text style={{ width: 125, color: color.text, fontSize: 13, fontWeight: '900', textAlign: 'right' }}>{m(total)}</Text>
              <Text style={{ width: 130, color: entry.discount ? '#7C3AED' : color.muted, fontSize: 13, fontWeight: entry.discount ? '800' : '600', textAlign: 'right' }}>{entry.discount ? m(entry.discount) : '—'}</Text>
              <Text style={{ width: 140, color: currentBalance > 0 ? color.red : '#047857', fontSize: 13, fontWeight: '700', textAlign: 'right' }}>{m(currentBalance)}</Text>
              <View style={{ width: 100, alignItems: 'center' }}><TouchableOpacity onPress={() => { const receipt = entryReceipt(entry); if (receipt) setReceiptPreviewDoc(collectionReceiptDoc(receipt)); }} accessibilityRole="button" accessibilityLabel="Receipt" style={{ minHeight: 34, paddingHorizontal: 12, borderRadius: 8, backgroundColor: '#EFF6FF', borderWidth: 1, borderColor: '#BFDBFE', justifyContent: 'center', alignItems: 'center' }}><Text style={{ color: '#1D4ED8', fontSize: 12, fontWeight: '800' }}>{lang === 'bn' ? 'রসিদ' : 'Receipt'}</Text></TouchableOpacity></View>
            </Pressable>;
          })}
        </View>
      </ScrollView> : <Empty />}
    </Card>
    {receiptPreviewDoc ? <PartyPaymentReceiptPreview doc={receiptPreviewDoc} onClose={() => setReceiptPreviewDoc(null)} /> : null}
    {openEntry ? (() => {
      const doc = entryDoc(openEntry);
      if (!doc) return null;
      const editable = entryEditable(openEntry);
      const bn = lang === 'bn';
      const cell = { flexGrow: 1, flexBasis: 150 } as const;
      return <PartyPaymentReceiptPreview doc={doc} onClose={closeEntry} heading={bn ? (isC ? 'কালেকশনের রসিদ' : 'পেমেন্টের রসিদ') : (isC ? 'Collection receipt' : 'Payment receipt')} footer={
        <View style={{ padding: 14, borderTopWidth: 1, borderTopColor: color.line, gap: 10 }}>
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10 }}>
            <View style={cell}><Btn icon={icons.print} testID="entry-print" label={bn ? 'রসিদ প্রিন্ট করুন' : 'Print receipt'} onPress={() => { if (!printReport(doc)) setEntryError(bn ? 'প্রিন্ট খোলা যায়নি।' : 'Could not open print dialog.'); }} /></View>
            <View style={cell}><Btn kind="ghost" icon={icons.print} testID="entry-preview" label={bn ? 'প্রিভিউ' : 'Preview'} onPress={() => previewEntry(openEntry)} /></View>
            <View style={cell}><Btn kind="ghost" icon={icons.share} testID="entry-share" label={bn ? 'শেয়ার করুন' : 'Share'} onPress={() => shareEntry(openEntry)} /></View>
            {editable ? <View style={cell}><Btn kind="ghost" icon={icons.edit} testID="entry-edit" label={bn ? 'এডিট' : 'Edit'} onPress={() => startEditEntry(openEntry)} /></View> : null}
            {editable ? <View style={cell}><Btn kind="danger" icon={icons.del} testID="entry-delete" label={bn ? 'এন্ট্রি মুছুন' : 'Delete entry'} onPress={() => { setEntryError(''); setConfirmEntryDelete(true); }} /></View> : null}
            <View style={cell}><Btn kind="ghost" label={bn ? 'বন্ধ করুন' : 'Close'} onPress={closeEntry} /></View>
          </View>
          {editable && entrySaleLinked(openEntry) ? <Text style={{ color: '#92400E', fontSize: 12 }}>{bn ? `এই টাকা ${isC ? 'বিক্রয়' : 'ক্রয়'} ইনভয়েসের সাথে ${isC ? 'নেওয়া' : 'দেওয়া'} হয়েছে। এডিট করলে ইনভয়েসের পরিশোধ ও বাকিও সেই অনুযায়ী বদলাবে।` : 'This payment was made with an invoice. Editing it also updates that invoice\'s paid and due.'}</Text> : null}
          {!editable ? <Text style={{ color: color.muted, fontSize: 12 }}>{bn ? 'এই টাকা ফেরত বা পরিবহন খরচের সাথে সংরক্ষিত, তাই সেখান থেকে বদলাতে হবে।' : 'This payment belongs to a return or transport entry; change it there.'}</Text> : null}
          {confirmEntryDelete ? <View style={{ gap: 8, padding: 12, borderRadius: 10, backgroundColor: '#FEF2F2', borderWidth: 1, borderColor: '#FECACA' }}>
            <Text style={{ color: '#991B1B', fontWeight: '700' }}>{bn ? 'এন্ট্রিটি মুছে ফেলবেন? ক্যাশ/ব্যাংকের টাকা আর পার্টির বাকি আগের অবস্থায় ফিরে যাবে।' : 'Delete this entry? The cash/bank money and the party balance go back to how they were.'}</Text>
            <View style={{ flexDirection: 'row', gap: 10 }}>
              <View style={{ flex: 1 }}><Btn kind="danger" testID="confirm-entry-delete" label={entryBusy ? (bn ? 'মুছছে…' : 'Deleting…') : (bn ? 'হ্যাঁ, মুছে ফেলুন' : 'Yes, delete')} onPress={() => { void deleteEntry(openEntry); }} /></View>
              <View style={{ flex: 1 }}><Btn kind="ghost" label={bn ? 'বাতিল' : 'Cancel'} onPress={() => setConfirmEntryDelete(false)} /></View>
            </View>
          </View> : null}
          {entryError ? <Text style={{ color: color.red, fontWeight: '700' }}>{entryError}</Text> : null}
        </View>
      } />;
    })() : null}
    {draftPreview ? <PartyPaymentReceiptPreview doc={draftPreview} onClose={() => setDraftPreview(null)} footer={
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, padding: 14, borderTopWidth: 1, borderTopColor: color.line }}>
        <View style={{ flexGrow: 1, flexBasis: 120 }}><Btn kind="ghost" label={lang === 'bn' ? 'এডিট করুন' : 'Edit'} onPress={() => setDraftPreview(null)} /></View>
        <View style={{ flexGrow: 1, flexBasis: 120 }}><Btn icon={isC ? icons.collect : icons.pay} label={busy ? t('wait') : lang === 'bn' ? 'সংরক্ষণ' : 'Record'} onPress={() => { void submit(false); }} /></View>
        <View style={{ flexGrow: 1, flexBasis: 150 }}><Btn icon={icons.print} label={busy ? t('wait') : lang === 'bn' ? 'সংরক্ষণ ও প্রিন্ট' : 'Record & Print'} onPress={() => { void submit(true); }} /></View>
      </View>
    } /> : null}
  </Screen>;
}

/**
 * Quick Receive Payment (customer) / Pay Payment (vendor) launched from the
 * party detail card. It is the same canonical money entry as Accounts →
 * Receive Money / Pay Money: the store `money()` action hits the identical
 * /customer-payments and /vendor-payments endpoints, which create ONE payment
 * row + ONE MoneyMovement (IN/OUT) atomically. No second payment system.
 */
function QuickPaymentModal({ kind, partyId, partyName, onClose }: { kind: 'c' | 'v'; partyId: string; partyName: string; onClose: () => void }) {
  const { t, lang, money, bal, moneyAccounts } = useApp(); const m = useMoney();
  const isC = kind === 'c';
  const balance = Math.round(bal(kind, partyId).balance * 100) / 100;
  const due = Math.max(0, balance);
  const advance = Math.max(0, -balance);
  const [amt, setAmt] = useState('');
  const [date, setDate] = useState(dhakaToday());
  const [note, setNote] = useState('');
  const [accountId, setAccountId] = useState<string>();
  const [busy, setBusy] = useState(false);
  const submit = async () => {
    if (busy) return;
    const a = num(amt);
    if (!(a > 0)) return showEntryError(lang, t('invalidAmount'));
    if (!accountId) return showEntryError(lang, t('needAccount'));
    if (!isC) {
      const acc = moneyAccounts.find(x => x.id === accountId);
      if (acc && acc.balance < a) return showEntryError(lang, tp(lang, 'notEnoughInAcc', { account: acc.name }));
    }
    setBusy(true);
    try {
      await money(kind, { partyId, amount: a, accountId, date, note: note.trim() || undefined });
      Alert.alert(t('done'));
      onClose();
    } catch (e) {
      showEntryError(lang, e instanceof Error ? e.message : t('invalid'));
      setBusy(false);
    }
  };
  return (
    <DetailShell title={t(isC ? 'receivePayment' : 'payPayment')} onClose={onClose}
      footer={<View style={{ flexDirection: 'row', gap: 10 }}>
        <View style={{ flex: 1 }}><Btn kind="ghost" label={t('cancel')} onPress={onClose} /></View>
        <View style={{ flex: 1 }}><Btn icon={isC ? icons.collect : icons.pay} label={t(isC ? 'receivePayment' : 'payPayment')} onPress={submit} /></View>
      </View>}>
      <Card>
        <Muted>{isC ? t('customer') : t('vendor')}</Muted>
        <Title>{partyName}</Title>
        <Text style={{ fontSize: 26, fontWeight: '700', color: due > 0 ? '#C62828' : '#1B7F4B' }}>{m(due > 0 ? due : advance)}</Text>
        <Muted>{balance < 0 ? (lang === 'bn' ? 'অগ্রিম জমা' : 'Advance balance') : (isC ? t('currentDue') : t('currentPayable'))}</Muted>
      </Card>
      <Card>
        <FormGrid>
          <Field label={t(isC ? 'receiveAmount' : 'payAmount')} value={amt} onChange={setAmt} num required />
          <DateField label={t('date')} value={date} onChange={setDate} allowPast={false} required />
          <Field label={t('note')} value={note} onChange={setNote} />
        </FormGrid>
      </Card>
      <Card>
        <AccountPicker accountId={accountId} onPick={setAccountId} label={t(isC ? 'moneyInAcc' : 'moneyFromAcc')} required />
      </Card>
    </DetailShell>
  );
}

/** Current money per method. Always "right now", never filtered by a period. */
export function MoneyBalanceCard({ balances, onPress }: { balances: MoneyBalance[]; onPress?: () => void }) {
  const { t } = useApp(); const m = useMoney();
  const sum = balances.reduce((a, b) => a + b.balance, 0);
  const body = (
    <Card>
      <SectionHead icon={icons.accounts}>{t('currentMoney')}</SectionHead>
      <RGrid mobile={2} tablet={4} desktop={4}>
        {balances.map(b => (
          <View key={b.method}>
            <Muted>{methodName(b.method, t)}</Muted>
            <Text style={{ fontSize: 20, fontWeight: '700', color: b.balance < 0 ? color.red : color.primary }}>{m(b.balance)}</Text>
            {b.todayIn > 0 || b.todayOut > 0 ? (
              <Muted>{`${t('moneyToday')}: ${b.todayIn > 0 ? `+${m(b.todayIn)}` : ''}${b.todayIn > 0 && b.todayOut > 0 ? ' / ' : ''}${b.todayOut > 0 ? `-${m(b.todayOut)}` : ''}`}</Muted>
            ) : null}
          </View>
        ))}
      </RGrid>
      <View style={{ height: 8 }} />
      <Row icon={icons.accounts} left={t('totalMoney')} right={m(sum)} neg={sum < 0} />
      {onPress ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, paddingTop: 10 }}>
          <AppIcon name={icons.opening} size={20} iconColor={color.primary} />
          <Text style={{ flex: 1, fontSize: 15, fontWeight: '600', color: color.primary }}>{t('openingMoney')}</Text>
          <AppIcon name={icons.chevR} size={22} iconColor={color.muted} />
        </View>
      ) : null}
    </Card>
  );
  return onPress ? <TouchableOpacity onPress={onPress} activeOpacity={0.8}>{body}</TouchableOpacity> : body;
}

// Searchable customer/vendor autocomplete: opens the full list on focus,
// filters while typing, tap a row to select. One component for both kinds.
function PartyPicker({ kind, value, onPick }: { kind: 'c' | 'v'; value?: string; onPick: (id: string | undefined) => void }) {
  const { t, lang, customers, vendors, bal } = useApp(); const m = useMoney(); const isC = kind === 'c';
  const list = isC ? customers : vendors;
  const [q, setQ] = useState('');
  const [open, setOpen] = useState(false);
  const [focused, setFocused] = useState(false);
  const sel = list.find(p => p.id === value);
  const dueLabel = isC ? t('receivable') : t('payable');
  if (sel) {
    const b = bal(kind, sel.id).balance;
    return (
      <View>
        <Muted>{isC ? t('customer') : t('vendor')}</Muted>
        <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1.5, borderColor: color.line, borderRadius: 12, backgroundColor: '#fff', paddingHorizontal: 12, minHeight: 52, marginBottom: 8 }}>
          <Text numberOfLines={1} style={{ flex: 1, fontSize: 17, fontWeight: '600', color: color.text }}>{sel.name}</Text>
          <TouchableOpacity onPress={() => { onPick(undefined); setQ(''); setOpen(true); }} style={{ minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' }}>
            <AppIcon name={icons.cancel} size={20} iconColor={color.muted} />
          </TouchableOpacity>
        </View>
        <Text style={{ fontSize: 24, fontWeight: '700', color: b > 0 ? '#C62828' : '#1B7F4B' }}>{m(b)}</Text>
        <Muted>{isC ? t('currentDue') : t('currentPayable')}</Muted>
      </View>
    );
  }
  const vis = q.trim() ? list.filter(p => matchParty(p, q)) : list;
  return (
    <View style={{ zIndex: 10 }}>
      <Muted>{isC ? t('customer') : t('vendor')}</Muted>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 4, borderWidth: 1.5, borderColor: focused || open ? color.primary : color.line, borderRadius: 12, backgroundColor: '#fff', paddingHorizontal: 12, minHeight: 52, marginBottom: 0 }}>
        <AppIcon name={icons.search} size={20} iconColor={focused || open ? color.primary : color.muted} />
        <TextInput
          value={q}
          onChangeText={v => { setQ(v); setOpen(true); }}
          placeholder={isC ? t('searchCustomers') : t('searchVendors')}
          placeholderTextColor={color.muted}
          onFocus={() => { setFocused(true); setOpen(true); }}
          onBlur={() => { setFocused(false); setTimeout(() => setOpen(false), 200); }}
          onKeyPress={(e: any) => { if (e?.nativeEvent?.key === 'Escape') setOpen(false); }}
          selectionColor={color.primary}
          style={{ flex: 1, fontSize: 17, color: color.text, minHeight: 50, outlineStyle: 'none' } as any}
        />
        {q ? (
          <TouchableOpacity onPress={() => setQ('')} style={{ minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' }}>
            <AppIcon name={icons.cancel} size={20} iconColor={color.muted} />
          </TouchableOpacity>
        ) : null}
      </View>
      {open ? (
        <View style={{ borderWidth: 1, borderColor: color.line, borderTopWidth: 0, borderRadius: 12, borderTopLeftRadius: 0, borderTopRightRadius: 0, backgroundColor: '#fff', marginTop: -8, marginBottom: 8, maxHeight: 280, overflow: 'hidden' }}>
          <ScrollView nestedScrollEnabled keyboardShouldPersistTaps="handled" style={{ maxHeight: 280 }}>
            {vis.length ? vis.map(p => {
              const b = bal(kind, p.id).balance;
              return (
                <TouchableOpacity
                  key={p.id}
                  onPress={() => { onPick(p.id); setQ(''); setOpen(false); }}
                  activeOpacity={0.7}
                  style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 60, paddingVertical: 8, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: color.line, backgroundColor: '#fff' }}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 16, fontWeight: '600', color: color.text }}>{p.name}</Text>
                    <Muted>{localeDigits(p.mobile, lang)}</Muted>
                  </View>
                  <View style={{ alignItems: 'flex-end' }}>
                    <Text style={{ fontSize: 16, fontWeight: '700', color: b > 0 ? color.red : color.primary }}>{m(b)}</Text>
                    <Muted>{dueLabel}</Muted>
                  </View>
                </TouchableOpacity>
              );
            }) : (
              <Text style={{ textAlign: 'center', padding: 16, color: color.muted, fontSize: 15 }}>{isC ? t('noCustomer') : t('noVendor')}</Text>
            )}
          </ScrollView>
        </View>
      ) : <View style={{ marginBottom: 8 }} />}
    </View>
  );
}

export function Stock() {
  return <StockDashboard />;
}

const EXPENSE_CATS = [
  'salary', 'rent', 'electricity', 'water', 'gas', 'internet',
  'lunch', 'tea', 'labour', 'loading', 'transport', 'vehicle',
  'fuel', 'bags', 'shopRepair', 'vehicleRepair', 'cleaning',
  'office', 'bankCharge', 'other',
] as const;
const exKey = (id: string) => `ex${id.charAt(0).toUpperCase()}${id.slice(1)}` as Key;

/** Inclusive business-date range: any single day up to any multi-year span. */
export type AcctFilter = { from: string; to: string };

const pad2n = (n: number) => String(n).padStart(2, '0');
/** Business-date arithmetic (UTC): safe from DST/timezone drift on YYYY-MM-DD strings. */
const addDays = (ds: string, delta: number) => {
  const [y, m1, d] = ds.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m1 - 1, d + delta));
  return `${dt.getUTCFullYear()}-${pad2n(dt.getUTCMonth() + 1)}-${pad2n(dt.getUTCDate())}`;
};
const monthStart = (ds: string) => `${ds.slice(0, 7)}-01`;
const monthEnd = (ds: string) => {
  const [y, m1] = ds.split('-').map(Number);
  return `${ds.slice(0, 7)}-${pad2n(new Date(Date.UTC(y, m1, 0)).getUTCDate())}`;
};
const monthShiftStart = (ds: string, delta: number) => {
  const [y, m1] = ds.split('-').map(Number);
  const dt = new Date(Date.UTC(y, m1 - 1 + delta, 1));
  return `${dt.getUTCFullYear()}-${pad2n(dt.getUTCMonth() + 1)}-01`;
};
/** Quick-range presets; every one resolves to a concrete {from,to}. */
const presetRange = (id: 'today' | 'last7' | 'thisMonth' | 'last3m' | 'thisYear', td: string): AcctFilter => {
  if (id === 'last7') return { from: addDays(td, -6), to: td };
  if (id === 'thisMonth') return { from: monthStart(td), to: monthEnd(td) };
  if (id === 'last3m') return { from: monthStart(monthShiftStart(td, -3)), to: monthEnd(monthShiftStart(td, -1)) };
  if (id === 'thisYear') return { from: `${td.slice(0, 4)}-01-01`, to: `${td.slice(0, 4)}-12-31` };
  return { from: td, to: td };
};

export function Accounts({ go, focus, onFocusDone, onEditTransaction }: { go?: Nav; focus?: { kind: 'c' | 'v'; id: string } | null; onFocusDone?: () => void; onEditTransaction?: (kind: 'sale' | 'purchase', id: string) => void }) {
  return <AccountsDashboard go={go} focus={focus} onFocusDone={onFocusDone} onEditTransaction={onEditTransaction} />;
}

export function FilterModal({ init, onClose, onApply }: { init: AcctFilter; onClose: () => void; onApply: (f: AcctFilter) => void }) {
  const { t, lang } = useApp();
  const td = today();
  const [from, setFrom] = useState(init.from);
  const [to, setTo] = useState(init.to);
  const invalid = from > to;
  const apply = () => {
    if (invalid) return showEntryError(lang, t('invalidRange'));
    onApply({ from, to });
  };
  const quick = (id: 'today' | 'last7' | 'thisMonth' | 'last3m' | 'thisYear') => {
    const r = presetRange(id, td);
    setFrom(r.from); setTo(r.to);
  };
  const quickChips: { id: Parameters<typeof quick>[0]; label: string }[] = [
    { id: 'today', label: t('todayQ') },
    { id: 'last7', label: t('last7') },
    { id: 'thisMonth', label: t('thisMonthQ') },
    { id: 'last3m', label: t('last3m') },
    { id: 'thisYear', label: t('thisYearQ') },
  ];
  return (
    <DetailShell title={t('filter')} onClose={onClose}>
      <Card>
        <SectionHead icon={icons.calendar}>{t('timeRange')}</SectionHead>
        <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginBottom: 12 }}>
          {quickChips.map(q => (
            <TouchableOpacity key={q.id} onPress={() => quick(q.id)} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 14, borderRadius: 12, backgroundColor: color.primaryLight }}>
              <Text style={{ fontSize: 14, fontWeight: '600', color: color.primary }}>{q.label}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <FormGrid>
          <DateField label={t('startDate')} value={from} onChange={setFrom} />
          <DateField label={t('endDate')} value={to} onChange={setTo} />
        </FormGrid>
        {invalid ? <Text style={{ color: color.red, fontSize: 13, marginBottom: 8 }}>{t('invalidRange')}</Text> : null}
        <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
          <View style={{ flex: 1 }}><Btn kind="ghost" label={t('reset')} onPress={() => onApply({ from: td, to: td })} /></View>
          <View style={{ flex: 1 }}><Btn kind="ghost" label={t('cancel')} onPress={onClose} /></View>
          <View style={{ flex: 1 }}><Btn icon={icons.save} label={t('apply')} onPress={apply} /></View>
        </View>
      </Card>
    </DetailShell>
  );
}

const MON_KEYS = ['mon1', 'mon2', 'mon3', 'mon4', 'mon5', 'mon6', 'mon7', 'mon8', 'mon9', 'mon10', 'mon11', 'mon12'] as const;
const DOW_KEYS = ['dow0', 'dow1', 'dow2', 'dow3', 'dow4', 'dow5', 'dow6'] as const;

// Shop-local "today" (Asia/Dhaka) as YYYY-MM-DD. The UTC-based today() can
// still be yesterday during 00:00–06:00 Dhaka time, which would wrongly ban
// the current business day — date constraints always use this instead.
const dhakaToday = (): string => {
  return today();
};

export function MonthCal({ selected, onPick, minDate, maxDate }: {
  selected: string; onPick: (date: string) => void; minDate?: string; maxDate?: string;
}) {
  const { t, lang } = useApp(); const n = useNum();
  const parts = selected.split('-');
  const [vy, setVy] = useState(+(parts[0] || new Date().getFullYear()));
  const [vm, setVm] = useState(Math.min(12, Math.max(1, +(parts[1] || 1))));
  const [headerView, setHeaderView] = useState<'days' | 'months' | 'years'>('days');
  const pad = (v: number) => String(v).padStart(2, '0');
  const shift = (d: number) => {
    let y = vy, m = vm + d;
    if (m < 1) { m = 12; y--; }
    if (m > 12) { m = 1; y++; }
    setVy(y); setVm(m);
  };
  const first = new Date(Date.UTC(vy, vm - 1, 1)).getUTCDay();
  const days = new Date(Date.UTC(vy, vm, 0)).getUTCDate();
  const cells: (number | null)[] = [...Array(first).fill(null), ...Array.from({ length: days }, (_, i) => i + 1)];
  const todayS = today();
  const currentYear = Number(todayS.slice(0, 4));
  const yearOptions = [currentYear, ...Array.from({ length: 100 }, (_, i) => currentYear - i - 1), ...Array.from({ length: 20 }, (_, i) => currentYear + i + 1)];
  const chooseMonth = (month: number) => { setVm(month); setHeaderView('days'); };
  const chooseYear = (year: number) => { setVy(year); setHeaderView('days'); };
  // Out-of-range days are shown dimmed and are NOT pressable — the mistake is
  // prevented in the calendar instead of corrected afterwards.
  const blocked = (ds: string) => (minDate ? ds < minDate : false) || (maxDate ? ds > maxDate : false);
  const navBtn = (icon: 'back' | 'next', fn: () => void) => (
    <TouchableOpacity onPress={fn} style={{ minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' }}>
      <AppIcon name={icon === 'back' ? icons.back : icons.chevR} size={22} iconColor={color.primary} />
    </TouchableOpacity>
  );
  return (
    <View>
      <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginVertical: 4 }}>
        {navBtn('back', () => shift(-1))}
        <View style={{ flexDirection: 'row', alignItems: 'center' }}>
          <TouchableOpacity onPress={() => setHeaderView(headerView === 'months' ? 'days' : 'months')} accessibilityRole="button" accessibilityLabel="Choose month" style={{ minHeight: 44, paddingHorizontal: 5, justifyContent: 'center' }}>
            <Text style={{ fontSize: 17, fontWeight: '700', color: color.primary }}>{t(MON_KEYS[vm - 1])}</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => setHeaderView(headerView === 'years' ? 'days' : 'years')} accessibilityRole="button" accessibilityLabel="Choose year" style={{ minHeight: 44, paddingHorizontal: 5, justifyContent: 'center' }}>
            <Text style={{ fontSize: 17, fontWeight: '700', color: color.primary }}>{lang === 'bn' ? toBnDigits(String(vy)) : String(vy)}</Text>
          </TouchableOpacity>
        </View>
        {navBtn('next', () => shift(1))}
      </View>
      {headerView === 'months' ? <View style={{ maxHeight: 300 }}><ScrollView contentContainerStyle={{ flexDirection: 'row', flexWrap: 'wrap', paddingVertical: 4 }}>
        {MON_KEYS.map((key, index) => <TouchableOpacity key={key} onPress={() => chooseMonth(index + 1)} accessibilityRole="button" style={{ width: '33.333%', minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: vm === index + 1 ? '#DBEAFE' : 'transparent' }}><Text style={{ color: vm === index + 1 ? color.primary : color.text, fontWeight: vm === index + 1 ? '700' : '500' }}>{t(key)}</Text></TouchableOpacity>)}
      </ScrollView></View> : headerView === 'years' ? <View style={{ maxHeight: 300 }}><ScrollView contentContainerStyle={{ paddingVertical: 4 }}>
        {yearOptions.map(year => <TouchableOpacity key={year} onPress={() => chooseYear(year)} accessibilityRole="button" style={{ minHeight: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 10, backgroundColor: vy === year ? '#DBEAFE' : 'transparent' }}><Text style={{ color: vy === year ? color.primary : color.text, fontWeight: vy === year ? '700' : '500' }}>{lang === 'bn' ? toBnDigits(String(year)) : String(year)}{year === currentYear ? ` · ${t('today')}` : ''}</Text></TouchableOpacity>)}
      </ScrollView></View> : <>
      <View style={{ flexDirection: 'row' }}>
        {[0, 1, 2, 3, 4, 5, 6].map(d => (
          <Text key={d} style={{ flex: 1, textAlign: 'center', fontSize: 13, fontWeight: '700', color: color.muted, paddingVertical: 4 }}>{t(DOW_KEYS[d])}</Text>
        ))}
      </View>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap' }}>
        {cells.map((d, i) => {
          if (d === null) return <View key={`e${i}`} style={{ width: `${100 / 7}%`, minHeight: 44 }} />;
          const ds = `${vy}-${pad(vm)}-${pad(d)}`;
          const off = blocked(ds);
          const isSel = ds === selected && !off;
          const isToday = ds === todayS;
          const dayText = (
            <Text style={{ fontSize: 16, fontWeight: isSel ? '700' : '400', color: isSel ? '#fff' : off ? color.muted : color.text }}>{n(d)}</Text>
          );
          if (off) {
            return (
              <View key={ds} style={{ width: `${100 / 7}%`, alignItems: 'center', justifyContent: 'center', paddingVertical: 2 }}>
                <View style={{ minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22, opacity: 0.5 }}>
                  {dayText}
                </View>
              </View>
            );
          }
          return (
            <View key={ds} style={{ width: `${100 / 7}%`, alignItems: 'center', justifyContent: 'center', paddingVertical: 2 }}>
              <TouchableOpacity onPress={() => onPick(ds)} accessibilityRole="button" accessibilityLabel={`Choose ${ds}`} style={{ minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center', borderRadius: 22, backgroundColor: isSel ? color.primary : 'transparent', borderWidth: isToday && !isSel ? 1.5 : 0, borderColor: color.primary }}>
                {dayText}
              </TouchableOpacity>
            </View>
          );
        })}
      </View>
      </>}
    </View>
  );
}

/**
 * Reusable date input: the whole field is tappable and opens the same in-app
 * calendar (MonthCal) that the Accounts day-filter uses — no third-party
 * picker, identical i18n/day labels. Value stays the canonical `YYYY-MM-DD`
 * string the rest of the app already uses.
 *
 * Constraints (operational fields pass `allowPast={false}`; report/filter
 * fields leave the default `true` so history stays selectable):
 * - `allowPast={false}` → past dates are disabled in the calendar and any
 *   past pick that still arrives is rejected with a warning popup and never
 *   forwarded to `onChange` (never saved).
 * - `minDate` / `maxDate` override or narrow the range explicitly.
 */
export function DateField({ label, value, onChange, clearable, allowPast = true, minDate, maxDate, required = false }: {
  label: string; value: string; onChange: (v: string) => void; clearable?: boolean;
  allowPast?: boolean; minDate?: string; maxDate?: string; required?: boolean;
}) {
  const { t } = useApp();
  const fs = useFs(17, 15);
  const [open, setOpen] = useState(false);
  const [draft, setDraft] = useState(value);
  const [warn, setWarn] = useState(false);
  const effMin = minDate ?? (allowPast ? undefined : dhakaToday());
  const bad = (d: string) => !!d && ((effMin ? d < effMin : false) || (maxDate ? d > maxDate : false));
  // Last committed date that passed the constraint — business today when there
  // is none. A rejected pick reverts the calendar highlight here.
  const lastValid = useRef(value && !bad(value) ? value : dhakaToday());
  // Always open on the current business day so users can navigate from today,
  // even when the field currently contains an older saved date.
  const openCal = () => { setDraft(dhakaToday()); setOpen(true); };
  const commit = (d: string) => {
    if (bad(d)) {
      setDraft(lastValid.current);
      setWarn(true);
      return;
    }
    lastValid.current = d;
    onChange(d); setOpen(false);
  };
  return (
    <View style={{ marginBottom: 10 }}>
      <RequiredLabel text={label} required={required} />
      <TouchableOpacity onPress={openCal} accessibilityRole="button" style={{ borderWidth: 1, borderColor: color.line, borderRadius: 12, minHeight: 48, paddingHorizontal: 12, backgroundColor: '#fff', flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <Text style={{ flex: 1, fontSize: fs, color: value ? color.text : color.muted }}>{value || t('chooseDate')}</Text>
        {clearable && value ? (
          <TouchableOpacity onPress={e => { e.stopPropagation(); onChange(''); }} accessibilityRole="button" style={{ minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' }}>
            <AppIcon name={icons.cancel} size={18} iconColor={color.muted} />
          </TouchableOpacity>
        ) : null}
        <AppIcon name={icons.calendar} size={20} iconColor={color.primary} />
      </TouchableOpacity>
      {open ? (
        <Modal visible transparent animationType="fade" onRequestClose={() => setOpen(false)}>
          <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: 12 }}>
            <View style={{ width: '100%', maxWidth: 360, backgroundColor: color.bg, borderRadius: 16, overflow: 'hidden' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 14, paddingRight: 4, backgroundColor: color.primary }}>
                <Text style={{ color: '#fff', fontSize: 17, fontWeight: '700', flex: 1 }} numberOfLines={1}>{t('chooseDate')}</Text>
                <TouchableOpacity onPress={() => setOpen(false)} accessibilityRole="button" style={{ minHeight: 48, minWidth: 48, alignItems: 'center', justifyContent: 'center' }}>
                  <AppIcon name={icons.cancel} size={22} iconColor="#fff" />
                </TouchableOpacity>
              </View>
              <View style={{ padding: 14 }}>
                <MonthCal selected={draft} onPick={commit} minDate={effMin} maxDate={maxDate} />
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
                  {clearable ? (
                    <View style={{ flex: 1 }}><Btn kind="ghost" label={t('clearDate')} onPress={() => { onChange(''); setOpen(false); }} /></View>
                  ) : null}
                  <View style={{ flex: 1 }}><Btn kind="ghost" label={t('cancel')} onPress={() => setOpen(false)} /></View>
                </View>
              </View>
            </View>
          </View>
        </Modal>
      ) : null}
      {warn ? (
        <Modal visible transparent animationType="fade" onRequestClose={() => setWarn(false)}>
          <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: 12 }}>
            <View style={{ width: '100%', maxWidth: 360, backgroundColor: color.bg, borderRadius: 16, padding: 18 }}>
              <Text style={{ fontSize: 17, fontWeight: '700', color: color.text, marginBottom: 8 }}>{t('pastDateTitle')}</Text>
              <Text style={{ fontSize: 15, color: color.text, marginBottom: 14 }}>{t('pastDateMsg')}</Text>
              <Btn label={t('ok')} onPress={() => setWarn(false)} />
            </View>
          </View>
        </Modal>
      ) : null}
    </View>
  );
}

export function ExpenseModal({ init, onClose, onSave, onTrash, inline = false }: {
  init: Expense | null;
  onClose: () => void;
  onSave: (v: { id?: string; category: string; customName?: string; payments: { accountId: string; amount: number }[]; date: string; note?: string }) => Promise<void>;
  onTrash: (id: string) => Promise<void>;
  inline?: boolean;
}) {
  const { t, lang, moneyAccounts } = useApp();
  const label = (en: string, bn: string) => lang === 'bn' ? bn : en;
  const [cat, setCat] = useState(init?.category ?? '');
  const [name, setName] = useState(init?.customName ?? '');
  const [date, setDate] = useState(init?.date ?? dhakaToday());
  const [note, setNote] = useState(init?.note ?? '');
  const activeEntryAccounts = moneyAccounts.filter(account => account.active && (account.type === 'cash' || account.type === 'bank'))
    .sort((a, b) => Number(b.type === 'cash') - Number(a.type === 'cash'));
  const moneyEntryAccounts = init?.accountId ? activeEntryAccounts.filter(account => account.id === init.accountId) : activeEntryAccounts;
  const [amounts, setAmounts] = useState<Record<string, string>>(() => init?.accountId ? { [init.accountId]: String(init.amount) } : {});
  const [categoryListOpen, setCategoryListOpen] = useState(false);
  const [deleteConfirmOpen, setDeleteConfirmOpen] = useState(false);
  const [deleteBusy, setDeleteBusy] = useState(false);
  const [customCategories, setCustomCategories] = useState<{ id: string; name: string; kind: string }[]>([]);
  const [customCategoryName, setCustomCategoryName] = useState('');
  const nameInput = useRef<TextInput>(null);
  const amountInput = useRef<TextInput>(null);
  const amountRefs = useRef<TextInput[]>([]);
  const categoryButton = useRef<any>(null);
  const noteInput = useRef<TextInput>(null);
  useEffect(() => {
    setCat(init?.category ?? '');
    setName(init?.customName ?? '');
    setDate(init?.date ?? dhakaToday());
    setNote(init?.note ?? '');
    setAmounts(init?.accountId ? { [init.accountId]: String(init.amount) } : {});
    setCustomCategoryName(init?.category === 'other' ? init.customName ?? '' : '');
    setCategoryListOpen(false);
  }, [init?.id, init?.category, init?.customName, init?.amount, init?.date, init?.note, init?.accountId]);
  useEffect(() => {
    let live = true;
    api.expenseCategories().then(rows => {
      if (!live) return;
      setCustomCategories(rows);
      if (init?.category === 'other' && init.customName) setCustomCategoryName(init.customName);
    }).catch(() => {});
    return () => { live = false; };
  }, [init?.category, init?.customName]);
  const save = () => {
    if (!cat) return showEntryError(lang, t('selectType'));
    const payments = moneyEntryAccounts.map(account => ({ accountId: account.id, amount: num(amounts[account.id] ?? '') })).filter(payment => payment.amount > 0);
    if (!payments.length) return showEntryError(lang, lang === 'bn' ? 'ক্যাশ বা ব্যাংকের অন্তত একটি পরিমাণ লিখুন।' : 'Enter an amount for at least one cash or bank account.');
    if (cat === 'other' && !customCategoryName && !name.trim()) return showEntryError(lang, t('needExpName'));
    (async () => {
      try {
        await onSave({ id: init?.id, category: cat, customName: cat === 'other' ? (customCategoryName || name.trim()) : undefined, payments, date: date || today(), note: note.trim() || undefined });
        Alert.alert(t('done'), init ? label('Expense updated successfully.', 'খরচ সফলভাবে হালনাগাদ হয়েছে।') : label('Expense recorded successfully.', 'খরচ সফলভাবে নথিভুক্ত হয়েছে।'));
        if (!init) {
          setCat('');
          setName('');
          setDate(dhakaToday());
          setNote('');
          setAmounts({});
          setCustomCategoryName('');
          setCategoryListOpen(false);
        }
      } catch (e) {
        showEntryError(lang, e instanceof Error ? e.message : t('invalid'));
      }
    })();
  };
  const trash = () => {
    if (!init) return;
    setDeleteConfirmOpen(true);
  };
  const confirmTrash = async () => {
    if (!init || deleteBusy) return;
    setDeleteBusy(true);
    try { await onTrash(init.id); setDeleteConfirmOpen(false); }
    catch (e) { setDeleteConfirmOpen(false); showEntryError(lang, e instanceof Error ? e.message : t('invalid')); }
    finally { setDeleteBusy(false); }
  };
  const form = (
      <Card>
        <DateField label={t('date')} value={date} onChange={value => { setDate(value); requestAnimationFrame(() => categoryButton.current?.focus?.()); }} allowPast required />
        <RequiredLabel text={t('expenseType')} required />
        <TouchableOpacity ref={categoryButton} accessibilityRole="button" accessibilityLabel={t('expenseType')} accessibilityState={{ expanded: categoryListOpen }} onPress={() => setCategoryListOpen(open => !open)} {...({ onKeyDown: (event: any) => { if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setCategoryListOpen(open => !open); } } } as any)} style={{ minHeight: 48, paddingHorizontal: 12, borderWidth: 1, borderColor: categoryListOpen ? color.primary : color.line, borderRadius: 10, backgroundColor: '#FFFFFF', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}>
          <Text style={{ color: cat ? color.text : color.muted, fontSize: 16 }}>{customCategoryName || (cat ? t(exKey(cat)) : t('expenseType'))}</Text>
          <AppIcon name={categoryListOpen ? 'chevron-up' : 'chevron-down'} size={18} iconColor={color.muted} />
        </TouchableOpacity>
        {categoryListOpen ? <ScrollView nestedScrollEnabled showsVerticalScrollIndicator keyboardShouldPersistTaps="handled" style={{ maxHeight: 220, marginTop: 4, borderWidth: 1, borderColor: color.line, borderRadius: 10, backgroundColor: '#FFFFFF' }}>
          {EXPENSE_CATS.map(c => <TouchableOpacity key={c} accessibilityRole="button" onPress={() => { setCat(c); setCustomCategoryName(''); if (c !== 'other') setName(''); setCategoryListOpen(false); requestAnimationFrame(() => (c === 'other' ? nameInput.current : noteInput.current)?.focus()); }} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: color.line, backgroundColor: cat === c && !customCategoryName ? '#EFF6FF' : '#FFFFFF' }}>
            <Text style={{ color: color.text, fontWeight: cat === c ? '700' : '500' }}>{t(exKey(c))}</Text>
          </TouchableOpacity>)}
          {customCategories.map(c => <TouchableOpacity key={c.id} accessibilityRole="button" onPress={() => { setCat('other'); setCustomCategoryName(c.name); setName(''); setCategoryListOpen(false); requestAnimationFrame(() => noteInput.current?.focus()); }} style={{ minHeight: 44, justifyContent: 'center', paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: color.line, backgroundColor: customCategoryName === c.name ? '#EFF6FF' : '#FFFFFF' }}>
            <Text style={{ color: color.text, fontWeight: customCategoryName === c.name ? '700' : '500' }}>{c.name}</Text>
          </TouchableOpacity>)}
        </ScrollView> : null}
        {cat === 'other' && !customCategoryName ? <Field inputRef={nameInput} label={t('expenseName')} value={name} onChange={setName} required returnKeyType="next" onSubmitEditing={() => noteInput.current?.focus()} /> : null}
        <Field inputRef={noteInput} label={lang === 'bn' ? 'বিবরণ (ঐচ্ছিক)' : 'Description (optional)'} value={note} onChange={setNote} returnKeyType="next" onSubmitEditing={() => moneyEntryAccounts.length ? amountInput.current?.focus() : save()} />
        <RequiredLabel text={lang === 'bn' ? 'ক্যাশ বা ব্যাংকের পরিমাণ (একটি বা একাধিক)' : 'Cash or bank amount (enter one or more)'} required />
        <FormGrid>
          {moneyEntryAccounts.map((account, index) => <Field
            key={account.id}
            inputRef={node => { amountRefs.current[index] = node as TextInput; if (index === 0) (amountInput as React.MutableRefObject<TextInput | null>).current = node as TextInput; }}
            label={`${account.name} ${lang === 'bn' ? 'পরিমাণ' : 'amount'}`}
            value={amounts[account.id] ?? ''}
            onChange={value => setAmounts(current => ({ ...current, [account.id]: value }))}
            num
            returnKeyType={index === moneyEntryAccounts.length - 1 ? 'done' : 'next'}
            onSubmitEditing={() => index === moneyEntryAccounts.length - 1 ? save() : amountRefs.current[index + 1]?.focus()}
          />)}
        </FormGrid>
        <Btn icon={icons.save} label={t('saveExpense')} onPress={save} />
        {init ? <Btn kind="danger" icon={icons.del} label={t('trashMoveBtn')} onPress={trash} /> : inline ? null : <Btn kind="ghost" icon={icons.cancel} label={t('cancel')} onPress={onClose} />}
      </Card>
  );
  const deleteDialog = <Modal visible={deleteConfirmOpen} transparent animationType="fade" onRequestClose={() => setDeleteConfirmOpen(false)}>
    <View style={{ flex: 1, backgroundColor: 'rgba(15,23,42,0.5)', justifyContent: 'center', alignItems: 'center', padding: 18 }}>
      <View style={{ width: '100%', maxWidth: 420, backgroundColor: '#FFFFFF', borderRadius: 16, padding: 20, gap: 12 }}>
        <Text style={{ color: color.text, fontSize: 18, fontWeight: '800' }}>{label('Delete this expense?', 'এই খরচটি মুছবেন?')}</Text>
        <Text style={{ color: color.muted, lineHeight: 20 }}>{label('Confirming removes it from the expense register, reverses its cash/bank and expense impact, and records the original transaction details in the activity log.', 'নিশ্চিত করলে খরচটি রেজিস্টার থেকে সরবে, ক্যাশ/ব্যাংক ও খরচের হিসাব সমন্বয় হবে এবং মূল লেনদেনের তথ্য লগ নোটে থাকবে।')}</Text>
        <View style={{ flexDirection: 'row', justifyContent: 'flex-end', flexWrap: 'wrap', gap: 8 }}>
          <Btn kind="ghost" label={label('Keep expense', 'খরচ রাখুন')} onPress={() => setDeleteConfirmOpen(false)} />
          <Btn kind="danger" label={deleteBusy ? label('Deleting…', 'মুছছে…') : label('Confirm delete', 'নিশ্চিত করে মুছুন')} onPress={() => { void confirmTrash(); }} />
        </View>
      </View>
    </View>
  </Modal>;
  if (inline) return <>
    <View style={{ marginBottom: 14 }}>
      <Title>{init ? (init.category === 'other' && init.customName ? init.customName : t(exKey(init.category))) : t('addExpense')}</Title>
      {form}
    </View>
    {deleteDialog}
  </>;
  return <>
    <DetailShell title={init ? (init.category === 'other' && init.customName ? init.customName : t(exKey(init.category))) : t('addExpense')} onClose={onClose}>{form}</DetailShell>
    {deleteDialog}
  </>;
}

/**
 * Transfer money between two of the shop's own accounts.
 * OUT on one account + IN on the other under ONE transfer reference. Total
 * money never changes and no sale / expense / profit is touched.
 */
export function MoneyTransferModal({ onClose }: { onClose: () => void }) {
  const { t, lang, moneyAccounts, transferMoney } = useApp();
  const m = useMoney(); const fd = useDateStr();
  const isBankOrCash = (a: (typeof moneyAccounts)[number]) => a.type === 'cash' || a.type === 'bank';
  const active = moneyAccounts.filter(a => a.active && isBankOrCash(a));
  const [fromId, setFromId] = useState<string>(active[0]?.id ?? '');
  const [toId, setToId] = useState<string>(active[1]?.id ?? active[0]?.id ?? '');
  const [amt, setAmt] = useState('');
  const [date, setDate] = useState(dhakaToday());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const available = moneyAccounts.find(a => a.id === fromId)?.balance ?? 0;
  const amount = parseNum(amt);
  // Insufficient-balance popup data (dynamic: source name, live balance,
  // requested amount). One modal state, so the frontend pre-check and the
  // backend rejection can never produce two popups for one attempt.
  const [insuf, setInsuf] = useState<{ account: string; balance: string; amount: string } | null>(null);
  const showInsuf = () => setInsuf({
    account: moneyAccounts.find(a => a.id === fromId)?.name ?? '',
    balance: m(available),
    amount: m(amount),
  });

  const submit = () => {
    if (busy) return;
    if (!fromId || !toId) return showEntryError(lang, t('needAccount'));
    if (fromId === toId) return showEntryError(lang, t('sameAccount'));
    if (!(amount > 0)) return showEntryError(lang, t('needAmount'));
    // Fast local guard (boundary: exactly-available is allowed). The backend
    // TRANSFER_FUNDS check stays authoritative for races/stale balances.
    if (amount > available) return showInsuf();
    setBusy(true);
    (async () => {
      try {
        await transferMoney({ fromId, toId, amount, date: date || today(), note: note.trim() || undefined });
        setAmt(''); setNote('');
        Alert.alert(t('transferDone'));
        onClose();
      } catch (e) {
        // Backend is authoritative: surface its insufficient-balance verdict
        // through the same popup instead of a technical error. Anything else
        // keeps the previous generic alert.
        if (e instanceof ApiError && e.code === 'TRANSFER_FUNDS') showInsuf();
        else showEntryError(lang, e instanceof Error ? e.message : t('invalid'));
      } finally {
        setBusy(false);
      }
    })();
  };

  const nameOf = (id: string) => moneyAccounts.find(a => a.id === id)?.name ?? '';
  const balanceOf = (id: string) => moneyAccounts.find(a => a.id === id)?.balance ?? 0;
  const row = (label: string, value: string, neg?: boolean) => <Row left={label} right={value} neg={neg} />;

  return (
    <DetailShell title={t('transferMoney')} onClose={onClose}>
      <Card>
        <RequiredLabel text={t('fromAccount')} required />
        <View style={{ marginVertical: 6 }}>
          {active.map(a => (
            <TouchableOpacity key={a.id} onPress={() => setFromId(a.id)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, paddingHorizontal: 12, borderRadius: 12, marginBottom: 6, backgroundColor: fromId === a.id ? color.primaryLight : '#fff', borderWidth: 1.5, borderColor: fromId === a.id ? color.primary : color.line }}>
              <AppIcon name={methodIcon(a.type)} size={20} iconColor={color.primary} />
              <Text style={{ flex: 1, fontSize: 16, fontWeight: '600', color: color.text }}>{a.name}</Text>
              <Text style={{ fontSize: 15, fontWeight: '700', color: color.primary }}>{m(balanceOf(a.id))}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <Muted>{`${t('currentBalance')}: ${m(available)}`}</Muted>
        <View style={{ height: 12 }} />
        <RequiredLabel text={t('toAccount')} required />
        <View style={{ marginVertical: 6 }}>
          {active.filter(a => a.id !== fromId).map(a => (
            <TouchableOpacity key={a.id} onPress={() => setToId(a.id)} style={{ flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 48, paddingHorizontal: 12, borderRadius: 12, marginBottom: 6, backgroundColor: toId === a.id ? color.primaryLight : '#fff', borderWidth: 1.5, borderColor: toId === a.id ? color.primary : color.line }}>
              <AppIcon name={methodIcon(a.type)} size={20} iconColor={color.primary} />
              <Text style={{ flex: 1, fontSize: 16, fontWeight: '600', color: color.text }}>{a.name}</Text>
              <Text style={{ fontSize: 15, fontWeight: '700', color: color.primary }}>{m(balanceOf(a.id))}</Text>
            </TouchableOpacity>
          ))}
        </View>
        <FormGrid>
          <Field label={t('amount')} value={amt} onChange={setAmt} num required />
          <DateField label={t('date')} value={date} onChange={setDate} allowPast={false} required />
        </FormGrid>
        <Field label={t('note')} value={note} onChange={setNote} />
        <Btn icon={icons.transfer} label={t('doTransfer')} onPress={submit} />
        {busy ? <Muted>{t('wait')}</Muted> : null}
        <Btn kind="ghost" icon={icons.cancel} label={t('close')} onPress={onClose} />
      </Card>
      <TransferHistory />
      {insuf ? (
        <Modal visible transparent animationType="fade" onRequestClose={() => setInsuf(null)}>
          <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: 12 }}>
            <View style={{ width: '100%', maxWidth: 360, backgroundColor: color.bg, borderRadius: 16, padding: 18 }}>
              <Text style={{ fontSize: 17, fontWeight: '700', color: color.text, marginBottom: 8 }}>{t('insufTitle')}</Text>
              <Text style={{ fontSize: 15, color: color.text, marginBottom: 8 }}>
                {tp(lang, 'insufMsg', { account: insuf.account, balance: insuf.balance, amount: insuf.amount })}
              </Text>
              <Text style={{ fontSize: 15, fontWeight: '600', color: color.text, marginBottom: 14 }}>
                {tp(lang, 'insufMax', { balance: insuf.balance })}
              </Text>
              <Btn label={t('ok')} onPress={() => setInsuf(null)} />
            </View>
          </View>
        </Modal>
      ) : null}
    </DetailShell>
  );
}

/** Transfers shown as ONE business event (name -> name), never two rows. */
export function MoneyEntry({ direction, onClose, onSaved }: { direction: 'in' | 'out'; onClose: () => void; onSaved: () => Promise<void> }) {
  const { lang, moneyAccounts, t, business } = useApp();
  const m = useMoney(); const fd = useDateStr();
  const label = (bn: string, en: string) => lang === 'bn' ? bn : en;
  const entryAccounts = moneyAccounts.filter(account => account.active && (account.type === 'cash' || account.type === 'bank'))
    .sort((a, b) => Number(b.type === 'cash') - Number(a.type === 'cash'));
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const [date, setDate] = useState(today());
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const amountRefs = useRef<TextInput[]>([]);
  const noteRef = useRef<TextInput>(null);
  const lock = useRef(false);
  const requestId = useRef(`entry-${Date.now()}-${Math.random().toString(36).slice(2)}`);
  const [history, setHistory] = useState<MoneyMovementRow[]>([]);
  useEffect(() => { api.moneyMovements().then(setHistory).catch(() => {}); }, []);
  const historyRows = history.filter(row => row.sourceType === (direction === 'in' ? 'deposit' : 'withdrawal')).slice(0, 30);
  const entryTitle = direction === 'in' ? label('জমা রেজিস্টার', 'Deposit register') : label('উত্তোলন রেজিস্টার', 'Withdrawal register');
  const moneyEntryColumns = [
    label('লেনদেন আইডি', 'Transaction ID'),
    label('তারিখ', 'Date'),
    label('বিবরণ', 'Description'),
    label('বিস্তারিত', 'Details'),
    label('ক্যাশ পরিমাণ', 'Cash Amount'),
    label('ব্যাংক পরিমাণ', 'Bank Amount'),
  ];
  const reportDoc: ReportDoc = { language: lang, landscape: true, shop: business.name, title: entryTitle, period: label('সাম্প্রতিক এন্ট্রি', 'Recent entries'),
    sections: [{
      title: direction === 'in' ? label('জমা', 'Deposits') : label('উত্তোলন', 'Withdrawals'),
      columns: moneyEntryColumns,
      rightAlignColumns: [4, 5],
      rows: historyRows.map(row => {
        const isCash = (row.moneyAccount?.type ?? row.method ?? 'cash') === 'cash';
        return {
          label: row.transactionNo,
          right: m(row.amount),
          neg: direction === 'out',
          cells: [
            row.transactionNo,
            fd(row.date),
            row.moneyAccount?.name ?? '',
            row.note ?? '',
            m(isCash ? row.amount : 0),
            m(isCash ? 0 : row.amount),
          ],
        };
      }),
    }],
    total: { label: label('মোট', 'Total'), value: m(historyRows.reduce((sum, row) => sum + row.amount, 0)), neg: direction === 'out' },
    printedAt: printedAtStamp(lang), printLabel: label('প্রিন্ট', 'Print') };
  const submit = async () => {
    if (lock.current) return;
    const entries = entryAccounts.map(account => ({ accountId: account.id, amount: parseNum(amounts[account.id] ?? '') })).filter(entry => entry.amount > 0);
    if (!entries.length) { showEntryError(lang, label('ক্যাশ বা ব্যাংকের অন্তত একটি পরিমাণ লিখুন।', 'Enter an amount for at least one cash or bank account.')); return; }
    lock.current = true;
    setBusy(true);
    try {
      for (const entry of entries) await api.moneyEntry({ ...entry, direction, date: toEnDigits(date), note, requestId: `${requestId.current}-${entry.accountId}` });
      await onSaved();
      setHistory(await api.moneyMovements());
      setAmounts({}); setDate(today()); setNote('');
      requestId.current = `entry-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    } catch (e) {
      const msg = (e as { code?: string }).code === 'INSUFFICIENT_FUNDS'
        ? label('এই অ্যাকাউন্টে পর্যাপ্ত টাকা নেই।', 'Insufficient account balance.')
        : label('সংরক্ষণ করা যায়নি। আবার চেষ্টা করুন।', 'Could not save. Please try again.');
      showEntryError(lang, msg);
    } finally {
      lock.current = false;
      setBusy(false);
    }
  };
  return <DetailShell title={direction === 'in' ? label('টাকা জমা', 'Deposit') : label('টাকা উত্তোলন', 'Withdraw')} onClose={onClose}>
    <Card>
      <View pointerEvents={busy ? 'none' : 'auto'}>
        <DateField label={label('তারিখ', 'Date')} value={date} onChange={value => { setDate(value); requestAnimationFrame(() => amountRefs.current[0]?.focus()); }} allowPast required />
        <RequiredLabel text={label('ক্যাশ বা ব্যাংকের পরিমাণ (একটি বা একাধিক)', 'Cash or bank amount (enter one or more)')} required />
        {entryAccounts.map((account, index) => <Field
          key={account.id}
          inputRef={node => { amountRefs.current[index] = node as TextInput; }}
          label={`${account.name} ${label('পরিমাণ', 'amount')}`}
          value={amounts[account.id] ?? ''}
          onChange={value => setAmounts(current => ({ ...current, [account.id]: value }))}
          num
          returnKeyType="next"
          onSubmitEditing={() => index < entryAccounts.length - 1 ? amountRefs.current[index + 1]?.focus() : noteRef.current?.focus()}
        />)}
        <Field inputRef={noteRef} label={label('বিবরণ', 'Note')} value={note} onChange={setNote} returnKeyType="done" onSubmitEditing={submit} />
      </View>
      <Btn label={busy ? t('wait') : t('save')} onPress={submit} testID="save-money-entry" />
    </Card>
    <Card>
      <SectionHead icon={direction === 'in' ? icons.moneyIn : icons.moneyOut}>{entryTitle}</SectionHead>
      <EntryReportButtons doc={reportDoc} filename={`${direction === 'in' ? 'deposit' : 'withdrawal'}_register_${today()}.xlsx`} />
      {historyRows.length ? historyRows.map(row => <Row key={row.id} left={row.transactionNo} sub={`${fd(row.date)} · ${row.moneyAccount?.name ?? ''}${row.note ? ` · ${row.note}` : ''}`} right={m(row.amount)} neg={direction === 'out'} />) : <Empty />}
    </Card>
  </DetailShell>;
}
function TransferHistory({ limit = 8 }: { limit?: number }) {
  const { t, moneyTransfers, moneyAccounts } = useApp();
  const m = useMoney(); const fd = useDateStr();
  const nameOf = (id?: string) => moneyAccounts.find(a => a.id === id)?.name ?? '';
  return (
    <Card>
      <SectionHead icon={icons.transfer}>{t('recentTx')}</SectionHead>
      {moneyTransfers.length ? moneyTransfers.slice(0, limit).map(x => (
        <Row key={x.id} left={`${nameOf(x.fromId)} \u2192 ${nameOf(x.toId)}`} sub={`${x.transferNo} \u2022 ${fd(x.date)}`} right={m(x.amount)} />
      )) : <Empty />}
    </Card>
  );
}

/**
 * ব্যাংক ও ক্যাশ / Bank & Cash
 *
 * The one place where the shop's actual money lives: the accounts, their
 * opening balances, their derived current balances, transfers and history.
 * Total Money is only the sum of the ACTIVE account balances - never sales,
 * profit, receivable, payable or inventory value.
 */
export { BankCashDashboard as BankCash } from "./screens/BankCashDashboard";

type JournalDraftLine = { accountId: string; description: string; debit: string; credit: string };
export function JournalEntryModal({ onClose, onSaved, initial }: { onClose: () => void; onSaved?: () => void; initial?: SavedJournalEntry }) {
  const { lang, moneyAccounts } = useApp();
  const [accounts, setAccounts] = useState<ChartAccountRow[]>([]);
  const [date, setDate] = useState(initial?.date ?? today());
  const [memo, setMemo] = useState(initial?.memo ?? '');
  const [busy, setBusy] = useState(false);
  const [lines, setLines] = useState<JournalDraftLine[]>(initial?.lines.map(l => ({ accountId: l.accountId, description: l.description, debit: l.debit ? String(l.debit) : '', credit: l.credit ? String(l.credit) : '' })) ?? [{ accountId: '', description: '', debit: '', credit: '' }, { accountId: '', description: '', debit: '', credit: '' }]);
  const label = (en: string, bn: string) => lang === 'bn' ? bn : en;
  useEffect(() => { api.chartAccounts().then(rows => {
    const usableRows = rows.filter(account => {
      if (!account.active || !account.moneyAccountId) return account.active;
      const linked = moneyAccounts.find(moneyAccount => moneyAccount.id === account.moneyAccountId);
      return !!linked && (linked.type === 'cash' || linked.type === 'bank');
    });
    setAccounts(usableRows);
    setLines(current => current.map(line => ({ ...line, accountId: line.accountId || usableRows[0]?.id || '' })));
  }).catch(e => Alert.alert('Chart of accounts', e.message)); }, [moneyAccounts]);
  const setLine = (index: number, update: Partial<JournalDraftLine>) => setLines(current => current.map((line, i) => i === index ? { ...line, ...update } : line));
  const save = async (status: 'draft' | 'posted' = initial ? 'draft' : 'posted') => {
    if (!date.match(/^\d{4}-\d{2}-\d{2}$/) || !memo.trim()) return showEntryError(lang, label('Date and memo are required.', 'তারিখ ও বিবরণ আবশ্যক।'), label('Enter a valid date and add a memo, then save again.', 'সঠিক তারিখ দিন এবং বিবরণ লিখে আবার সংরক্ষণ করুন।'));
    const payload: JournalWrite = { date, memo: memo.trim(), sourceType: 'manual', status,
      lines: lines.map(l => ({ accountId: l.accountId, description: l.description.trim(), debit: parseNum(l.debit), credit: parseNum(l.credit) })) };
    try { setBusy(true); if (initial) await api.updateJournalEntry(initial.id, payload); else await api.createJournalEntry(payload); onSaved?.(); onClose(); }
    catch (e) { showEntryError(lang, e instanceof Error ? e.message : label('Could not save journal entry.', 'জার্নাল এন্ট্রি সংরক্ষণ করা যায়নি।')); }
    finally { setBusy(false); }
  };
  return <Modal visible transparent animationType="slide" onRequestClose={onClose}><View style={{ flex: 1, backgroundColor: '#0F172A88', justifyContent: 'center', padding: 14 }}><View style={{ maxHeight: '94%', backgroundColor: '#F8FAFC', borderRadius: 18, overflow: 'hidden' }}>
    <View style={{ padding: 16, backgroundColor: '#123D64', flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}><Text style={{ color: '#fff', fontSize: 19, fontWeight: '800' }}>{label(initial ? 'Edit journal entry' : 'New journal entry', initial ? 'জার্নাল এন্ট্রি সম্পাদনা' : 'নতুন জার্নাল এন্ট্রি')}</Text><TouchableOpacity onPress={onClose}><Text style={{ color: '#fff', fontSize: 24 }}>×</Text></TouchableOpacity></View>
    <ScrollView keyboardShouldPersistTaps="handled" contentContainerStyle={{ padding: 16, gap: 10 }}>
      <DateField label={label('Date', 'তারিখ')} value={date} onChange={setDate} allowPast required /><Field label={label('Memo', 'বিবরণ')} value={memo} onChange={setMemo} required />
      {lines.map((line, index) => { const selected = accounts.find(a => a.id === line.accountId); const current = Math.max(0, accounts.findIndex(a => a.id === line.accountId)); return <Card key={index}>
        <Text style={{ color: '#123D64', fontWeight: '800', marginBottom: 7 }}>{label('Line', 'লাইন')} {index + 1}</Text>
        <RequiredLabel text={label('Account', 'অ্যাকাউন্ট')} required /><TouchableOpacity onPress={() => setLine(index, { accountId: accounts[(current + 1) % Math.max(accounts.length, 1)]?.id ?? '' })} style={{ padding: 10, borderRadius: 8, backgroundColor: '#EFF6FF', marginBottom: 7 }}><Text style={{ color: '#1D4ED8', fontWeight: '700' }}>{selected ? `${selected.code} · ${selected.name} (${selected.type})` : label('Tap to choose account', 'অ্যাকাউন্ট বাছাই করতে চাপুন')}</Text></TouchableOpacity>
        {accounts.length > 1 ? <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 5, marginBottom: 8 }}>{accounts.map(a => <TouchableOpacity key={a.id} onPress={() => setLine(index, { accountId: a.id })} style={{ paddingHorizontal: 7, paddingVertical: 5, borderRadius: 14, backgroundColor: a.id === line.accountId ? '#DBEAFE' : '#F1F5F9' }}><Text style={{ color: '#334155', fontSize: 11 }}>{a.code}</Text></TouchableOpacity>)}</View> : null}
        <Field label={label('Line description', 'লাইনের বিবরণ')} value={line.description} onChange={v => setLine(index, { description: v })} />
        <RequiredLabel text={label('Debit or credit amount', 'ডেবিট বা ক্রেডিটের পরিমাণ')} required /><View style={{ flexDirection: 'row', gap: 8 }}><View style={{ flex: 1 }}><Field label="Debit" value={line.debit} onChange={v => setLine(index, { debit: v, credit: '' })} num /></View><View style={{ flex: 1 }}><Field label="Credit" value={line.credit} onChange={v => setLine(index, { credit: v, debit: '' })} num /></View></View>
      </Card>; })}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}><Btn kind="ghost" label={label('Add line', 'লাইন যোগ')} onPress={() => setLines(current => [...current, { accountId: accounts[0]?.id ?? '', description: '', debit: '', credit: '' }])} />{initial ? <Btn label={busy ? label('Saving…', 'সংরক্ষণ হচ্ছে…') : label('Save draft changes', 'খসড়ার পরিবর্তন সংরক্ষণ')} onPress={() => { if (!busy) void save('draft'); }} /> : <><Btn kind="ghost" label={busy ? label('Saving…', 'সংরক্ষণ হচ্ছে…') : label('Save as draft', 'খসড়া হিসেবে সংরক্ষণ')} onPress={() => { if (!busy) void save('draft'); }} /><Btn label={busy ? label('Saving…', 'সংরক্ষণ হচ্ছে…') : label('Post entry', 'এন্ট্রি পোস্ট করুন')} onPress={() => { if (!busy) void save('posted'); }} /></>}</View>
    </ScrollView>
  </View></View></Modal>;
}

export function ChartOfAccountsModal({ onClose, onSaved, onOpenLedger }: { onClose: () => void; onSaved?: () => void; onOpenLedger?: (account: ChartAccountRow) => void }) {
  const { lang, moneyAccounts } = useApp(); const [rows, setRows] = useState<ChartAccountRow[]>([]); const [code, setCode] = useState(''); const [name, setName] = useState(''); const [type, setType] = useState<ChartAccountRow['type']>('asset');
  const [editId, setEditId] = useState<string | null>(null);
  const [ledger, setLedger] = useState<import('./api').GeneralLedger | null>(null);
  const [viewAccount, setViewAccount] = useState<ChartAccountRow | null>(null);
  const label = (en: string, bn: string) => lang === 'bn' ? bn : en;
  const m = useMoney(); const fd = useDateStr(); const { isMobile } = useBreakpoint();
  const reload = () => Promise.allSettled([api.chartAccounts(), api.generalLedger('0001-01-01', today())]).then(([accountsResult, ledgerResult]) => {
    if (accountsResult.status === 'fulfilled') setRows(accountsResult.value); else Alert.alert('Chart of accounts', accountsResult.reason instanceof Error ? accountsResult.reason.message : 'Could not load accounts.');
    if (ledgerResult.status === 'fulfilled') setLedger(ledgerResult.value); else Alert.alert('General ledger', ledgerResult.reason instanceof Error ? ledgerResult.reason.message : 'Could not load balances.');
  });
  useEffect(() => { void reload(); }, []);
  const openLedger = (account: ChartAccountRow) => { if (onOpenLedger) onOpenLedger(account); else setViewAccount(account); };
  const create = async () => { if (!/^\d{4}$/.test(code.trim())) return showEntryError(lang, label('Use exactly four digits for the account code.', 'অ্যাকাউন্ট কোডে ঠিক চারটি সংখ্যা লিখুন।')); if (!name.trim()) return showEntryError(lang, label('Enter an account name.', 'অ্যাকাউন্টের নাম লিখুন।')); try { if (editId) { const row = rows.find(x => x.id === editId)!; await api.updateChartAccount(editId, { ...row, code, name, type, active: row.active }); } else await api.createChartAccount({ code, name, type }); setCode(''); setName(''); setEditId(null); void reload(); onSaved?.(); } catch (e) { showEntryError(lang, e instanceof Error ? e.message : label('Could not save account.', 'অ্যাকাউন্ট সংরক্ষণ করা যায়নি।')); } };
  const typesList: ChartAccountRow['type'][] = ['asset','liability','equity','income','expense'];
  const visibleRows = rows.filter(account => {
    if (!account.moneyAccountId) return true;
    const linked = moneyAccounts.find(moneyAccount => moneyAccount.id === account.moneyAccountId);
    return !!linked && (linked.type === 'cash' || linked.type === 'bank');
  });
  const typeNames: Record<ChartAccountRow['type'], [string, string]> = {
    asset: ['Assets', 'সম্পদ'], liability: ['Liabilities', 'দায়'], equity: ['Equity', 'মালিকানা'], income: ['Income', 'আয়'], expense: ['Expenses', 'ব্যয়'],
  };
  const suggestCode = (accountType: ChartAccountRow['type']) => {
    const ranges: Record<ChartAccountRow['type'], [number, number]> = { asset: [1300, 1999], liability: [2100, 2999], equity: [3100, 3999], income: [4200, 4999], expense: [6200, 6999] };
    const [first, last] = ranges[accountType]; const used = new Set(rows.map(account => account.code));
    for (let value = first; value <= last; value++) if (!used.has(String(value))) return String(value);
    for (let value = 1000; value <= 9999; value++) if (!used.has(String(value))) return String(value);
    return '';
  };
  useEffect(() => { if (!editId && !code && rows.length) setCode(suggestCode(type)); }, [rows, type, editId, code]);
  const typeColors: Record<ChartAccountRow['type'], { text: string; bg: string; border: string }> = {
    asset: { text: '#1D4ED8', bg: '#EFF6FF', border: '#BFDBFE' }, liability: { text: '#B45309', bg: '#FFF7ED', border: '#FED7AA' },
    equity: { text: '#7C3AED', bg: '#F5F3FF', border: '#DDD6FE' }, income: { text: '#047857', bg: '#ECFDF5', border: '#A7F3D0' }, expense: { text: '#BE123C', bg: '#FFF1F2', border: '#FECDD3' },
  };
  const accountLedger = viewAccount ? ledger?.accounts.find(account => account.code === viewAccount.code) : undefined;
  return <Modal visible transparent animationType="slide" onRequestClose={() => viewAccount ? setViewAccount(null) : onClose()}><View style={{ flex: 1, backgroundColor: '#0F172A88', justifyContent: 'center', padding: 14 }}><View style={{ width: '100%', maxWidth: 920, maxHeight: '94%', alignSelf: 'center', backgroundColor: '#F8FAFC', borderRadius: 18, padding: 16 }}>
    <View style={{ flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: 10 }}>
      <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 9 }}>
        {viewAccount ? <TouchableOpacity onPress={() => setViewAccount(null)} accessibilityRole="button" style={{ padding: 7, borderRadius: 8, backgroundColor: '#EAF2FF' }}><AppIcon name={icons.back} size={18} iconColor="#1D4ED8" /></TouchableOpacity> : null}
        <Text style={{ fontSize: 20, fontWeight: '800', color: '#123D64' }}>{viewAccount ? `${viewAccount.code} · ${viewAccount.name}` : label('Chart of accounts', 'হিসাবের চার্ট')}</Text>
      </View>
      <TouchableOpacity onPress={onClose} accessibilityRole="button"><Text style={{ fontSize: 24, color: '#64748B' }}>×</Text></TouchableOpacity>
    </View>
    {viewAccount && !ledger ? <View style={{ minHeight: 120, alignItems: 'center', justifyContent: 'center' }}><ActivityIndicator color="#2563EB" /><Text style={{ color: '#64748B', marginTop: 8 }}>{label('Loading general ledger…', 'সাধারণ খতিয়ান লোড হচ্ছে…')}</Text></View> : viewAccount && accountLedger ? <ScrollView style={{ marginTop: 12 }}>
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 10, marginBottom: 12 }}>
        {[{ title: label('Opening balance', 'প্রারম্ভিক স্থিতি'), value: `${m(Math.abs(accountLedger.openingBalance))} ${accountLedger.openingBalance < 0 ? 'Cr' : 'Dr'}` }, { title: label('Period debits', 'সময়ের ডেবিট'), value: m(accountLedger.periodDebit) }, { title: label('Period credits', 'সময়ের ক্রেডিট'), value: m(accountLedger.periodCredit) }, { title: label('Current balance', 'বর্তমান স্থিতি'), value: `${m(accountLedger.netBalance)} ${accountLedger.balanceSide}` }].map(item => <View key={item.title} style={{ flex: 1, minWidth: 145, padding: 11, borderRadius: 10, backgroundColor: '#FFFFFF', borderWidth: 1, borderColor: '#E2E8F0' }}><Text style={{ color: '#64748B', fontSize: 11 }}>{item.title}</Text><Text style={{ color: '#0F172A', fontSize: 14, fontWeight: '800', marginTop: 4 }}>{item.value}</Text></View>)}
      </View>
      <View style={{ borderWidth: 1, borderColor: '#DCE4EC', borderRadius: 9, overflow: 'hidden', backgroundColor: '#FFFFFF' }}>
        <View style={{ flexDirection: 'row', padding: 9, backgroundColor: '#EAF2FF' }}><Text style={{ flex: 1, color: '#334155', fontWeight: '800', fontSize: 11 }}>{label('DATE / REFERENCE / DESCRIPTION', 'তারিখ / রেফারেন্স / বিবরণ')}</Text><Text style={{ width: 110, textAlign: 'right', color: '#334155', fontWeight: '800', fontSize: 11 }}>{label('DEBIT', 'ডেবিট')}</Text><Text style={{ width: 110, textAlign: 'right', color: '#334155', fontWeight: '800', fontSize: 11 }}>{label('CREDIT', 'ক্রেডিট')}</Text><Text style={{ width: 130, textAlign: 'right', color: '#334155', fontWeight: '800', fontSize: 11 }}>{label('BALANCE', 'স্থিতি')}</Text></View>
        {accountLedger.rows.map((row, index) => <View key={`${row.journalNo}-${index}`} style={{ flexDirection: 'row', alignItems: 'center', padding: 9, borderTopWidth: 1, borderTopColor: '#E2E8F0' }}><View style={{ flex: 1, minWidth: 120 }}><Text style={{ color: '#1D4ED8', fontSize: 11, fontWeight: '800' }}>{fd(row.date)} · {row.journalNo}</Text><Text style={{ color: '#334155', fontSize: 12, marginTop: 2 }}>{row.reference} · {row.description}</Text></View><Text style={{ width: 110, textAlign: 'right', color: '#0F172A', fontSize: 12 }}>{row.debit ? m(row.debit) : '—'}</Text><Text style={{ width: 110, textAlign: 'right', color: '#0F172A', fontSize: 12 }}>{row.credit ? m(row.credit) : '—'}</Text><Text style={{ width: 130, textAlign: 'right', color: '#0F172A', fontSize: 12, fontWeight: '700' }}>{m(Math.abs(row.runningBalance))} {row.runningBalance < 0 ? 'Cr' : 'Dr'}</Text></View>)}
        {!accountLedger.rows.length ? <Text style={{ color: '#64748B', padding: 18, textAlign: 'center' }}>{label('No postings for this period.', 'এই সময়ে কোনো পোস্টিং নেই।')}</Text> : null}
      </View>
    </ScrollView> : viewAccount ? <Text style={{ color: '#64748B', paddingVertical: 22, textAlign: 'center' }}>{label('No ledger account found.', 'খতিয়ানে অ্যাকাউন্ট পাওয়া যায়নি।')}</Text> : <>
      <Field label={label('Account code (4 digits)', 'অ্যাকাউন্ট কোড (৪ সংখ্যা)')} value={code} onChange={value => setCode(value.replace(/\D/g, '').slice(0, 4))} num required /><Field label={label('Account name', 'অ্যাকাউন্টের নাম')} value={name} onChange={setName} required />
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6, marginVertical: 8 }}>{typesList.map(x => <TouchableOpacity key={x} onPress={() => { setType(x); if (!editId) setCode(suggestCode(x)); }} style={{ padding: 8, borderRadius: 16, backgroundColor: type === x ? typeColors[x].bg : '#E2E8F0', borderWidth: 1, borderColor: type === x ? typeColors[x].border : '#E2E8F0' }}><Text style={{ color: type === x ? typeColors[x].text : '#334155', fontWeight: '700' }}>{label(...typeNames[x])}</Text></TouchableOpacity>)}</View>
      <Btn label={label(editId ? 'Save changes' : 'Add account', editId ? 'পরিবর্তন সংরক্ষণ' : 'অ্যাকাউন্ট যোগ করুন')} onPress={() => { void create(); }} />
      <ScrollView horizontal showsHorizontalScrollIndicator style={{ marginTop: 12 }} contentContainerStyle={{ minWidth: isMobile ? 620 : '100%' }}>
        <View style={{ width: isMobile ? 620 : '100%', minWidth: 620 }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', paddingHorizontal: 10, minHeight: 38, backgroundColor: '#E2E8F0', borderRadius: 7 }}><Text style={{ flex: 1, color: '#475569', fontSize: 11, fontWeight: '900' }}>{label('ACCOUNT', 'অ্যাকাউন্ট')}</Text><Text style={{ width: 92, color: '#475569', fontSize: 11, fontWeight: '900' }}>{label('TYPE', 'ধরন')}</Text><Text style={{ width: 138, textAlign: 'right', color: '#475569', fontSize: 11, fontWeight: '900' }}>{label('CURRENT BALANCE', 'বর্তমান স্থিতি')}</Text><Text style={{ width: 116, textAlign: 'center', color: '#475569', fontSize: 11, fontWeight: '900' }}>{label('ACTIONS', 'অ্যাকশন')}</Text></View>
          <ScrollView style={{ marginTop: 5 }}>{typesList.map(accountType => {
            const groupRows = visibleRows.filter(account => account.type === accountType).sort((a, b) => {
              const aBalance = ledger?.accounts.find(account => account.code === a.code)?.netBalance ?? 0;
              const bBalance = ledger?.accounts.find(account => account.code === b.code)?.netBalance ?? 0;
              const aHasBalance = aBalance >= 0.01, bHasBalance = bBalance >= 0.01;
              return Number(bHasBalance) - Number(aHasBalance) || bBalance - aBalance || a.code.localeCompare(b.code);
            });
            if (!groupRows.length) return null;
            const tone = typeColors[accountType];
            return <View key={accountType} style={{ marginBottom: 10, borderWidth: 1, borderColor: tone.border, borderRadius: 9, overflow: 'hidden', backgroundColor: '#FFFFFF' }}>
              <View style={{ minHeight: 38, paddingHorizontal: 10, backgroundColor: tone.bg, flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' }}><Text style={{ color: tone.text, fontSize: 12, fontWeight: '900' }}>{label(...typeNames[accountType])}</Text><Text style={{ color: tone.text, fontSize: 11, fontWeight: '800' }}>{groupRows.length}</Text></View>
              {groupRows.map(a => {
                const linkedMoney = a.moneyAccountId ? moneyAccounts.find(account => account.id === a.moneyAccountId) : undefined;
                const ledgerAccount = ledger?.accounts.find(account => account.code === a.code);
                const balance = !ledger ? '…' : ledgerAccount ? `${m(ledgerAccount.netBalance)} ${ledgerAccount.balanceSide}` : `${m(0)} Dr`;
                const normalSide = a.type === 'asset' || a.type === 'expense' ? 'Dr' : 'Cr';
                const unusualBalance = !!ledgerAccount && ledgerAccount.netBalance > 0 && ledgerAccount.balanceSide !== normalSide;
                return <View key={a.id} style={{ flexDirection: 'row', alignItems: 'center', minHeight: 54, paddingHorizontal: 10, paddingVertical: 7, borderTopWidth: 1, borderTopColor: '#E2E8F0', gap: 8 }}>
                  <View style={{ flex: 1, minWidth: 0 }}><Text numberOfLines={1} style={{ color: a.active ? '#0F172A' : '#94A3B8', fontSize: 12, fontWeight: '800' }}>{a.code} · {a.name}</Text><Text numberOfLines={1} style={{ color: '#64748B', fontSize: 10, marginTop: 3 }}>{a.system ? label('System default', 'ডিফল্ট সিস্টেম') : label('Custom account', 'নিজস্ব অ্যাকাউন্ট')}{linkedMoney ? ` · ${label('Linked to', 'সংযুক্ত')}: ${linkedMoney.name}` : ''}{!a.active ? ` · ${label('Archived', 'আর্কাইভ করা')}` : ''}</Text></View>
                  <Text style={{ width: 92, color: tone.text, fontSize: 11, fontWeight: '800' }}>{label(...typeNames[a.type])}</Text>
                  <TouchableOpacity onPress={() => openLedger(a)} accessibilityRole="button" accessibilityLabel={`${label('Open general ledger for', 'সাধারণ খতিয়ান খুলুন')}: ${a.name}`} style={{ width: 138, alignItems: 'flex-end', paddingVertical: 7 }}><Text style={{ color: unusualBalance ? '#DC2626' : '#1D4ED8', fontSize: 12, fontWeight: '800', textDecorationLine: 'underline' }}>{balance}</Text></TouchableOpacity>
                  <View style={{ width: 116, flexDirection: 'row', justifyContent: 'center', gap: 9 }}><TouchableOpacity onPress={() => { setEditId(a.id); setCode(a.code); setName(a.name); setType(a.type); }}><Text style={{ color: '#1D4ED8', fontWeight: '700', fontSize: 12 }}>{label('Edit', 'সম্পাদনা')}</Text></TouchableOpacity>{!a.system && <TouchableOpacity onPress={() => { void api.updateChartAccount(a.id, { ...a, active: !a.active }).then(reload).catch(e => Alert.alert('Account', e.message)); }}><Text style={{ color: '#2563EB', fontWeight: '700', fontSize: 12 }}>{a.active ? label('Archive', 'আর্কাইভ') : label('Restore', 'ফিরিয়ে আনুন')}</Text></TouchableOpacity>}</View>
                </View>;
              })}
            </View>;
          })}</ScrollView>
        </View>
      </ScrollView>
    </>}
  </View></View></Modal>;
}

/** Add / edit one money account. Cash and Bank accounts only. */
export function AccountFormModal({ id, onClose }: { id?: string; onClose: () => void }) {
  const { t, lang, moneyAccounts, saveAccount, setAccountOpening } = useApp();
  const m = useMoney();
  const label = (bn: string, en: string) => lang === 'bn' ? bn : en;
  const cur = id ? moneyAccounts.find(a => a.id === id) : undefined;
  const [name, setName] = useState(cur?.name ?? '');
  const [type, setType] = useState<string>(cur?.type === 'bank' ? 'bank' : 'cash');
  const [opening, setOpening] = useState(cur ? String(cur.adjustedOpeningBalance ?? cur.openingBalance) : '');
  const [openingDate, setOpeningDate] = useState(cur?.openingDate ?? today());
  const [bankName, setBankName] = useState(cur?.bankName ?? '');
  const [accountNumber, setAccountNumber] = useState(cur?.accountNumber ?? '');
  const [branch, setBranch] = useState(cur?.branch ?? '');
  const [note, setNote] = useState(cur?.note ?? '');
  const [activeOn, setActiveOn] = useState(cur ? cur.active : true);
  const [busy, setBusy] = useState(false);
  const isBank = type === 'bank';

  const save = () => {
    if (!name.trim()) return showEntryError(lang, t('accountName'));
    if (busy) return;
    const dateValue = toEnDigits(openingDate).trim();
    if (!/^\d{4}-\d{2}-\d{2}$/.test(dateValue) || !Number.isFinite(Date.parse(dateValue)) || new Date(dateValue).toISOString().slice(0, 10) !== dateValue) {
      return showEntryError(lang, label('শুরুর তারিখ সঠিকভাবে দিন (YYYY-MM-DD)', 'Enter a valid opening date (YYYY-MM-DD)'));
    }
    setBusy(true);
    (async () => {
      try {
        const openingVal = opening.trim() === '' ? 0 : parseNum(opening);
        if (openingVal < 0) return showEntryError(lang, t('invalidAmount'));
        const payload = {
          name: name.trim(), type: (type === 'bank' ? 'bank' : 'cash') as AccountType,
          openingDate: dateValue,
          bankName: isBank ? bankName.trim() : '', accountNumber: isBank ? accountNumber.trim() : '',
          branch: isBank ? branch.trim() : '', mobileNumber: '',
          note: note.trim(), active: activeOn,
        };
        if (cur) {
          await saveAccount({ ...payload, id: cur.id });
          // Opening balance is changed through its own safe endpoint so
          // historical movements are never silently rewritten.
          // Update the single opening entry; the API folds any legacy opening
          // adjustments into it and retires those duplicate movements.
          await setAccountOpening(cur.id, openingVal, dateValue);
        } else {
          await saveAccount({ ...payload, openingBalance: openingVal, openingDate: dateValue });
        }
        Alert.alert(t('done'));
        onClose();
      } catch (e) {
        showEntryError(lang, e instanceof Error ? e.message : t('invalid'));
      } finally {
        setBusy(false);
      }
    })();
  };

  return (
    <DetailShell title={cur ? t('editAccount') : t('addAccount')} onClose={onClose}>
      <Card>
        <Field label={t('accountName')} value={name} onChange={setName} required />
        <RequiredLabel text={t('accountType')} required />
        <View style={{ flexDirection: 'row', gap: 12, marginVertical: 10 }}>
          {(['cash', 'bank'] as AccountType[]).map(ty => {
            const on = type === ty;
            return (
              <TouchableOpacity
                key={ty}
                onPress={() => setType(ty)}
                style={{
                  flex: 1,
                  paddingVertical: 12,
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderRadius: 12,
                  backgroundColor: on ? '#2563EB' : '#F1F5F9',
                  borderWidth: 1.5,
                  borderColor: on ? '#1D4ED8' : '#CBD5E1',
                }}
              >
                <Text style={{ color: on ? '#FFFFFF' : '#1E293B', fontSize: 16, fontWeight: '700' }}>
                  {methodName(ty, t)}
                </Text>
              </TouchableOpacity>
            );
          })}
        </View>
        <Field label={t('openingBalanceLabel')} value={opening} onChange={setOpening} num required />
        <DateField label={label('Opening date', 'Opening balance date')} value={openingDate} onChange={setOpeningDate} allowPast required />
        {isBank ? (
          <>
            <Field label={t('bankName')} value={bankName} onChange={setBankName} />
            <Field label={t('accountNumber')} value={accountNumber} onChange={setAccountNumber} />
            <Field label={t('branch')} value={branch} onChange={setBranch} />
          </>
        ) : null}
        <Field label={t('note')} value={note} onChange={setNote} />
        {cur ? (
          <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8, marginVertical: 8 }}>
            <Text style={{ flex: 1, fontSize: 15, color: color.text }}>{activeOn ? t('activeAccount') : t('inactiveAccount')}</Text>
            <Btn kind={activeOn ? 'ghost' : 'primary'} label={activeOn ? t('deactivateAccount') : t('activateAccount')} onPress={() => setActiveOn(v => !v)} />
          </View>
        ) : null}
        <Btn icon={icons.save} label={t('save')} onPress={save} />
        {busy ? <Muted>{t('wait')}</Muted> : null}
        <Btn kind="ghost" icon={icons.cancel} label={t('cancel')} onPress={onClose} />
      </Card>
    </DetailShell>
  );
}

/** One account: current balance + its own ledger, in plain shop language. */
export function AccountDetailModal({ id, onClose, onEdit }: { id: string; onClose: () => void; onEdit: () => void }) {
  const { t, lang, moneyAccounts, saveAccount, deleteAccount } = useApp();
  const m = useMoney(); const fd = useDateStr();
  // Account lifecycle: edit, deactivate/reactivate, and a delete that the API
  // only allows while there is no financial history at all.
  const [ask, setAsk] = useState<'delete' | 'deactivate' | null>(null);
  const [blocked, setBlocked] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [data, setData] = useState<{ account: (typeof moneyAccounts)[number]; movements: { id: string; date: string; direction: 'in' | 'out'; amount: number; sourceType: string; note?: string; transferNo?: string; counterpartyAccountId?: string; balance: number }[] } | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    api.moneyAccountDetail(id).then(d => { if (on) setData(d); }).catch(e => { if (on) setErr(e instanceof Error ? e.message : t('invalid')); });
    return () => { on = false; };
  }, [id]);
  const acc = data?.account;
  // History flags come from the backend (movements + both transfer sides).
  const local = moneyAccounts.find(a => a.id === id);
  const hasHistory = (acc?.hasHistory ?? local?.hasHistory) || (acc?.movementCount ?? local?.movementCount ?? 0) > 0 || (acc?.transferCount ?? local?.transferCount ?? 0) > 0;
  const setActive = async (next: boolean) => {
    if (!acc) return;
    setBusy(true);
    try {
      await saveAccount({ ...acc, active: next });
      setData(d => (d ? { ...d, account: { ...d.account, active: next } } : d));
      setAsk(null); setBlocked(null);
    } catch (e) {
      // Money still inside: keep it visible in the total instead of archiving.
      const code = (e as { code?: string })?.code;
      setBlocked(code === 'ACCOUNT_NOT_EMPTY' ? tp(lang, 'accountNotEmpty', { amount: m(acc.balance) })
        : e instanceof Error ? e.message : t('invalid'));
    } finally { setBusy(false); }
  };
  const doDelete = async () => {
    if (!acc) return;
    setBusy(true);
    try {
      await deleteAccount(acc.id);
      onClose();
    } catch (e) {
      const code = (e as { code?: string })?.code;
      const msg = e instanceof Error ? e.message : t('invalid');
      setAsk(null);
      if (code === 'ACCOUNT_HAS_HISTORY') setBlocked(t('accountHasHistory'));
      else if (code === 'ACCOUNT_HAS_OPENING') setBlocked(t('accountHasOpening'));
      else setBlocked(msg);
    } finally { setBusy(false); }
  };
  const nameOf = (aid?: string) => moneyAccounts.find(a => a.id === aid)?.name ?? '';
  const desc = (mv: { sourceType: string; transferNo?: string; counterpartyAccountId?: string; direction: string }) => {
    if (mv.sourceType === 'sale') return `${t('sale')} \u2022 ${t('collect')}`;
    if (mv.sourceType === 'purchase') return `${t('purchase')} \u2022 ${t('pay')}`;
    if (mv.sourceType === 'customerPayment') return t('collect');
    if (mv.sourceType === 'vendorPayment') return t('pay');
    if (mv.sourceType === 'expense') return t('expense');
    if (mv.sourceType === 'saleReturn') return t('saleReturnLabel2');
    if (mv.sourceType === 'purchaseReturn') return t('purchaseReturnLabel');
    if (mv.sourceType === 'transferOut') return `${t('transferMoney')} \u2192 ${nameOf(mv.counterpartyAccountId)}`;
    if (mv.sourceType === 'transferIn') return `${t('transferMoney')} \u2190 ${nameOf(mv.counterpartyAccountId)}`;
    if (mv.sourceType === 'deposit') return lang === 'bn' ? 'জমা' : 'Deposit';
    if (mv.sourceType === 'withdrawal') return lang === 'bn' ? 'উত্তোলন' : 'Withdrawal';
    if (mv.sourceType === 'openingAdjust') return t('openingMoney');
    return mv.sourceType;
  };
  // Confirmations swap the sheet body instead of stacking another RN Modal.
  const confirmBody = (body: string, confirmLabel: string, icon: React.ComponentProps<typeof AppIcon>['name'], run: () => void) => (
    <Card>
      <Text style={{ fontSize: 16, color: color.text, marginBottom: 12 }}>{body}</Text>
      <View style={{ flexDirection: 'row', gap: 8 }}>
        <View style={{ flex: 1 }}><Btn kind="ghost" label={t('cancel')} onPress={() => { setAsk(null); setBlocked(null); }} /></View>
        <View style={{ flex: 1 }}><Btn kind="danger" icon={icon} label={confirmLabel} onPress={run} /></View>
      </View>
    </Card>
  );
  if (ask === 'delete') {
    return (
      <DetailShell title={t('confirmDeleteAccount')} onClose={() => setAsk(null)}>
        {confirmBody(t('deleteAccountBody'), t('del'), icons.del, doDelete)}
      </DetailShell>
    );
  }
  if (ask === 'deactivate') {
    return (
      <DetailShell title={t('deactivateAccount')} onClose={() => setAsk(null)}>
        {confirmBody(acc && Math.round(acc.balance * 100) !== 0
          ? tp(lang, 'accountNotEmpty', { amount: m(acc.balance) })
          : t('inactiveAccountHint'), t('deactivateAccount'), icons.cancel, () => setActive(false))}
      </DetailShell>
    );
  }
  if (blocked) {
    return (
      <DetailShell title={t('inactiveAccount')} onClose={() => setBlocked(null)}>
        <Card>
          <Text style={{ fontSize: 16, color: color.text, marginBottom: 12 }}>{blocked}</Text>
          <Btn label={t('ok')} onPress={() => setBlocked(null)} />
        </Card>
      </DetailShell>
    );
  }
  return (
    <DetailShell title={acc?.name ?? t('accountHistory')} onClose={onClose}>
      <Card>
        <Muted>{t('accountBalanceLabel')}</Muted>
        <Text style={{ fontSize: 28, fontWeight: '700', color: color.primary }}>{m(acc?.balance ?? 0)}</Text>
        <Row left={t('openingMoney')} right={m(acc?.openingBalance ?? 0)} />
        <Row left={t('accountType')} right={methodName(acc?.type ?? 'cash', t)} />
        <View style={{ height: 6 }} />
        <SectionHead icon={icons.history}>{t('accountHistory')}</SectionHead>
        {err ? <Muted>{err}</Muted> : null}
        {!acc && !err ? <Muted>{t('wait')}</Muted> : null}
        {data?.movements.map(mv => (
          <Row key={mv.id} left={desc(mv)} sub={`${fd(mv.date)}${mv.transferNo ? ` \u2022 ${mv.transferNo}` : ''}`} right={`${mv.direction === 'in' ? '+' : '-'}${m(mv.amount)}`} neg={mv.direction === 'out'} />
        ))}
        {data && !data.movements.length ? <Empty /> : null}
        <View style={{ height: 8 }} />
        <Muted>{acc?.active === false ? t('inactiveAccount') : t('activeAccount')}</Muted>
        <View style={{ height: 8 }} />
        <Btn kind="ghost" icon={icons.edit} label={t('editAccount')} onPress={onEdit} />
        {acc?.active === false ? (
          <Btn kind="ghost" icon={icons.accounts} label={t('activateAccount')} onPress={() => setActive(true)} />
        ) : (
          <Btn kind="ghost" icon={icons.cancel} label={t('deactivateAccount')} onPress={() => setAsk('deactivate')} />
        )}
        {!hasHistory ? <Btn kind="danger" icon={icons.del} label={t('deleteAccount')} onPress={() => setAsk('delete')} /> : null}
        <Btn kind="ghost" icon={icons.cancel} label={t('close')} onPress={onClose} />
      </Card>
    </DetailShell>
  );
}

// Clickable balance row with trailing chevron.
function DueRow({ name, sub, amount, neg, icon, onPress }: {
  name: string; sub?: string; amount: string; neg?: boolean;
  icon: React.ComponentProps<typeof AppIcon>['name']; onPress: () => void;
}) {
  const fs = useFs(16, 14);
  return (
    <TouchableOpacity onPress={onPress} style={{ flexDirection: 'row', alignItems: 'center', paddingVertical: 10, borderBottomWidth: 1, borderBottomColor: color.line }}>
      <AppIcon name={icon} size={20} iconColor={color.muted} />
      <View style={{ flex: 1, marginLeft: 10 }}>
        <Text style={{ fontSize: fs, fontWeight: '600', color: color.text }}>{name}</Text>
        {sub ? <Muted>{sub}</Muted> : null}
      </View>
      <Text style={{ fontSize: fs, fontWeight: '600', color: neg ? color.red : color.primary }}>{amount}</Text>
      <AppIcon name={icons.chevR} size={22} iconColor={color.muted} />
    </TouchableOpacity>
  );
}

export function DetailShell({ title, onClose, children, footer, bodyScroll = true, maxHeightPct = '90%', overlay, fullScreen = false }: {
  title: string; onClose: () => void; children: React.ReactNode;
  /** Pinned to the bottom of the sheet; the body scrolls behind it. */
  footer?: React.ReactNode;
  /** Set false when the child manages its own single scroll area. */
  bodyScroll?: boolean;
  maxHeightPct?: number | `${number}%`;
  /** Dim strength behind the sheet; defaults keep the previous look. */
  overlay?: string;
  /** Expand the dialog edge-to-edge for dense tabular previews. */
  fullScreen?: boolean;
}) {
  const { isDesktop } = useBreakpoint();
  return (
    <Modal visible transparent animationType="fade" onRequestClose={onClose}>
      <View style={{ flex: 1, backgroundColor: fullScreen ? color.bg : (overlay ?? 'rgba(0,0,0,0.45)'), alignItems: fullScreen ? 'stretch' : 'center', justifyContent: fullScreen ? 'flex-start' : 'center', padding: fullScreen ? 0 : 12 }}>
        <View style={{ width: '100%', maxWidth: fullScreen ? undefined : (isDesktop ? (footer ? 640 : 560) : 560), height: fullScreen ? '100%' : undefined, maxHeight: fullScreen ? '100%' : maxHeightPct, backgroundColor: color.bg, borderRadius: fullScreen ? 0 : 16, overflow: 'hidden' }}>
          {/* fixed header */}
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 14, paddingRight: 4, backgroundColor: color.primary }}>
            <Text style={{ color: '#fff', fontSize: 18, fontWeight: '700', flex: 1 }} numberOfLines={1}>{title}</Text>
            <TouchableOpacity onPress={onClose} style={{ minHeight: 48, minWidth: 48, alignItems: 'center', justifyContent: 'center' }}>
              <AppIcon name={icons.cancel} size={22} iconColor="#fff" />
            </TouchableOpacity>
          </View>
          {/* scrollable body (single scroll container) */}
          {bodyScroll ? (
            <ScrollView style={{ padding: 14 }} contentContainerStyle={{ paddingBottom: 20 }} keyboardShouldPersistTaps="handled">
              {children}
            </ScrollView>
          ) : (
            <View style={{ flex: 1, minHeight: 0 }}>{children}</View>
          )}
          {/* fixed footer */}
          {footer ? <View style={{ borderTopWidth: 1, borderTopColor: color.line, backgroundColor: color.card, paddingHorizontal: 14, paddingTop: 8, paddingBottom: 12 }}>{footer}</View> : null}
        </View>
      </View>
    </Modal>
  );
}

function TxnItem({ it }: { it: DetailItem }) {
  const m = useMoney(); const mr = useMoneyExact(); const n = useNum();
  const { kg, label } = useUnitLabel();
  const u = it.unit as BagUnit;
  const per = it.enteredQty ? Math.round((it.qtyKg / it.enteredQty) * 100) / 100 : 0;
  const sub = u === 'kg'
    ? `${n(it.enteredQty)} ${kg} × ${mr(it.rate)}`
    : `${n(it.enteredQty)} ${label(u)} × ${n(per)} ${kg} = ${n(it.qtyKg)} ${kg} • ${mr(it.rate)}/${kg}`;
  return <Row left={it.productName} sub={sub} right={m(it.qtyKg * it.rate)} />;
}

function ServiceRow({ it }: { it: ServiceLine }) {
  const m = useMoney(); const mr = useMoneyExact(); const n = useNum();
  return <Row left={it.name} sub={`${n(it.qty)} × ${mr(it.rate)}`} right={m(it.amount)} />;
}

// Shared invoice assembly + print/share actions for saved transactions.
function useInvoice() {
  const business = useApp().business;
  const { t, lang, products, moneyAccounts, cTx, vTx, customers, vendors } = useApp(); const m = useMoney(); const mr = useMoneyExact(); const n = useNum(); const fd = useDateStr();
  const { kg } = useUnitLabel();
  const un: UnitNames = { kg, small: t('smallBag'), medium: t('mediumBag'), large: t('largeBag'), ton: t('ton') };
  const toDoc = (
    kind: 'sale' | 'purchase',
    d: SaleDetail | PurchaseDetail,
  ): InvData => {
    const isSale = kind === 'sale';
    const sd = d as SaleDetail, pd = d as PurchaseDetail;
    const party = isSale ? sd.customer : pd.vendor;
    const partyId = party?.id;
    const partySnapshot = partyId ? partyBalanceSnapshot(isSale ? cTx : vTx, partyId, d.id, (isSale ? customers : vendors).find(row => row.id === partyId)?.opening ?? 0) : undefined;
    const belowCostLoss = isSale
      ? sd.items.reduce((sum, item) => sum + Math.max(0, (item.unitCost ?? 0) - item.rate) * Math.max(0, item.qtyKg), 0)
      : 0;
    const paymentTotals = invoicePaymentAmount(d.payments, d.paid, d.total);
    const currentDue = partySnapshot && Math.round((partySnapshot.previousDue + d.total - paymentTotals.paid - savedExtraPaid(d)) * 100) / 100;
    const lines = d.items.map(it => {
      const columns = invoiceProductColumns(it, kgPerUnit(products.find(p => p.id === it.productId), 'medium'), n, mr);
      const quantity = unitDetail(it.unit, it.enteredQty, it.qtyKg, un, n);
      const price = `${columns.rate}/${lang === 'bn' ? 'বস্তা' : 'bag'}`;
      return { name: it.productName, detail: `${quantity} • ${price}`, ...columns, total: m(it.qtyKg * it.rate) };
    }).concat((d.services ?? []).map(s => invoiceServiceLine(s, n, mr, m)));
    return {
      no: (d.invoiceNo ?? '').toString(),
      date: fd(d.date),
      time: fmtTime(d.createdAt, lang === 'bn'),
      partyName: party?.name ?? t('cashSale'),
      partyMobile: localeDigits(party?.mobile, lang),
      lines,
      quantityTotals: invoiceQuantityTotals(lines, n),
      paid: m(paymentTotals.paid),
      ...tradeInvoiceSummary({ total: d.total, discount: d.discount ?? 0, otherExpense: isSale ? 0 : pd.otherExpense, otherExpenseInTotal: !isSale && pd.otherExpenseInTotal, due: paymentTotals.due, previousDue: partySnapshot?.previousDue, currentDue, extraPaid: savedExtraPaid(d) },
        savedInvoicePaidEntries(d, moneyAccounts), lang, mr, !isSale),
      payments: (d.payments ?? []).map(payment => ({
        transactionId: payment.transactionNo ?? payment.paymentNo ?? payment.id,
        date: payment.date ? fd(payment.date) : undefined,
        description: invoicePaymentDescription({ ...payment, contraCustomerName: payment.contraCustomerName ?? (isSale ? party?.name : undefined) }, lang),
        accountName: payment.accountName,
        amount: m(payment.amount),
      })).concat((d.extraPayments ?? []).map(payment => ({
        transactionId: payment.transactionNo ?? payment.paymentNo ?? payment.id,
        date: payment.date ? fd(payment.date) : undefined,
        description: lang === 'bn' ? 'পূর্বের বাকি / অগ্রিম জমা' : 'Previous due / advance',
        accountName: payment.accountName,
        amount: m(payment.amount),
      }))),
      next: d.nextDate ? fd(d.nextDate) : undefined,
      extra: belowCostLoss > 0 ? [{
        label: lang === 'bn' ? 'ক্রয়দরের নিচে বিক্রির লোকসান' : 'Loss on below-cost items',
        value: `-${m(belowCostLoss)}`,
        tone: 'loss',
      }] : undefined,
      labels: {
        shop: business.name,
        docTitle: isSale ? t('saleInvoice') : t('purchaseInvoice'),
        invoiceNo: t('invoiceNo'), date: t('date'), time: t('time'),
        partyLabel: isSale ? t('customer') : t('vendor'),
        mobile: t('mobile'), product: t('product'), qty: t('qty'), rate: lang === 'bn' ? 'দর (প্রতি বস্তা)' : 'Rate (per bag)',
        bags: lang === 'bn' ? 'বস্তা' : 'Bags', kg: lang === 'bn' ? 'কেজি' : 'KG',
        total: t('total'), paid: t('paid'), due: t('due'), payDate: t('payDate'), thanks: t('thanks'),
        previousDue: lang === 'bn' ? 'পূর্বের মোট বাকি' : 'Previous due', amount: lang === 'bn' ? 'পরিমাণ' : 'Amount', currentDue: lang === 'bn' ? 'সর্বমোট বাকি' : (isSale ? 'Current due' : 'Current payable'),
        paymentBreakdown: lang === 'bn' ? 'পেমেন্টের বিবরণ' : 'Payment breakdown', transactionId: lang === 'bn' ? 'লেনদেন আইডি' : 'Transaction ID', description: lang === 'bn' ? 'বিবরণ' : 'Description', account: lang === 'bn' ? 'অ্যাকাউন্ট' : 'Account',
        totalDue: lang === 'bn' ? 'মোট ইনভয়েস বাকি' : 'Invoice due', fullyPaid: lang === 'bn' ? 'সম্পূর্ণ পরিশোধিত' : 'Fully paid', transportPayment: lang === 'bn' ? 'পরিবহন পেমেন্ট' : 'Transport payment', advancePayment: lang === 'bn' ? 'অগ্রিম পেমেন্ট সমন্বয়' : 'Advance payment applied', invoicePayment: lang === 'bn' ? 'ইনভয়েস পেমেন্ট' : 'Invoice payment', purchaseInvoice: lang === 'bn' ? 'ক্রয় ইনভয়েস' : 'Purchase invoice', salesInvoice: lang === 'bn' ? 'বিক্রয় ইনভয়েস' : 'Sales invoice',
      },
    };
  };
  const fetchDoc = async (kind: 'sale' | 'purchase', id: string): Promise<InvData> => {
    const d = kind === 'sale' ? await api.saleDetail(id) : await api.purchaseDetail(id);
    return toDoc(kind, d);
  };
  // Open the print window synchronously (user gesture) so blockers allow it,
  // then fill it once the saved transaction loads.
  // Preview and Print share this one function, so there is a single document
  // rendering path and no duplicated preview markup. The window contains only
  // the document - never the app chrome.
  const openDoc = (kind: 'sale' | 'purchase', id: string, doPrint: boolean) => {
    if (typeof window === 'undefined') return;
    const w = window.open('', '_blank');
    if (w) w.document.write('<html><body>...</body></html>');
    fetchDoc(kind, id).then(
      doc => {
        if (!w || w.closed) return;
        w.document.open();
        w.document.write(buildInvoiceHTML(doc));
        w.document.close();
        w.focus();
        if (doPrint) w.print();
      },
      () => { if (w && !w.closed) w.close(); },
    );
  };
  const printTxn = (kind: 'sale' | 'purchase', id: string) => openDoc(kind, id, true);
  const previewTxn = (kind: 'sale' | 'purchase', id: string) => openDoc(kind, id, false);
  const shareTxn = (kind: 'sale' | 'purchase', id: string) => {
    fetchDoc(kind, id).then(
      doc => {
        try {
          const r = Share.share({ message: buildInvoiceText(doc) });
          if (r && typeof (r as Promise<unknown>).catch === 'function') (r as Promise<unknown>).catch(() => {});
        } catch (e) { /* share unavailable */ }
      },
      () => {},
    );
  };
  const condLabel = (c: string) => (c === 'damaged' ? t('damaged') : c === 'partial' ? t('partialDamaged') : t('good'));
  const reasonLabel = (r?: string) => {
    if (!r) return '';
    const map: Record<string, string> = { torn: t('dmgTorn'), wet: t('dmgWet'), pest: t('dmgPest'), spoiled: t('dmgSpoiled'), transport: t('dmgTransport'), other: t('exOther') };
    return map[r] ?? r;
  };
  const toRetDoc = (d: ReturnDetail): InvData => {
    const isSale = d.kind === 'sale';
    const returnParty = d.party;
    const returnPartyId = returnParty?.id;
    const returnSnapshot = returnPartyId ? partyBalanceSnapshot(isSale ? cTx : vTx, returnPartyId, d.id, (isSale ? customers : vendors).find(row => row.id === returnPartyId)?.opening ?? 0) : undefined;
    return {
      no: d.returnNo ?? '',
      date: fd(d.date),
      time: fmtTime(d.createdAt, lang === 'bn'),
      partyName: d.party?.name ?? (isSale ? t('cashSale') : ''),
      partyMobile: localeDigits(d.party?.mobile, lang),
      lines: d.items.map(it => {
        const bits = [unitDetail(it.unit, it.enteredQty, it.qtyKg, un, n), condLabel(it.condition)];
        if (it.condition === 'partial') bits.push(`${t('goodQty')}: ${n(it.goodKg)} ${kg}, ${t('dmgQty')}: ${n(it.damagedKg)} ${kg}`);
        if (it.damageReason) bits.push(`${t('dmgReason')}: ${reasonLabel(it.damageReason)}`);
        if (it.note) bits.push(it.note);
        bits.push(`${mr(it.rate)}/${kg}`);
        return { name: it.productName, detail: bits.join(' • '), total: m(it.amount) };
      }),
      total: m(d.totalAmount),
      balanceSummary: returnSnapshot ? { previousDue: m(returnSnapshot.previousDue), amount: m(returnSnapshot.amount), currentDue: m(returnSnapshot.currentDue) } : undefined,
      paid: '',
      due: '',
      hidePay: true,
      extra: [
        { label: t('origInvoice'), value: `${d.origInvoiceNo ?? ''}` },
        { label: t('settleHow'), value: d.settlement === 'refund' ? t('refundMoney') : (isSale ? t('keepCredit') : t('keepVendorCredit')) },
      ],
      labels: {
        shop: business.name,
        docTitle: `${isSale ? t('saleReturn') : t('purchaseReturn')} ${t('invoice')}`,
        invoiceNo: t('returnNo'), date: t('date'), time: t('time'),
        partyLabel: isSale ? t('customer') : t('vendor'),
        mobile: t('mobile'), product: t('product'), qty: t('qty'), rate: t('rate'),
        bags: lang === 'bn' ? 'বস্তা' : 'Bags', kg: lang === 'bn' ? 'কেজি' : 'KG',
        total: t('returnValue'), paid: t('paid'), due: t('due'), payDate: t('payDate'), thanks: t('thanks'),
        previousDue: lang === 'bn' ? 'আগের বাকি' : 'Previous due', amount: lang === 'bn' ? 'পরিমাণ' : 'Amount', currentDue: lang === 'bn' ? (isSale ? 'বর্তমান বাকি' : 'বর্তমান পাওনা') : (isSale ? 'Current due' : 'Current payable'),
        paymentBreakdown: lang === 'bn' ? 'পেমেন্টের বিবরণ' : 'Payment breakdown', transactionId: lang === 'bn' ? 'লেনদেন আইডি' : 'Transaction ID', description: lang === 'bn' ? 'বিবরণ' : 'Description', account: lang === 'bn' ? 'অ্যাকাউন্ট' : 'Account',
        totalDue: lang === 'bn' ? 'ইনভয়েস বাকি' : 'Invoice due', fullyPaid: lang === 'bn' ? 'সম্পূর্ণ পরিশোধিত' : 'Fully paid', transportPayment: lang === 'bn' ? 'পরিবহন পেমেন্ট' : 'Transport payment', advancePayment: lang === 'bn' ? 'অগ্রিম পেমেন্ট সমন্বয়' : 'Advance payment applied', invoicePayment: lang === 'bn' ? 'ইনভয়েস পেমেন্ট' : 'Invoice payment', purchaseInvoice: lang === 'bn' ? 'ক্রয় ইনভয়েস' : 'Purchase invoice', salesInvoice: lang === 'bn' ? 'বিক্রয় ইনভয়েস' : 'Sales invoice',
      },
    };
  };
  const printReturn = (id: string) => {
    if (typeof window === 'undefined') return;
    const w = window.open('', '_blank');
    if (w) w.document.write('<html><body>...</body></html>');
    api.returnDetail(id).then(
      d => {
        if (!w || w.closed) return;
        const doc = toRetDoc(d);
        w.document.open();
        w.document.write(buildInvoiceHTML(doc));
        w.document.close();
        w.focus();
        w.print();
      },
      () => { if (w && !w.closed) w.close(); },
    );
  };
  return { toDoc, fetchDoc, printTxn, previewTxn, shareTxn, toRetDoc, printReturn, condLabel, reasonLabel };
}

// Full saved-transaction invoice preview with Print / Share / Close.
export function InvoiceModal({ kind, id, onClose, onReturn, onBack, onEdit }: {
  kind: 'sale' | 'purchase'; id: string; onClose: () => void; onReturn?: () => void;
  onEdit?: () => void;
  /** Set when the document was opened from its module list: shows Back to list. */
  onBack?: () => void;
}) {
  const { t, lang, refresh } = useApp(); const m = useMoney(); const fd = useDateStr();
  const { fetchDoc, printTxn, previewTxn, shareTxn } = useInvoice();
  const [doc, setDoc] = useState<InvData | null>(null);
  const [rets, setRets] = useState<{ id: string; returnNo?: string; date: string; amount: number }[]>([]);
  const [extra, setExtra] = useState<{ discount?: number; payment?: TxnPayment; payments?: import('./api').InvoicePayment[] }>({});
  const [deleting, setDeleting] = useState(false);
  const [deleteError, setDeleteError] = useState('');
  const [confirmDelete, setConfirmDelete] = useState(false);
  const deleteInvoice = async () => {
    if (deleting) return;
    setDeleting(true); setDeleteError('');
    try {
      if (kind === 'sale') await api.deleteSale(id);
      else await api.deletePurchase(id);
      try { await refresh(); } catch {}
      onClose();
    } catch (error) {
      setDeleteError(error instanceof Error ? error.message : (lang === 'bn' ? 'ইনভয়েস মুছতে সমস্যা হয়েছে।' : 'Could not delete the invoice.'));
      setConfirmDelete(false);
    } finally { setDeleting(false); }
  };
  useEffect(() => {
    let on = true;
    fetchDoc(kind, id).then(d => { if (on) setDoc(d); }).catch(() => {});
    (kind === 'sale' ? api.saleDetail(id) : api.purchaseDetail(id)).then(
      d => {
        if (!on) return;
        const x = d as { returns?: typeof rets; discount?: number; payment?: TxnPayment; payments?: import('./api').InvoicePayment[] };
        setRets(x.returns ?? []);
        setExtra({ discount: x.discount, payment: x.payment ?? null, payments: x.payments ?? [] });
      },
      () => {},
    );
    return () => { on = false; };
  }, [kind, id]);
  return (
    <DetailShell title={doc ? `${doc.labels.docTitle} • ${doc.no}` : t('invoice')} onClose={onClose}>
      {!doc ? <ActivityIndicator size="large" color={color.primary} /> : (
        <View>
          {onBack ? (
            <TouchableOpacity onPress={onBack} accessibilityRole="button"
              accessibilityLabel={kind === 'sale' ? t('backToSales') : t('backToPurchases')}
              style={{ flexDirection: 'row', alignItems: 'center', gap: 8, alignSelf: 'flex-start', minHeight: 44, paddingRight: 8, marginBottom: 10 }}>
              <AppIcon name={icons.back} size={22} iconColor={color.primary} />
              <Text style={{ fontSize: 16, fontWeight: '600', color: color.primary }}>
                {kind === 'sale' ? t('backToSales') : t('backToPurchases')}
              </Text>
            </TouchableOpacity>
          ) : null}
          <Card>
            <Text style={{ fontSize: 20, fontWeight: '700', color: color.text, textAlign: 'center' }}>{doc.labels.shop}</Text>
            <Text style={{ fontSize: 16, fontWeight: '700', color: color.text, textAlign: 'center', marginBottom: 8 }}>{doc.labels.docTitle}</Text>
            <Row left={doc.labels.invoiceNo} right={doc.no} />
            <Row left={doc.labels.date} right={doc.date} />
            <Row left={doc.labels.time} right={doc.time} />
            <Row left={doc.labels.partyLabel} right={doc.partyName} />
            {doc.partyMobile ? <Row left={doc.labels.mobile} right={localeDigits(doc.partyMobile, lang)} /> : null}
          </Card>
          <Card>
            <InvoiceProductRow header cells={[doc.labels.product, doc.labels.bags ?? (lang === 'bn' ? 'বস্তা' : 'Bags'), doc.labels.kg ?? t('kg'), doc.labels.rate, doc.labels.total]} />
            {doc.lines.map((line, index) => (
              <InvoiceProductRow key={index} cells={[line.name, line.bags ?? '—', line.kg ?? '—', line.rate ?? '—', line.total]} />
            ))}
            {!doc.itemizedSummary && (extra.discount ?? 0) > 0 ? <Row left={t('discount')} right={`-${m(extra.discount!)}`} /> : null}
            {doc.quantityTotals ? (
              <>
                <InvoiceProductRow header cells={[doc.labels.total, doc.quantityTotals.bags, doc.quantityTotals.kg, '', doc.total]} />
                {doc.otherExpense ? <>
                  <InvoiceProductRow header cells={[doc.otherExpense.label, '', '', '', doc.otherExpense.amount]} />
                  <InvoiceProductRow header cells={[doc.labels.total, '', '', '', doc.otherExpense.total]} />
                </> : null}
              </>
            ) : <Row left={doc.labels.total} right={doc.total} />}
            {doc.itemizedSummary ? (
              <>
                {doc.paidRows?.map(row => <Row key={row.label} left={row.label} right={row.amount} />)}
                {doc.due ? <Row left={doc.labels.totalDue} right={doc.due} neg /> : null}
                {doc.advanceSummary?.previousDue ? <Row left={doc.labels.previousDue} right={doc.advanceSummary.previousDue} /> : null}
                {doc.advanceSummary ? <Row left={doc.advanceSummary.label} right={doc.advanceSummary.amount} /> : <>
                  {doc.balanceSummary?.previousDue ? <Row left={doc.labels.previousDue} right={doc.balanceSummary.previousDue} /> : null}
                  {doc.balanceSummary?.currentDue ? <Row left={doc.labels.currentDue} right={doc.balanceSummary.currentDue} neg /> : null}
                </>}
              </>
            ) : (
              <>
                <Row left={doc.labels.paid} right={doc.paid} />
                <Row left={doc.labels.due} right={doc.due} neg />
              </>
            )}
            {doc.next ? <Row left={doc.labels.payDate} right={doc.next} /> : null}
            {extra.payments?.map(p => (
              <Row key={p.id} left={p.advance ? (lang === 'bn' ? 'পার্টি পেমেন্ট সমন্বয়' : 'Party payment applied') : t('payment')}
                sub={[p.transactionNo ?? p.paymentNo ?? '', p.date ? fd(p.date) : '', p.accountName ?? '', invoicePaymentDescription({ ...p, contraCustomerName: p.contraCustomerName ?? (kind === 'sale' ? doc.partyName : undefined) }, lang)].filter(Boolean).join(' · ')} right={m(p.amount)} />
            ))}
          </Card>
          <Btn icon={icons.print} label={t('printInvoice')} onPress={() => printTxn(kind, id)} />
          <Btn kind="ghost" icon={icons.print} label={t('preview')} onPress={() => previewTxn(kind, id)} />
          <Btn kind="ghost" icon={icons.share} label={t('share')} onPress={() => shareTxn(kind, id)} />
          {onEdit && !rets.length ? <Btn kind="ghost" icon={icons.edit} label={t('edit')} onPress={onEdit} /> : null}
          {onEdit && !rets.length ? <Btn kind="danger" icon={icons.del} testID="delete-invoice" label={lang === 'bn' ? 'ইনভয়েস মুছুন' : 'Delete invoice'} onPress={() => { setDeleteError(''); setConfirmDelete(true); }} /> : null}
          {deleteError ? <Text accessibilityRole="alert" style={{ color: color.red, marginVertical: 8 }}>{deleteError}</Text> : null}
          {confirmDelete ? <Card>
            <Text style={{ fontSize: 17, fontWeight: '700', color: color.text, marginBottom: 6 }}>{lang === 'bn' ? 'ইনভয়েস মুছে ফেলবেন?' : 'Delete this invoice?'}</Text>
            <Text style={{ color: color.muted, marginBottom: 12 }}>{lang === 'bn'
              ? 'ইনভয়েসের স্টক ও পেমেন্ট সমন্বয় করা হবে এবং কাজটি লগে সংরক্ষিত হবে।'
              : 'Related stock and payment entries will be reversed, and this action will be recorded in the activity log.'}</Text>
            <Btn kind="danger" testID="confirm-delete-invoice" label={deleting ? (lang === 'bn' ? 'মুছছে…' : 'Deleting…') : (lang === 'bn' ? 'হ্যাঁ, মুছে ফেলুন' : 'Yes, delete invoice')} onPress={() => { void deleteInvoice(); }} />
            <Btn kind="ghost" label={lang === 'bn' ? 'বাতিল' : 'Cancel'} onPress={() => setConfirmDelete(false)} />
          </Card> : null}
          {rets.length ? (
            <Card>
              <SectionHead icon={icons.history}>{t('returns')}</SectionHead>
              {rets.map(r => <Row key={r.id} left={r.returnNo ?? ''} sub={fd(r.date)} right={m(r.amount)} />)}
            </Card>
          ) : null}
          {onReturn ? <Btn kind="ghost" icon={icons.add} label={t('doReturn')} onPress={onReturn} /> : null}
          <Btn kind="ghost" label={t('close')} onPress={onClose} />
          <Card><Text style={{ textAlign: 'center', color: color.muted }}>{doc.labels.thanks}</Text></Card>
        </View>
      )}
    </DetailShell>
  );
}

// Post-completion sheet: saved invoice number + total + Print/Close.
export function SuccessModal({ kind, invoiceNo, total, txnId, onClose }: {
  kind: 'sale' | 'purchase'; invoiceNo: string; total: number; txnId: string; onClose: () => void;
}) {
  const { t } = useApp(); const m = useMoney();
  const { printTxn } = useInvoice();
  return (
    <DetailShell title="" onClose={onClose}>
      <Card>
        <View style={{ alignItems: 'center', marginBottom: 8 }}>
          <AppIcon name={icons.done} size={44} iconColor={color.primary} />
        </View>
        <Text style={{ fontSize: 20, fontWeight: '700', color: color.text, textAlign: 'center', marginBottom: 12 }}>
          {kind === 'sale' ? t('saleDone') : t('purchaseDone')}
        </Text>
        <Row left={t('invoice')} right={invoiceNo} />
        <Row left={t('total')} right={m(total)} />
      </Card>
      <Btn icon={icons.print} label={t('printInvoice')} onPress={() => printTxn(kind, txnId)} />
      <Btn kind="ghost" label={t('close')} onPress={onClose} />
    </DetailShell>
  );
}

const refNo = (id: string) => id.slice(-4).toUpperCase();

export function ReceivableModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, lang } = useApp(); const m = useMoney(); const fd = useDateStr();
  const [d, setD] = useState<RecvDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    api.receivableDetail(id).then(r => { if (on) setD(r); }).catch(e => { if (on) setErr(e instanceof Error ? e.message : t('invalid')); });
    return () => { on = false; };
  }, [id]);
  return (
    <DetailShell title={d ? d.party.name : ''} onClose={onClose}>
      {!d ? (err ? <Muted>{err}</Muted> : <ActivityIndicator size="large" color={color.primary} />) : (
        <View>
          <Card>
            <Muted>{localeDigits(d.party.mobile, lang)}</Muted>
            <Text style={{ fontSize: 28, fontWeight: '700', color: d.balance > 0 ? '#C62828' : '#1B7F4B' }}>{m(Math.abs(d.balance))}</Text>
            <Muted>{d.balance < 0 ? (lang === 'bn' ? 'কাস্টমার অগ্রিম' : 'Customer advance') : t('currentDue')}</Muted>
            {d.opening > 0 ? <Row left={t('prevDue')} right={m(d.opening)} /> : null}
          </Card>
          {d.sales.map(s => (
            <Card key={s.id}>
              <SectionHead icon={icons.sale}>{t('sale')} {s.invoiceNo ?? `#${refNo(s.id)}`} • {fd(s.date)}</SectionHead>
              {s.items.map((it, i) => <TxnItem key={i} it={it} />)}
              {s.services?.map((it, i) => <ServiceRow key={`service-${i}`} it={it} />)}
              <Row left={t('total')} right={m(s.total)} />
              <Row left={t('paid')} right={m(s.paid)} />
              <Row left={t('due')} right={m(s.due)} neg={s.due > 0} />
              <Row left={t('status')} right={statusLabel(t, s)} />
            </Card>
          ))}
          {d.payments.length ? (
            <Card>
              <SectionHead icon={icons.collect}>{t('collect')}</SectionHead>
              {d.payments.map(p => <Row key={p.id} icon={icons.collect} left={t('payment')} sub={fd(p.date)} right={m(p.amount)} />)}
            </Card>
          ) : null}
          <Card>
            <Row left={t('totalSales')} right={m(d.totalSales)} />
            <Row left={t('totalPaid')} right={m(d.totalPaid)} />
            <Row left={d.balance < 0 ? (lang === 'bn' ? 'কাস্টমার অগ্রিম' : 'Customer advance') : t('currentDue')} right={m(Math.abs(d.balance))} neg={d.balance > 0} />
          </Card>
        </View>
      )}
    </DetailShell>
  );
}

export function PayableModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, lang } = useApp(); const m = useMoney(); const fd = useDateStr();
  const [d, setD] = useState<PayDetail | null>(null);
  const [err, setErr] = useState<string | null>(null);
  useEffect(() => {
    let on = true;
    api.payableDetail(id).then(r => { if (on) setD(r); }).catch(e => { if (on) setErr(e instanceof Error ? e.message : t('invalid')); });
    return () => { on = false; };
  }, [id]);
  return (
    <DetailShell title={d ? d.party.name : ''} onClose={onClose}>
      {!d ? (err ? <Muted>{err}</Muted> : <ActivityIndicator size="large" color={color.primary} />) : (
        <View>
          <Card>
            <Muted>{localeDigits(d.party.mobile, lang)}</Muted>
            <Text style={{ fontSize: 28, fontWeight: '700', color: d.balance > 0 ? '#C62828' : '#1B7F4B' }}>{m(Math.abs(d.balance))}</Text>
            <Muted>{d.balance < 0 ? (lang === 'bn' ? 'সরবরাহকারী অগ্রিম' : 'Supplier advance') : t('currentPayable')}</Muted>
            {d.opening > 0 ? <Row left={t('prevDue')} right={m(d.opening)} /> : null}
          </Card>
          {d.purchases.map(p => (
            <Card key={p.id}>
              <SectionHead icon={icons.purchase}>{t('purchase')} {p.invoiceNo ?? `#${refNo(p.id)}`} • {fd(p.date)}</SectionHead>
              {p.items.map((it, i) => <TxnItem key={i} it={it} />)}
              {p.services?.map((it, i) => <ServiceRow key={`service-${i}`} it={it} />)}
              <Row left={t('total')} right={m(p.total)} />
              <Row left={t('paid')} right={m(p.paid)} />
              <Row left={t('due')} right={m(p.due)} neg={p.due > 0} />
              <Row left={t('status')} right={statusLabel(t, p)} />
            </Card>
          ))}
          {d.payments.length ? (
            <Card>
              <SectionHead icon={icons.pay}>{t('pay')}</SectionHead>
              {d.payments.map(p => <Row key={p.id} icon={icons.pay} left={t('payment')} sub={fd(p.date)} right={m(p.amount)} />)}
            </Card>
          ) : null}
          <Card>
            <Row left={t('totalPurchase')} right={m(d.totalPurchase)} />
            <Row left={t('totalPaid')} right={m(d.totalPaid)} />
            <Row left={d.balance < 0 ? (lang === 'bn' ? 'সরবরাহকারী অগ্রিম' : 'Supplier advance') : t('currentPayable')} right={m(Math.abs(d.balance))} neg={d.balance > 0} />
          </Card>
        </View>
      )}
    </DetailShell>
  );
}

// ---------------------------------------------------------------------
// Accounts KPI cards: clickable tiles + one shared detail/preview/print view
// ---------------------------------------------------------------------

export type KpiKind = 'sales' | 'collect' | 'cogs' | 'expense' | 'profit' | 'recv' | 'pay';

export type KpiPeriod = {
  label: string;
  inPeriod: (d: string) => boolean;
  isCurrent: boolean; // true when the filter is today
};

const SHOP_NAME = '\u099a\u09be\u09b2\u09c7\u09b0 \u0986\u09a1\u09bc\u09cd\u09b0\u09a4';

/** Whole-card tap target with subtle hover/press feedback. */
function KpiTile({ label, value, neg, onPress }: { label: string; value: string; neg?: boolean; onPress: () => void }) {
  const [hover, setHover] = useState(false);
  const fs = useFs(20, 18);
  return (
    <Pressable
      onPress={onPress}
      onHoverIn={() => setHover(true)}
      onHoverOut={() => setHover(false)}
      accessibilityRole="button"
      style={({ pressed }) => ({
        borderRadius: 12,
        borderWidth: 1.5,
        borderColor: pressed || hover ? color.primary : 'transparent',
        backgroundColor: pressed || hover ? '#F1F7F3' : 'transparent',
        paddingVertical: 8,
        paddingHorizontal: 8,
        minHeight: 56,
        justifyContent: 'center',
        cursor: 'pointer',
      })}
    >
      <Muted>{label}</Muted>
      <Text style={{ fontSize: fs, fontWeight: '700', color: neg ? color.red : color.primary }}>{value}</Text>
    </Pressable>
  );
}

/**
 * Builds the report rows. Every total comes from the canonical source that the
 * matching card already uses, so Detail = Preview = Print = Card.
 */
function useKpiReport(kind: KpiKind, period: KpiPeriod, fin: PeriodFinance | null, kpiTotal: number, collectTotal: number, dueTotal: number, payTotal: number) {
  const { t, lang, sales, returns, cTx, expenses, customers, vendors, bal } = useApp();
  const m = useMoney(); const fd = useDateStr();
  // One pure builder: the same function feeds Detail, Preview and Print, so
  // the three can never disagree.
  const build = React.useCallback((): ReportDoc => {
    const printedAt = printedAtStamp(lang === 'bn');
    const base = { language: lang, shop: SHOP_NAME, period: period.label, printedAt, printLabel: t('print'), closeLabel: t('cancel') };
    const inP = period.inPeriod;

    if (kind === 'recv' || kind === 'pay') {
      const isC = kind === 'recv';
      const list = (isC ? customers : vendors)
        .map(p => ({ p, b: bal(isC ? 'c' : 'v', p.id).balance }))
        .filter(x => x.b > 0)
        .sort((a, b2) => b2.b - a.b);
      const total = isC ? dueTotal : payTotal;
      return {
        ...base,
        title: isC ? t('recvDetail') : t('payDetail'),
        meta: [{ label: t('accounts'), value: t('currentBalanceNote') }],
        sections: [{ rows: list.map(x => ({
          label: x.p.name,
          sub: [localeDigits(x.p.mobile, lang), x.p.next ? `${t('nextDate')}: ${fd(x.p.next)}` : ''].filter(Boolean).join(' \u2022 '),
          right: m(x.b), neg: true,
        })) }],
        total: { label: isC ? t('totalDue') : t('totalPayable'), value: m(total), neg: true },
      };
    }

    if (kind === 'collect') {
      const rows = cTx.filter(x => x.kind === 'payment' && inP(x.date))
        .map(x => ({
          label: x.partyId === 'cash' ? t('cashSaleRow') : (customers.find(c => c.id === x.partyId)?.name ?? ''),
          sub: [fd(x.date), x.method ? methodName(x.method as MoneyMethod, t) : '', x.saleId ? (sales.find(s => s.id === x.saleId)?.invoiceNo ?? '') : '', x.note ?? ''].filter(Boolean).join(' \u2022 '),
          right: m(x.amount),
        }))
        .sort((a, b2) => (a.sub < b2.sub ? 1 : -1));
      return {
        ...base,
        title: t('collectDetail'),
        sections: [{ title: t('fCollect'), rows: rows.length ? rows : [{ label: t('empty'), right: '' }] }],
        total: { label: t('totalPaid'), value: m(collectTotal) },
      };
    }

    if (kind === 'expense') {
      const rows = expenses.filter(e => inP(e.date)).map(e => ({
        label: e.stockAdjustment ? (lang === 'bn' ? 'স্টক সমন্বয়' : 'Inventory adjustment') : e.category === 'other' && e.customName ? e.customName : t(exKey(e.category)),
        sub: [fd(e.date), e.method ? methodName(e.method, t) : '', e.note ?? ''].filter(Boolean).join(' \u2022 '),
        right: m(e.amount), neg: true,
      }));
      return {
        ...base,
        title: t('expenseDetail'),
        sections: [{ rows: rows.length ? rows : [{ label: t('empty'), right: '' }] }],
        total: { label: t('expense'), value: m(fin?.expense ?? 0), neg: true },
      };
    }

    if (kind === 'cogs') {
      const inv = (sales.filter(x => inP(x.date)) || []).map(x => ({
        label: x.invoiceNo ?? t('sale'),
        sub: [fd(x.date), customers.find(c => c.id === x.customerId)?.name ?? t('cashSaleRow')].filter(Boolean).join(' \u2022 '),
        right: m(x.cogs ?? 0), neg: true,
      }));
      return {
        ...base,
        title: t('cogsDetail'),
        meta: [{ label: t('cogs'), value: t('stockValueFrom') }],
        sections: [
          {
            rows: [
              { label: t('openingStock'), right: m(fin?.openingStockValue ?? 0) },
              { label: `(+)${t('purchase')}`, right: m(fin?.purchase ?? 0) },
              { label: `(-)${t('purchaseReturnLabel')}`, right: m(fin?.purchaseReturn ?? 0), neg: true },
              { label: `(-)${t('closingStock')}`, right: m(fin?.closingStockValue ?? 0), neg: true },
              { label: t('cogs'), right: m(fin?.cogs ?? 0), neg: true, bold: true },
            ],
          },
          { title: t('totalSales'), rows: inv.length ? inv : [{ label: t('empty'), right: '' }] },
        ],
        total: { label: t('cogs'), value: m(fin?.cogs ?? 0), neg: true },
      };
    }

    if (kind === 'profit') {
      const f = fin;
      const rows: ReportRow[] = f ? [
        { label: t('totalSales'), right: m(f.sales) },
        { label: `(-)${t('salesReturnLabel')}`, right: m(f.salesReturn), neg: true },
        { label: t('netSalesLabel'), right: m(f.netSales), bold: true },
        { label: t('openingStock'), right: m(f.openingStockValue) },
        { label: `(+)${t('purchase')}`, right: m(f.purchase) },
        { label: `(-)${t('purchaseReturnLabel')}`, right: m(f.purchaseReturn), neg: true },
        { label: `(-)${t('closingStock')}`, right: m(f.closingStockValue), neg: true },
        { label: t('cogs'), right: m(f.cogs), neg: true, bold: true },
        { label: t('grossProfit'), right: m(f.grossProfit), bold: true },
        { label: `(-)${t('expense')}`, right: m(f.expense), neg: true },
        { label: t('netProfitLabel'), right: m(f.netProfit), bold: true, neg: f.netProfit < 0 },
      ] : [];
      return {
        ...base,
        title: t('profitDetail'),
        sections: [{ rows: rows.length ? rows : [{ label: t('empty'), right: '' }] }],
        total: { label: t('netProfitLabel'), value: m(f?.netProfit ?? 0), neg: (f?.netProfit ?? 0) < 0 },
        note: t('stockValueFrom'),
      };
    }

    // sales
    const saleRows = sales.filter(x => inP(x.date)).map(x => ({
      label: x.invoiceNo ?? t('sale'),
      sub: [fd(x.date), customers.find(c => c.id === x.customerId)?.name ?? t('cashSaleRow')].filter(Boolean).join(' \u2022 '),
      right: m(x.total),
    }));
    const retRows = returns.filter(r => r.kind === 'sale' && inP(r.date)).map(r => ({
      label: r.returnNo ?? t('ret'),
      sub: fd(r.date),
      right: m(r.amount), neg: true,
    }));
    return {
      ...base,
      title: t('salesDetail'),
      sections: [
        { title: t('totalSales'), rows: saleRows.length ? saleRows : [{ label: t('empty'), right: '' }] },
        { title: t('salesReturnLabel'), rows: retRows.length ? retRows : [{ label: t('empty'), right: '' }] },
      ],
      total: { label: t('netSalesLabel'), value: m(kpiTotal) },
    };
  }, [kind, period.label, period.inPeriod, fin, kpiTotal, collectTotal, dueTotal, payTotal, t, m, fd, lang, sales, returns, cTx, expenses, customers, vendors, bal]);
  return build;
}

/** Detail + Preview + Print for one KPI. Totals come from the card itself. */
/**
 * KPI report sheet.
 *
 * Exactly ONE sheet is mounted. Inside it there are exactly two views -
 * detail and preview - and only one of them is ever rendered at a time, so a
 * report can never appear twice. The layout is fixed header / scrolling body /
 * fixed footer, so long lists scroll instead of stretching the page, and the
 * total plus the actions stay reachable without scrolling.
 */
export function KpiDetailModal({ kind, period, fin, kpiTotal, collectTotal, dueTotal, payTotal, onClose }: {
  kind: KpiKind; period: KpiPeriod; fin: PeriodFinance | null;
  kpiTotal: number; collectTotal: number; dueTotal: number; payTotal: number;
  onClose: () => void;
}) {
  const { t } = useApp();
  const build = useKpiReport(kind, period, fin, kpiTotal, collectTotal, dueTotal, payTotal);
  const doc = React.useMemo(build, [build]);
  const [mode, setMode] = useState<'detail' | 'preview'>('detail');
  // Any sheet-level state is discarded when the sheet closes, so reopening
  // always starts from the detail view with no leftovers.
  useEffect(() => { setMode('detail'); }, [kind]);

  const rowCount = doc.sections.reduce((a, sec) => a + sec.rows.length, 0);

  const footer = (
    <View>
      {doc.total ? (
        <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingBottom: 8 }}>
          <Text style={{ fontSize: 16, fontWeight: '700', color: color.text }}>{doc.total.label}</Text>
          <Text style={{ fontSize: 18, fontWeight: '700', color: doc.total.neg ? color.red : color.primary }}>{doc.total.value}</Text>
        </View>
      ) : null}
      <View style={{ flexDirection: 'row', gap: 8 }}>
        {mode === 'detail' ? (
          <>
            <View style={{ flex: 1 }}><Btn kind="ghost" icon={icons.search} label={t('preview')} onPress={() => setMode('preview')} /></View>
            <View style={{ flex: 1 }}><Btn kind="ghost" icon={icons.print} label={t('print')} onPress={() => printReport(doc)} /></View>
            <View style={{ flex: 1 }}><Btn kind="ghost" icon={icons.cancel} label={t('close')} onPress={onClose} /></View>
          </>
        ) : (
          <>
            <View style={{ flex: 1 }}><Btn kind="ghost" icon={icons.back} label={t('back')} onPress={() => setMode('detail')} /></View>
            <View style={{ flex: 1 }}><Btn icon={icons.print} label={t('print')} onPress={() => printReport(doc)} /></View>
          </>
        )}
      </View>
    </View>
  );

  return (
    <DetailShell
      title={mode === 'detail' ? doc.title : `${doc.title} \u2014 ${t('preview')}`}
      onClose={onClose}
      bodyScroll={false}
      maxHeightPct="86%"
      overlay="rgba(0,0,0,0.62)"
      footer={footer}
    >
      {/* the single scrollable region of the sheet */}
      <ScrollView
        style={{ flex: 1 }}
        contentContainerStyle={{ padding: 14, paddingBottom: 16 }}
        keyboardShouldPersistTaps="handled"
      >
        <View style={{ backgroundColor: color.card, borderRadius: 14, paddingHorizontal: 14, paddingTop: 10, paddingBottom: 6 }}>
          <Text style={{ fontSize: 15, fontWeight: '700', color: color.text }}>{SHOP_NAME}</Text>
          <Text style={{ fontSize: 14, color: color.muted }}>{doc.period}</Text>
          {(doc.meta ?? []).map((x, i) => (
            <Text key={i} style={{ fontSize: 13, color: color.muted }}>{`${x.label}: ${x.value}`}</Text>
          ))}
          {mode === 'preview' && rowCount > 0 ? <Muted>{`${rowCount} \u099f\u09be`}</Muted> : null}
        </View>
        <View style={{ height: 10 }} />
        {doc.sections.map((sec, si) => (
          <View key={si} style={{ backgroundColor: color.card, borderRadius: 14, paddingHorizontal: 14, paddingVertical: 4, marginBottom: 10 }}>
            {sec.title ? <SectionHead icon={icons.history}>{sec.title}</SectionHead> : null}
            {sec.rows.map((r, ri) => (
              <Row key={ri} left={r.label} sub={r.sub} right={r.right} neg={r.neg} />
            ))}
          </View>
        ))}
        {doc.note && mode === 'detail' ? <Muted>{doc.note}</Muted> : null}
      </ScrollView>
    </DetailShell>
  );
}

/**
 * The canonical profit breakdown, in shop-friendly words. Every number comes
 * from the backend finance service; nothing here is derived or plugged.
 */
export function ProfitBreakdown({ f, onOpenCogs }: { f: PeriodFinance; onOpenCogs?: () => void }) {
  const { t } = useApp(); const m = useMoney();
  const line = (label: string, value: number, neg?: boolean) => (
    <Row left={label} right={m(value)} neg={neg} />
  );
  const total = (label: string, value: number) => (
    <View style={{ borderTopWidth: 1, borderTopColor: color.line, marginTop: 4, paddingTop: 4 }}>
      <Text style={{ fontSize: 15, fontWeight: '700', color: color.primary, lineHeight: 24 }}>{label}</Text>
      <Text style={{ fontSize: 16, fontWeight: '700', color: value < 0 ? color.red : color.primary, textAlign: 'right' }}>{m(value)}</Text>
    </View>
  );
  return (
    <View>
      {line(t('totalSales'), f.sales)}
      {f.salesReturn ? line(`(${t('salesReturnLabel')})`, f.salesReturn, true) : null}
      {total(t('netSalesLabel'), f.netSales)}
      <View style={{ height: 10 }} />
      {onOpenCogs ? (
        <TouchableOpacity onPress={onOpenCogs}><Row icon={icons.calc} left={t('cogs')} right={m(f.cogs)} neg={f.cogs > 0} /></TouchableOpacity>
      ) : line(t('cogs'), f.cogs, f.cogs > 0)}
      <Muted>{`${t('openingStock')} ${m(f.openingStockValue)} \u2022 (${t('purchase')} ${m(f.purchase)}) \u2022 (${t('purchaseReturnLabel')} ${m(f.purchaseReturn)}) \u2022 (${t('closingStock')} ${m(f.closingStockValue)})`}</Muted>
      <View style={{ height: 10 }} />
      {total(t('grossProfit'), f.grossProfit)}
      {line(`(${t('expense')})`, f.expense, f.expense > 0)}
      {total(t('netProfitLabel'), f.netProfit)}
    </View>
  );
}

export function More({ go }: { go: Nav }) {
  const { t, lang, setLang } = useApp();
  const items = [
    { k: 'products' as const, icon: icons.products },
    { k: 'customers' as const, icon: icons.customers },
    { k: 'vendors' as const, icon: icons.vendors },
    { k: 'stock' as const, icon: icons.stock },
    { k: 'collect' as const, icon: icons.collect },
    { k: 'pay' as const, icon: icons.pay },
    { k: 'trash' as const, icon: icons.del },
    { k: 'ret' as const, r: 'return' as const, icon: icons.ret },
  ];
  return <Screen>
    <RGrid mobile={1} tablet={2} desktop={2}>
      {items.map(it => <Btn key={it.k} kind="ghost" icon={it.icon} label={t(it.k)} onPress={() => go('r' in it ? it.r! : it.k)} />)}
    </RGrid>
    {/* Opening balances and accounts are managed in Bank & Cash, not here. */}
    <Card><SectionHead icon={icons.language}>{t('language')}</SectionHead><View style={{ flexDirection: 'row', gap: 8 }}>
      <View style={{ flex: 1 }}><Btn kind={lang === 'bn' ? 'primary' : 'ghost'} label="বাংলা" onPress={() => setLang('bn')} /></View>
      <View style={{ flex: 1 }}><Btn kind={lang === 'en' ? 'primary' : 'ghost'} label="English" onPress={() => setLang('en')} /></View></View></Card></Screen>;
}

const TRASH_DAYS = 30;
const remainDays = (deletedAt: string) =>
  Math.max(0, TRASH_DAYS - Math.floor((Date.now() - new Date(deletedAt).getTime()) / 86400000));

export function Trash() {
  const { t, lang } = useApp(); const fd = useDateStr(); const n = useNum();
  const [items, setItems] = useState<TrashItem[]>([]);
  const [f, setF] = useState<'all' | TrashItem['kind']>('all');
  const load = async () => {
    try { setItems(await api.trashList()); }
    catch (e) { Alert.alert(e instanceof Error ? e.message : t('invalid')); }
  };
  useEffect(() => { load(); }, []);
  const shown = items.filter(i => f === 'all' || i.kind === f);
  const expired = items.filter(i => remainDays(i.deletedAt) <= 0);
  const kindName = (k: TrashItem['kind']) => (k === 'product' ? t('products') : k === 'customer' ? t('customers') : k === 'vendor' ? t('vendors') : t('expense'));
  const restore = (it: TrashItem) => {
    (async () => {
      try { await api.trashRestore(it.kind, it.id); load(); }
      catch (e) { Alert.alert(e instanceof Error ? e.message : t('invalid')); }
    })();
  };
  const purgeAll = () => Alert.alert(t('sure'), t('purgeExpired'), [{ text: t('cancel') }, {
    text: t('purgeExpired'), onPress: () => {
      (async () => {
        try { await api.trashPurgeExpired(); load(); }
        catch (e) { Alert.alert(e instanceof Error ? e.message : t('invalid')); }
      })();
    },
  }]);
  return (
    <Screen>
      <PageHeader
        title={t('trash')}
        
        icon={icons.del}
        liveTag={lang === 'bn' ? 'রিসাইকেল' : 'Recycle'}
        actions={
          expired.length ? (
            <TouchableOpacity
              onPress={purgeAll}
              style={{
                flexDirection: 'row',
                alignItems: 'center',
                gap: 6,
                backgroundColor: 'rgba(239, 68, 68, 0.85)',
                paddingHorizontal: 14,
                paddingVertical: 9,
                borderRadius: 10,
                borderTopWidth: 1,
                borderTopColor: 'rgba(255, 255, 255, 0.45)',
                borderBottomWidth: 2,
                borderBottomColor: 'rgba(0, 0, 0, 0.25)',
                ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
              }}
              activeOpacity={0.85}
            >
              <AppIcon name={icons.del} size={16} iconColor="#FFFFFF" />
              <Text style={{ color: '#FFFFFF', fontSize: 13, fontWeight: '800' }}>{t('purgeExpired')}</Text>
            </TouchableOpacity>
          ) : null
        }
      />
      <Chips
        items={[{ id: 'all', name: t('all') }, { id: 'product', name: t('products') }, { id: 'customer', name: t('customers') }, { id: 'vendor', name: t('vendors') }, { id: 'expense', name: t('expense') }]}
        value={f}
        onPick={id => setF(id as typeof f)}
      />
      <RGrid mobile={1} tablet={2} desktop={3}>
        {shown.length ? shown.map(it => {
          const rem = remainDays(it.deletedAt);
          return (
            <Card key={`${it.kind}:${it.id}`}>
              <Title>{it.name}</Title>
              <Muted>{kindName(it.kind)}</Muted>
              <Row left={t('deletedOn')} right={fd(it.deletedAt.slice(0, 10))} />
              <Row left={rem > 0 ? tp(lang, 'daysLeft', { n: n(rem) }) : t('expired')} right="" />
              <Btn kind="ghost" icon={icons.history} label={t('restore')} onPress={() => restore(it)} />
            </Card>
          );
        }) : <Card><Empty /></Card>}
      </RGrid>
    </Screen>
  );
}

// Return detail + printable receipt.
export function ReturnModal({ id, onClose }: { id: string; onClose: () => void }) {
  const { t, lang } = useApp(); const m = useMoney(); const n = useNum(); const fd = useDateStr();
  const { printReturn, condLabel, reasonLabel } = useInvoice();
  const [d, setD] = useState<ReturnDetail | null>(null);
  useEffect(() => {
    let on = true;
    api.returnDetail(id).then(r => { if (on) setD(r); }).catch(() => {});
    return () => { on = false; };
  }, [id]);
  if (!d) {
    return (
      <DetailShell title={t('ret')} onClose={onClose}>
        <ActivityIndicator size="large" color={color.primary} />
      </DetailShell>
    );
  }
  const isSale = d.kind === 'sale';
  return (
    <DetailShell title={`${isSale ? t('saleReturn') : t('purchaseReturn')} • ${d.returnNo ?? ''}`} onClose={onClose}>
      <Card>
        <Row left={t('returnNo')} right={d.returnNo ?? ''} />
        <Row left={t('origInvoice')} right={d.origInvoiceNo ?? ''} />
        <Row left={t('date')} right={fd(d.date)} />
        <Row left={isSale ? t('customer') : t('vendor')} right={d.party?.name ?? (isSale ? t('cashSale') : '')} />
        {d.party?.mobile ? <Row left={t('mobile')} right={localeDigits(d.party.mobile, lang)} /> : null}
      </Card>
      <Card>
        {d.items.map((it, i) => (
          <Row
            key={i}
            left={it.productName}
            sub={`${unitDetail(it.unit, it.enteredQty, it.qtyKg, { kg: t('kg'), small: t('smallBag'), medium: t('mediumBag'), large: t('largeBag'), ton: t('ton') }, n)} • ${condLabel(it.condition)}${it.condition === 'partial' ? ` (${t('goodQty')}: ${n(it.goodKg)}, ${t('dmgQty')}: ${n(it.damagedKg)})` : ''}${it.damageReason ? ` • ${reasonLabel(it.damageReason)}` : ''}${it.note ? ` • ${it.note}` : ''}`}
            right={m(it.amount)}
          />
        ))}
        <Row left={t('returnValue')} right={m(d.totalAmount)} />
        <Row left={t('settleHow')} right={d.settlement === 'refund' ? t('refundMoney') : (isSale ? t('keepCredit') : t('keepVendorCredit'))} />
        {d.settlement === 'refund' ? <Row left={t('paid')} right={m(d.refundAmount)} /> : null}
      </Card>
      <Btn icon={icons.print} label={t('printInvoice')} onPress={() => printReturn(d.id)} />
      <Btn kind="ghost" label={t('close')} onPress={onClose} />
    </DetailShell>
  );
}


type RetLine = {
  lineId: string; productId: string; productName: string;
  origUnit: string; origEntered: number; origKg: number; rate: number;
  bags: { small: number; medium: number; large: number };
  remaining: number;
  checked: boolean; unit: string; qv: string; manual: string;
  cond: 'good' | 'damaged' | 'partial'; good: string; dmg: string;
  reason: string; note: string; source: 'available' | 'damaged';
};

const RET_UNITS = ['kg', 'small', 'medium', 'large', 'ton', 'others'];
const RET_CONDS = ['good', 'damaged', 'partial'];
const RET_REASONS = ['torn', 'wet', 'pest', 'spoiled', 'transport', 'other'];

function MiniChips({ options, value, onPick }: { options: { id: string; label: string }[]; value: string; onPick: (id: string) => void }) {
  return (
    <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8, marginVertical: 6 }}>
      {options.map(o => (
        <TouchableOpacity key={o.id} onPress={() => onPick(o.id)} style={{ paddingHorizontal: 14, minHeight: 44, justifyContent: 'center', borderRadius: 22, backgroundColor: value === o.id ? color.primary : color.primaryLight }}>
          <Text style={{ color: value === o.id ? '#fff' : color.text, fontSize: 15, fontWeight: value === o.id ? '700' : '400' }}>{o.label}</Text>
        </TouchableOpacity>
      ))}
    </View>
  );
}

export function ReturnHome({ focus, onFocusDone, initialKind }: {
  focus?: { kind: 'sale' | 'purchase'; id: string } | null;
  onFocusDone?: () => void;
  /** Sidebar entry that opened this screen (Sales Return / Purchase Return). */
  initialKind?: 'sale' | 'purchase';
}) {
  const { t, lang, products, saveReturn } = useApp();
  const m = useMoney(); const n = useNum(); const fd = useDateStr();
  const { kg } = useUnitLabel();
  const [kind, setKind] = useState<'sale' | 'purchase'>(initialKind ?? 'sale');
  const [invoices, setInvoices] = useState<{ id: string; no: string; date: string; total: number; partyName: string | null; partyMobile: string | null }[]>([]);
  const [iq, setIq] = useState('');
  const [txnId, setTxnId] = useState<string>();
  const [txn, setTxn] = useState<ReturnableTxn | null>(null);
  const [lines, setLines] = useState<RetLine[]>([]);
  const [settlement, setSettlement] = useState<'credit' | 'refund'>('credit');
  // Only asked when money actually moves (a refund), never for a credit memo.
  const [accountId, setAccountId] = useState<string>();
  const [rdate, setRdate] = useState(dhakaToday());
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);
  const [success, setSuccess] = useState<{ returnNo: string; totalAmount: number; id: string } | null>(null);
  const [retView, setRetView] = useState<string | null>(null);
  const [loadErr, setLoadErr] = useState<string | null>(null);
  const [formErr, setFormErr] = useState<string | null>(null);
  const { printReturn } = useInvoice();

  const unitName = (u: string) => (u === 'kg' ? kg : u === 'ton' ? t('ton') : u === 'small' ? t('smallBag') : u === 'medium' ? t('mediumBag') : u === 'large' ? t('largeBag') : t('otherUnit'));
  const condName = (c: string) => (c === 'damaged' ? t('damaged') : c === 'partial' ? t('partialDamaged') : t('good'));
  const reasonName = (r: string) => {
    const map: Record<string, string> = { torn: t('dmgTorn'), wet: t('dmgWet'), pest: t('dmgPest'), spoiled: t('dmgSpoiled'), transport: t('dmgTransport'), other: t('exOther') };
    return map[r] ?? r;
  };
  const perBag = (l: RetLine): number => (l.unit === 'small' ? l.bags.small : l.unit === 'medium' ? l.bags.medium : l.unit === 'large' ? l.bags.large : 1000);
  const lineKgOf = (unit: string, qv: string, manual: string, bags: RetLine['bags']): number => {
    if (unit === 'others') return Math.round(parseNum(manual) * 100) / 100;
    const entered = parseNum(qv);
    if (!(entered > 0)) return 0;
    if (unit === 'kg') return Math.round(entered * 100) / 100;
    if (unit === 'ton') return Math.round(entered * 1000 * 100) / 100;
    const per = unit === 'small' ? bags.small : unit === 'medium' ? bags.medium : bags.large;
    return Math.round(entered * per * 100) / 100;
  };
  // ALWAYS the original transaction line's rate (SaleItem.rate /
  // PurchaseItem.rate), for every unit. The product's current price must never
  // be used to value a return against an older document.
  const lineRateOf = (l: RetLine): number => l.rate;

  const pickKind = (k: 'sale' | 'purchase') => {
    setKind(k); setTxn(null); setTxnId(undefined); setLines([]); setSuccess(null); setIq(''); setFormErr(null); setLoadErr(null);
  };

  useEffect(() => {
    let on = true;
    setInvoices([]); setTxnId(undefined); setTxn(null); setLines([]); setIq('');
    api.returnInvoices(kind).then(r => { if (on) setInvoices(r); }).catch(() => {});
    return () => { on = false; };
  }, [kind]);

  const loadTxn = async (id: string) => {
    setTxnId(id);
    setLoadErr(null);
    setFormErr(null);
    try {
      const d = kind === 'sale' ? await api.saleReturnable(id) : await api.purchaseReturnable(id);
      setTxn(d);
      setLines(d.items.map(it => ({
        lineId: it.id, productId: it.productId, productName: it.productName,
        origUnit: it.unit, origEntered: it.enteredQty, origKg: it.qtyKg, rate: it.rate,
        bags: it.bags, remaining: Math.round((it.qtyKg - it.returnedQty) * 100) / 100,
        checked: false, unit: it.unit === 'others' ? 'kg' : it.unit, qv: '', manual: '',
        cond: 'good' as const, good: '', dmg: '',
        reason: '', note: '', source: 'available' as const,
      })));
    } catch (e) {
      setLoadErr(e instanceof Error ? e.message : t('invalid'));
    }
  };

  useEffect(() => {
    if (focus) {
      setKind(focus.kind);
      loadTxn(focus.id);
      onFocusDone?.();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focus]);

  // Coming from the sidebar (Sales Return / Purchase Return) opens that tab
  // directly instead of always starting on Sales Return.
  useEffect(() => {
    if (initialKind) setKind(initialKind);
  }, [initialKind]);

  const upd = (lineId: string, patch: Partial<RetLine>) =>
    setLines(ls => ls.map(l => (l.lineId === lineId ? { ...l, ...patch } : l)));

  const selLines = lines.filter(l => l.checked);
  const lineVal = (l: RetLine): { qtyKg: number; err: string | null } => {
    const qtyKg = l.unit === 'others'
      ? Math.round(parseNum(l.manual) * 100) / 100
      : lineKgOf(l.unit, l.qv, l.manual, l.bags);
    if (!(qtyKg > 0)) return { qtyKg: 0, err: t('invalidAmount') };
    if (l.unit === 'others' && !l.note.trim()) return { qtyKg: 0, err: t('needExpName') };
    if (qtyKg - l.remaining > 0.009) return { qtyKg: 0, err: t('retTooMuch') };
    if (l.cond === 'partial') {
      const g = parseNum(l.good), dg = parseNum(l.dmg);
      if (Math.abs(g + dg - qtyKg) > 0.01) return { qtyKg: 0, err: t('splitMismatch') };
    }
    if (l.cond !== 'good') {
      if (!l.reason) return { qtyKg: 0, err: t('selectType') };
      if (l.reason === 'other' && !l.note.trim()) return { qtyKg: 0, err: t('needExpName') };
    }
    return { qtyKg, err: null };
  };
  const lineAmount = (l: RetLine, qtyKg: number) => Math.round(qtyKg * lineRateOf(l) * 100) / 100;
  const totalValue = Math.round(selLines.reduce((s, l) => {
    const v = lineVal(l);
    return v.err ? s : s + lineAmount(l, v.qtyKg);
  }, 0) * 100) / 100;

  const stockFx = (l: RetLine, qtyKg: number): string => {
    if (kind === 'sale') {
      if (l.cond === 'good') return `+${n(qtyKg)} ${kg}`;
      if (l.cond === 'damaged') return `${t('damagedStock')} +${n(qtyKg)} ${kg}`;
      const g = parseNum(l.good), dg = parseNum(l.dmg);
      return `+${n(g)} ${kg}, ${t('damagedStock')} +${n(dg)} ${kg}`;
    }
    return `-${n(qtyKg)} ${kg}${l.source === 'damaged' ? ` (${t('damagedStock')})` : ''}`;
  };

  const doSubmit = () => {
    if (!txn || busy) return;
    setBusy(true);
    setConfirm(false);
    (async () => {
      try {
        const r = await saveReturn({
          kind,
          saleId: kind === 'sale' ? txn.id : undefined,
          purchaseId: kind === 'purchase' ? txn.id : undefined,
          lines: selLines.map(l => {
            const v = lineVal(l);
            const goodKg = l.cond === 'good' ? v.qtyKg : l.cond === 'damaged' ? 0 : Math.round(parseNum(l.good) * 100) / 100;
            const damagedKg = l.cond === 'damaged' ? v.qtyKg : l.cond === 'partial' ? Math.round(parseNum(l.dmg) * 100) / 100 : 0;
            return {
              // Always pass the original line reference, including for the
              // 'others' unit: it is how the backend finds the historical rate
              // to value this return at.
              ...(l.lineId ? (kind === 'sale' ? { saleItemId: l.lineId } : { purchaseItemId: l.lineId }) : {}),
              productId: l.productId, unit: l.unit,
              enteredQty: l.unit === 'others' ? v.qtyKg : parseNum(l.qv),
              manualKg: l.unit === 'others' ? v.qtyKg : undefined,
              condition: l.cond, goodKg, damagedKg,
              damageReason: l.cond === 'good' ? undefined : l.reason || undefined,
              note: l.note.trim() || undefined,
              source: l.source,
            };
          }),
          settlement, accountId: settlement === 'refund' ? accountId : undefined, date: rdate || today(),
        });
        setSuccess({ returnNo: r.returnNo ?? '', totalAmount: r.totalAmount, id: r.id });
        setTxn(null); setTxnId(undefined); setLines([]);
      } catch (e) {
        setFormErr(e instanceof Error ? e.message : t('invalid'));
      } finally {
        setBusy(false);
      }
    })();
  };

  const tryConfirm = () => {
    if (!txn || !selLines.length) return setFormErr(t('invalid'));
    if (settlement === 'refund' && !accountId) return setFormErr(t('needAccount'));
    for (const l of selLines) {
      const e = lineVal(l);
      if (e.err) return setFormErr(e.err);
      if (kind === 'purchase') {
        const p = products.find(x => x.id === l.productId);
        const avail = l.source === 'damaged' ? (p?.damagedQty ?? 0) : (p?.qty ?? 0);
        if (e.qtyKg - avail > 0.009) return setFormErr(`${t('outOfStock')}: ${l.productName}`);
      }
    }
    setFormErr(null);
    setConfirm(true);
  };

  return (
    <Screen>
      <Card>
        <SectionHead icon={icons.del}>{t('ret')}</SectionHead>
        <View style={{ flexDirection: 'row', gap: 8 }}>
          <View style={{ flex: 1 }}><Btn kind={kind === 'sale' ? 'primary' : 'ghost'} label={t('saleReturn')} onPress={() => pickKind('sale')} /></View>
          <View style={{ flex: 1 }}><Btn kind={kind === 'purchase' ? 'primary' : 'ghost'} label={t('purchaseReturn')} onPress={() => pickKind('purchase')} /></View>
        </View>
      </Card>
      <Card>
        <RequiredLabel text={t('searchInvoice')} required />
        <SearchDropdown
          items={invoices.map(v => ({ ...v, name: v.no }))}
          query={iq}
          setQuery={setIq}
          placeholder={t('searchInvoice')}
          match={(it: any, qq: string) => {
            const nq = qq.trim().toLowerCase();
            return (it.kind === 'sale' ? it.no.toLowerCase() === nq : it.no.toLowerCase().startsWith(nq))
              || (it.partyName ?? '').toLowerCase().startsWith(nq)
              || (it.partyMobile ?? '').toLowerCase().startsWith(nq);
          }}
          subOf={(it: any) => `${it.partyName ?? ''} • ${fd(it.date)}`}
          emptyText={t('noResult')}
          onSelect={(it: any) => loadTxn(it.id)}
        />
        {txn ? (
          <View>
            <Row left={t('origInvoice')} right={txn.invoiceNo ?? ''} />
            <Row left={kind === 'sale' ? t('customer') : t('vendor')} right={(kind === 'sale' ? txn.customer?.name : txn.vendor?.name) ?? ''} />
          </View>
        ) : null}
        {loadErr ? <Text style={{ color: color.red, fontSize: 15, marginTop: 8 }}>{loadErr}</Text> : null}
      </Card>
      {txn ? (
        <View>
          {lines.map(l => {
            const v = lineVal(l);
            const qtyKg = v.qtyKg;
            return (
              <Card key={l.lineId}>
                <TouchableOpacity onPress={() => upd(l.lineId, { checked: !l.checked })} style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
                  <View style={{ minHeight: 28, minWidth: 28, borderRadius: 8, borderWidth: 1.5, borderColor: color.primary, backgroundColor: l.checked ? color.primary : '#fff', alignItems: 'center', justifyContent: 'center' }}>
                    {l.checked ? <AppIcon name={icons.done} size={18} iconColor="#fff" /> : null}
                  </View>
                  <View style={{ flex: 1 }}>
                    <Text style={{ fontSize: 17, fontWeight: '700', color: color.text }}>{l.productName}</Text>
                    <Muted>{n(l.origEntered)} {unitName(l.origUnit)} = {n(l.origKg)} {kg} • {m(l.rate)}/{kg}</Muted>
                    <Muted>{t('alreadyReturned')}: {n(l.origKg - l.remaining)} {kg} • {t('remaining')}: {n(l.remaining)} {kg}</Muted>
                  </View>
                </TouchableOpacity>
                {l.checked ? (
                  <View style={{ marginTop: 6 }}>
                    <MiniChips options={RET_UNITS.map(u => ({ id: u, label: unitName(u) }))} value={l.unit} onPick={u => upd(l.lineId, { unit: u, qv: '', manual: '' })} />
                    {l.unit === 'others' ? (
                      <View>
                        <Field label={t('descNote')} value={l.note} onChange={x => upd(l.lineId, { note: x })} />
                        <Field label={t('actualKg')} value={l.manual} onChange={x => upd(l.lineId, { manual: x.replace(/[^0-9.]/g, '') })} num required />
                      </View>
                    ) : (
                      <>
                      <RequiredLabel text={lang === 'bn' ? 'ফেরতের পরিমাণ' : 'Return quantity'} required />
                      <QtyInput unit={l.unit as BagUnit} value={l.qv} onChange={x => upd(l.lineId, { qv: x })} />
                      </>
                    )}
                    {l.unit !== 'kg' && l.unit !== 'others' ? <Muted>{n(perBag(l))} {kg} / {unitName(l.unit)}</Muted> : null}
                    <Muted>{t('cond')}</Muted>
                    <MiniChips options={[{ id: 'good', label: t('good') }, { id: 'damaged', label: t('damaged') }, { id: 'partial', label: t('partialDamaged') }]} value={l.cond} onPick={x => upd(l.lineId, { cond: x as RetLine['cond'] })} />
                    {l.cond === 'partial' ? (
                      <FormGrid>
                        <Field label={`${t('goodQty')} (${kg})`} value={l.good} onChange={x => upd(l.lineId, { good: x.replace(/[^0-9.]/g, '') })} num required />
                        <Field label={`${t('dmgQty')} (${kg})`} value={l.dmg} onChange={x => upd(l.lineId, { dmg: x.replace(/[^0-9.]/g, '') })} num required />
                      </FormGrid>
                    ) : null}
                    {l.cond !== 'good' ? (
                      <View>
                        <RequiredLabel text={t('dmgReason')} required />
                        <MiniChips
                          options={[{ id: 'torn', label: t('dmgTorn') }, { id: 'wet', label: t('dmgWet') }, { id: 'pest', label: t('dmgPest') }, { id: 'spoiled', label: t('dmgSpoiled') }, { id: 'transport', label: t('dmgTransport') }, { id: 'other', label: t('exOther') }]}
                          value={l.reason}
                          onPick={x => upd(l.lineId, { reason: x })}
                        />
                        {l.reason === 'other' && l.unit !== 'others' ? <Field label={t('note')} value={l.note} onChange={x => upd(l.lineId, { note: x })} /> : null}
                      </View>
                    ) : null}
                    {kind === 'purchase' ? (
                      <View>
                        <Muted>{t('fromStock')}</Muted>
                        <MiniChips
                          options={[{ id: 'available', label: t('currentStock') }, { id: 'damaged', label: t('damagedStock') }]}
                          value={l.source}
                          onPick={x => upd(l.lineId, { source: x as RetLine['source'] })}
                        />
                      </View>
                    ) : null}
                    {qtyKg > 0 ? <Text style={{ fontSize: 16, fontWeight: '700', color: color.primary }}>{t('totalWeight')}: {n(qtyKg)} {kg} = {m(qtyKg * lineRateOf(l))}</Text> : null}
                  </View>
                ) : null}
              </Card>
            );
          })}
          <Card>
            <Row left={t('returnValue')} right={m(totalValue)} />
            {formErr ? <Text style={{ color: color.red, fontSize: 15, marginVertical: 8 }}>{formErr}</Text> : null}
            <MiniChips
              options={kind === 'sale'
                ? [{ id: 'refund', label: t('refundMoney') }, { id: 'credit', label: t('keepCredit') }]
                : [{ id: 'refund', label: t('refundMoney') }, { id: 'credit', label: t('keepVendorCredit') }]}
              value={settlement}
              onPick={x => { setSettlement(x as 'credit' | 'refund'); if (x === 'credit') setAccountId(undefined); }}
            />
            {settlement === 'refund' ? <AccountPicker accountId={accountId} onPick={setAccountId} label={t('paymentAccount')} required /> : null}
            <DateField label={t('date')} value={rdate} onChange={setRdate} allowPast={false} required />
            <Btn icon={icons.save} label={t('completeReturn')} onPress={tryConfirm} />
          </Card>
        </View>
      ) : null}
      {confirm && txn ? (
        <DetailShell title={t('confirmReturn')} onClose={() => setConfirm(false)}>
          <Card>
            <Row left={t('origInvoice')} right={txn.invoiceNo ?? ''} />
            <Row left={kind === 'sale' ? t('customer') : t('vendor')} right={(kind === 'sale' ? txn.customer?.name : txn.vendor?.name) ?? ''} />
            {selLines.map(l => {
              const v = lineVal(l);
              return <Row key={l.lineId} left={l.productName} sub={`${unitName(l.unit)} × ${l.unit === 'others' ? n(v.qtyKg) : l.qv} = ${n(v.qtyKg)} ${kg} • ${condName(l.cond)}`} right={m(v.qtyKg * lineRateOf(l))} />;
            })}
            <Row left={t('returnValue')} right={m(totalValue)} />
            <View style={{ flexDirection: 'row', gap: 8, marginTop: 8 }}>
              <View style={{ flex: 1 }}><Btn kind="ghost" label={t('cancel')} onPress={() => setConfirm(false)} /></View>
              <View style={{ flex: 1 }}><Btn icon={icons.save} label={t('completeReturn')} onPress={doSubmit} /></View>
            </View>
          </Card>
        </DetailShell>
      ) : null}
      {success ? (
        <DetailShell title="" onClose={() => setSuccess(null)}>
          <Card>
            <View style={{ alignItems: 'center', marginBottom: 8 }}>
              <AppIcon name={icons.done} size={44} iconColor={color.primary} />
            </View>
            <Text style={{ fontSize: 20, fontWeight: '700', color: color.text, textAlign: 'center', marginBottom: 12 }}>
              {kind === 'sale' ? t('saleReturnDone') : t('purchaseReturnDone')}
            </Text>
            <Row left={t('returnNo')} right={success.returnNo} />
            <Row left={t('returnValue')} right={m(success.totalAmount)} />
          </Card>
          <Btn icon={icons.print} label={t('viewReceipt')} onPress={() => setRetView(success.id)} />
          <Btn kind="ghost" icon={icons.print} label={t('printInvoice')} onPress={() => printReturn(success.id)} />
          <Btn kind="ghost" label={t('close')} onPress={() => setSuccess(null)} />
        </DetailShell>
      ) : null}
      {retView ? <ReturnModal id={retView} onClose={() => setRetView(null)} /> : null}
    </Screen>
  );
}
