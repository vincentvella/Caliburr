// Loads every admin queue into one Item shape, and applies decisions through the same edge functions
// and RLS-guarded updates as the phone app's admin screens. Nothing here holds a service-role key.
import type { SupabaseClient } from '@supabase/supabase-js';

import type { Database, Tables } from '../../lib/database.types';
import {
  GRINDER_EDIT_FIELDS,
  MACHINE_EDIT_FIELDS,
  pickAllowed,
} from '../../supabase/functions/review-equipment-edit/payload.ts';
import { buildPayload, fixableFields, type EquipmentType } from './fixes';
import { KINDS, QUEUES, type Fact, type Item, type Kind, type Target } from '../src/types';

type Db = SupabaseClient<Database>;
type Equipment = Tables<'grinders'> | Tables<'brew_machines'>;

const text = (v: unknown) => (v === null || v === undefined || v === '' ? '—' : String(v));
export const label = (field: string) =>
  field.replace(/_/g, ' ').replace(/^./, (c) => c.toUpperCase());
const day = (iso: string) => iso.slice(0, 10);
const fieldsOf = (type: EquipmentType) =>
  type === 'grinder' ? GRINDER_EDIT_FIELDS : MACHINE_EDIT_FIELDS;

function item(
  kind: Kind,
  type: string,
  id: string,
  rest: Omit<Item, 'key' | 'kind' | 'rev'>,
): Item {
  const { note: _, fields: __, proposed: ___, ...seen } = rest; // `facts` already covers the values
  return {
    key: `${kind}:${type}:${id}`,
    kind,
    ...rest,
    rev: Bun.hash(JSON.stringify(seen)).toString(36),
  };
}

function equipmentFacts(type: EquipmentType, row: Equipment): Fact[] {
  const values = row as Record<string, unknown>;
  return [
    { label: 'Type', value: type },
    ...fieldsOf(type).map((f) => ({ label: label(f), value: text(values[f]) })),
  ];
}

const valuesOf = (type: EquipmentType, row: object) =>
  Object.fromEntries(
    fixableFields(type).map((f) => [f, (row as Record<string, unknown>)[f] ?? null]),
  ) as NonNullable<Item['fields']>;

/** Shows exactly what approving would write: `pickAllowed` is the edge function's own filter. */
export function editItem(
  type: EquipmentType,
  edit: { id: string; payload: unknown; created_at: string },
  current: Equipment,
): Item {
  const { payload } = pickAllowed(edit.payload, fieldsOf(type), current.image_url);
  const facts = equipmentFacts(type, current).map((fact, i) => {
    const field = fieldsOf(type)[i - 1];
    if (!field || !(field in payload) || text(payload[field]) === fact.value) return fact;
    return { ...fact, before: fact.value, value: text(payload[field]) };
  });
  const changed = facts.filter((f) => f.before !== undefined).length;
  return item('edit', type, edit.id, {
    title: `${current.brand} ${current.model}`,
    note: `${day(edit.created_at)} · ${changed} ${changed === 1 ? 'field' : 'fields'} changed`,
    facts,
    proposed: valuesOf(type, { ...current, ...payload }),
    imageUrl: text(payload.image_url ?? current.image_url).replace('—', '') || undefined,
  });
}

function rows<T>(res: { data: T[] | null; error: { message: string } | null }): T[] {
  // A failed load must not look like an empty queue.
  if (res.error) throw new Error(res.error.message);
  return res.data ?? [];
}

