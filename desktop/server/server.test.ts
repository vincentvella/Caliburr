import { afterAll, beforeAll, expect, test } from 'bun:test';
import { chmodSync, mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';

import type { Item, Review } from '../src/types';
import { promptFor } from './claude';
import { fakeSupabase } from './fake-supabase';

// Drives the real server process against a fake Supabase and a fake `claude`.
const dir = mkdtempSync(join(tmpdir(), 'caliburr-admin-test-'));
const supabase = fakeSupabase();
const outsider = fakeSupabase({ isAdmin: false });
const procs: ReturnType<typeof Bun.spawn>[] = [];

async function startServer(supabaseUrl: string, name: string) {
  const claude = join(dir, 'claude');
  const answer = { action: 'reject', confidence: 'high', reason: 'Conical burrs.', sources: [] };
  // Records its arguments, and gives an answer that is not a valid action for feature requests.
  writeFileSync(
    claude,
    `#!/bin/sh\nprintf '%s\\n' "$*" >> '${join(dir, 'args')}'\necho '${JSON.stringify({ structured_output: answer })}'\n`,
  );
  chmodSync(claude, 0o755);
  const port = 40000 + Math.floor(Math.random() * 20000);
  procs.push(
    Bun.spawn(['bun', join(import.meta.dir, 'server.ts')], {
      env: {
        ...process.env,
        CALIBURR_ADMIN_TOKEN: 't',
        CALIBURR_ADMIN_PORT: String(port),
        CALIBURR_ADMIN_DATA: join(dir, name),
        CALIBURR_ADMIN_CLAUDE: claude,
        EXPO_PUBLIC_SUPABASE_URL: supabaseUrl,
        EXPO_PUBLIC_SUPABASE_ANON_KEY: 'anon',
      },
      stdout: 'ignore',
    }),
  );
  const call = async (method: string, path: string, body?: object, token = 't') => {
    const res = await fetch(`http://127.0.0.1:${port}${path}`, {
      method,
      headers: { 'x-caliburr-token': token },
      body: body && JSON.stringify(body),
    });
    // eslint-disable-next-line @typescript-eslint/no-explicit-any -- each test asserts the shape it needs
    return { status: res.status, data: (await res.json()) as any };
  };
  for (let i = 0; i < 100; i++) {
    if (await call('GET', '/ping').catch(() => null)) return call;
    await Bun.sleep(50);
  }
  throw new Error('server did not start');
}

type Call = Awaited<ReturnType<typeof startServer>>;
let call: Call;
let callAsOutsider: Call;
const items = async () => (await call('GET', '/items')).data as Item[];
const find = async (key: string) => {
  const item = (await items()).find((i) => i.key === key);
  if (!item) throw new Error(`no ${key}`);
  return item;
};

beforeAll(async () => {
  [call, callAsOutsider] = await Promise.all([
    startServer(supabase.url, 'admin'),
    startServer(outsider.url, 'outsider'),
  ]);
});
afterAll(() => {
  procs.forEach((p) => p.kill());
  supabase.stop();
  outsider.stop();
  rmSync(dir, { recursive: true, force: true });
});

test('needs the token, then an admin sign-in', async () => {
  expect((await call('GET', '/items', undefined, 'wrong')).status).toBe(401);
  expect((await call('GET', '/items')).data.error).toBe('Sign in again.');

  // What the browser does: follow the provider's redirects back to the app's callback.
  const signIn = async (as: Call, query = '') => {
    const { url } = (await as('POST', '/session', { provider: 'google' })).data;
    const back = new URL(url).searchParams.get('redirect_to');
    await fetch(query ? back + query : url);
    return (await as('GET', '/session')).data;
  };
  expect(await signIn(call, '?error=access_denied')).toEqual({
    email: null,
    error: 'Sign-in was cancelled.',
  });
  expect((await signIn(call, '?code=forged')).email).toBeNull();
  expect(await signIn(call)).toEqual({ email: 'admin@example.com', error: '' });
  expect(statSync(join(dir, 'admin/session.json')).mode & 0o777).toBe(0o600);

  expect((await signIn(callAsOutsider)).error).toBe('That account is not an admin.');
  expect((await callAsOutsider('GET', '/items')).data.error).toBe('Sign in again.');
});

test('an edit shows only what approving would change', async () => {
  const edit = await find('edit:grinder:e1');
  expect(edit.facts.filter((f) => f.before !== undefined)).toEqual([
    { label: 'Burr type', before: 'conical', value: 'flat' },
  ]);
});

test('Claude recommends without anything being applied', async () => {
  const { key, rev } = await find('edit:grinder:e1');
  await call('POST', '/reviews', { keys: [key, 'feature:request:f1'] });
  let reviews: Record<string, Review> = {};
  for (let i = 0; i < 100; i++) {
    reviews = (await call('GET', '/reviews')).data;
    if (Object.values(reviews).every((r) => r.status === 'done' || r.status === 'failed')) break;
    await Bun.sleep(50);
  }
  expect(reviews[key]).toMatchObject({ rev, status: 'done', action: 'reject' });
  expect(reviews['feature:request:f1'].status).toBe('failed'); // "reject" is not one of its actions
  expect(supabase.invoked).toEqual([]);
  expect(readFileSync(join(dir, 'args'), 'utf8')).not.toMatch(/Bash|Write/);
});

test('refuses a stale item and an unknown action', async () => {
  const { key, rev } = await find('verify:grinder:g2');
  supabase.tables.grinders[1].burr_type = 'flat';
  const stale = await call('POST', '/act', { key, rev, action: 'verify' });
  expect(stale.data.error).toContain('changed since you loaded it');
  const unknown = await call('POST', '/act', { key, rev, action: 'unverify' });
  expect(unknown.data.error).toContain('Unknown action');
  expect(supabase.invoked).toEqual([]);
});

test('a fix is submitted as the admin and approved', async () => {
  const { key, rev } = await find('verify:grinder:g2');
  const bad = await call('POST', '/fix', { key, rev, values: { burr_type: 'round' } });
  expect(bad.data.error).toContain('burr_type must be one of');
  const stale = await call('POST', '/fix', { key, rev: 'old', values: { burr_type: 'hybrid' } });
  expect(stale.data.error).toContain('changed since you loaded it');
  expect(supabase.tables.grinder_edits).toHaveLength(1);

  const values = { burr_type: 'conical', range_max: '44', brand: 'Baratza' };
  expect((await call('POST', '/fix', { key, rev, values })).data).toEqual({ ok: true });
  expect(supabase.tables.grinder_edits[1]).toMatchObject({
    grinder_id: 'g2',
    proposed_by: 'admin',
    payload: { burr_type: 'conical', range_max: 44 },
  });
  const fixed = await find(key);
  expect(fixed.fields).toMatchObject({ burr_type: 'conical', range_max: 44 });
  expect(fixed.rev).not.toBe(rev); // so the old review no longer counts
  supabase.invoked.length = 0;
});

test('a pending edit can be corrected instead of approved or rejected', async () => {
  const { grinder_edits: edits } = supabase.tables;
  const [theirs] = edits;
  const payload = theirs.payload;
  theirs.payload = { model: 'Encore ESP', burr_type: 'flat', image_url: 'https://x.test/new.jpg' };
  const { key, rev, proposed } = await find('edit:grinder:e1');
  expect(proposed).toMatchObject({ brand: 'Baratza', model: 'Encore ESP', burr_type: 'flat' });

  const values = { brand: 'Baratza', model: 'Encore ESP', burr_type: 'conical', range_max: '40' };
  expect((await call('POST', '/fix', { key, rev, values })).data).toEqual({ ok: true });
  const mine = edits[edits.length - 1];
  expect(mine).toMatchObject({ grinder_id: 'g1', proposed_by: 'admin' });
  expect(mine.payload).toEqual({ model: 'Encore ESP', image_url: 'https://x.test/new.jpg' });
  expect(supabase.invoked.map(({ body }) => [body.editId, body.action])).toEqual([
    [mine.id, 'approve'],
    ['e1', 'reject'],
  ]);

  const [equipment] = supabase.tables.grinders;
  expect(equipment).toMatchObject({ model: 'Encore ESP', burr_type: 'conical' });
  Object.assign(equipment, { model: 'Encore', image_url: null });
  Object.assign(theirs, { payload, status: 'pending' });
  supabase.invoked.length = 0;
});

test('a duplicate is merged by the database, in one call', async () => {
  const { key, rev, note } = await find('verify:grinder:g2');
  expect(note).toContain('0 recipes');
  expect((await call('GET', '/targets')).data).toContainEqual({
    type: 'grinder',
    id: 'g1',
    name: 'Baratza Encore',
    verified: true,
  });
  const stale = await call('POST', '/merge', { key, rev: 'old', into: 'g1' });
  expect(stale.data.error).toContain('changed since you loaded it');
  expect(supabase.invoked).toEqual([]);

  const kept = supabase.tables.grinders;
  expect((await call('POST', '/merge', { key, rev, into: 'g1' })).data).toEqual({ ok: true });
  expect(supabase.invoked).toEqual([
    { fn: 'merge_equipment', body: { p_type: 'grinder', p_from: 'g2', p_into: 'g1' } },
  ]);
  supabase.tables.grinders = kept;
  supabase.invoked.length = 0;
});

test('decisions reach the right place and leave the queue', async () => {
  for (const [key, action] of [
    ['edit:grinder:e1', 'reject'],
    ['verify:grinder:g2', 'verify'],
    ['report:grinder:r1', 'dismissed'],
    ['support:request:s1', 'resolved'],
    ['feature:request:f1', 'planned'],
  ]) {
    const { rev } = await find(key);
    expect((await call('POST', '/act', { key, rev, action })).data).toEqual({ ok: true });
  }
  expect(supabase.invoked).toEqual([
    { fn: 'review-equipment-edit', body: { editId: 'e1', editType: 'grinder', action: 'reject' } },
    {
      fn: 'admin-verify-equipment',
      body: { equipmentId: 'g2', equipmentType: 'grinder', action: 'verify' },
    },
  ]);
  expect(supabase.tables.reports[0].status).toBe('dismissed');
  expect(supabase.tables.support_requests[0].status).toBe('resolved');
  expect(supabase.tables.feature_requests[0].status).toBe('planned');
  expect(await items()).toEqual([]);
});

test('support prompts leave out who sent them', () => {
  const prompt = promptFor({
    key: 'support:request:s1',
    kind: 'support',
    title: 'Sam Doe',
    note: '',
    facts: [{ label: 'Email', value: 'sam@example.com' }],
    body: 'Help',
    rev: '',
  });
  expect(prompt).toContain('Help');
  expect(prompt).not.toMatch(/Sam Doe|sam@example\.com/);
});
