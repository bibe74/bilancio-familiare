import ExcelJS from 'exceljs';

const maximumWorksheets = 10;
const maximumRows = 3000;
const maximumColumns = 40;
const maximumWorkbookJsonBytes = 12 * 1024 * 1024;

export class UnsupportedExcelWorkbookError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UnsupportedExcelWorkbookError';
  }
}

const cellValue = (value) => {
  if (value === null || value === undefined) {
    return null;
  }
  if (value instanceof Date) {
    return value.toISOString();
  }
  if (
    typeof value === 'string' ||
    typeof value === 'number' ||
    typeof value === 'boolean'
  ) {
    return value;
  }
  if (typeof value === 'object') {
    if (Array.isArray(value.richText)) {
      return value.richText.map((part) => part.text ?? '').join('');
    }
    if ('text' in value && typeof value.text === 'string') {
      return value.text;
    }
    if ('result' in value) {
      return cellValue(value.result);
    }
  }
  return null;
};

const isEmptyRow = (values) =>
  values.every((value) => value === null || String(value).trim() === '');

export const parseExcelWorkbook = async (buffer) => {
  if (!(buffer instanceof Uint8Array) || buffer.length === 0) {
    throw new UnsupportedExcelWorkbookError('The Excel workbook is empty.');
  }

  let workbook;
  try {
    workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(buffer);
  } catch {
    throw new UnsupportedExcelWorkbookError(
      'The selected file is not a readable .xlsx workbook.'
    );
  }

  const worksheets = workbook.worksheets.filter(
    (worksheet) => worksheet.state === 'visible'
  );
  if (worksheets.length === 0 || worksheets.length > maximumWorksheets) {
    throw new UnsupportedExcelWorkbookError(
      `The workbook must contain between 1 and ${maximumWorksheets} visible worksheets.`
    );
  }

  let totalRows = 0;
  const sheets = worksheets.map((worksheet) => {
    const columnCount = worksheet.actualColumnCount;
    if (columnCount < 1 || columnCount > maximumColumns) {
      throw new UnsupportedExcelWorkbookError(
        `Worksheet "${worksheet.name}" must contain between 1 and ${maximumColumns} columns.`
      );
    }
    if (worksheet.actualRowCount > maximumRows + 1) {
      throw new UnsupportedExcelWorkbookError(
        `The workbook may contain at most ${maximumRows} data rows.`
      );
    }

    const headers = Array.from({ length: columnCount }, (_, index) => {
      const header = cellValue(worksheet.getRow(1).getCell(index + 1).value);
      return header === null ? '' : String(header).trim().slice(0, 255);
    });
    const rows = [];
    for (let rowNumber = 2; rowNumber <= worksheet.actualRowCount; rowNumber += 1) {
      const row = worksheet.getRow(rowNumber);
      const values = Array.from({ length: columnCount }, (_, index) =>
        cellValue(row.getCell(index + 1).value)
      );
      if (!isEmptyRow(values)) {
        rows.push({ rowNumber, values });
      }
    }
    totalRows += rows.length;
    if (totalRows > maximumRows) {
      throw new UnsupportedExcelWorkbookError(
        `The workbook may contain at most ${maximumRows} data rows.`
      );
    }

    return {
      name: worksheet.name.slice(0, 255),
      date1904: workbook.properties.date1904 === true,
      headers,
      rows
    };
  });

  if (totalRows === 0) {
    throw new UnsupportedExcelWorkbookError(
      'The workbook does not contain any data rows below the header row.'
    );
  }

  const json = JSON.stringify(sheets);
  if (Buffer.byteLength(json, 'utf8') > maximumWorkbookJsonBytes) {
    throw new UnsupportedExcelWorkbookError(
      'The extracted workbook data exceeds the 12 MB limit.'
    );
  }

  return { sheets, json };
};

const formatDate = (date) =>
  `${date.getUTCFullYear().toString().padStart(4, '0')}-${(date.getUTCMonth() + 1)
    .toString()
    .padStart(2, '0')}-${date.getUTCDate().toString().padStart(2, '0')}`;

