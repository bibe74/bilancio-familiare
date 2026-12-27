export class UnsupportedExcelWorkbookError extends Error {}

export type ExcelCellValue = string | number | null;

export type ExcelWorksheetData = {
  name: string;
  date1904: boolean;
  headers: string[];
  rows: Array<{
    rowNumber: number;
    values: ExcelCellValue[];
  }>;
};

export type ExcelColumnMapping = {
  dateColumn: number;
  directionColumn: number | null;
  amountColumn: number;
  descriptionColumn: number;
};

export type MappedExcelRow = {
  rowNumber: number;
  originalValuesJson: string;
  transactionDate: string | null;
  direction: 'Income' | 'Expense' | null;
  amount: string | null;
  description: string | null;
  status: 'NeedsReview' | 'InvalidData';
};

export function parseExcelWorkbook(
  buffer: Uint8Array
): Promise<{ sheets: ExcelWorksheetData[]; json: string }>;

export function mapExcelRows(
  sheet: ExcelWorksheetData,
  mapping: ExcelColumnMapping
): MappedExcelRow[];
