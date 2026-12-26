import React, { useEffect, useState } from 'react';
import { Modal, Platform, ScrollView, StyleSheet, Text, TextInput, TouchableOpacity, View } from 'react-native';
import { useApp } from '../store';
import type { ServiceItem } from '../api';
import { RequiredLabel } from '../ui';
import { parseNum } from '../bn';
import { AppIcon, icons } from '../icons';

/** Add or edit a service: a non-stock charge or deduction used on sale and purchase invoices. */
export function ServiceModal({ visible, service, onClose, onSaved }: { visible: boolean; service: ServiceItem | null; onClose: () => void; onSaved: () => void }) {
  const { lang, saveService } = useApp();
  const label = (bn: string, en: string) => lang === 'bn' ? bn : en;
  const [code, setCode] = useState('');
  const [name, setName] = useState('');
  const [effect, setEffect] = useState<ServiceItem['effect']>('add');
  const [rate, setRate] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');

  useEffect(() => {
    if (!visible) return;
    setCode(service?.code ?? '');
    setName(service?.name ?? '');
    setEffect(service?.effect ?? 'add');
    setRate(service?.rate ? String(service.rate) : '');
    setError('');
  }, [visible, service]);

  const save = async () => {
    if (busy) return;
    if (!name.trim()) { setError(label('সার্ভিসের নাম আবশ্যক।', 'Service name is required.')); return; }
    setBusy(true);
    setError('');
    try {
      await saveService({ id: service?.id, code: code.trim(), name: name.trim(), effect, rate: Math.max(0, parseNum(rate)) });
      onSaved();
    } catch (e) {
      setError(e instanceof Error ? e.message : label('সংরক্ষণ ব্যর্থ হয়েছে।', 'Save failed.'));
    } finally { setBusy(false); }
  };
  const effectLabel = (value: ServiceItem['effect']) => value === 'add' ? label('মোটের সাথে যোগ হবে', 'Added to total') : label('মোট থেকে বাদ যাবে', 'Deducted from total');

  return (
    <Modal visible={visible} transparent animationType="fade" onRequestClose={onClose}>
      <View style={s.backdrop}>
        <View style={s.box} testID="service-modal">
          <View style={s.header}>
            <Text style={s.title}>{service ? label('সার্ভিস সম্পাদনা', 'Edit service') : label('নতুন সার্ভিস যোগ করুন', 'Add new service')}</Text>
            <TouchableOpacity onPress={onClose} accessibilityRole="button" accessibilityLabel={label('বন্ধ করুন', 'Close')} style={{ padding: 4 }}>
              <AppIcon name={icons.cancel} size={20} iconColor="#64748B" />
            </TouchableOpacity>
          </View>

          <ScrollView style={{ padding: 18, maxHeight: 520 }} keyboardShouldPersistTaps="handled">
            <Text style={s.hint}>{label('সার্ভিস স্টকে যোগ হয় না। ক্রয় ও বিক্রয়ের পণ্যের তালিকায় কোড বা নাম দিয়ে বেছে নেওয়া যাবে।', 'Services are not stock. Pick them by code or name in the purchase and sale product list.')}</Text>
            <View style={s.row}>
              <View style={{ flex: 1 }}>
                <Text style={s.label}>{label('কোড (ঐচ্ছিক)', 'Code (optional)')}</Text>
                <TextInput testID="service-code" accessibilityLabel={label('সার্ভিস কোড', 'Service code')} value={code} onChangeText={setCode} style={s.input} />
              </View>
              <View style={{ flex: 1.6 }}>
                <RequiredLabel text={label('সার্ভিসের নাম', 'Service name')} required style={s.label} />
                <TextInput testID="service-name" accessibilityLabel={label('সার্ভিসের নাম', 'Service name')} value={name} onChangeText={setName} style={s.input} />
              </View>
            </View>
            <Text style={s.label}>{label('ইনভয়েসে হিসাব', 'Effect on invoice')}</Text>
            <View style={s.row}>
              {(['add', 'deduct'] as const).map(value => (
                <TouchableOpacity key={value} testID={`service-effect-${value}`} onPress={() => setEffect(value)}
                  accessibilityRole="radio" accessibilityState={{ checked: effect === value }}
                  style={[s.choice, effect === value && s.choiceOn]}>
                  <Text style={[s.choiceText, effect === value && { color: '#fff' }]}>{value === 'add' ? '+ ' : '− '}{effectLabel(value)}</Text>
                </TouchableOpacity>
              ))}
            </View>
            <Text style={s.label}>{label('সাধারণ দর ৳ (ঐচ্ছিক, ইনভয়েসে বদলানো যাবে)', 'Default rate ৳ (optional, can be changed on the invoice)')}</Text>
            <TextInput testID="service-rate" accessibilityLabel={label('সাধারণ দর', 'Default rate')} value={rate} onChangeText={setRate} keyboardType="numeric" style={s.input} />

            {error ? <Text accessibilityRole="alert" style={{ marginTop: 12, fontSize: 13, fontWeight: '700', color: '#DC2626' }}>{error}</Text> : null}

            <View style={{ height: 24 }} />
          </ScrollView>

          <View style={s.footer}>
            <TouchableOpacity accessibilityRole="button" onPress={onClose} style={s.cancel}>
              <Text style={{ color: '#475569', fontSize: 14, fontWeight: '600' }}>{label('বাতিল', 'Cancel')}</Text>
            </TouchableOpacity>
            <TouchableOpacity testID="service-save" accessibilityRole="button" onPress={save} disabled={busy} style={[s.save, busy && { opacity: 0.6 }]}>
              <AppIcon name={icons.save} size={18} iconColor="#fff" />
              <Text style={{ color: '#fff', fontSize: 14, fontWeight: '700' }}>{service ? label('আপডেট করুন', 'Update') : label('সংরক্ষণ করুন', 'Save')}</Text>
            </TouchableOpacity>
          </View>
        </View>
      </View>
    </Modal>
  );
}

