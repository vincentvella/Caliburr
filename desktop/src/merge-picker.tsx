import { useState } from 'react';
import { StyleSheet, TextInput, View } from 'react-native';

import { findTargets } from './merge';
import type { Item, Target } from './types';
import { Button, C, T } from './ui';

type Props = {
  item: Item;
  targets: Target[];
  busy: boolean;
  onPick: (target: Target) => void;
};

export function MergePicker({ item, targets, busy, onPick }: Props) {
  const [search, setSearch] = useState('');
  const found = findTargets(item, targets, search);
  return (
    <View style={styles.picker}>
      <TextInput
        accessibilityLabel={`Find what ${item.title} duplicates`}
        value={search}
        onChangeText={setSearch}
        placeholder="Find the entry to keep"
        placeholderTextColor={C.dim}
        style={styles.input}
      />
      {found.map((target) => (
        <View key={target.id} style={styles.target}>
          <T style={styles.name}>{target.name}</T>
          <T style={[styles.status, { color: target.verified ? C.good : C.dim }]}>
            {target.verified ? 'Verified' : 'Not verified'}
          </T>
          <Button
            title="Merge into this"
            label={`Merge ${item.title} into ${target.name}`}
            disabled={busy}
            onPress={() => onPick(target)}
          />
        </View>
      ))}
      {found.length === 0 && (
        <T style={{ color: C.dim }}>{search ? 'No match' : 'No similar names. Try searching.'}</T>
      )}
    </View>
  );
}

const styles = StyleSheet.create({
  picker: { gap: 8, borderTopWidth: 1, borderTopColor: C.border, paddingTop: 12 },
  input: {
    width: 360,
    color: C.text,
    backgroundColor: C.bg,
    borderColor: C.raised,
    borderWidth: 1,
    borderRadius: 8,
    paddingHorizontal: 10,
    paddingVertical: 6,
    fontSize: 14,
  },
  target: { flexDirection: 'row', alignItems: 'center', gap: 12 },
  name: { width: 300 },
  status: { width: 90 },
});