const parseDate = (value, date1904) => {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return formatDate(value);
  }
  if (typeof value === 'number' && Number.isFinite(value)) {
    const days = Math.floor(value);
    if (days < 0 || days > 2958465) {
      return null;
    }
    const epoch = date1904
      ? Date.UTC(1904, 0, 1)
      : Date.UTC(1899, 11, days < 60 ? 31 : 30);
    const date = new Date(epoch + days * 86400000);
    return Number.isNaN(date.getTime()) ? null : formatDate(date);
  }
  if (typeof value !== 'string') {
    return null;
  }

  const text = value.trim();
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
  if (typeof value === 'number' && Number.isFinite(value)) {
    const scaled = Math.abs(value) * 100;
    const cents = Math.round(scaled);
    if (
      cents === 0 ||
      !Number.isSafeInteger(cents) ||
      Math.abs(scaled - cents) > 0.000001 ||
      Math.abs(value) > 99999999999999999
    ) {
      return null;
    }
    const whole = Math.floor(cents / 100);
    const fractional = cents % 100;
    return {
      amount: `${whole}.${fractional.toString().padStart(2, '0')}`,
      negative: value < 0
    };
  }
  if (typeof value !== 'string') {
    return null;
  }

  let text = value
    .trim()
    .replace(/[\s\u00a0\u202f]/g, '')
    .replace(/(?:EUR|€)/gi, '');
  if (!text || !/^[+-]?[\d.,]+$/.test(text) && !/^\([\d.,]+\)$/.test(text)) {
    return null;
  }
  let negative = false;
  if (text.startsWith('(') && text.endsWith(')')) {
    negative = true;
    text = text.slice(1, -1);
  } else if (text.startsWith('-')) {
    negative = true;
    text = text.slice(1);
  } else if (text.startsWith('+')) {
    text = text.slice(1);
  }

  const comma = text.lastIndexOf(',');
  const dot = text.lastIndexOf('.');
  const singleSeparator =
    comma >= 0 && dot < 0
      ? ','
      : dot >= 0 && comma < 0
        ? '.'
        : null;
  const groupedThousands =
    singleSeparator !== null &&
    text.split(singleSeparator).every((part, index) =>
      index === 0 ? /^[1-9]\d{0,2}$/.test(part) : /^\d{3}$/.test(part)
    );
  const decimalSeparator =
    comma >= 0 && dot >= 0
      ? comma > dot
        ? ','
        : '.'
      : comma >= 0
        ? text.length - comma - 1 <= 2 || !groupedThousands
          ? ','
          : null
        : dot >= 0 && (text.length - dot - 1 <= 2 || !groupedThousands)
          ? '.'
          : null;
  const decimalIndex = decimalSeparator ? text.lastIndexOf(decimalSeparator) : -1;
  let whole = decimalIndex >= 0
    ? text.slice(0, decimalIndex).replace(/[.,]/g, '')
    : text.replace(/[.,]/g, '');
  const fractional =
    decimalIndex >= 0 ? text.slice(decimalIndex + 1).replace(/[.,]/g, '') : '';
  if (
    !/^\d+$/.test(whole) ||
    (fractional.length > 2 && decimalIndex >= 0) ||
    (decimalIndex >= 0 && fractional.length === 0) ||
    whole.length > 17
  ) {
    return null;
  }
  whole = whole.replace(/^0+(?=\d)/, '');
  const padded = fractional.padEnd(2, '0');
  if (whole === '0' && padded === '00') {
    return null;
  }
  return {
    amount: `${whole}.${padded || '00'}`,
    negative
  };
};

const parseDirection = (value) => {
  if (typeof value !== 'string') {
    return null;
  }
  const normalized = value
    .trim()
    .toLocaleLowerCase('it-IT')
    .normalize('NFD')
    .replace(/\p{Diacritic}/gu, '');
  if (
    ['income', 'entrata', 'entrate', 'accredito', 'accrediti', 'credito', 'credit', 'c'].includes(normalized)
  ) {
    return 'Income';
  }
  if (
    ['expense', 'uscita', 'uscite', 'addebito', 'addebiti', 'debito', 'debit', 'd'].includes(normalized)
  ) {
    return 'Expense';
  }
  return null;
};

const valueText = (value) => {
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    return formatDate(value);
  }
  return value === null || value === undefined ? '' : String(value);
};

export const mapExcelRows = (sheet, mapping) => {
  const columns = [
    mapping.dateColumn,
    mapping.amountColumn,
    mapping.descriptionColumn,
    ...(mapping.directionColumn === null ? [] : [mapping.directionColumn])
  ];
  if (
    !sheet ||
    !Array.isArray(sheet.headers) ||
    !Array.isArray(sheet.rows) ||
    columns.some(
      (column) =>
        !Number.isInteger(column) ||
        column < 0 ||
        column >= sheet.headers.length
    ) ||
    new Set(columns).size !== columns.length
  ) {
    throw new TypeError('Select distinct valid columns for the mapped fields.');
  }

  return sheet.rows.map(({ rowNumber, values }) => {
    const original = {
      date: valueText(values[mapping.dateColumn]),
      amount: valueText(values[mapping.amountColumn]),
      direction:
        mapping.directionColumn === null
          ? ''
          : valueText(values[mapping.directionColumn]),
      description: valueText(values[mapping.descriptionColumn])
    };
    const transactionDate = parseDate(
      values[mapping.dateColumn],
      sheet.date1904 === true
    );
    const parsedAmount = parseAmount(values[mapping.amountColumn]);
    const direction =
      mapping.directionColumn === null
        ? parsedAmount
          ? parsedAmount.negative
            ? 'Expense'
            : 'Income'
          : null
        : parseDirection(values[mapping.directionColumn]);
    const directionMatchesAmountSign =
      mapping.directionColumn === null ||
      !parsedAmount?.negative ||
      direction === 'Expense';
    const description = original.description.trim();
    const isValid =
      transactionDate !== null &&
      parsedAmount !== null &&
      direction !== null &&
      directionMatchesAmountSign &&
      description.length > 0 &&
      description.length <= 500;

    return {
      rowNumber,
      originalValuesJson: JSON.stringify(original),
      transactionDate: isValid ? transactionDate : null,
      direction: isValid ? direction : null,
      amount: isValid ? parsedAmount.amount : null,
      description: isValid ? description : null,
      status: isValid ? 'NeedsReview' : 'InvalidData'
    };
  });
};
