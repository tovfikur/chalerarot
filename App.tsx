import { Settings } from './src/screens/Settings';
import { AuthGate } from './src/auth';
import React, { useState, useEffect, useRef } from 'react';
import { SafeAreaView, View, Text, TextInput, TouchableOpacity, StatusBar, Modal, ScrollView, Platform, Animated, Easing } from 'react-native';
import { AppProvider, useApp } from './src/store';
import { Key, tp } from './src/i18n';
import { color, useMoney, useDateStr } from './src/ui';
import { Home, Trade, Products, Parties, Money, Stock, Accounts, More, Trash, DetailShell, InvoiceModal, ReturnHome, ReturnModal, BankCash, StockDashboard, ExpenseDashboard } from './src/screens';
import { api, Reminder, GSearchRes } from './src/api';
import { LabourAccounts } from './src/screens/LabourAccounts';
import { PayrollDashboard } from './src/screens/PayrollDashboard';

import { AppIcon, icons, TAB_ICON_SIZE, IconName } from './src/icons';
import { useBreakpoint, useFs } from './src/responsive';
import { EntryDialogHost } from './src/entryDialog';
import { WorkDateChip } from './src/WorkDatePicker';

const tabs: { r: string; k: Key; icon: IconName }[] = [
  { r: 'home', k: 'home', icon: icons.home },
  { r: 'sale', k: 'sale', icon: icons.sale },
  { r: 'purchase', k: 'purchase', icon: icons.purchase },
  { r: 'accounts', k: 'accounts', icon: icons.accounts },
  { r: 'labour', k: 'landingCosts', icon: icons.vendors },
  { r: 'settings', k: 'settings', icon: icons.settings },
];

// Desktop sidebar: Home, Purchase, Purchase Return, Sales, Sales Return,
// Products, Accounts, Settings. Customers / Vendors / Stock / Trash /
// Receive / Pay stay reachable from the More (Settings) screen, global search
// and the Accounts screen - no feature was removed.
const sidebar: { r: string; k: Key; icon: IconName; color: string; bg: string }[] = [
  { r: 'home', k: 'home', icon: icons.home, color: '#2563EB', bg: '#EFF6FF' },
  { r: 'purchase', k: 'purchase', icon: icons.purchase, color: '#0284C7', bg: '#F0F9FF' },
  { r: 'vendors', k: 'vendors', icon: icons.vendors, color: '#8B5CF6', bg: '#F5F3FF' },
  { r: 'sale', k: 'sale', icon: icons.sale, color: '#0D9488', bg: '#F0FDFA' },
  { r: 'customers', k: 'customers', icon: icons.customers, color: '#0284C7', bg: '#F0F9FF' },
  { r: 'stock', k: 'stockDashboard', icon: icons.stock, color: '#D97706', bg: '#FFFBEB' },
  { r: 'expense', k: 'expenseDashboard', icon: icons.expense, color: '#C026D3', bg: '#FDF4FF' },
  { r: 'accounts', k: 'accountsLabel', icon: icons.accounts, color: '#3B82F6', bg: '#EFF6FF' },
  { r: 'labour', k: 'landingCosts', icon: icons.vendors, color: '#EA580C', bg: '#FFF7ED' },
  { r: 'payroll', k: 'payroll', icon: icons.payroll, color: '#059669', bg: '#ECFDF5' },
  { r: 'bank', k: 'bankCash', icon: icons.bankCash, color: '#16A34A', bg: '#F0FDF4' },
  { r: 'settings', k: 'settings', icon: icons.settings, color: '#6366F1', bg: '#EEF2FF' },
];
// Desktop-only sidebar density.
const SIDE_ROW_H = 40;
const SIDE_ROW_GAP = 1;
const tabOf = (r: string) => (tabs.some(x => x.r === r) ? r : 'settings');
// Sub-routes highlight their sidebar parent.
const sideActive = (route: string, r: string) => {
  if (route === r || (r === 'settings' && ['more', 'trash'].includes(route))) return true;
  if (r === 'accounts' && (route === 'collect' || route === 'pay')) return true;
  if (r === 'more' && (route === 'collect' || route === 'pay')) return false;
  return false;
};
const titleKey: Record<string, Key> = {
  collect: 'collect', pay: 'pay', customers: 'customers', vendors: 'vendors',
  stock: 'stockDashboard', expense: 'expenseDashboard', trash: 'trash',
  bank: 'bankCash', settings: 'settings', more: 'settings',
  labour: 'landingCosts', payroll: 'payroll',
};