const s = StyleSheet.create({
  backdrop: { flex: 1, backgroundColor: 'rgba(0,0,0,0.5)', alignItems: 'center', justifyContent: 'center', padding: 16 },
  box: { width: '100%', maxWidth: 540, backgroundColor: '#fff', borderRadius: 14, overflow: 'hidden' },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingHorizontal: 18, paddingVertical: 14, borderBottomWidth: 1, borderBottomColor: '#D2E3F3' },
  title: { fontSize: 16, fontWeight: '700', color: '#0F172A' },
  hint: { fontSize: 12, lineHeight: 18, color: '#64748B', marginBottom: 14 },
  row: { flexDirection: 'row', gap: 14, marginBottom: 14 },
  label: { fontSize: 13, color: '#334155', fontWeight: '500', marginBottom: 6 },
  input: { borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 8, backgroundColor: '#fff', paddingHorizontal: 10, height: 40, fontSize: 13, color: '#0F172A', ...(Platform.OS === 'web' ? ({ outlineStyle: 'none' } as any) : {}) },
  choice: { flex: 1, minHeight: 42, borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 8, alignItems: 'center', justifyContent: 'center', paddingHorizontal: 8 },
  choiceOn: { backgroundColor: '#1c70b9', borderColor: '#1c70b9' },
  choiceText: { fontSize: 13, fontWeight: '700', color: '#334155' },
  footer: { flexDirection: 'row', justifyContent: 'flex-end', gap: 12, paddingHorizontal: 18, paddingVertical: 12, borderTopWidth: 1, borderTopColor: '#D2E3F3' },
  cancel: { borderWidth: 1, borderColor: '#CBD5E1', borderRadius: 8, paddingHorizontal: 16, paddingVertical: 9 },
  save: { flexDirection: 'row', alignItems: 'center', gap: 6, backgroundColor: '#1c70b9', borderRadius: 8, paddingHorizontal: 16, paddingVertical: 9 },
});
