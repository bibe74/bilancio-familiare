import assert from 'node:assert/strict';
import test from 'node:test';
import { evaluateAllocations } from '../shared/allocation.mjs';

test('allocation shares exactly match the movement amount', () => {
  assert.deepEqual(evaluateAllocations('50.00', ['34.50', '15.50']), {
    allocatedAmount: '50.00',
    remainingAmount: '0.00',
    isFullyAllocated: true
  });
});

test('incomplete and excessive shares report the signed difference', () => {
  assert.deepEqual(evaluateAllocations('50.00', ['49.90']), {
    allocatedAmount: '49.90',
    remainingAmount: '0.10',
    isFullyAllocated: false
  });
  assert.deepEqual(evaluateAllocations('50.00', ['60.00']), {
    allocatedAmount: '60.00',
    remainingAmount: '-10.00',
    isFullyAllocated: false
  });
});

test('amounts reject unsupported precision and non-positive shares', () => {
  assert.throws(() => evaluateAllocations('10.001', ['10.00']), TypeError);
  assert.throws(() => evaluateAllocations('10.00', ['0.00']), RangeError);
  assert.throws(() => evaluateAllocations('0.00', []), RangeError);
});