// Hash routes for web so refresh + Back/Forward restore the page.
const ROUTES = ['home', 'sale', 'purchase', 'accounts', 'labour', 'payroll', 'more', 'settings', 'customers', 'vendors', 'stock', 'expense', 'collect', 'pay', 'trash', 'bank'] as const;
const isWeb = typeof window !== 'undefined' && typeof window.location !== 'undefined';
const routeFromHash = (): string => {
  if (!isWeb) return 'home';
  const h = window.location.hash.replace(/^#\/?/, '').split('?')[0];
  if (h === 'more') return 'settings';
  if (h === 'products') return 'stock';
  if (h === 'return-sale' || h === 'return-purchase' || h === 'return') return 'home';
  return (ROUTES as readonly string[]).includes(h as any) ? h : 'home';
};

function Shell() {
  const { t, lang, business, ready, loadError, retry } = useApp();
  const m = useMoney();
  const [route, setRouteState] = useState<string>(routeFromHash);
  const [sidebarCollapsed, setSidebarCollapsed] = useState(false);
  const routeTransition = useRef(new Animated.Value(0)).current;
  const [notifs, setNotifs] = useState<Reminder[]>([]);
  const [bellOpen, setBellOpen] = useState(false);
  const [focus, setFocus] = useState<{ kind: 'c' | 'v'; id: string } | null>(null);
  const [qOpen, setQOpen] = useState(false);
  const [q, setQ] = useState('');
  const [qLim, setQLim] = useState(6);
  const [res, setRes] = useState<GSearchRes | null>(null);
  const [inv, setInv] = useState<{ kind: 'sale' | 'purchase'; id: string } | null>(null);
  const [retView, setRetView] = useState<string | null>(null);
  const [partyFocus, setPartyFocus] = useState<{ kind: 'c' | 'v'; id: string } | null>(null);
  const [transactionEdit, setTransactionEdit] = useState<{ kind: 'sale' | 'purchase'; id: string; back?: string } | null>(null);
  const [returnFocus, setReturnFocus] = useState<{ kind: 'sale' | 'purchase'; id: string } | null>(null);
  const fd = useDateStr();
  const setRoute = (r: string) => {
    let target = r;
    if (target === 'more') target = 'settings';
    if (target === 'products') target = 'stock';
    if (target === 'return-sale' || target === 'return-purchase' || target === 'return') target = 'home';
    setRouteState(target);
    if (isWeb) {
      const h = `#/${target === 'home' ? '' : target}`;
      if (window.location.hash !== h) window.location.hash = h;
    }
  };
  const home = () => setRoute('home');
  const editPartyTransaction = (kind: 'sale' | 'purchase', id: string, back?: string) => { setTransactionEdit({ kind, id, back }); setRoute(kind); };
  const finishPartyTransactionEdit = () => {
    const returnRoute = transactionEdit?.back ?? (transactionEdit?.kind === 'sale' ? 'customers' : 'vendors');
    setTransactionEdit(null);
    setRoute(returnRoute);
  };
  useEffect(() => {
    if (!isWeb) return;
    const onHash = () => setRouteState(routeFromHash());
    window.addEventListener('hashchange', onHash);
    return () => window.removeEventListener('hashchange', onHash);
  }, []);
  // Reminder center: persisted server-side, refreshed on load + navigation.
  useEffect(() => {
    if (!ready) return;
    let on = true;
    api.reminders().then(r => { if (on) setNotifs(r.reminders); }).catch(() => {});
    return () => { on = false; };
  }, [ready, route]);
  // Global search with small debounce; empty query shows only the hint.
  useEffect(() => {
    const query = q.trim();
    if (!query) { setRes(null); return; }
    const h = setTimeout(() => {
      api.gsearch(query, qLim).then(r => setRes(r)).catch(() => {});
    }, 250);
    return () => clearTimeout(h);
  }, [q, qLim]);
  const closeSearch = () => { setQOpen(false); setQ(''); setRes(null); setQLim(6); };
  const openNotif = (r: Reminder) => {
    setNotifs(ns => ns.filter(x => x.id !== r.id));
    setBellOpen(false);
    api.reminderRead(r.id).catch(() => {});
    setFocus({ kind: r.partyKind, id: r.partyId });
    setRoute('accounts');
  };
  const notifText = (r: Reminder) => {
    const vars = { name: r.partyName, amount: m(r.amount) };
    if (r.partyKind === 'c') return tp(lang, r.occasion === 'today' ? 'notifRecvToday' : 'notifRecvTomorrow', vars);
    return tp(lang, r.occasion === 'today' ? 'notifPayToday' : 'notifPayTomorrow', vars);
  };
  const { isDesktop } = useBreakpoint();
  useEffect(() => {
    const reducedMotion = Platform.OS === 'web' && typeof window !== 'undefined' && typeof window.matchMedia === 'function' && window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    if (reducedMotion) {
      routeTransition.setValue(1);
      return;
    }
    routeTransition.setValue(0);
    const animation = Animated.timing(routeTransition, { toValue: 1, duration: 220, easing: Easing.out(Easing.cubic), useNativeDriver: true });
    animation.start();
    return () => animation.stop();
  }, [route, routeTransition]);
  const headerFs = useFs(20, 19);
  if (!ready) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: color.bg, alignItems: 'center', justifyContent: 'center', padding: 24 }}>
        {loadError ? (
          <View style={{ alignItems: 'center', gap: 12 }}>
            <Text style={{ fontSize: 16, color: color.text, textAlign: 'center' }}>{loadError}</Text>
            <TouchableOpacity onPress={retry} style={{ backgroundColor: color.primary, borderRadius: 14, minHeight: 52, paddingHorizontal: 24, alignItems: 'center', justifyContent: 'center' }}>
              <Text style={{ color: '#fff', fontSize: 16, fontWeight: '600' }}>↻</Text>
            </TouchableOpacity>
          </View>
        ) : (
          <Text style={{ fontSize: 16, color: color.muted }}>…</Text>
        )}
      </SafeAreaView>
    );
  }
  const body = {
    home: <Home go={setRoute} />, sale: <Trade key="s" mode="sale" editId={transactionEdit?.kind === 'sale' ? transactionEdit.id : null} onEditDone={finishPartyTransactionEdit} />, purchase: <Trade key="p" mode="purchase" editId={transactionEdit?.kind === 'purchase' ? transactionEdit.id : null} onEditDone={finishPartyTransactionEdit} />, accounts: <Accounts go={setRoute} onEditTransaction={(kind, id) => editPartyTransaction(kind, id, 'accounts')} focus={focus} onFocusDone={() => setFocus(null)} />, more: <Settings />, settings: <Settings />,
    customers: <Parties kind="c" focus={partyFocus?.kind === 'c' ? partyFocus.id : null} onFocusDone={() => setPartyFocus(null)} onReturn={() => setRoute('home')} onEditTransaction={editPartyTransaction} />, vendors: <Parties kind="v" focus={partyFocus?.kind === 'v' ? partyFocus.id : null} onFocusDone={() => setPartyFocus(null)} onReturn={() => setRoute('home')} onEditTransaction={editPartyTransaction} />, stock: <StockDashboard />, expense: <ExpenseDashboard go={setRoute} />, collect: <Money key="c" kind="c" done={() => setRoute('accounts')} onEditTransaction={(kind, id) => editPartyTransaction(kind, id, 'collect')} />, pay: <Money key="v" kind="v" done={() => setRoute('accounts')} onEditTransaction={(kind, id) => editPartyTransaction(kind, id, 'pay')} />, trash: <Trash />,
    bank: <BankCash />, labour: <LabourAccounts />, payroll: <PayrollDashboard />,
  }[route];
  const openInv = (kind: 'sale' | 'purchase', id: string) => { closeSearch(); setInv({ kind, id }); };
  const openParty = (kind: 'c' | 'v', id: string) => { closeSearch(); setPartyFocus({ kind, id }); setRoute(kind === 'c' ? 'customers' : 'vendors'); };
  const openReturnFlow = (_kind?: string, _id?: string) => {
    setInv(null);
    setRoute('home');
  };
  const openRet = (id: string) => { closeSearch(); setRetView(id); };
  const gRow = { flexDirection: 'row' as const, alignItems: 'center' as const, gap: 8, paddingVertical: 10, paddingHorizontal: 12, borderBottomWidth: 1, borderBottomColor: color.line, minHeight: 60 };
  const gHead = { fontSize: 13, fontWeight: '700' as const, color: color.muted, paddingHorizontal: 12, paddingTop: 10, paddingBottom: 2 };
  const searchPanel = !qOpen ? null : (
    <View style={{ position: 'absolute', top: '100%', left: 8, right: 8, zIndex: 60, elevation: 8, backgroundColor: '#fff', borderRadius: 14, borderWidth: 1, borderColor: color.line, maxHeight: 420, overflow: 'hidden' }}>
      {Platform.OS === 'web' ? (
        <TouchableOpacity activeOpacity={1} onPress={closeSearch} style={{ position: 'fixed', top: 0, left: 0, right: 0, bottom: 0, zIndex: 55 } as any} />
      ) : null}
      <ScrollView keyboardShouldPersistTaps="handled">
        {!q.trim() ? (
          <Text style={{ textAlign: 'center', padding: 20, color: color.muted, fontSize: 15 }}>{t('searchHint')}</Text>
        ) : !res ? null : (!res.invoices.length && !res.returns.length && !res.customers.length && !res.vendors.length ? (
          <Text style={{ textAlign: 'center', padding: 20, color: color.muted, fontSize: 15 }}>{t('noResult')}</Text>
        ) : (
          <View>
            {res.invoices.length ? (
              <View>
                <Text style={gHead}>{t('invoice')}</Text>
                {res.invoices.map(r => (
                  <TouchableOpacity key={r.kind + r.id} onPress={() => openInv(r.kind, r.id)} style={gRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 16, fontWeight: '700', color: color.text }}>{r.no}</Text>
                      <Text style={{ fontSize: 14, color: color.muted }}>{(r.kind === 'sale' ? t('sale') : t('purchase'))} • {r.partyName ?? t('cashSale')}</Text>
                      <Text style={{ fontSize: 14, color: color.muted }}>{m(r.total)} • {fd(r.date)}</Text>
                    </View>
                    <AppIcon name={icons.chevR} size={22} iconColor={color.muted} />
                  </TouchableOpacity>
                ))}
                {res.more.invoices && qLim <= 6 ? (
                  <TouchableOpacity onPress={() => setQLim(50)} style={{ padding: 12, alignItems: 'center' }}>
                    <Text style={{ fontSize: 15, fontWeight: '700', color: color.primary }}>{t('viewMore')}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : null}
            {res.returns.length ? (
              <View>
                <Text style={gHead}>{t('ret')}</Text>
                {res.returns.map(r => (
                  <TouchableOpacity key={r.kind + r.id} onPress={() => openRet(r.id)} style={gRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 16, fontWeight: '700', color: color.text }}>{r.no}</Text>
                      <Text style={{ fontSize: 14, color: color.muted }}>{(r.kind === 'sreturn' ? t('saleReturn') : t('purchaseReturn'))} • {r.partyName ?? ''}</Text>
                      <Text style={{ fontSize: 14, color: color.muted }}>{m(r.total)} • {fd(r.date)}</Text>
                    </View>
                    <AppIcon name={icons.chevR} size={22} iconColor={color.muted} />
                  </TouchableOpacity>
                ))}
                {res.more.returns && qLim <= 6 ? (
                  <TouchableOpacity onPress={() => setQLim(50)} style={{ padding: 12, alignItems: 'center' }}>
                    <Text style={{ fontSize: 15, fontWeight: '700', color: color.primary }}>{t('viewMore')}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : null}
            {res.customers.length ? (
              <View>
                <Text style={gHead}>{t('customers')}</Text>
                {res.customers.map(c => (
                  <TouchableOpacity key={c.id} onPress={() => openParty('c', c.id)} style={gRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 16, fontWeight: '600', color: color.text }}>{c.name}</Text>
                      <Text style={{ fontSize: 14, color: color.muted }}>{c.mobile}</Text>
                    </View>
                    <Text style={{ fontSize: 16, fontWeight: '700', color: c.balance > 0 ? color.red : color.primary }}>{m(c.balance)}</Text>
                    <AppIcon name={icons.chevR} size={22} iconColor={color.muted} />
                  </TouchableOpacity>
                ))}
                {res.more.customers && qLim <= 6 ? (
                  <TouchableOpacity onPress={() => setQLim(50)} style={{ padding: 12, alignItems: 'center' }}>
                    <Text style={{ fontSize: 15, fontWeight: '700', color: color.primary }}>{t('viewMore')}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : null}
            {res.vendors.length ? (
              <View>
                <Text style={gHead}>{t('vendors')}</Text>
                {res.vendors.map(v => (
                  <TouchableOpacity key={v.id} onPress={() => openParty('v', v.id)} style={gRow}>
                    <View style={{ flex: 1 }}>
                      <Text style={{ fontSize: 16, fontWeight: '600', color: color.text }}>{v.name}</Text>
                      <Text style={{ fontSize: 14, color: color.muted }}>{v.mobile}</Text>
                    </View>
                    <Text style={{ fontSize: 16, fontWeight: '700', color: v.balance > 0 ? color.red : color.primary }}>{m(v.balance)}</Text>
                    <AppIcon name={icons.chevR} size={22} iconColor={color.muted} />
                  </TouchableOpacity>
                ))}
                {res.more.vendors && qLim <= 6 ? (
                  <TouchableOpacity onPress={() => setQLim(50)} style={{ padding: 12, alignItems: 'center' }}>
                    <Text style={{ fontSize: 15, fontWeight: '700', color: color.primary }}>{t('viewMore')}</Text>
                  </TouchableOpacity>
                ) : null}
              </View>
            ) : null}
          </View>
        ))}
      </ScrollView>
    </View>
  );
  const header = (
    <View style={{ position: 'relative', zIndex: 50 }}>
      <View style={{
        padding: 14,
        backgroundColor: '#FFFFFF',
        borderBottomWidth: 1,
        borderBottomColor: color.line,
        ...(Platform.OS === 'web' ? {
          boxShadow: '0 2px 8px rgba(15, 23, 42, 0.04)',
        } as any : {}),
        flexDirection: 'row',
        alignItems: 'center',
      }}>
        {qOpen ? (
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 4 }}>
            <TouchableOpacity onPress={closeSearch} style={{ minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' }}>
              <AppIcon name={icons.back} size={22} iconColor={color.primary} />
            </TouchableOpacity>
            <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center', gap: 4, backgroundColor: '#fff', borderRadius: 12, paddingHorizontal: 12, minHeight: 48 }}>
              <AppIcon name={icons.search} size={20} iconColor={color.muted} />
              <TextInput
                value={q}
                onChangeText={v => { setQ(v); setQLim(6); }}
                placeholder={t('searchGlobal')}
                placeholderTextColor={color.muted}
                autoFocus
                onKeyPress={(e: any) => { if (e?.nativeEvent?.key === 'Escape') closeSearch(); }}
                selectionColor={color.primary}
                style={{ flex: 1, fontSize: 16, color: color.text, minHeight: 46, outlineStyle: 'none' } as any}
              />
              {q ? (
                <TouchableOpacity onPress={() => { setQ(''); setQLim(6); }} style={{ minHeight: 40, minWidth: 40, alignItems: 'center', justifyContent: 'center' }}>
                  <AppIcon name={icons.cancel} size={20} iconColor={color.muted} />
                </TouchableOpacity>
              ) : null}
            </View>
          </View>
        ) : (
          <View style={{ flex: 1, flexDirection: 'row', alignItems: 'center' }}>
            {(route === 'collect' || route === 'pay' || (route in titleKey && !isDesktop)) && <TouchableOpacity onPress={() => setRoute(route === 'collect' || route === 'pay' ? 'accounts' : 'more')} accessibilityRole="button" accessibilityLabel={lang === 'bn' ? 'ফিরে যান' : 'Back'} style={{ marginRight: 12, minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' }}><AppIcon name={icons.back} size={22} iconColor={color.primary} /></TouchableOpacity>}
            <Text style={{ color: color.text, fontSize: headerFs, fontWeight: '700', flex: 1 }} numberOfLines={1}>{titleKey[route] ? t(titleKey[route]) : business.name}</Text>
            <TouchableOpacity onPress={() => setQOpen(true)} style={{ minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' }}>
              <AppIcon name={icons.search} size={24} iconColor={color.primary} />
            </TouchableOpacity>
            <TouchableOpacity onPress={() => setBellOpen(true)} style={{ minHeight: 44, minWidth: 44, alignItems: 'center', justifyContent: 'center' }}>
              <View>
                <AppIcon name={icons.bell} size={24} iconColor={color.primary} />
                {notifs.length ? (
                  <View style={{ position: 'absolute', top: -6, right: -8, backgroundColor: '#C62828', borderRadius: 10, minWidth: 20, minHeight: 20, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 4 }}>
                    <Text style={{ color: '#fff', fontSize: 12, fontWeight: '700' }}>{notifs.length > 9 ? '9+' : String(notifs.length)}</Text>
                  </View>
                ) : null}
              </View>
            </TouchableOpacity>
          </View>
        )}
      </View>
      {searchPanel}
    </View>
  );
  const bellList = (
    <Modal visible={bellOpen} transparent animationType="fade" onRequestClose={() => setBellOpen(false)}>
      <TouchableOpacity activeOpacity={1} onPress={() => setBellOpen(false)} style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: 16 }}>
        <TouchableOpacity activeOpacity={1} onPress={() => {}} style={{ width: '100%', maxWidth: 480, maxHeight: '85%', backgroundColor: color.bg, borderRadius: 16, overflow: 'hidden' }}>
          <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 14, paddingRight: 4, backgroundColor: '#FFFFFF', borderBottomWidth: 1, borderBottomColor: color.line }}>
            <Text style={{ color: color.text, fontSize: 18, fontWeight: '700' }}>{t('notifications')}</Text>
            <TouchableOpacity onPress={() => setBellOpen(false)} style={{ minHeight: 48, minWidth: 48, alignItems: 'center', justifyContent: 'center' }}>
              <AppIcon name={icons.cancel} size={22} iconColor={color.primary} />
            </TouchableOpacity>
          </View>
          <ScrollView style={{ padding: 14 }} contentContainerStyle={{ paddingBottom: 20 }} keyboardShouldPersistTaps="handled">
            {!notifs.length ? <Text style={{ textAlign: 'center', padding: 24, color: color.muted }}>{t('noNotif')}</Text> : null}
            {notifs.some(r => r.occasion === 'today') ? (
              <View>
                <Text style={{ fontSize: 15, fontWeight: '700', color: color.text, marginVertical: 6 }}>{t('today')}</Text>
                {notifs.filter(r => r.occasion === 'today').map(r => (
                  <TouchableOpacity key={r.id} onPress={() => openNotif(r)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: color.line, padding: 12, marginBottom: 8, minHeight: 60 }}>
                    <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: color.primary }} />
                    <Text style={{ flex: 1, fontSize: 15, color: color.text }}>{notifText(r)}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            ) : null}
            {notifs.some(r => r.occasion === 'tomorrow') ? (
              <View>
                <Text style={{ fontSize: 15, fontWeight: '700', color: color.text, marginVertical: 6 }}>{t('tomorrow')}</Text>
                {notifs.filter(r => r.occasion === 'tomorrow').map(r => (
                  <TouchableOpacity key={r.id} onPress={() => openNotif(r)} style={{ flexDirection: 'row', alignItems: 'center', gap: 10, backgroundColor: '#fff', borderRadius: 12, borderWidth: 1, borderColor: color.line, padding: 12, marginBottom: 8, minHeight: 60 }}>
                    <View style={{ width: 10, height: 10, borderRadius: 5, backgroundColor: color.primary }} />
                    <Text style={{ flex: 1, fontSize: 15, color: color.text }}>{notifText(r)}</Text>
                  </TouchableOpacity>
                ))}
              </View>
            ) : null}
          </ScrollView>
        </TouchableOpacity>
      </TouchableOpacity>
    </Modal>
  );
  if (isDesktop) {
    return (
      <SafeAreaView style={{ flex: 1, backgroundColor: color.bg, paddingTop: StatusBar.currentHeight, ...(Platform.OS === 'web' ? ({ backgroundImage: 'url("/assets/ethereal-blue-wave.png")', backgroundSize: 'cover', backgroundPosition: 'center' } as any) : {}) }}>
        <View style={{ flex: 1, flexDirection: 'row', backgroundColor: 'transparent' }}>
          <View style={{ width: sidebarCollapsed ? 76 : 248, backgroundColor: '#102F68', borderRightWidth: 1, borderRightColor: 'rgba(255,255,255,0.12)', paddingVertical: 14, paddingHorizontal: sidebarCollapsed ? 8 : 12, ...(Platform.OS === 'web' ? ({ backgroundImage: 'radial-gradient(ellipse 130% 24% at 45% 100%, rgba(37,99,235,0.70) 0%, rgba(37,99,235,0) 72%), radial-gradient(ellipse at 0% 0%, rgba(59,130,246,0.16), transparent 50%), linear-gradient(180deg, #0F2D61 0%, #123A7A 70%, #15499B 100%)', transition: 'width 220ms cubic-bezier(0.2, 0.8, 0.2, 1)' } as any) : {}) }}>
            <View style={{ flexDirection: 'column', alignItems: sidebarCollapsed ? 'center' : 'stretch', gap: 8, paddingHorizontal: sidebarCollapsed ? 0 : 6, paddingVertical: 10, marginBottom: 8 }}>
              <View style={{ flexDirection: sidebarCollapsed ? 'column' : 'row', alignItems: 'center', gap: 10, minWidth: 0 }}>
                <View style={{
                  height: 38,
                  width: 38,
                  borderRadius: 10,
                  backgroundColor: 'rgba(255,255,255,0.14)',
                  alignItems: 'center',
                  justifyContent: 'center',
                  borderWidth: 1,
                  borderColor: 'rgba(255,255,255,0.20)',
                  ...(Platform.OS === 'web' ? {
                    boxShadow: '0 3px 8px rgba(37, 99, 235, 0.18)',
                  } as any : {}),
                }}>
                  <AppIcon name={icons.stock} size={20} iconColor="#FFFFFF" />
                </View>
                {!sidebarCollapsed && <View style={{ flex: 1, minWidth: 0 }}>
                  <Text numberOfLines={1} ellipsizeMode="tail" style={{ fontSize: 16, fontWeight: '700', color: '#FFFFFF', letterSpacing: 0.1 }}>{business.name}</Text>
                  <WorkDateChip variant="sidebar" />
                </View>}
              </View>

              <View style={{ flexDirection: sidebarCollapsed ? 'column' : 'row', alignItems: 'center', alignSelf: sidebarCollapsed ? 'auto' : 'flex-end', gap: 6 }}>
                <TouchableOpacity
                  onPress={() => setQOpen(true)}
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 8,
                    backgroundColor: 'rgba(255,255,255,0.11)',
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderWidth: 1,
                    borderColor: 'rgba(255,255,255,0.16)',
                    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
                  }}
                  accessibilityLabel="অনুসন্ধান"
                >
                  <AppIcon name={icons.search} size={16} iconColor="#FFFFFF" />
                </TouchableOpacity>
                <TouchableOpacity
                  onPress={() => setBellOpen(true)}
                  style={{
                    width: 32,
                    height: 32,
                    borderRadius: 8,
                    backgroundColor: 'rgba(255,255,255,0.11)',
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderWidth: 1,
                    borderColor: 'rgba(255,255,255,0.16)',
                    ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
                  }}
                  accessibilityLabel="নোটিফিকেশন"
                >
                  <View>
                    <AppIcon name={icons.bell} size={16} iconColor="#FFFFFF" />
                    {notifs.length ? (
                      <View style={{ position: 'absolute', top: -5, right: -6, backgroundColor: '#C62828', borderRadius: 6, minWidth: 14, minHeight: 14, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 2 }}>
                        <Text style={{ color: '#fff', fontSize: 9, fontWeight: '700' }}>{notifs.length > 9 ? '9+' : String(notifs.length)}</Text>
                      </View>
                    ) : null}
                  </View>
                </TouchableOpacity>
                <TouchableOpacity onPress={() => setSidebarCollapsed(v => !v)} accessibilityRole="button" accessibilityLabel={sidebarCollapsed ? 'Expand sidebar' : 'Collapse sidebar'} style={{ width: 32, height: 32, borderRadius: 8, backgroundColor: 'rgba(255,255,255,0.14)', alignItems: 'center', justifyContent: 'center', ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}) }}>
                  <AppIcon name={sidebarCollapsed ? icons.chevR : icons.back} size={16} iconColor="#FFFFFF" />
                </TouchableOpacity>
              </View>
            </View>
            {sidebar.map(x => {
              const on = sideActive(route, x.r);
              return (
                <TouchableOpacity
                  key={x.r}
                  testID={`nav-${x.r}`}
                  onPress={() => setRoute(x.r)}
                  accessibilityRole="button"
                  accessibilityLabel={t(x.k)}
                  {...(Platform.OS === 'web' ? ({ title: t(x.k) } as any) : {})}
                  style={{
                    flexDirection: 'row',
                    alignItems: 'center',
                    justifyContent: sidebarCollapsed ? 'center' : 'flex-start',
                    gap: sidebarCollapsed ? 0 : 10,
                    minHeight: SIDE_ROW_H,
                    paddingHorizontal: sidebarCollapsed ? 0 : 10,
                    paddingVertical: 2,
                    borderRadius: 12,
                    backgroundColor: on ? '#2563EB' : 'transparent',
                    borderWidth: 1,
                    borderColor: on ? 'rgba(255,255,255,0.16)' : 'transparent',
                    borderLeftWidth: 1,
                    borderLeftColor: 'transparent',
                    marginVertical: SIDE_ROW_GAP,
                    ...(Platform.OS === 'web' ? {
                      cursor: 'pointer',
                      transition: 'background-color 180ms ease, border-color 180ms ease',
                    } as any : {}),
                  }}
                >
                  <View style={{
                    width: 28,
                    height: 28,
                    borderRadius: 8,
                    backgroundColor: x.color,
                    alignItems: 'center',
                    justifyContent: 'center',
                    borderWidth: 1,
                    borderColor: 'rgba(255,255,255,0.18)',
                    borderBottomWidth: on ? 2 : 1,
                    borderBottomColor: 'rgba(0,0,0,0.12)',
                    ...(Platform.OS === 'web' && on ? {
                      boxShadow: '0 2px 6px rgba(23,61,143,0.20)',
                      transition: 'transform 180ms ease, box-shadow 180ms ease',
                    } as any : {}),
                  }}>
                    <AppIcon name={x.icon} size={18} iconColor="#FFFFFF" />
                  </View>
                  {!sidebarCollapsed && <Text style={{
                    fontSize: 14,
                    color: '#FFFFFF',
                    fontWeight: on ? '700' : '500',
                  }}>
                    {t(x.k)}
                  </Text>}
                </TouchableOpacity>
              );
            })}
          </View>
          <View style={{ flex: 1, backgroundColor: 'transparent' }}>
            {qOpen ? header : null}
            <Animated.View style={{ flex: 1, opacity: routeTransition, transform: [{ translateY: routeTransition.interpolate({ inputRange: [0, 1], outputRange: [7, 0] }) }] }}>{body}</Animated.View>
            {bellList}
      {retView ? <ReturnModal id={retView} onClose={() => setRetView(null)} /> : null}
            {inv ? <InvoiceModal kind={inv.kind} id={inv.id} onClose={() => setInv(null)} onReturn={() => { const v = inv; setInv(null); openReturnFlow(v.kind, v.id); }} /> : null}
          </View>
        </View>
      </SafeAreaView>
    );
  }
  return (
    <SafeAreaView style={{ flex: 1, backgroundColor: color.bg, paddingTop: StatusBar.currentHeight, ...(Platform.OS === 'web' ? ({ backgroundImage: 'url("/assets/ethereal-blue-wave.png")', backgroundSize: 'cover', backgroundPosition: 'center' } as any) : {}) }}>
      {header}
      <Animated.View style={{ flex: 1, opacity: routeTransition, transform: [{ translateY: routeTransition.interpolate({ inputRange: [0, 1], outputRange: [7, 0] }) }] }}>{body}</Animated.View>
      {bellList}
      {retView ? <ReturnModal id={retView} onClose={() => setRetView(null)} /> : null}
      {inv ? <InvoiceModal kind={inv.kind} id={inv.id} onClose={() => setInv(null)} onReturn={() => { const v = inv; setInv(null); openReturnFlow(v.kind, v.id); }} /> : null}
      <View style={{ flexDirection: 'row', backgroundColor: '#fff', borderTopWidth: 1, borderTopColor: color.line }}>
        {tabs.map(x => {
          const active = tabOf(route) === x.r;
          return (
            <TouchableOpacity key={x.r} testID={`nav-${x.r}`} onPress={() => setRoute(x.r)} style={{ flex: 1, alignItems: 'center', paddingVertical: 8, minHeight: 56, gap: 2, backgroundColor: active ? '#EAF2FF' : '#FFFFFF' }}>
              <AppIcon name={x.icon} size={TAB_ICON_SIZE} iconColor={active ? color.primary : color.muted} />
              <Text style={{ fontSize: 12, color: active ? color.primary : color.muted, fontWeight: active ? '700' : '400' }}>{t(x.k)}</Text>
            </TouchableOpacity>
          );
        })}
      </View>
    </SafeAreaView>
  );
}
export default function App() { return <><AuthGate><AppProvider><Shell /></AppProvider></AuthGate><EntryDialogHost /></>; }
