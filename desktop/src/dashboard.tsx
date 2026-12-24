import { useCallback, useEffect, useMemo, useState } from 'react';
import { ActivityIndicator, Alert, Pressable, ScrollView, StyleSheet, View } from 'react-native';

import { ItemCard } from './item-card';
import type { Api } from './server';
import { KINDS, QUEUES, type Item, type Kind, type Review, type Target } from './types';
import { Button, C, T } from './ui';

const message = (e: unknown) => (e instanceof Error ? e.message : String(e));
const isPending = (r?: Review) => r?.status === 'queued' || r?.status === 'running';

function useQueues(api: Api) {
  const [items, setItems] = useState<Item[] | null>(null);
  const [reviews, setReviews] = useState<Record<string, Review>>({});
  const [targets, setTargets] = useState<Target[]>([]);
  const [error, setError] = useState('');

  const refresh = useCallback(async () => {
    try {
      setItems(await api<Item[]>('GET', '/items'));
      setReviews(await api<Record<string, Review>>('GET', '/reviews'));
      setTargets(await api<Target[]>('GET', '/targets'));
      setError('');
    } catch (e) {
      setError(message(e));
    }
  }, [api]);

  useEffect(() => {
    refresh();
  }, [refresh]);

  const working = Object.values(reviews).some(isPending);
  useEffect(() => {
    if (!working) return;
    const timer = setInterval(() => {
      api<Record<string, Review>>('GET', '/reviews').then(setReviews, (e) => setError(message(e)));
    }, 2000);
    return () => clearInterval(timer);
  }, [api, working]);

  return { items, targets, reviews, setReviews, error, refresh };
}

type Props = { api: Api; email: string; onSignedOut: () => void };

export function Dashboard({ api, email, onSignedOut }: Props) {
  const { items, targets, reviews, setReviews, error, refresh } = useQueues(api);
  const [kind, setKind] = useState<Kind>('edit');
  const [acting, setActing] = useState(false);

  const shown = useMemo(() => (items ?? []).filter((i) => i.kind === kind), [items, kind]);
  // A review of an older version of the item says nothing about this one.
  const reviewOf = (item: Item) => {
    const review = reviews[item.key];
    return review?.rev === item.rev ? review : undefined;
  };
  const unreviewed = shown.filter((i) => !reviewOf(i) || reviewOf(i)?.status === 'failed');
  const confident = shown.flatMap((item) => {
    const { action = '', confidence, status } = reviewOf(item) ?? {};
    const title = QUEUES[kind].actions[action];
    return status === 'done' && confidence === 'high' && title ? [{ item, action, title }] : [];
  });

  async function ask(targets: Item[]) {
    try {
      const keys = targets.map((i) => i.key);
      setReviews(await api<Record<string, Review>>('POST', '/reviews', { keys }));
    } catch (e) {
      Alert.alert('Could not ask Claude', message(e));
    }
  }

  async function apply(decisions: { item: Item; action: string }[]) {
    setActing(true);
    const failed: string[] = [];
    for (const { item, action } of decisions) {
      try {
        await api('POST', '/act', { key: item.key, rev: item.rev, action });
      } catch (e) {
        failed.push(`${item.title}: ${message(e)}`);
      }
    }
    await refresh();
    setActing(false);
    if (failed.length) Alert.alert('Some of that did not go through', failed.join('\n'));
  }

  async function change(verb: 'fix' | 'merge', item: Item, body: object) {
    setActing(true);
    try {
      await api('POST', `/${verb}`, { key: item.key, rev: item.rev, ...body });
    } catch (e) {
      Alert.alert(`Could not ${verb} ${item.title}`, message(e));
    }
    await refresh();
    setActing(false);
  }

  function confirmMerge(item: Item, target: Target) {
    Alert.alert(
      `Merge ${item.title} into ${target.name}?`,
      `Its recipes, and everyone who has it saved, move to ${target.name}. Then ${item.title} is deleted. This can't be undone.`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Merge',
          style: 'destructive',
          onPress: () => change('merge', item, { into: target.id }),
        },
      ],
    );
  }

  function confirmAll() {
    Alert.alert(
      `Apply ${confident.length} of Claude's suggestions?`,
      confident.map(({ item, title }) => `${title}: ${item.title}`).join('\n'),
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Apply', onPress: () => apply(confident) },
      ],
    );
  }

  async function signOut() {
    await api('DELETE', '/session').catch(() => {});
    onSignedOut();
  }

  return (
    <View style={styles.root}>
      <View style={styles.sidebar}>
        <T style={styles.brand}>Caliburr Admin</T>
        {KINDS.map((k) => (
          <Pressable
            key={k}
            accessibilityRole="button"
            accessibilityLabel={QUEUES[k].label}
            accessibilityState={{ selected: k === kind }}
            onPress={() => setKind(k)}
            onAccessibilityTap={() => setKind(k)}
            style={[styles.nav, k === kind && { backgroundColor: C.raised }]}
          >
            <T style={styles.flex}>{QUEUES[k].label}</T>
            <T style={{ color: C.dim }}>{items?.filter((i) => i.kind === k).length ?? ''}</T>
          </Pressable>
        ))}
        <View style={styles.flex} />
        <T numberOfLines={1} style={{ color: C.dim }}>
          {email}
        </T>
        <Button title="Sign out" onPress={signOut} />
      </View>

      <View style={styles.flex}>
        <View style={styles.header}>
          <T style={styles.heading}>{QUEUES[kind].label}</T>
          <Button title="Refresh" disabled={acting} onPress={refresh} />
          {confident.length > 0 && (
            <Button
              title={`Apply ${confident.length} high-confidence`}
              busy={acting}
              onPress={confirmAll}
            />
          )}
          {unreviewed.length > 0 && (
            <Button
              primary
              title={`Ask Claude about ${unreviewed.length}`}
              onPress={() => ask(unreviewed)}
            />
          )}
        </View>
        {error !== '' && <T style={styles.error}>{error}</T>}
        {items === null ? (
          error === '' && <ActivityIndicator color={C.accent} style={styles.flex} />
        ) : shown.length === 0 ? (
          <T style={styles.empty}>Nothing waiting here</T>
        ) : (
          <ScrollView key={kind} contentContainerStyle={styles.list}>
            {shown.map((item) => (
              <ItemCard
                key={`${item.key}:${item.rev}`} // a saved change closes the form; a failed one keeps it
                item={item}
                review={reviewOf(item)}
                busy={acting}
                onAct={(i, action) => apply([{ item: i, action }])}
                onReview={(i) => ask([i])}
                onFix={(i, values) => change('fix', i, { values })}
                targets={targets}
                onMerge={confirmMerge}
              />
            ))}
          </ScrollView>
        )}
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  root: { flex: 1, flexDirection: 'row', backgroundColor: C.bg },
  sidebar: {
    width: 230,
    padding: 16,
    gap: 4,
    backgroundColor: C.card,
    borderRightWidth: 1,
    borderRightColor: C.border,
  },
  brand: { fontSize: 18, lineHeight: 26, fontWeight: '700', marginBottom: 12 },
  nav: { flexDirection: 'row', borderRadius: 8, paddingHorizontal: 10, paddingVertical: 7 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 8, padding: 20 },
  heading: { flex: 1, fontSize: 22, lineHeight: 28, fontWeight: '700' },
  error: { color: C.bad, paddingHorizontal: 20, paddingBottom: 12 },
  empty: { color: C.dim, paddingHorizontal: 20 },
  list: { paddingHorizontal: 20, paddingBottom: 24, gap: 12 },
});
