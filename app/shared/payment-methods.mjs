export const isPaymentMethodAccountCompatible = (
  movementAccountId,
  paymentMethodAccountId
) =>
  paymentMethodAccountId == null ||
  Number(paymentMethodAccountId) === Number(movementAccountId);

export const getTransferValidationError = (first, second) => {
  if (!first || !second || first.Direction === second.Direction) {
    return 'A transfer needs opposite directions.';
  }

  const sameAccount = Number(first.AccountId) === Number(second.AccountId);
  if (!sameAccount) {
    if (first.CurrencyCode !== second.CurrencyCode) {
      return 'A transfer between different accounts needs the same currency.';
    }
    return null;
  }

  if (first.PaymentMethodId == null || second.PaymentMethodId == null) {
    return 'A same-account transfer needs a payment method on both movements.';
  }
  if (Number(first.PaymentMethodId) === Number(second.PaymentMethodId)) {
    return 'A same-account transfer needs two different payment methods.';
  }
  if (
    first.PaymentMethodAccountId == null ||
    second.PaymentMethodAccountId == null ||
    Number(first.PaymentMethodAccountId) !== Number(first.AccountId) ||
    Number(second.PaymentMethodAccountId) !== Number(second.AccountId)
  ) {
    return 'Both payment methods must reference the shared account.';
  }

  return null;
};
