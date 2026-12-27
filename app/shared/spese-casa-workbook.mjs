import ExcelJS from 'exceljs';

export const SPESE_CASA_LOG_HEADERS = [
  'Date',
  'ValueDate',
  'Description',
  'Amount',
  'ExpensePaymentModeID',
  'ExpensePaymentMode',
  'IncomePaymentModeID',
  'IncomePaymentMode',
  'Subcategory',
  'Category',
  'MacroCategory',
  'ExpenseAmount',
  'IncomeAmount',
  'Mese',
  'Saldo'
];

export class UnsupportedSpeseCasaWorkbookError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UnsupportedSpeseCasaWorkbookError';
  }
}

const normalize = (value) =>
  value.trim().toLocaleLowerCase('it-IT').replace(/\s+/g, ' ');

const unwrapValue = (value) => {
  if (value === null || value === undefined) {
    return null;
  }
  if (value instanceof Date) {
    return value;
  }
  if (typeof value === 'object') {
    if (Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text ?? '').join('');
    }
    if ('result' in value) {
      return unwrapValue(value.result);
    }
    if ('formula' in value || 'sharedFormula' in value) {
      return null;
    }
    if (typeof value.text === 'string') {
      return value.text;
    }
  }
  return value;
};

const isBlank = (value) =>
  value === null ||
  value === undefined ||
  (typeof value === 'string' && value.trim() === '');

const formatDate = (date) =>
  `${date.getUTCFullYear().toString().padStart(4, '0')}-${(
    date.getUTCMonth() + 1
  )
    .toString()
    .padStart(2, '0')}-${date.getUTCDate().toString().padStart(2, '0')}`;

const parseDate = (value, date1904) => {
  const unwrapped = unwrapValue(value);
  if (unwrapped instanceof Date && !Number.isNaN(unwrapped.getTime())) {
    return formatDate(unwrapped);
  }
  if (typeof unwrapped === 'number' && Number.isFinite(unwrapped)) {
    const days = Math.floor(unwrapped);
    if (days < 0 || days > 2958465) {
      return null;
    }
    const epoch = date1904
      ? Date.UTC(1904, 0, 1)
      : Date.UTC(1899, 11, days < 60 ? 31 : 30);
    const date = new Date(epoch + days * 86400000);
    return Number.isNaN(date.getTime()) ? null : formatDate(date);
  }
  if (typeof unwrapped !== 'string') {
    return null;
  }
  const text = unwrapped.trim();
  const isoDate = /^(\d{4}-\d{2}-\d{2})(?:T.*)?$/.exec(text);
  if (isoDate) {
    const date = new Date(`${isoDate[1]}T00:00:00.000Z`);
    return !Number.isNaN(date.getTime()) && formatDate(date) === isoDate[1]
      ? isoDate[1]
      : null;
  }
  const italianDate = /^(\d{1,2})[/. -](\d{1,2})[/. -](\d{4})$/.exec(text);
  if (!italianDate) {
    return null;
  }
  const [, day, month, year] = italianDate;
  const normalized = `${year}-${month.padStart(2, '0')}-${day.padStart(2, '0')}`;
  const date = new Date(`${normalized}T00:00:00.000Z`);
  return !Number.isNaN(date.getTime()) && formatDate(date) === normalized
    ? normalized
    : null;
};

