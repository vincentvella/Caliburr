// Checks corrected equipment values, whether Claude proposed them or the admin typed them.
import { Constants } from '../../lib/database.types';
import {
  GRINDER_EDIT_FIELDS,
  MACHINE_EDIT_FIELDS,
} from '../../supabase/functions/review-equipment-edit/payload.ts';

export type EquipmentType = 'grinder' | 'machine';
type Value = string | number | null;

const ENUMS: Record<string, readonly string[]> = Constants.public.Enums;
const NUMBERS = ['steps_per_unit', 'range_min', 'range_max'];

/** Images have their own queue, so they are not fixable here. */
export const fixableFields = (type: EquipmentType) =>
  (type === 'grinder' ? GRINDER_EDIT_FIELDS : MACHINE_EDIT_FIELDS).filter((f) => f !== 'image_url');

function parse(field: string, raw: string): Value {
  const value = raw.trim();
  if (value === '') {
    if (['brand', 'model', 'machine_type'].includes(field)) throw new Error(`${field} is required`);
    return null;
  }
  if (NUMBERS.includes(field)) {
    const number = Number(value);
    const ok = field === 'steps_per_unit' ? Number.isInteger(number) && number > 0 : number >= 0;
    if (!ok || !Number.isFinite(number)) throw new Error(`${field} cannot be "${value}"`);
    return number;
  }
  const options = ENUMS[field];
  if (options && !options.includes(value)) {
    throw new Error(`${field} must be one of: ${options.join(', ')}`);
  }
  return value;
}

/** The fields that would actually change, ready to submit as an edit. Throws on anything invalid. */
export function buildPayload(
  type: EquipmentType,
  current: Record<string, unknown>,
  values: Record<string, unknown>,
): Record<string, Value> {
  const fields: readonly string[] = fixableFields(type);
  const payload: Record<string, Value> = {};
  for (const [field, raw] of Object.entries(values)) {
    if (!fields.includes(field) || typeof raw !== 'string') throw new Error(`Cannot fix ${field}`);
    const value = parse(field, raw);
    if (value !== (current[field] ?? null)) payload[field] = value;
  }
  const next = { ...current, ...payload };
  // Same rule as the phone app's form: steps only mean something between numbered positions.
  if (type === 'grinder' && next.adjustment_type !== 'micro_stepped') {
    delete payload.steps_per_unit;
    if ((current.steps_per_unit ?? null) !== null) payload.steps_per_unit = null;
  }
  if (
    typeof next.range_min === 'number' &&
    typeof next.range_max === 'number' &&
    next.range_min >= next.range_max
  ) {
    throw new Error('range_min must be below range_max');
  }
  return payload;
}
