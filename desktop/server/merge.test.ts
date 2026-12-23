import { expect, test } from 'bun:test';

import { findTargets } from '../src/merge';

const target = (id: string, name: string, verified = true, type = 'grinder') => ({
  type,
  id,
  name,
  verified,
});
const targets = [
  target('1', 'Baratza Encore'),
  target('2', 'Fellow Ode Gen 2', false),
  target('3', 'Fellow Opus'),
  target('4', 'Fellow Opus Conical Burr Grinder', false),
  target('5', 'Fellow Opus', true, 'machine'),
];
const item = { key: 'verify:grinder:4', title: 'Fellow Opus Conical Burr Grinder' };
const ids = (search = '') => findTargets(item, targets, search).map((t) => t.id);

test('suggests the closest names of the same type, never the entry itself', () => {
  expect(ids()).toEqual(['3', '2']);
  expect(ids('enc bara')).toEqual(['1']);
  expect(ids('conical')).toEqual([]);
});
