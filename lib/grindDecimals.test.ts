import assert from 'node:assert/strict';
import { test } from 'node:test';

import { microStepDecimals } from './grindDecimals';

test('every micro-step has its own label, and the label leads back to it', () => {
  for (let n = 1; n <= 100; n++) {
    const decimals = microStepDecimals(n);
    for (let tick = 0; tick <= n * 11; tick++) {
      const label = (1 + tick / n).toFixed(decimals);
      assert.equal(Math.round((parseFloat(label) - 1) * n), tick, `${n} steps: ${label}`);
    }
  }
  assert.deepEqual([1, 3, 10, 12].map(microStepDecimals), [0, 1, 1, 2]);
});