const LOAD: Record<Kind, (db: Db) => Promise<Item[]>> = {
  async edit(db) {
    const [grinders, machines] = await Promise.all([
      db
        .from('grinder_edits')
        .select('id, payload, created_at, equipment:grinders(*)')
        .eq('status', 'pending')
        .order('created_at'),
      db
        .from('machine_edits')
        .select('id, payload, created_at, equipment:brew_machines(*)')
        .eq('status', 'pending')
        .order('created_at'),
    ]);
    return [
      ...rows(grinders).map((e) => editItem('grinder', e, e.equipment)),
      ...rows(machines).map((e) => editItem('machine', e, e.equipment)),
    ];
  },

  async image(db) {
    const [grinders, machines] = await Promise.all([
      db.from('grinders').select('*').eq('image_status', 'pending'),
      db.from('brew_machines').select('*').eq('image_status', 'pending'),
    ]);
    const toItem = (type: EquipmentType) => (row: Equipment) =>
      item('image', type, row.id, {
        title: `${row.brand} ${row.model}`,
        note: type,
        facts: equipmentFacts(type, row),
        imageUrl: row.image_url ?? undefined,
      });
    return [...rows(grinders).map(toItem('grinder')), ...rows(machines).map(toItem('machine'))];
  },

  async verify(db) {
    const [grinders, machines] = await Promise.all([
      db
        .from('grinders')
        .select('*, votes:grinder_verifications(user_id), recipes(count)')
        .eq('verified', false)
        .order('created_at', { ascending: false }),
      db
        .from('brew_machines')
        .select('*, votes:machine_verifications(user_id), recipes(count)')
        .eq('verified', false)
        .order('created_at', { ascending: false }),
    ]);
    const toItem =
      (type: EquipmentType) =>
      (row: Equipment & { votes: unknown[]; recipes: { count: number }[] }) =>
        item('verify', type, row.id, {
          title: `${row.brand} ${row.model}`,
          note: `${type} · ${row.votes.length}/5 votes · ${row.recipes[0].count} ${row.recipes[0].count === 1 ? 'recipe' : 'recipes'}`,
          facts: equipmentFacts(type, row),
          fields: valuesOf(type, row),
          imageUrl: row.image_url ?? undefined,
        });
    return [...rows(grinders).map(toItem('grinder')), ...rows(machines).map(toItem('machine'))];
  },

  async report(db) {
    const reports = rows(
      await db.from('reports').select('*').eq('status', 'open').order('created_at'),
    );
    const ids = (type: string) =>
      reports.filter((r) => r.target_type === type).map((r) => r.target_id);
    const [recipes, grinders, machines] = await Promise.all([
      db
        .from('recipes')
        .select(
          'id, brew_method, grind_setting, dose_g, yield_g, brew_time_s, water_temp_c, notes, grinder:grinders(brand, model)',
        )
        .in('id', ids('recipe')),
      db.from('grinders').select('*').in('id', ids('grinder')),
      db.from('brew_machines').select('*').in('id', ids('machine')),
    ]);
    const targets = new Map<string, { title: string; facts: Fact[]; body?: string }>();
    for (const { id, grinder, notes, ...recipe } of rows(recipes)) {
      targets.set(id, {
        title: `${grinder ? `${grinder.brand} ${grinder.model}` : 'Recipe'} · ${label(recipe.brew_method)}`,
        facts: Object.entries(recipe).map(([k, v]) => ({ label: label(k), value: text(v) })),
        body: notes ?? undefined,
      });
    }
    for (const g of rows(grinders)) {
      targets.set(g.id, { title: `${g.brand} ${g.model}`, facts: equipmentFacts('grinder', g) });
    }
    for (const m of rows(machines)) {
      targets.set(m.id, { title: `${m.brand} ${m.model}`, facts: equipmentFacts('machine', m) });
    }
    return reports.map((r) => {
      const target = targets.get(r.target_id);
      return item('report', r.target_type, r.id, {
        title: target?.title ?? `Deleted ${r.target_type}`,
        note: day(r.created_at),
        facts: [{ label: 'Reported as', value: r.reason }, ...(target?.facts ?? [])],
        body: target?.body,
      });
    });
  },

  async support(db) {
    const requests = rows(
      await db.from('support_requests').select('*').eq('status', 'open').order('created_at'),
    );
    return requests.map((r) =>
      item('support', 'request', r.id, {
        title: r.name,
        note: `${day(r.created_at)}${r.is_backer ? ' · backer' : ''}`,
        facts: [{ label: 'Email', value: r.email }],
        body: r.message,
      }),
    );
  },

  async feature(db) {
    const requests = rows(
      await db
        .from('feature_requests')
        .select('*')
        .eq('status', 'open')
        .order('upvotes', { ascending: false }),
    );
    return requests.map((r) =>
      item('feature', 'request', r.id, {
        title: r.title,
        note: `${day(r.created_at)} · ${r.upvotes} ${r.upvotes === 1 ? 'vote' : 'votes'}`,
        facts: [],
        body: r.description ?? undefined,
      }),
    );
  },
};

export const loadAll = async (db: Db) =>
  (await Promise.all(KINDS.map((kind) => LOAD[kind](db)))).flat();

// shortcut: Supabase returns at most 1000 rows per table, page through them if the catalogue gets there.
export async function loadTargets(db: Db): Promise<Target[]> {
  const columns = 'id, brand, model, verified';
  const [grinders, machines] = await Promise.all([
    db.from('grinders').select(columns).order('brand').order('model'),
    db.from('brew_machines').select(columns).order('brand').order('model'),
  ]);
  const toTarget =
    (type: EquipmentType) =>
    ({ id, brand, model, verified }: Pick<Equipment, 'id' | 'brand' | 'model' | 'verified'>) => ({
      type,
      id,
      name: `${brand} ${model}`,
      verified,
    });
  return [...rows(grinders).map(toTarget('grinder')), ...rows(machines).map(toTarget('machine'))];
}

async function invoke(db: Db, fn: string, body: object) {
  const { error } = await db.functions.invoke(fn, { body });
  if (!error) return;
  const response = (error as { context?: unknown }).context;
  const detail = (
    response instanceof Response ? await response.json().catch(() => null) : null
  ) as { error?: string; detail?: string } | null;
  throw new Error([detail?.error, detail?.detail].filter(Boolean).join(': ') || error.message);
}

