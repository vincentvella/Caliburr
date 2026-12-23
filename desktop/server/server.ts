// The desktop app's local half: holds the admin's Supabase session, loads the queues and runs reviews.
// The app starts it with CALIBURR_ADMIN_TOKEN and reads its port from stdout. Binds 127.0.0.1 only.
import { createClient } from '@supabase/supabase-js';
import { chmodSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { homedir } from 'node:os';
import { join } from 'node:path';
import { parseEnv } from 'node:util';

import type { Database } from '../../lib/database.types';
import type { Item, Review } from '../src/types';
import { review } from './claude';
import { act, fix, loadAll, loadTargets, merge } from './queues';

const TOKEN = process.env.CALIBURR_ADMIN_TOKEN;
const envFile = join(import.meta.dir, '../../.env.local');
const env = {
  ...(existsSync(envFile) ? parseEnv(readFileSync(envFile, 'utf8')) : {}),
  ...process.env,
};
const { EXPO_PUBLIC_SUPABASE_URL: supabaseUrl, EXPO_PUBLIC_SUPABASE_ANON_KEY: anonKey } = env;
if (!TOKEN || !supabaseUrl || !anonKey) {
  console.error(
    TOKEN ? `Supabase settings are missing from ${envFile}` : 'CALIBURR_ADMIN_TOKEN is required',
  );
  process.exit(1);
}

const DATA =
  process.env.CALIBURR_ADMIN_DATA ?? join(homedir(), 'Library/Application Support/Caliburr Admin');
const IDLE_EXIT_MS = 60_000; // the app pings; exit once it's gone
const CONCURRENCY = 3;
mkdirSync(DATA, { recursive: true, mode: 0o700 });
chmodSync(DATA, 0o700);

// shortcut: the session is a 0600 file like the Supabase CLI's, move it to the Keychain if this app is ever given to anyone else.
const file = (name: string) => join(DATA, name);
const read = (name: string) => (existsSync(file(name)) ? readFileSync(file(name), 'utf8') : null);
const write = (name: string, value: string) => writeFileSync(file(name), value, { mode: 0o600 });

const db = createClient<Database>(supabaseUrl, anonKey, {
  auth: {
    storageKey: 'session',
    flowType: 'pkce',
    detectSessionInUrl: false,
    storage: {
      getItem: (key) => read(`${key}.json`),
      setItem: (key, value) => write(`${key}.json`, value),
      removeItem: (key) => rmSync(file(`${key}.json`), { force: true }),
    },
  },
});

async function adminEmail() {
  const { data } = await db.auth.getSession();
  const user = data.session?.user;
  return user?.app_metadata.is_admin === true ? (user.email ?? 'admin') : null;
}

let signInError = '';

/** Where the browser lands after Google or Apple. PKCE ties the code to the sign-in this app started. */
async function finishSignIn(params: URLSearchParams) {
  const code = params.get('code');
  if (!code) {
    signInError = params.get('error_description') || 'Sign-in was cancelled.';
  } else {
    const { error } = await db.auth.exchangeCodeForSession(code);
    if (error) signInError = error.message;
    else if (!(await adminEmail())) {
      await db.auth.signOut({ scope: 'local' });
      signInError = 'That account is not an admin.';
    }
  }
  return new Response(
    signInError ? 'Sign-in failed. See Caliburr Admin.' : 'Signed in. You can close this tab.',
  );
}

let items = new Map<string, Item>();
const reviews = new Map<string, Review>(
  Object.entries(JSON.parse(read('reviews.json') ?? '{}') as Record<string, Review>),
);
const queue: Item[] = [];
let running = 0;

function saveReviews() {
  const finished = [...reviews].filter(([, r]) => r.status === 'done');
  write('reviews.json', JSON.stringify(Object.fromEntries(finished)));
}

function drain() {
  while (running < CONCURRENCY) {
    const item = queue.shift();
    if (!item) return;
    const { key, rev } = item;
    running++;
    reviews.set(key, { rev, status: 'running' });
    review(item)
      .then(
        (answer) => reviews.set(key, { rev, status: 'done', ...answer }),
        (e: Error) => reviews.set(key, { rev, status: 'failed', error: e.message }),
      )
      .finally(() => {
        running--;
        saveReviews();
        drain();
      });
  }
}

async function handle(route: string, body: Record<string, unknown>): Promise<unknown> {
  if (route === 'GET /ping') return { ok: true };
  if (route === 'GET /session') return { email: await adminEmail(), error: signInError };
  if (route === 'POST /session') {
    signInError = '';
    const { data, error } = await db.auth.signInWithOAuth({
      provider: body.provider === 'apple' ? 'apple' : 'google',
      // Supabase accepts any port on 127.0.0.1, but not on localhost, without allow-listing it.
      options: {
        redirectTo: `http://127.0.0.1:${server.port}/callback`,
        skipBrowserRedirect: true,
      },
    });
    if (error) throw new Error(error.message);
    return { url: data.url };
  }

  if (!(await adminEmail())) throw new Error('Sign in again.');
  switch (route) {
    case 'DELETE /session':
      queue.length = 0;
      items = new Map();
      reviews.clear();
      saveReviews();
      await db.auth.signOut({ scope: 'local' });
      return { email: null };
    case 'GET /items': {
      const all = await loadAll(db);
      items = new Map(all.map((i) => [i.key, i]));
      // Drop reviews of things that are gone, but not ones still being worked on.
      for (const [key, r] of reviews) {
        if (!items.has(key) && (r.status === 'done' || r.status === 'failed')) reviews.delete(key);
      }
      saveReviews();
      return all;
    }
    case 'GET /targets':
      return loadTargets(db);
    case 'GET /reviews':
      return Object.fromEntries(reviews);
    case 'POST /reviews':
      for (const key of body.keys as string[]) {
        const item = items.get(key);
        const status = reviews.get(key)?.status;
        if (!item || status === 'queued' || status === 'running') continue;
        reviews.set(key, { rev: item.rev, status: 'queued' });
        queue.push(item);
      }
      drain();
      return Object.fromEntries(reviews);
    case 'POST /act':
      await act(db, String(body.key), String(body.rev), String(body.action));
      return { ok: true };
    case 'POST /fix':
      await fix(db, String(body.key), String(body.rev), body.values as Record<string, unknown>);
      return { ok: true };
    case 'POST /merge':
      await merge(db, String(body.key), String(body.rev), String(body.into));
      return { ok: true };
    default:
      throw new Error(`No route ${route}`);
  }
}

// Basalt ignores SIGTERM and we inherit that; handle it so the app's kill() works.
for (const signal of ['SIGTERM', 'SIGINT'] as const) process.on(signal, () => process.exit(0));

const TICK_MS = 5_000;
let lastSeen = Date.now();
let lastTick = Date.now();
setInterval(() => {
  const now = Date.now();
  if (now - lastTick > TICK_MS * 4) lastSeen = now; // the Mac slept, which is not idling
  lastTick = now;
  if (now - lastSeen > IDLE_EXIT_MS) process.exit(0);
}, TICK_MS);

const server = Bun.serve({
  hostname: '127.0.0.1',
  port: Number(process.env.CALIBURR_ADMIN_PORT ?? 0),
  idleTimeout: 120,
  async fetch(req) {
    const url = new URL(req.url);
    // The browser has no token, and only gets this one route.
    if (req.method === 'GET' && url.pathname === '/callback') return finishSignIn(url.searchParams);
    if (req.headers.get('x-caliburr-token') !== TOKEN) {
      return Response.json({ error: 'unauthorized' }, { status: 401 });
    }
    lastSeen = Date.now();
    try {
      const body = (req.method === 'POST' ? await req.json() : {}) as Record<string, unknown>;
      return Response.json(await handle(`${req.method} ${url.pathname}`, body));
    } catch (e) {
      return Response.json({ error: e instanceof Error ? e.message : String(e) }, { status: 400 });
    }
  },
});
console.log(`CALIBURR_ADMIN_PORT ${server.port}`);
