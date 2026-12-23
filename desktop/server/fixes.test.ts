import { expect, test } from 'bun:test';

import { buildPayload } from './fixes';

const vario = {
  brand: 'Baratza',
  model: 'Vario+',
  burr_type: 'flat',
  adjustment_type: 'stepped',
  steps_per_unit: null,
  range_min: null,
  range_max: 8,
};
const fix = (values: Record<string, unknown>, current: object = vario) =>
  buildPayload('grinder', { ...current }, values);

test('keeps only real changes, with numbers as numbers', () => {
  const values = { brand: ' Baratza ', adjustment_type: 'micro_stepped', steps_per_unit: '22' };
  expect(fix({ ...values, range_min: '0', range_max: '10' })).toEqual({
    adjustment_type: 'micro_stepped',
    steps_per_unit: 22,
    range_min: 0,
    range_max: 10,
  });
  expect(fix({ range_max: '' })).toEqual({ range_max: null });
});

test('steps per unit only survives on micro-stepped grinders', () => {
  expect(fix({ steps_per_unit: '4' })).toEqual({});
  const micro = { ...vario, adjustment_type: 'micro_stepped', steps_per_unit: 9 };
  expect(fix({ adjustment_type: 'stepless' }, micro)).toEqual({
    adjustment_type: 'stepless',
    steps_per_unit: null,
  });
});

test.each([
  [{ brand: ' ' }],
  [{ burr_type: 'round' }],
  [{ range_max: 'ten' }],
  [{ range_min: '-1' }],
  [{ range_min: '9' }],
  [{ adjustment_type: 'micro_stepped', steps_per_unit: '2.5' }],
  [{ verified: 'true' }],
  [{ image_url: 'https://example.com/a.jpg' }],
  [{ range_max: 10 }],
])('refuses %p', (values) => {
  expect(() => fix(values)).toThrow();
});