const parseAmount = (value) => {
  const unwrapped = unwrapValue(value);
  if (typeof unwrapped === 'number') {
    if (!Number.isFinite(unwrapped) || unwrapped <= 0) {
      return null;
    }
    const scaled = unwrapped * 100;
    const cents = Math.round(scaled);
    if (
      cents <= 0 ||
      !Number.isSafeInteger(cents) ||
      Math.abs(scaled - cents) > 0.000001 ||
      unwrapped > 99999999999999999
    ) {
      return null;
    }
    const whole = Math.floor(cents / 100);
    const fractional = cents % 100;
    return `${whole}.${fractional.toString().padStart(2, '0')}`;
  }
  if (typeof unwrapped !== 'string') {
    return null;
  }

  let text = unwrapped
    .trim()
    .replace(/[\s\u00a0\u202f]/g, '')
    .replace(/(?:EUR|€)/gi, '');
  if (!text || /^\(.*\)$/.test(text) || text.startsWith('-')) {
    return null;
  }
  text = text.replace(/^\+/, '');
  if (!/^[\d.,]+$/.test(text)) {
    return null;
  }

  const lastComma = text.lastIndexOf(',');
  const lastDot = text.lastIndexOf('.');
  let decimalSeparator = null;
  if (lastComma >= 0 && lastDot >= 0) {
    decimalSeparator = lastComma > lastDot ? ',' : '.';
  } else if (lastComma >= 0) {
    decimalSeparator = text.length - lastComma - 1 <= 2 ? ',' : null;
  } else if (lastDot >= 0) {
    decimalSeparator = text.length - lastDot - 1 <= 2 ? '.' : null;
  }

  let whole;
  let fractional;
  if (decimalSeparator) {
    const index = text.lastIndexOf(decimalSeparator);
    whole = text.slice(0, index).replace(/[.,]/g, '');
    fractional = text.slice(index + 1).replace(/[.,]/g, '');
  } else {
    whole = text.replace(/[.,]/g, '');
    fractional = '';
  }
  if (
    !/^\d+$/.test(whole) ||
    (fractional !== '' && !/^\d+$/.test(fractional)) ||
    fractional.length > 2
  ) {
    return null;
  }
  whole = whole.replace(/^0+(?=\d)/, '');
  if (whole.length > 17) {
    return null;
  }
  const padded = fractional.padEnd(2, '0');
  if (whole === '0' && padded === '00') {
    return null;
  }
  return `${whole}.${padded}`;
};

const displayValue = (value) => {
  const unwrapped = unwrapValue(value);
  if (isBlank(unwrapped)) {
    return '';
  }
  if (unwrapped instanceof Date) {
    return formatDate(unwrapped);
  }
  return String(unwrapped).trim();
};

const cellRaw = (row, column) => unwrapValue(row.getCell(column).value);
const cellText = (row, column) => displayValue(row.getCell(column).value);

