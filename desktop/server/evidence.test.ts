import { expect, test } from 'bun:test';

import type { Check, Item } from '../src/types';
import { settle } from './claude';
import { hasQuote, isPublicUrl } from './evidence';

test('finds a quote through markup, entities and punctuation', () => {
  const page =
    '<script>{"burrs":"40mm Conical\\u2122 Steel"}</script><p>It has <b>40</b>&nbsp;settings &#8211; 0.5&nbsp;mm steps.</p>';
  expect(hasQuote(page, '“40 settings - 0.5 mm steps”')).toBe(true);
  expect(hasQuote(page, '4 settings')).toBe(false); // whole words only
  expect(hasQuote(page, '40 settings - 5 mm steps')).toBe(false);
  expect(hasQuote(page, '40mm Conical™ Steel')).toBe(true); // specs embedded as JSON
  expect(hasQuote(page, 'flat')).toBe(false);
  expect(hasQuote(page, '')).toBe(false);
});

test('only fetches public https pages', () => {
  expect(isPublicUrl('https://baratza.com/manual')).toBe(true);
  for (const url of [
    'http://baratza.com',
    'https://localhost/x',
    'https://127.0.0.1/x',
    'https://[::1]/x',
    'https://router.local/x',
    'https://baratza.com:8443/x',
    'file:///etc/passwd',
    'nonsense',
  ]) {
    expect(isPublicUrl(url)).toBe(false);
  }
});

const fields = { brand: 'B', model: 'M', burr_type: 'flat', adjustment_type: 'stepped' };
const entry: Item = {
  key: 'verify:grinder:g',
  kind: 'verify',
  title: '',
  note: '',
  facts: [],
  rev: '',
  fields: { ...fields, steps_per_unit: null, range_min: null, range_max: null },
};
const check = (field: string, status: Check['status'], value: string, onPage?: boolean): Check => ({
  field,
  label: '',
  status,
  value,
  evidence: [{ quote: 'q', url: 'https://a.com', from: 'review', onPage }],
});
const verify = (...checks: Check[]) =>
  settle(entry, { action: 'verify', confidence: 'high', checks });

test('a verdict never outruns its evidence', () => {
  expect(verify(check('brand', 'correct', 'B', true))).toMatchObject({
    action: 'verify',
    confidence: 'high',
  });
  expect(verify(check('burr_type', 'wrong', 'conical', true)).action).toBe('leave');
  expect(verify(check('burr_type', 'unconfirmed', '')).confidence).toBe('medium');
  expect(verify(check('brand', 'correct', 'B', false)).confidence).toBe('medium');
  expect(verify().confidence).toBe('medium');

  const reject = (...checks: Check[]) =>
    settle(entry, { action: 'reject', confidence: 'high', checks }).confidence;
  const wrong = check('burr_type', 'wrong', 'conical', true);
  expect(reject(wrong, check('range_max', 'unconfirmed', ''))).toBe('high'); // one wrong field is enough
  expect(reject(check('burr_type', 'wrong', 'conical', false))).toBe('medium');
});

test('an edit is only approved with confidence when every changed field was checked', () => {
  const facts = ['Range max', 'Image url'].map((label) => ({ label, before: '—', value: 'x' }));
  const answer = {
    action: 'approve',
    confidence: 'high' as const,
    checks: [check('range_max', 'correct', '40', true)],
  };
  const edit: Item = { ...entry, key: 'edit:grinder:e', kind: 'edit', fields: undefined };
  expect(settle({ ...edit, facts }, answer).confidence).toBe('medium');
  expect(settle({ ...edit, facts: facts.slice(0, 1) }, answer).confidence).toBe('high');
});

test('values the database would refuse are not offered as fixes', () => {
  const { checks } = verify(
    check('burr_type', 'wrong', 'ceramic'),
    check('steps_per_unit', 'missing', '22'),
    check('verified', 'wrong', 'true'),
  );
  expect(checks?.map((c) => [c.field, c.status])).toEqual([
    ['burr_type', 'unconfirmed'],
    ['steps_per_unit', 'unconfirmed'],
  ]);
  const together = verify(
    check('adjustment_type', 'wrong', 'micro_stepped'),
    check('steps_per_unit', 'missing', '22'),
  );
  expect(together.checks?.map((c) => c.status)).toEqual(['wrong', 'missing']);
});
