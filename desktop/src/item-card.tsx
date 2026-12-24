import { useState } from 'react';
import { Image, Linking, StyleSheet, TextInput, View } from 'react-native';

import { MergePicker } from './merge-picker';
import { ValueForm } from './value-form';
import { QUEUES, type Check, type Evidence, type Item, type Review, type Target } from './types';
import { Button, C, T } from './ui';

type Props = {
  item: Item;
  review?: Review;
  busy: boolean;
  onAct: (item: Item, action: string) => void;
  onReview: (item: Item) => void;
  onFix: (item: Item, values: Record<string, string>) => void;
  targets: Target[];
  onMerge: (item: Item, target: Target) => void;
};

export function ItemCard(props: Props) {
  const { item, review, busy, onAct, onReview, onFix, targets, onMerge } = props;
  const [open, setOpen] = useState<'edit' | 'merge' | null>(null);
  const toggle = (panel: 'edit' | 'merge') => setOpen(open === panel ? null : panel);
  const merging = open === 'merge';
  const values = item.proposed ?? item.fields;
  const { actions } = QUEUES[item.kind];
  const pending = review?.status === 'queued' || review?.status === 'running';
  return (
    <View style={styles.card}>
      <View style={styles.row}>
        <T style={styles.title}>{item.title}</T>
        <T style={styles.dim}>{item.note}</T>
      </View>

      <View style={styles.row}>
        <View style={styles.facts}>
          {item.facts.map((f) => (
            <View key={f.label} style={styles.fact}>
              <T style={[styles.dim, styles.factLabel]}>{f.label}</T>
              {f.before !== undefined && <T style={styles.before}>{f.before}</T>}
              <T selectable style={[styles.flex, f.before !== undefined && styles.after]}>
                {f.value}
              </T>
            </View>
          ))}
          {item.body && <T selectable>{item.body}</T>}
        </View>
        {item.imageUrl && (
          <Image
            accessibilityLabel={`Photo of ${item.title}`}
            source={{ uri: item.imageUrl }}
            resizeMode="contain"
            style={styles.image}
          />
        )}
      </View>

      {review && <ReviewNote item={item} review={review} />}
      {review?.checks && review.checks.length > 0 && (
        <Checks
          key={JSON.stringify(review.checks)} // a new review starts from its own values
          item={item}
          checks={review.checks}
          busy={busy}
          onFix={(values) => onFix(item, values)}
        />
      )}

      <View style={styles.actions}>
        {Object.entries(actions).map(([action, title]) => (
          <Button
            key={action}
            title={title}
            label={`${title} ${item.title}`}
            primary={review?.status === 'done' && review.action === action}
            disabled={busy}
            onPress={() => onAct(item, action)}
          />
        ))}
        {values && (
          <Button
            title={open === 'edit' ? 'Cancel editing' : 'Edit values…'}
            label={`${open === 'edit' ? 'Cancel editing' : 'Edit values for'} ${item.title}`}
            disabled={busy}
            onPress={() => toggle('edit')}
          />
        )}
        {item.fields && (
          <Button
            title={merging ? 'Cancel merge' : 'Merge into…'}
            label={`${merging ? 'Cancel merging' : 'Merge'} ${item.title}`}
            disabled={busy}
            onPress={() => toggle('merge')}
          />
        )}
        <View style={styles.flex} />
        <Button
          title={review && !pending ? 'Ask Claude again' : 'Ask Claude'}
          label={`Ask Claude about ${item.title}`}
          busy={pending}
          onPress={() => onReview(item)}
        />
      </View>
      {open === 'edit' && values && (
        <ValueForm
          item={item}
          values={{
            ...values,
            ...Object.fromEntries(
              (review?.checks ?? []).filter(needsChange).map((c) => [c.field, c.value]),
            ),
          }}
          busy={busy}
          onSave={(changed) => onFix(item, changed)}
        />
      )}
      {merging && (
        <MergePicker item={item} targets={targets} busy={busy} onPick={(t) => onMerge(item, t)} />
      )}
    </View>
  );
}

function ReviewNote({ item, review }: { item: Item; review: Review }) {
  if (review.status === 'failed') return <T style={{ color: C.bad }}>{review.error}</T>;
  if (review.status !== 'done') {
    return (
      <T style={styles.dim}>
        {review.status === 'queued' ? 'Waiting for Claude' : 'Claude is checking this'}
      </T>
    );
  }
  const needsFix = item.fields && review.checks?.some(needsChange);
  const verdict = needsFix
    ? 'Fix it first'
    : (QUEUES[item.kind].actions[review.action ?? ''] ?? 'Leave it for now');
  return (
    <View style={styles.review}>
      <T style={styles.verdict}>
        Claude suggests: {verdict} ({review.confidence} confidence)
      </T>
      <T selectable>{review.reason}</T>
      {!review.checks?.length &&
        review.sources?.map((url) => <SourceLink key={url} url={url} title={url} />)}
    </View>
  );
}

