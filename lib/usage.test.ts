// @ts-expect-error -- this project doesn't install Bun's types
import { beforeEach, expect, mock, test } from 'bun:test';

const kept = new Map<string, string>();
const made: { key: string; calls: unknown[] }[] = [];
mock.module('./storage', () => ({
  storage: { getString: (k: string) => kept.get(k), set: (k: string, v: string) => kept.set(k, v) },
}));
mock.module('posthog-react-native', () => ({
  PostHogPersistedProperty: { Queue: 'queue' },
  PostHog: class {
    calls: unknown[] = [];
    constructor(key: string) {
      made.push({ key, calls: this.calls });
    }
    capture = (event: string) => this.calls.push(event);
    captureException = (e: Error, tags: object) => this.calls.push([e.message, tags]);
    reset = () => this.calls.push('reset');
    setPersistedProperty = (key: string, value: unknown) => this.calls.push(`${key} = ${value}`);
    optIn = () => this.calls.push('optIn');
    optOut = () => this.calls.push('optOut');
  },
}));
const { openUsage } = await import('./usage');
const { clean } = await import('./usageClean');

beforeEach(() => {
  kept.clear();
  made.length = 0;
});

const sent = (value: string) =>
  JSON.stringify(
    clean({
      event: '$exception',
      properties: { $exception_list: [{ type: 'Error', value }], url: 'caliburr://?code=secret' },
    } as never),
  );

test('does nothing without a key', () => {
  expect(openUsage(undefined)).toBeNull();
  expect(made).toEqual([]);
});

test('stays off after a restart, and drops what was waiting', () => {
  openUsage('phc_test')!.setOn(false);
  expect(made[0].calls).toEqual(['reset', 'queue = null', 'optOut']);
  const usage = openUsage('phc_test')!;
  usage.capture('recipe added', {});
  usage.error(new Error('x'), { feature: 'test' });
  expect(usage.isOn()).toBe(false);
  expect(made.length).toBe(1);
  usage.setOn(true);
  expect(made[1].calls).toEqual(['optIn']);
});

test("Supabase's plain-object errors are reported with their code", () => {
  const usage = openUsage('phc_test')!;
  usage.error({ message: 'JWT expired', code: 'PGRST301', details: 'x' }, { feature: 'upvote' });
  usage.error(Object.assign(new Error('a'), { context: { status: 500 } }), { feature: 'fn' });
  usage.error(null, { feature: 'none' });
  usage.error({ message: 'b', code: 'not a code' }, { feature: 'odd' });
  expect(made[0].calls).toEqual([
    ['JWT expired', { feature: 'upvote', code: 'PGRST301' }],
    ['a', { feature: 'fn', code: '500' }],
    ['null', { feature: 'none' }],
    ['b', { feature: 'odd' }],
  ]);
});

test('messages that could quote someone are removed, and links always are', () => {
  const quoting = 'invalid input syntax for type uuid: "my note"';
  expect(sent(quoting)).toContain('Message removed');
  expect(sent(quoting)).not.toContain('my note');
  const known = 'duplicate key value violates unique constraint "recipe_upvotes_pkey"';
  expect(sent(known)).toContain('recipe_upvotes_pkey');
  expect(sent(known)).not.toContain('secret');
  expect(sent(known)).toContain('"app":"caliburr"');
});
