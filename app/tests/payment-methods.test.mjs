import assert from 'node:assert/strict';
import test from 'node:test';
import {
  getTransferValidationError,
  isPaymentMethodAccountCompatible
} from '../shared/payment-methods.mjs';

const leg = (overrides) => ({
  AccountId: 1,
  CurrencyCode: 'EUR',
  Direction: 'Expense',
  PaymentMethodId: 10,
  PaymentMethodAccountId: 1,
  ...overrides
});

test('isPaymentMethodAccountCompatible accepts unassigned methods and matching accounts', () => {
  assert.equal(isPaymentMethodAccountCompatible(1, null), true);
  assert.equal(isPaymentMethodAccountCompatible(1, 1), true);
  assert.equal(isPaymentMethodAccountCompatible(1, 2), false);
});

test('getTransferValidationError keeps transfers between different accounts in the same currency', () => {
  assert.equal(
    getTransferValidationError(
      leg({ AccountId: 1, PaymentMethodAccountId: 1 }),
      leg({ AccountId: 2, Direction: 'Income', PaymentMethodAccountId: 2 })
    ),
    null
  );
  assert.match(
    getTransferValidationError(
      leg({ AccountId: 1, CurrencyCode: 'EUR' }),
      leg({ AccountId: 2, Direction: 'Income', CurrencyCode: 'USD' })
    ),
    /same currency/
  );
});

test('getTransferValidationError allows same-account transfers with distinct methods referencing the account', () => {
  assert.equal(
    getTransferValidationError(
      leg({ PaymentMethodId: 10, PaymentMethodAccountId: 1 }),
      leg({
        Direction: 'Income',
        PaymentMethodId: 11,
        PaymentMethodAccountId: 1
      })
    ),
    null
  );
});

test('getTransferValidationError rejects same-account transfers without valid method references', () => {
  assert.match(
    getTransferValidationError(
      leg({ PaymentMethodId: null, PaymentMethodAccountId: null }),
      leg({ Direction: 'Income', PaymentMethodId: 11 })
    ),
    /payment method on both/
  );
  assert.match(
    getTransferValidationError(
      leg({ PaymentMethodId: 10 }),
      leg({ Direction: 'Income', PaymentMethodId: 10 })
    ),
    /two different payment methods/
  );
  assert.match(
    getTransferValidationError(
      leg({ PaymentMethodId: 10, PaymentMethodAccountId: null }),
      leg({ Direction: 'Income', PaymentMethodId: 11 })
    ),
    /reference the shared account/
  );
  assert.match(
    getTransferValidationError(
      leg({ PaymentMethodId: 10, PaymentMethodAccountId: 2 }),
      leg({ Direction: 'Income', PaymentMethodId: 11 })
    ),
    /reference the shared account/
  );
});

test('getTransferValidationError rejects same-direction movements', () => {
  assert.match(
    getTransferValidationError(
      leg({ AccountId: 1 }),
      leg({ AccountId: 2, Direction: 'Expense' })
    ),
    /opposite directions/
  );
});