function SourceLink({ url, title }: { url: string; title: string }) {
  if (!/^https?:\/\//.test(url)) return null;
  return (
    <T
      accessibilityRole="link"
      numberOfLines={1}
      style={styles.link}
      onPress={() => Linking.openURL(url)}
    >
      {title}
    </T>
  );
}

const needsChange = (c: Check) => c.status === 'wrong' || c.status === 'missing';

const STATUS: Record<Check['status'], { text: string; color: string }> = {
  wrong: { text: 'Wrong', color: C.bad },
  missing: { text: 'Missing', color: C.accent },
  unconfirmed: { text: 'Not confirmed', color: C.accent },
  correct: { text: 'Correct', color: C.good },
};
const ORDER = Object.keys(STATUS);

type ChecksProps = {
  item: Item;
  checks: Check[];
  busy: boolean;
  onFix: (values: Record<string, string>) => void;
};

/** The evidence for each field, and for equipment being verified, the fixes it supports. */
function Checks({ item, checks, busy, onFix }: ChecksProps) {
  const canFix = (c: Check) => !!item.fields && needsChange(c);
  const [values, setValues] = useState<Record<string, string>>(() =>
    Object.fromEntries(checks.filter(canFix).map((c) => [c.field, c.value])),
  );
  const [skipped, setSkipped] = useState<string[]>([]);
  const chosen = Object.entries(values).filter(([field]) => !skipped.includes(field));
  const toggle = (field: string) =>
    setSkipped((s) => (s.includes(field) ? s.filter((f) => f !== field) : [...s, field]));

  return (
    <View style={styles.checks}>
      {[...checks]
        .sort((a, b) => ORDER.indexOf(a.status) - ORDER.indexOf(b.status))
        .map((check) => {
          const { field, label, status, value, evidence } = check;
          const skip = skipped.includes(field);
          return (
            <View key={field} style={[styles.check, skip && styles.skipped]}>
              <View style={styles.checkName}>
                <T>{label}</T>
                <T style={{ color: STATUS[status].color }}>{STATUS[status].text}</T>
              </View>
              <View style={styles.checkBody}>
                {canFix(check) ? (
                  <View style={styles.fix}>
                    <T style={styles.before}>{String(item.fields?.[field] ?? '—')}</T>
                    <TextInput
                      accessibilityLabel={`New ${label} for ${item.title}`}
                      value={values[field]}
                      editable={!skip}
                      placeholder="Empty"
                      placeholderTextColor={C.dim}
                      onChangeText={(text) => setValues((v) => ({ ...v, [field]: text }))}
                      style={styles.input}
                    />
                    <Button
                      title={skip ? 'Include' : 'Skip'}
                      label={`${skip ? 'Include' : 'Skip'} ${label}`}
                      onPress={() => toggle(field)}
                    />
                  </View>
                ) : (
                  value !== '' && (
                    <T selectable>{status === 'wrong' ? `Should be ${value}` : value}</T>
                  )
                )}
                {evidence.map((e, i) => (
                  <EvidenceLine key={i} evidence={e} />
                ))}
                {evidence.length === 0 && <T style={styles.dim}>No evidence given</T>}
              </View>
            </View>
          );
        })}
      {Object.keys(values).length > 0 && (
        <View style={styles.actions}>
          <Button
            primary
            title={`Apply ${chosen.length} ${chosen.length === 1 ? 'fix' : 'fixes'}`}
            label={`Apply ${chosen.length} fixes to ${item.title}`}
            disabled={busy || chosen.length === 0}
            onPress={() => onFix(Object.fromEntries(chosen))}
          />
        </View>
      )}
    </View>
  );
}

function EvidenceLine({ evidence: { quote, url, from, onPage } }: { evidence: Evidence }) {
  const host = url.replace(/^https?:\/\/(www\.)?/, '').split('/')[0];
  return (
    <View>
      <T selectable>“{quote}”</T>
      <View style={styles.source}>
        <SourceLink url={url} title={`${host} (${from})`} />
        <T style={{ color: onPage ? C.good : onPage === false ? C.bad : C.dim }}>
          {onPage
            ? 'Quote found on page'
            : onPage === false
              ? 'Quote not found on page'
              : 'Page could not be checked'}
        </T>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  card: {
    backgroundColor: C.card,
    borderColor: C.border,
    borderWidth: 1,
    borderRadius: 12,
    padding: 16,
    gap: 12,
  },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: 16 },
  title: { flex: 1, fontSize: 17, lineHeight: 24, fontWeight: '600' },
  dim: { color: C.dim },
  facts: { flex: 1, gap: 4 },
  fact: { flexDirection: 'row', gap: 12 },
  factLabel: { width: 120 },
  before: { maxWidth: '45%', color: C.bad, textDecorationLine: 'line-through' },
  after: { color: C.good, fontWeight: '600' },
  image: { width: 200, height: 150, borderRadius: 8, backgroundColor: C.text },
  review: { borderLeftWidth: 2, borderLeftColor: C.accent, paddingLeft: 12, gap: 4 },
  verdict: { color: C.accent, fontWeight: '600' },
  link: { color: C.dim, textDecorationLine: 'underline' },
  actions: { flexDirection: 'row', gap: 8 },
  checks: { gap: 14 },
  check: { flexDirection: 'row', gap: 12 },
  skipped: { opacity: 0.45 },
  checkName: { width: 120 },
  checkBody: { flex: 1, gap: 6 },
  fix: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  source: { flexDirection: 'row', gap: 12 },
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
});
