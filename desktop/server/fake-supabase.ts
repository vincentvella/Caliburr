// Just enough of Supabase to run the server against: OAuth sign-in, eq/in filters, and the three
// admin edge functions. Used by server.test.ts, and to try the app without touching real data.
type Row = Record<string, unknown> & { id: string };

const grinder = (id: string, over: object = {}): Row => ({
  id,
  brand: 'Baratza',
  model: 'Encore',
  burr_type: 'conical',
  adjustment_type: 'stepped',
  steps_per_unit: null,
  range_min: 1,
  range_max: 40,
  image_url: null,
  image_status: null,
  verified: true,
  votes: [],
  recipes: [{ count: 0 }],
  ...over,
});

export function fakeSupabase({ isAdmin = true, port = 0 } = {}) {
  const at = '2026-12-01T00:00:00Z';
  const tables: Record<string, Row[]> = {
    grinders: [
      grinder('g1'),
      grinder('g2', { model: 'Virtuoso+', verified: false, votes: [{ user_id: 'u' }] }),
    ],
    brew_machines: [],
    grinder_edits: [
      {
        id: 'e1',
        status: 'pending',
        created_at: at,
        payload: { brand: 'Baratza', burr_type: 'flat', image_url: null, verified: true },
        equipment: grinder('g1'),
      },
    ],
    machine_edits: [],
    recipes: [],
    reports: [
      {
        id: 'r1',
        status: 'open',
        created_at: at,
        target_type: 'grinder',
        target_id: 'g1',
        reason: 'incorrect',
      },
    ],
    support_requests: [
      {
        id: 's1',
        status: 'open',
        created_at: at,
        name: 'Sam Doe',
        email: 'sam@example.com',
        message: 'How do I reset my password?',
        is_backer: false,
      },
    ],
    feature_requests: [
      {
        id: 'f1',
        status: 'open',
        created_at: at,
        title: 'Offline mode',
        description: 'Works on planes',
        upvotes: 4,
      },
    ],
  };
  const invoked: { fn: string; body: Record<string, string> }[] = [];

  const server = Bun.serve({
    hostname: '127.0.0.1',
    port,
    async fetch(req) {
      const url = new URL(req.url);
      const [area, , name = '', fn = ''] = url.pathname.split('/').filter(Boolean);
      if (area === 'auth') {
        if (name === 'logout') return new Response(null, { status: 204 });
        if (name === 'authorize') {
          return Response.redirect(`${url.searchParams.get('redirect_to')}?code=correct`);
        }
        const { auth_code } = (await req.json()) as { auth_code?: string };
        if (auth_code !== 'correct') {
          return Response.json({ code: 400, msg: 'Invalid code' }, { status: 400 });
        }
        const user = {
          id: 'admin',
          email: 'admin@example.com',
          app_metadata: { is_admin: isAdmin },
        };
        const token = { access_token: 'a.b.c', refresh_token: 'r', token_type: 'bearer' };
        return Response.json({ ...token, expires_in: 3600, user });
      }
      if (area === 'functions') {
        const body = (await req.json()) as Record<string, string>;
        invoked.push({ fn: name, body });
        const edit = tables.grinder_edits.find((e) => e.id === body.editId);
        if (edit) {
          edit.status = 'done';
          const target = tables.grinders.find((g) => g.id === edit.grinder_id);
          if (target && body.action === 'approve') Object.assign(target, edit.payload);
        }
        const equipment = [...tables.grinders, ...tables.brew_machines].find(
          (row) => row.id === body.equipmentId,
        );
        if (equipment && body.action === 'verify') equipment.verified = true;
        return Response.json({ ok: true });
      }
      if (name === 'rpc') {
        const body = (await req.json()) as Record<string, string>;
        invoked.push({ fn, body });
        const table = body.p_type === 'grinder' ? 'grinders' : 'brew_machines';
        tables[table] = tables[table].filter((row) => row.id !== body.p_from);
        return new Response(null, { status: 204 });
      }
      if (req.method === 'POST') {
        const row = (await req.json()) as object;
        const id = `new${tables[name].length}`;
        tables[name].push({ id, status: 'pending', ...row });
        return Response.json([{ id }], { status: 201 });
      }
      const matches = (tables[name] ?? []).filter((row) =>
        [...url.searchParams].every(([column, filter]) => {
          if (filter.startsWith('eq.')) return String(row[column]) === filter.slice(3);
          if (filter.startsWith('in.')) return filter.slice(4, -1).split(',').includes(row.id);
          return true;
        }),
      );
      const found = Response.json(matches);
      if (req.method === 'PATCH') {
        const change = (await req.json()) as object;
        for (const row of matches) Object.assign(row, change);
      }
      return found;
    },
  });
  return { url: `http://127.0.0.1:${server.port}`, tables, invoked, stop: () => server.stop(true) };
}
