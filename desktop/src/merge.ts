import type { Item, Target } from './types';

const words = (s: string) => s.toLowerCase().match(/[\p{L}\p{N}]+/gu) ?? [];

/** What this entry could be a duplicate of: the closest names first, or whatever matches the search. */
export function findTargets(item: Pick<Item, 'key' | 'title'>, targets: Target[], search: string) {
  const [, type, id] = item.key.split(':');
  const own = new Set(words(item.title));
  const wanted = words(search);
  const shared = (t: Target) => new Set(words(t.name).filter((w) => own.has(w))).size;
  return targets
    .filter((t) => t.type === type && t.id !== id)
    .filter((t) =>
      wanted.length ? wanted.every((w) => t.name.toLowerCase().includes(w)) : shared(t) > 0,
    )
    .sort((a, b) => shared(b) - shared(a) || Number(b.verified) - Number(a.verified))
    .slice(0, 6);
}
