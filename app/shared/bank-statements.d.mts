export type StatementBank = 'ING' | 'Fineco';
export type MovementDirection = 'Income' | 'Expense';

export interface ParsedStatementMovement {
  transactionDate: string;
  direction: MovementDirection;
  amount: string;
  description: string;
  sourceDate: string;
  sourceAmount: string;
  sourceDescription: string;
  pageNumber: number;
}

export interface ParsedBankStatement {
  bank: StatementBank;
  pageCount: number;
  movements: ParsedStatementMovement[];
}

export interface PositionedTextItem {
  str: string;
  x: number;
  width?: number;
}

export interface PositionedTextRow {
  y: number;
  items: PositionedTextItem[];
}

export class UnsupportedBankStatementError extends Error {}

export function parseBankStatement(
  bank: StatementBank,
  input: ArrayBuffer | Uint8Array
): Promise<ParsedBankStatement>;

export function parseBankStatementRows(
  bank: StatementBank,
  pageRows: PositionedTextRow[],
  pageNumber?: number
): ParsedStatementMovement[];
