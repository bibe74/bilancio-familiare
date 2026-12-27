export interface TransferLeg {
  AccountId: number;
  CurrencyCode: string;
  Direction: 'Income' | 'Expense';
  PaymentMethodId: number | null;
  PaymentMethodAccountId: number | null;
}

export function isPaymentMethodAccountCompatible(
  movementAccountId: number,
  paymentMethodAccountId: number | null | undefined
): boolean;

export function getTransferValidationError(
  first: TransferLeg | undefined,
  second: TransferLeg | undefined
): string | null;
