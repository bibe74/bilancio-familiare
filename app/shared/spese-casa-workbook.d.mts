export const SPESE_CASA_LOG_HEADERS: string[];

export interface SpeseCasaPaymentMode {
  id: string;
  name: string;
  accountId: string | null;
  accountName: string | null;
}

export interface SpeseCasaCategoryPath {
  subcategory: string;
  category: string;
  macroCategory: string;
}

export interface SpeseCasaWorkbookRow {
  rowNumber: number;
  originalValues: Record<string, string>;
  transactionDate: string | null;
  description: string;
  isTransfer: boolean;
  direction: 'Income' | 'Expense' | null;
  expenseAmount: string | null;
  incomeAmount: string | null;
  expensePaymentModeId: string | null;
  expensePaymentModeName: string | null;
  incomePaymentModeId: string | null;
  incomePaymentModeName: string | null;
  expenseAccountName: string | null;
  incomeAccountName: string | null;
  macroCategory: string | null;
  categoryName: string | null;
  subcategoryName: string | null;
  status: 'Pending' | 'NeedsReview';
  issues: string[];
}

export interface ParsedSpeseCasaWorkbook {
  accounts: string[];
  paymentModes: SpeseCasaPaymentMode[];
  categories: SpeseCasaCategoryPath[];
  rows: SpeseCasaWorkbookRow[];
}

export class UnsupportedSpeseCasaWorkbookError extends Error {}

export function parseSpeseCasaWorkbook(
  input: ArrayBuffer | Uint8Array
): Promise<ParsedSpeseCasaWorkbook>;
