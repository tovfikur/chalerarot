import React from 'react';
import { Text, View } from 'react-native';
import { invoiceColumnWidths } from './invoice';

export function InvoiceProductRow({ cells, header = false, returned = false }: {
  cells: string[]; header?: boolean; returned?: boolean;
}) {
  return (
    <View style={{ flexDirection: 'row', backgroundColor: header ? '#EFF6FF' : returned ? '#FFF5F5' : '#FFFFFF', borderBottomWidth: 1, borderColor: '#CBD5E1', paddingVertical: 8 }}>
      {cells.map((value, index) => (
        <Text key={index} style={{ flex: invoiceColumnWidths[index], paddingHorizontal: 4, fontSize: 13, textAlign: index ? 'right' : 'left', fontWeight: header || index === 4 ? '700' : '500', color: returned ? '#B91C1C' : '#1E293B' }}>{value}</Text>
      ))}
    </View>
  );
}
