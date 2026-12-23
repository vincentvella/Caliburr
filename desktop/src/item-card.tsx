import { Image, Linking, StyleSheet, View } from 'react-native';

import { QUEUES, type Item, type Review } from './types';
import { Button, C, T } from './ui';

type Props = {
  item: Item;
  review?: Review;
  busy: boolean;
  onAct: (item: Item, action: string) => void;
  onReview: (item: Item) => void;
};

export function ItemCard({ item, review, busy, onAct, onReview }: Props) {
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
        <View style={styles.flex} />
        <Button
          title={review && !pending ? 'Ask Claude again' : 'Ask Claude'}
          label={`Ask Claude about ${item.title}`}
          busy={pending}
          onPress={() => onReview(item)}
        />
      </View>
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
  const verdict = QUEUES[item.kind].actions[review.action ?? ''] ?? 'Leave it for now';
  return (
    <View style={styles.review}>
      <T style={styles.verdict}>
        Claude suggests: {verdict} ({review.confidence} confidence)
      </T>
      <T selectable>{review.reason}</T>
      {review.sources
        ?.filter((url) => /^https?:\/\//.test(url))
        .map((url) => (
          <T
            key={url}
            accessibilityRole="link"
            numberOfLines={1}
            style={styles.link}
            onPress={() => Linking.openURL(url)}
          >
            {url}
          </T>
        ))}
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
});
