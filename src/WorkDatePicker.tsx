import React, { useState } from 'react';
import { View, Text, TouchableOpacity, Modal, Platform, ActivityIndicator } from 'react-native';
import { useApp } from './store';
import { realToday } from './workDate';
import { color, toBnDigits, Btn } from './ui';
import { AppIcon, icons } from './icons';
import { MonthCal } from './screens';

const MONTHS_BN = ['জানুয়ারি', 'ফেব্রুয়ারি', 'মার্চ', 'এপ্রিল', 'মে', 'জুন', 'জুলাই', 'আগস্ট', 'সেপ্টেম্বর', 'অক্টোবর', 'নভেম্বর', 'ডিসেম্বর'];
const MONTHS_EN = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

export function formatWorkDate(date: string, lang: 'bn' | 'en') {
  const [y, m, d] = date.split('-').map(Number);
  return lang === 'bn' ? `${toBnDigits(d)} ${MONTHS_BN[m - 1]}, ${toBnDigits(y)}` : `${d} ${MONTHS_EN[m - 1]} ${y}`;
}

/** Shows the working date and lets the user pick another one for the whole software. */
export function WorkDateChip({ variant }: { variant: 'header' | 'sidebar' }) {
  const { workDate, setWorkDate, lang } = useApp();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const bn = lang === 'bn';
  const isToday = workDate === realToday();
  const label = isToday ? (bn ? 'আজ' : 'Today') : (bn ? 'কাজের তারিখ' : 'Working date');
  const pick = async (date: string) => {
    setBusy(true);
    try { await setWorkDate(date); setOpen(false); } finally { setBusy(false); }
  };
  const onSidebar = variant === 'sidebar';
  // The sidebar is narrow: a changed date shows without its label, the amber colour marks it.
  const shown = onSidebar && !isToday ? formatWorkDate(workDate, lang) : `${label}: ${formatWorkDate(workDate, lang)}`;
  const textColor = onSidebar ? (isToday ? '#FFFFFF' : '#FDE68A') : (isToday ? '#64748B' : '#B45309');
  return (
    <>
      <TouchableOpacity
        onPress={() => setOpen(true)}
        testID={`work-date-${variant}`}
        accessibilityRole="button"
        accessibilityLabel={bn ? 'কাজের তারিখ বদলান' : 'Change working date'}
        style={{
          flexDirection: 'row', alignItems: 'center', gap: 6, alignSelf: 'flex-start', maxWidth: '100%',
          paddingHorizontal: 8, paddingVertical: 3, borderRadius: 8, marginTop: 2,
          borderWidth: 1,
          borderColor: isToday ? (onSidebar ? 'rgba(255,255,255,0.22)' : '#CBD5E1') : '#F59E0B',
          backgroundColor: isToday ? (onSidebar ? 'rgba(255,255,255,0.08)' : '#F8FAFC') : (onSidebar ? 'rgba(245,158,11,0.18)' : '#FFFBEB'),
          ...(Platform.OS === 'web' ? ({ cursor: 'pointer' } as any) : {}),
        }}
      >
        <AppIcon name={icons.calendar} size={13} iconColor={textColor} />
        <Text style={{ fontSize: 12.5, fontWeight: isToday ? '500' : '700', color: textColor }} numberOfLines={1}>
          {shown}
        </Text>
      </TouchableOpacity>
      {open ? (
        <Modal visible transparent animationType="fade" onRequestClose={() => setOpen(false)}>
          <View style={{ flex: 1, backgroundColor: 'rgba(0,0,0,0.45)', alignItems: 'center', justifyContent: 'center', padding: 12 }}>
            <View style={{ width: '100%', maxWidth: 380, backgroundColor: color.bg, borderRadius: 16, overflow: 'hidden' }}>
              <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: 14, paddingRight: 4, backgroundColor: color.primary }}>
                <Text style={{ color: '#fff', fontSize: 17, fontWeight: '700', flex: 1 }}>{bn ? 'কাজের তারিখ বেছে নিন' : 'Choose working date'}</Text>
                <TouchableOpacity onPress={() => setOpen(false)} accessibilityRole="button" accessibilityLabel={bn ? 'বন্ধ করুন' : 'Close'} style={{ minHeight: 48, minWidth: 48, alignItems: 'center', justifyContent: 'center' }}>
                  <AppIcon name={icons.cancel} size={22} iconColor="#fff" />
                </TouchableOpacity>
              </View>
              <View style={{ padding: 14 }}>
                <Text style={{ fontSize: 13, color: color.muted, marginBottom: 10 }}>
                  {bn
                    ? 'যে তারিখ বাছবেন, সফটওয়্যারের সব নতুন এন্ট্রি (বিক্রয়, ক্রয়, পেমেন্ট, খরচ, ফেরত, স্টক) আর "আজকের" হিসাব সেই তারিখে হবে। আসল দিন বদলালে আবার আজকের তারিখে ফিরে যাবে।'
                    : 'Every new entry (sales, purchases, payments, expenses, returns, stock) and every "today" figure uses this date. It goes back to the real date when the day changes.'}
                </Text>
                <MonthCal selected={workDate} onPick={pick} />
                {busy ? <ActivityIndicator style={{ marginTop: 8 }} color={color.primary} /> : null}
                <View style={{ flexDirection: 'row', gap: 8, marginTop: 6 }}>
                  {!isToday ? <View style={{ flex: 1 }}><Btn label={bn ? 'আজকের তারিখে ফিরুন' : 'Back to today'} onPress={() => pick(realToday())} /></View> : null}
                  <View style={{ flex: 1 }}><Btn kind="ghost" label={bn ? 'বাতিল' : 'Cancel'} onPress={() => setOpen(false)} /></View>
                </View>
              </View>
            </View>
          </View>
        </Modal>
      ) : null}
    </>
  );
}
