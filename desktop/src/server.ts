import { addExitListener, addOutputListener, kill, spawn } from 'basalt-subprocess';
import { useEffect, useState } from 'react';

import { SERVER } from './paths.gen';

export type Api = <T>(method: 'GET' | 'POST' | 'DELETE', path: string, body?: object) => Promise<T>;
export type ServerState =
  | { status: 'starting' }
  | { status: 'ready'; api: Api }
  | { status: 'failed'; error: string };

// shortcut: Math.random token, it only keeps other local processes and web pages out of a 127.0.0.1 server.
const newToken = () =>
  Array.from({ length: 4 }, () => Math.random().toString(36).slice(2)).join('');

/** Starts the local server (bun) and gives back a typed fetch for it. */
export function useServer(): ServerState {
  const [state, setState] = useState<ServerState>({ status: 'starting' });

  useEffect(() => {
    let stopped = false;
    let pid: number | null = null;
    let stdout = '';
    let stderr = '';
    let startedAt = 0;
    let quickExits = 0;
    let ping: ReturnType<typeof setInterval> | undefined;
    const token = newToken();

    function start() {
      stdout = '';
      stderr = '';
      pid = null;
      startedAt = Date.now();
      spawn({ command: `"bun" "${SERVER}"`, env: { CALIBURR_ADMIN_TOKEN: token } })
        .then((p) => (stopped ? kill(p) : (pid = p)))
        .catch((e) => setState({ status: 'failed', error: `Could not start bun: ${e?.message}` }));
    }

    const output = addOutputListener((e) => {
      if (pid !== null && e.pid !== pid) return;
      if (e.stream === 'stderr') stderr = (stderr + e.data).slice(-2000);
      else stdout += e.data;
      const port = stdout.match(/CALIBURR_ADMIN_PORT (\d+)\n/)?.[1];
      if (!port) return;
      stdout = '';
      const api: Api = async (method, path, body) => {
        const res = await fetch(`http://127.0.0.1:${port}${path}`, {
          method,
          headers: { 'x-caliburr-token': token, 'content-type': 'application/json' },
          body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined,
        });
        const data = await res.json();
        if (!res.ok) throw new Error(data?.error ?? `HTTP ${res.status}`);
        return data;
      };
      clearInterval(ping);
      ping = setInterval(() => api('GET', '/ping').catch(() => {}), 15_000);
      setState({ status: 'ready', api });
    });

    // Restart it if it goes away, and give up only when it keeps dying straight after starting.
    const exit = addExitListener((e) => {
      if (e.pid !== pid || stopped) return;
      clearInterval(ping);
      quickExits = Date.now() - startedAt < 10_000 ? quickExits + 1 : 0;
      if (quickExits >= 3) {
        setState({ status: 'failed', error: stderr.trim() || `It exited with code ${e.code}.` });
        return;
      }
      setState({ status: 'starting' });
      setTimeout(start, 500);
    });

    start();
    return () => {
      stopped = true;
      output.remove();
      exit.remove();
      clearInterval(ping);
      if (pid !== null) kill(pid);
    };
  }, []);

  return state;
}
