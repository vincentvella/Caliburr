import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import type { Item } from './types';
import { Button, C, T } from './ui';

type Props = {
  item: Item;
  values: Record<string, string | number | null>;
  busy: boolean;
  onSave: (values: Record<string, string>) => void;
};

/** Every field, editable. The server checks the values and works out which of them changed. */
export function ValueForm({ item, values: initial, busy, onSave }: Props) {
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(Object.entries(initial).map(([field, v]) => [field, String(v ?? '')])),
  );
  return (
    <View style={styles.form}>
      {Object.entries(values).map(([field, value]) => {
        const name = field.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
        return (
          <View key={field} style={styles.field}>
            <T style={styles.name}>{name}</T>
            <TextInput
              accessibilityLabel={`${name} for ${item.title}`}
              value={value}
              placeholder="Empty"
              placeholderTextColor={C.dim}
              onChangeText={(text) => setValues((v) => ({ ...v, [field]: text }))}
              style={styles.input}
            />
          </View>
        );
      })}
      <View style={styles.save}>
        <Button
          primary
          title={item.kind === 'edit' ? 'Apply this instead' : 'Save values'}
          label={`Save values for ${item.title}`}
          disabled={busy}
          onPress={() => onSave(values)}
        />
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  form: { gap: 8, borderTopWidth: 1, borderTopColor: C.border, paddingTop: 12 },
  field: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { width: 120, color: C.dim },
  input: {
    width: 260,
    color: C.text,
    backgroundColor: C.bg,
    borderColor: C.raised,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 14,
  },
  save: { flexDirection: 'row' },
});
