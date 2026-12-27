import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';

const bankLayouts = {
  ING: {
    transactionDate: (item) => item.x >= 45 && item.x < 110,
    valueDate: (item) => item.x >= 110 && item.x < 160,
    amount: (item) => item.x >= 180 && item.x < 315,
    direction: (item) => item.x < 256 ? 'Expense' : 'Income',
    description: (item) => item.x >= 310
  },
  Fineco: {
    transactionDate: (item) => item.x >= 30 && item.x < 70,
    valueDate: (item) => item.x >= 70 && item.x < 130,
    amount: (item) => item.x >= 130 && item.x < 245,
    direction: (item) => item.x < 185 ? 'Expense' : 'Income',
    description: (item) => item.x >= 240
  }
};

const datePattern = /^(\d{1,2})[./-](\d{1,2})[./-](\d{2,4})$/;
const amountPattern =
  /^[+-]?\s*(?:\d{1,3}(?:[.\s]\d{3})+|\d+),\d{2}\s*(?:€|EUR)?$/i;
const maximumFileBytes = 25 * 1024 * 1024;
const maximumPages = 100;

export class UnsupportedBankStatementError extends Error {
  constructor(message) {
    super(message);
    this.name = 'UnsupportedBankStatementError';
  }
}

const parseDate = (value) => {
  const match = datePattern.exec(value.trim());
  if (!match) {
    throw new UnsupportedBankStatementError('A transaction date has an unsupported format.');
  }

  const day = Number(match[1]);
  const month = Number(match[2]);
  const parsedYear = Number(match[3]);
  const year = parsedYear < 100 ? 2000 + parsedYear : parsedYear;
  const date = new Date(Date.UTC(year, month - 1, day));

  if (
    date.getUTCFullYear() !== year ||
    date.getUTCMonth() !== month - 1 ||
    date.getUTCDate() !== day
  ) {
    throw new UnsupportedBankStatementError('A transaction date is invalid.');
  }

  return `${year.toString().padStart(4, '0')}-${month.toString().padStart(2, '0')}-${day.toString().padStart(2, '0')}`;
};

const parseAmount = (value) => {
  const normalized = value.trim().replace(/(?:€|EUR)/gi, '').replace(/\s/g, '');
  if (!amountPattern.test(value.trim())) {
    throw new UnsupportedBankStatementError('A transaction amount has an unsupported format.');
  }

  const unsigned = normalized.replace(/^[+-]/, '');
  const [whole, fraction] = unsigned.replace(/\./g, '').split(',');
  if (whole.length > 17) {
    throw new UnsupportedBankStatementError('A transaction amount exceeds the supported precision.');
  }

  return `${BigInt(whole)}.${fraction}`;
};

const getDateItems = (row) => row.items
  .filter((item) => datePattern.test(item.str.trim()))
  .map((item) => ({ ...item, x: item.x ?? item.transform?.[4] }));

const getDescription = (rows, layout) => rows
  .flatMap((row) => row.items
    .map((item) => ({ ...item, x: item.x ?? item.transform?.[4] }))
    .filter(layout.description)
    .map((item) => item.str.trim())
    .filter(Boolean))
  .join(' ')
  .replace(/\s+/g, ' ')
  .trim();

const isTransactionStart = (bank, row) => {
  const layout = bankLayouts[bank];
  const dates = getDateItems(row);
  return dates.some(layout.transactionDate) &&
    (bank === 'ING' || dates.some(layout.valueDate));
};

export const parseBankStatementRows = (bank, pageRows, pageNumber = 1) => {
  const layout = bankLayouts[bank];
  if (!layout) {
    throw new TypeError('Bank must be ING or Fineco.');
  }

  const rows = [...pageRows].sort((left, right) => right.y - left.y);
  const starts = rows
    .map((row, index) => ({ row, index }))
    .filter(({ row }) => isTransactionStart(bank, row));

  return starts.map(({ row, index }, startIndex) => {
    const dates = getDateItems(row);
    const transactionDate = dates.find(layout.transactionDate);
    const amounts = row.items
      .map((item) => ({ ...item, x: item.x ?? item.transform?.[4] }))
      .filter((item) => layout.amount(item) && amountPattern.test(item.str.trim()));
    const nextStart = starts[startIndex + 1]?.index ?? rows.length;
    const description = getDescription(rows.slice(index, nextStart), layout);

    if (
      !transactionDate ||
      amounts.length !== 1 ||
      !description ||
      description.length > 500
    ) {
      throw new UnsupportedBankStatementError(
        `An unrecognized ${bank} transaction was found on page ${pageNumber}.`
      );
    }

    return {
      transactionDate: parseDate(transactionDate.str),
      direction: layout.direction(amounts[0]),
      amount: parseAmount(amounts[0].str),
      description,
      sourceDate: transactionDate.str.trim(),
      sourceAmount: amounts[0].str.trim(),
      sourceDescription: description,
      pageNumber
    };
  });
};

const getPageRows = async (page) => {
  const content = await page.getTextContent();
  const rows = [];

  for (const item of content.items) {
    if (!('str' in item) || !item.str.trim()) {
      continue;
    }

    const y = item.transform[5];
    let row = rows.find((candidate) => Math.abs(candidate.y - y) < 2);
    if (!row) {
      row = { y, items: [] };
      rows.push(row);
    }

    row.items.push({
      str: item.str,
      x: item.transform[4],
      width: item.width
    });
  }

  return rows;
};

export const parseBankStatement = async (bank, input) => {
  if (!bankLayouts[bank]) {
    throw new TypeError('Bank must be ING or Fineco.');
  }

  const bytes = input instanceof ArrayBuffer
    ? new Uint8Array(input)
    : input instanceof Uint8Array
      ? new Uint8Array(input)
      : null;

  if (!bytes?.length || bytes.length > maximumFileBytes) {
    throw new UnsupportedBankStatementError(
      'The PDF is empty or exceeds the 25 MB size limit.'
    );
  }

  const loadingTask = getDocument({
    data: bytes,
    isEvalSupported: false,
    useSystemFonts: true
  });
  const document = await loadingTask.promise;

  try {
    if (document.numPages > maximumPages) {
      throw new UnsupportedBankStatementError(
        'The PDF exceeds the 100 page limit.'
      );
    }

    const movements = [];
    for (let pageNumber = 1; pageNumber <= document.numPages; pageNumber += 1) {
      const page = await document.getPage(pageNumber);
      try {
        const rows = await getPageRows(page);
        movements.push(...parseBankStatementRows(bank, rows, pageNumber));
      } finally {
        page.cleanup();
      }
    }

    if (movements.length === 0) {
      throw new UnsupportedBankStatementError(
        `No readable ${bank} transactions were found in the PDF.`
      );
    }

    return { bank, pageCount: document.numPages, movements };
  } finally {
    await loadingTask.destroy();
  }
};