export const parseSpeseCasaWorkbook = async (buffer) => {
  if (!(buffer instanceof Uint8Array) || buffer.length === 0) {
    throw new UnsupportedSpeseCasaWorkbookError('The Excel workbook is empty.');
  }

  let workbook;
  try {
    workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
  } catch {
    throw new UnsupportedSpeseCasaWorkbookError(
      'The selected file is not a readable .xlsx workbook.'
    );
  }

  const logSheet = workbook.getWorksheet('Log');
  if (!logSheet) {
    throw new UnsupportedSpeseCasaWorkbookError(
      'The workbook does not contain the required "Log" worksheet.'
    );
  }
  const setupSheet = workbook.getWorksheet('Setup');
  if (!setupSheet) {
    throw new UnsupportedSpeseCasaWorkbookError(
      'The workbook does not contain the required "Setup" worksheet.'
    );
  }

  const logHeaders = SPESE_CASA_LOG_HEADERS.map((_, index) =>
    cellText(logSheet.getRow(1), index + 1)
  );
  if (
    logHeaders.some(
      (header, index) => header !== SPESE_CASA_LOG_HEADERS[index]
    )
  ) {
    throw new UnsupportedSpeseCasaWorkbookError(
      'The "Log" worksheet does not match the expected Spese casa format.'
    );
  }

  const setupHeaderChecks = [
    [1, 'AccountID'],
    [2, 'AccountName'],
    [4, 'PaymentModeID'],
    [5, 'PaymentMode'],
    [6, 'AccountID'],
    [7, 'AccountName'],
    [9, 'Subcategory'],
    [10, 'Category'],
    [11, 'MacroCategory']
  ];
  if (
    setupHeaderChecks.some(
      ([column, header]) =>
        cellText(setupSheet.getRow(1), column) !== header
    )
  ) {
    throw new UnsupportedSpeseCasaWorkbookError(
      'The "Setup" worksheet does not match the expected Spese casa format.'
    );
  }

  const setupAccounts = new Map();
  for (let rowNumber = 2; rowNumber <= setupSheet.actualRowCount; rowNumber += 1) {
    const row = setupSheet.getRow(rowNumber);
    const accountId = cellText(row, 1);
    const accountName = cellText(row, 2);
    if (accountId && accountName) {
      setupAccounts.set(accountId, accountName);
    }
  }

  const paymentModesById = new Map();
  const paymentModesByName = new Map();
  const categoryPaths = new Map();
  const ambiguousSubcategories = new Set();
  for (let rowNumber = 2; rowNumber <= setupSheet.actualRowCount; rowNumber += 1) {
    const row = setupSheet.getRow(rowNumber);
    const modeId = cellText(row, 4);
    const modeName = cellText(row, 5);
    const modeAccountId = cellText(row, 6);
    const modeAccountName =
      cellText(row, 7) || setupAccounts.get(modeAccountId) || '';
    if (modeId && modeName) {
      const mode = {
        id: modeId,
        name: modeName,
        accountId: modeAccountId || null,
        accountName: modeAccountName || null
      };
      paymentModesById.set(modeId, mode);
      paymentModesByName.set(normalize(modeName), mode);
    }

    const subcategory = cellText(row, 9);
    const category = cellText(row, 10);
    const macroCategory = cellText(row, 11);
    if (subcategory && category && macroCategory) {
      const key = normalize(subcategory);
      const existing = categoryPaths.get(key);
      if (
        existing &&
        (existing.category !== category ||
          existing.macroCategory !== macroCategory)
      ) {
        ambiguousSubcategories.add(key);
      } else {
        categoryPaths.set(key, {
          subcategory,
          category,
          macroCategory
        });
      }
    }
  }

  const date1904 = workbook.properties.date1904 === true;
  const rows = [];
  for (let rowNumber = 2; rowNumber <= logSheet.actualRowCount; rowNumber += 1) {
    const row = logSheet.getRow(rowNumber);
    const rawDate = cellRaw(row, 1);
    const rawValueDate = cellRaw(row, 2);
    const rawDescription = cellRaw(row, 3);
    const rawExpenseModeId = cellText(row, 5);
    const rawExpenseModeName = cellText(row, 6);
    const rawIncomeModeId = cellText(row, 7);
    const rawIncomeModeName = cellText(row, 8);
    const rawSubcategory = cellText(row, 9);
    const rawCategory = cellText(row, 10);
    const rawMacroCategory = cellText(row, 11);
    const rawExpenseAmount = cellRaw(row, 12);
    const rawIncomeAmount = cellRaw(row, 13);

    const descriptionRaw = displayValue(rawDescription);
    if (
      isBlank(rawDate) &&
      descriptionRaw === '' &&
      isBlank(rawExpenseAmount) &&
      isBlank(rawIncomeAmount) &&
      rawSubcategory === ''
    ) {
      continue;
    }

    const issues = [];
    const transactionDate =
      parseDate(rawDate, date1904) ?? parseDate(rawValueDate, date1904);
    if (!transactionDate) {
      issues.push('Data non valida');
    }

    const description = descriptionRaw.trim();
    if (description.length === 0) {
      issues.push('Descrizione mancante');
    } else if (description.length > 500) {
      issues.push('Descrizione troppo lunga');
    }

    const hasExpenseRaw = !isBlank(rawExpenseAmount);
    const hasIncomeRaw = !isBlank(rawIncomeAmount);
    const expenseAmount = hasExpenseRaw ? parseAmount(rawExpenseAmount) : null;
    const incomeAmount = hasIncomeRaw ? parseAmount(rawIncomeAmount) : null;
    if (hasExpenseRaw && expenseAmount === null) {
      issues.push('Importo uscita non valido');
    }
    if (hasIncomeRaw && incomeAmount === null) {
      issues.push('Importo entrata non valido');
    }
    if (!hasExpenseRaw && !hasIncomeRaw) {
      issues.push('Importo mancante');
    }

    const isTransfer = expenseAmount !== null && incomeAmount !== null;

    const expenseMode = hasExpenseRaw
      ? paymentModesById.get(rawExpenseModeId) ??
        paymentModesByName.get(normalize(rawExpenseModeName)) ??
        null
      : null;
    const incomeMode = hasIncomeRaw
      ? paymentModesById.get(rawIncomeModeId) ??
        paymentModesByName.get(normalize(rawIncomeModeName)) ??
        null
      : null;

    if (hasExpenseRaw && !expenseMode) {
      issues.push('Modalità di pagamento uscita non riconosciuta');
    } else if (expenseMode && !expenseMode.accountName) {
      issues.push('Conto per modalità uscita non riconosciuto');
    }
    if (hasIncomeRaw && !incomeMode) {
      issues.push('Modalità di pagamento entrata non riconosciuta');
    } else if (incomeMode && !incomeMode.accountName) {
      issues.push('Conto per modalità entrata non riconosciuto');
    }

    const subcategoryKey = rawSubcategory ? normalize(rawSubcategory) : '';
    const categoryPath = subcategoryKey
      ? categoryPaths.get(subcategoryKey) ?? null
      : null;
    if (!categoryPath) {
      issues.push('Categoria non riconosciuta');
    } else if (ambiguousSubcategories.has(subcategoryKey)) {
      issues.push('Categoria ambigua nel foglio Setup');
    }

    if (
      isTransfer &&
      expenseMode?.accountName &&
      incomeMode?.accountName &&
      normalize(expenseMode.accountName) ===
        normalize(incomeMode.accountName)
    ) {
      issues.push('Giroconto tra conti dello stesso istituto non collegabile');
    }

    const originalValues = {
      date: displayValue(rawDate),
      valueDate: displayValue(rawValueDate),
      description: descriptionRaw,
      amount: cellText(row, 4),
      expensePaymentModeId: rawExpenseModeId,
      expensePaymentMode: rawExpenseModeName,
      incomePaymentModeId: rawIncomeModeId,
      incomePaymentMode: rawIncomeModeName,
      subcategory: rawSubcategory,
      category: rawCategory,
      macroCategory: rawMacroCategory,
      expenseAmount: displayValue(rawExpenseAmount),
      incomeAmount: displayValue(rawIncomeAmount),
      month: cellText(row, 14),
      balance: cellText(row, 15)
    };

    rows.push({
      rowNumber,
      originalValues,
      transactionDate,
      description: description.length > 500 ? description.slice(0, 500) : description,
      isTransfer,
      direction: isTransfer
        ? null
        : expenseAmount !== null
          ? 'Expense'
          : incomeAmount !== null
            ? 'Income'
            : null,
      expenseAmount,
      incomeAmount,
      expensePaymentModeId: expenseMode?.id ?? null,
      expensePaymentModeName: expenseMode?.name ?? null,
      incomePaymentModeId: incomeMode?.id ?? null,
      incomePaymentModeName: incomeMode?.name ?? null,
      expenseAccountName: expenseMode?.accountName ?? null,
      incomeAccountName: incomeMode?.accountName ?? null,
      macroCategory:
        categoryPath?.macroCategory ?? (rawMacroCategory || null),
      categoryName: categoryPath?.category ?? (rawCategory || null),
      subcategoryName: categoryPath?.subcategory ?? (rawSubcategory || null),
      status: issues.length > 0 ? 'NeedsReview' : 'Pending',
      issues
    });
  }

  return {
    accounts: [...setupAccounts.values()],
    paymentModes: [...paymentModesById.values()],
    categories: [...categoryPaths.values()],
    rows
  };
};