/** Zero updated rows is not an error to PostgREST, so ask for them back and check. */
function updated(res: { data: unknown[] | null; error: { message: string } | null }) {
  if (!rows(res).length) throw new Error('Nothing was updated. It may already be handled.');
}

/** The edge functions apply to whatever the row holds now, so check it is still what was reviewed. */
async function loadReviewed(db: Db, kind: Kind, key: string, rev: string) {
  const current = (await LOAD[kind](db)).find((i) => i.key === key);
  if (!current) throw new Error('Already handled somewhere else.');
  if (current.rev !== rev) throw new Error('This changed since you loaded it. Have another look.');
  return current;
}

async function loadEdit(db: Db, type: EquipmentType, id: string) {
  const [edit] = rows<{ payload: unknown; equipment: Equipment }>(
    type === 'grinder'
      ? await db.from('grinder_edits').select('payload, equipment:grinders(*)').eq('id', id)
      : await db.from('machine_edits').select('payload, equipment:brew_machines(*)').eq('id', id),
  );
  return edit;
}

/**
 * Corrects equipment the way any change to it is made: an edit, submitted as the admin and approved
 * straight away. If approving fails, the edit stays in the edits queue. Correcting someone's pending
 * edit applies the corrected version first and only then rejects theirs, so nothing is lost halfway.
 */
export async function fix(db: Db, key: string, rev: string, values: Record<string, unknown>) {
  const [kind, type, id] = key.split(':') as [Kind, EquipmentType, string];
  if (kind !== 'verify' && kind !== 'edit') throw new Error(`Cannot fix ${key}`);
  const { fields = {} } = await loadReviewed(db, kind, key, rev);
  const original = kind === 'edit' ? await loadEdit(db, type, id) : undefined;
  const equipmentId = original?.equipment.id ?? id;
  const payload: Record<string, string | number | null> = buildPayload(
    type,
    original?.equipment ?? fields,
    values,
  );
  if (original) {
    // The form has no image field, so a new photo in their edit comes along as it is.
    const now = original.equipment.image_url;
    const theirs = pickAllowed(original.payload, fieldsOf(type), now).payload;
    if ('image_status' in theirs) payload.image_url = theirs.image_url as string | null;
  }
  if (!Object.keys(payload).length) throw new Error('Those values are already in place.');

  const { data } = await db.auth.getSession();
  const edit = { proposed_by: data.session?.user.id, payload };
  const [created] = rows(
    type === 'grinder'
      ? await db
          .from('grinder_edits')
          .insert({ ...edit, grinder_id: equipmentId })
          .select('id')
      : await db
          .from('machine_edits')
          .insert({ ...edit, machine_id: equipmentId })
          .select('id'),
  );
  try {
    const body = { editId: created.id, editType: type, action: 'approve' };
    await invoke(db, 'review-equipment-edit', body);
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    throw new Error(`${why}. The fix is waiting in Equipment edits.`);
  }
  if (!original) return;
  try {
    await invoke(db, 'review-equipment-edit', { editId: id, editType: type, action: 'reject' });
  } catch (e) {
    const why = e instanceof Error ? e.message : String(e);
    throw new Error(`Your version is applied, but the original edit still needs rejecting: ${why}`);
  }
}

/** Moves everything that uses this duplicate to `into`, then deletes it. The database does both or neither. */
export async function merge(db: Db, key: string, rev: string, into: string) {
  const [kind, type, id] = key.split(':') as [Kind, EquipmentType, string];
  if (kind !== 'verify') throw new Error(`Cannot merge ${key}`);
  await loadReviewed(db, kind, key, rev);
  const { error } = await db.rpc('merge_equipment', { p_type: type, p_from: id, p_into: into });
  if (error) throw new Error(error.message);
}

export async function act(db: Db, key: string, rev: string, action: string) {
  const [kind, type, id] = key.split(':') as [Kind, string, string];
  if (!Object.hasOwn(QUEUES, kind) || !Object.hasOwn(QUEUES[kind].actions, action)) {
    throw new Error(`Unknown action ${action} for ${key}`);
  }
  await loadReviewed(db, kind, key, rev);

  switch (kind) {
    case 'edit':
      return invoke(db, 'review-equipment-edit', { editId: id, editType: type, action });
    case 'image':
      return invoke(db, 'approve-equipment-image', {
        equipmentId: id,
        equipmentType: type,
        action,
      });
    case 'verify':
      return invoke(db, 'admin-verify-equipment', { equipmentId: id, equipmentType: type, action });
    case 'report':
    case 'support': {
      const table = kind === 'report' ? 'reports' : 'support_requests';
      return updated(
        await db
          .from(table)
          .update({ status: action })
          .eq('id', id)
          .eq('status', 'open')
          .select('id'),
      );
    }
    case 'feature':
      return updated(
        await db
          .from('feature_requests')
          .update({ status: action as 'planned' | 'done' })
          .eq('id', id)
          .eq('status', 'open')
          .select('id'),
      );
  }
}
