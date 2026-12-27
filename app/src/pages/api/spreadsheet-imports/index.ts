import type { APIRoute } from 'astro';
import { createHash } from 'node:crypto';
import sql from 'mssql';
import {
  parseSpeseCasaWorkbook,
  UnsupportedSpeseCasaWorkbookError
} from '../../../../shared/spese-casa-workbook.mjs';
import { getTransferValidationError } from '../../../../shared/payment-methods.mjs';
import { getDatabasePool } from '../../../lib/db';
import { isSameOriginRequest } from '../../../lib/request-security';

const maximumFileBytes = 5 * 1024 * 1024;
const maximumRequestBytes = maximumFileBytes + 1024 * 1024;

const normalize = (value: string) =>
  value.trim().toLocaleLowerCase('it-IT').replace(/\s+/g, ' ');

const isUniqueViolation = (error: unknown) =>
  error instanceof sql.RequestError && [2601, 2627].includes(error.number);

const findDuplicateImport = async (
  pool: sql.ConnectionPool,
  fileSha256: string
) => {
  const result = await pool
    .request()
    .input('fileSha256', sql.Char(64), fileSha256)
    .query(`
      SELECT TOP (1) SpreadsheetImportId
      FROM dbo.SpreadsheetImports
      WHERE FileSha256 = @fileSha256
      ORDER BY SpreadsheetImportId DESC;
    `);
  return result.recordset[0]?.SpreadsheetImportId as number | string | undefined;
};

export const POST: APIRoute = async ({ request, redirect }) => {
  if (!isSameOriginRequest(request)) {
    console.warn('Rejected cross-origin spreadsheet import request.');
    return new Response('Forbidden', { status: 403 });
  }

  const contentLength = Number(request.headers.get('content-length') ?? '0');
  if (contentLength > maximumRequestBytes) {
    return new Response('The uploaded workbook exceeds the 5 MB size limit.', {
      status: 413
    });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Unknown form parsing error';
    console.warn('Rejected malformed spreadsheet import form:', message);
    return new Response('Invalid form submission.', { status: 400 });
  }

  const file = form.get('file');
  if (
    !(file instanceof File) ||
    file.size === 0 ||
    file.size > maximumFileBytes ||
    file.name.length === 0 ||
    file.name.length > 255 ||
    !file.name.toLowerCase().endsWith('.xlsx')
  ) {
    return new Response('Select a .xlsx workbook up to 5 MB.', {
      status: 400
    });
  }

  const fileName = file.name.split(/[\\/]/).pop() ?? '';
  if (!fileName || fileName.includes('\0')) {
    return new Response('The workbook filename is invalid.', { status: 400 });
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  let parsed: Awaited<ReturnType<typeof parseSpeseCasaWorkbook>>;
  try {
    parsed = await parseSpeseCasaWorkbook(bytes);
  } catch (error) {
    if (error instanceof UnsupportedSpeseCasaWorkbookError) {
      return new Response(error.message, { status: 422 });
    }
    throw error;
  }

  const fileSha256 = createHash('sha256').update(bytes).digest('hex');
  const pool = await getDatabasePool();

  const existingImportId = await findDuplicateImport(pool, fileSha256);
  if (existingImportId !== undefined) {
    return redirect(
      `/imports?spreadsheetDuplicate=${existingImportId}`,
      303
    );
  }

  const [accountsResult, paymentMethodsResult] = await Promise.all([
    pool.request().query(`
      SELECT AccountId, Name, BankName, IsActive, CurrencyCode
      FROM dbo.Accounts;
    `),
    pool.request().query(`
      SELECT PaymentMethodId, Name, IsActive, AccountId
      FROM dbo.PaymentMethods;
    `)
  ]);

  const activeEurAccountsById = new Map<
    number,
    { AccountId: number; Name: string }
  >();
  const accountIdsByName = new Map<string, number>();
  const accountIdsByBank = new Map<string, number>();
  for (const account of accountsResult.recordset as Array<{
    AccountId: number;
    Name: string;
    BankName: string;
    IsActive: boolean;
    CurrencyCode: string;
  }>) {
    if (!account.IsActive || account.CurrencyCode !== 'EUR') {
      continue;
    }
    const accountId = Number(account.AccountId);
    activeEurAccountsById.set(accountId, {
      AccountId: accountId,
      Name: account.Name
    });
    accountIdsByName.set(normalize(account.Name), accountId);
    const bankKey = normalize(account.BankName);
    if (!accountIdsByBank.has(bankKey)) {
      accountIdsByBank.set(bankKey, accountId);
    }
  }
  const resolveAccountId = (accountName: string | null) => {
    if (!accountName) {
      return null;
    }
    const key = normalize(accountName);
    return accountIdsByName.get(key) ?? accountIdsByBank.get(key) ?? null;
  };

  const paymentMethodsByName = new Map<
    string,
    { PaymentMethodId: number; AccountId: number | null }
  >();
  for (const paymentMethod of paymentMethodsResult.recordset as Array<{
    PaymentMethodId: number;
    Name: string;
    IsActive: boolean;
    AccountId: number | null;
  }>) {
    if (paymentMethod.IsActive) {
      paymentMethodsByName.set(normalize(paymentMethod.Name), {
        PaymentMethodId: Number(paymentMethod.PaymentMethodId),
        AccountId:
          paymentMethod.AccountId === null
            ? null
            : Number(paymentMethod.AccountId)
      });
    }
  }
  const resolvePaymentMethod = (name: string | null) =>
    name ? paymentMethodsByName.get(normalize(name)) ?? null : null;
  const resolveLegAccount = (
    paymentMethod: { PaymentMethodId: number; AccountId: number | null } | null,
    workbookAccountName: string | null
  ) => {
    if (paymentMethod?.AccountId != null) {
      const referenceAccount = activeEurAccountsById.get(
        paymentMethod.AccountId
      );
      if (referenceAccount) {
        return {
          accountId: referenceAccount.AccountId,
          accountName: referenceAccount.Name
        };
      }
    }
    return {
      accountId: resolveAccountId(workbookAccountName),
      accountName: workbookAccountName
    };
  };

  type StagedRow = {
    rowNumber: number;
    originalValuesJson: string;
    transactionDate: string | null;
    description: string | null;
    isTransfer: boolean;
    expenseAmount: string | null;
    incomeAmount: string | null;
    expensePaymentMethodId: number | null;
    incomePaymentMethodId: number | null;
    expensePaymentMethodName: string | null;
    incomePaymentMethodName: string | null;
    expenseAccountName: string | null;
    incomeAccountName: string | null;
    macroCategory: string | null;
    categoryName: string | null;
    subcategoryName: string | null;
    status: 'Pending' | 'NeedsReview';
    reviewMessage: string | null;
  };

  const stagedRows: StagedRow[] = [];
  const duplicateCandidates: Array<{
    rowIndex: number;
    accountId: number;
    transactionDate: string;
    direction: 'Expense' | 'Income';
    amount: string;
  }> = [];

  for (const row of parsed.rows) {
    const issues = [...row.issues];
    const expensePaymentMethod =
      row.expenseAmount !== null
        ? resolvePaymentMethod(row.expensePaymentModeName)
        : null;
    const incomePaymentMethod =
      row.incomeAmount !== null
        ? resolvePaymentMethod(row.incomePaymentModeName)
        : null;
    const expensePaymentMethodId =
      expensePaymentMethod?.PaymentMethodId ?? null;
    const incomePaymentMethodId = incomePaymentMethod?.PaymentMethodId ?? null;
    if (row.expenseAmount !== null && expensePaymentMethodId === null) {
      issues.push('Modalità di pagamento uscita non presente nel database');
    }
    if (row.incomeAmount !== null && incomePaymentMethodId === null) {
      issues.push('Modalità di pagamento entrata non presente nel database');
    }

    const expenseLegAccount =
      row.expenseAmount !== null
        ? resolveLegAccount(expensePaymentMethod, row.expenseAccountName)
        : { accountId: null, accountName: null };
    const incomeLegAccount =
      row.incomeAmount !== null
        ? resolveLegAccount(incomePaymentMethod, row.incomeAccountName)
        : { accountId: null, accountName: null };
    const expenseAccountId = expenseLegAccount.accountId;
    const incomeAccountId = incomeLegAccount.accountId;
    const expenseAccountName = expenseLegAccount.accountName;
    const incomeAccountName = incomeLegAccount.accountName;
    const sameAccountName =
      expenseAccountName !== null &&
      incomeAccountName !== null &&
      normalize(expenseAccountName) === normalize(incomeAccountName);
    const sameAccount =
      expenseAccountId !== null && incomeAccountId !== null
        ? expenseAccountId === incomeAccountId
        : sameAccountName;
    if (row.isTransfer && sameAccount) {
      const sharedAccountId = expenseAccountId ?? incomeAccountId ?? 0;
      const transferError = getTransferValidationError(
        {
          AccountId: sharedAccountId,
          CurrencyCode: 'EUR',
          Direction: 'Expense',
          PaymentMethodId: expensePaymentMethodId,
          PaymentMethodAccountId: expensePaymentMethod?.AccountId ?? null
        },
        {
          AccountId: sharedAccountId,
          CurrencyCode: 'EUR',
          Direction: 'Income',
          PaymentMethodId: incomePaymentMethodId,
          PaymentMethodAccountId: incomePaymentMethod?.AccountId ?? null
        }
      );
      if (transferError) {
        issues.push(
          'Giroconto sullo stesso conto non collegabile: servono due modalità di pagamento diverse riferite a quel conto'
        );
      }
    }

    const status: StagedRow['status'] =
      issues.length > 0 ? 'NeedsReview' : 'Pending';
    const rowIndex = stagedRows.length;

    if (
      status === 'Pending' &&
      row.transactionDate !== null &&
      row.expenseAmount !== null &&
      expenseAccountId !== null
    ) {
      duplicateCandidates.push({
        rowIndex,
        accountId: expenseAccountId,
        transactionDate: row.transactionDate,
        direction: 'Expense',
        amount: row.expenseAmount
      });
    }
    if (
      status === 'Pending' &&
      row.transactionDate !== null &&
      row.incomeAmount !== null &&
      incomeAccountId !== null
    ) {
      duplicateCandidates.push({
        rowIndex,
        accountId: incomeAccountId,
        transactionDate: row.transactionDate,
        direction: 'Income',
        amount: row.incomeAmount
      });
    }

    stagedRows.push({
      rowNumber: row.rowNumber,
      originalValuesJson: JSON.stringify(row.originalValues),
      transactionDate: row.transactionDate,
      description: row.description.trim() === '' ? null : row.description,
      isTransfer: row.isTransfer,
      expenseAmount: row.expenseAmount,
      incomeAmount: row.incomeAmount,
      expensePaymentMethodId,
      incomePaymentMethodId,
      expensePaymentMethodName: row.expensePaymentModeName,
      incomePaymentMethodName: row.incomePaymentModeName,
      expenseAccountName,
      incomeAccountName,
      macroCategory: row.macroCategory,
      categoryName: row.categoryName,
      subcategoryName: row.subcategoryName,
      status,
      reviewMessage: issues.length > 0 ? issues.join('; ').slice(0, 500) : null
    });
  }

  if (duplicateCandidates.length > 0) {
    const duplicatesResult = await pool
      .request()
      .input(
        'candidates',
        sql.NVarChar(sql.MAX),
        JSON.stringify(duplicateCandidates)
      )
      .query(`
        SELECT DISTINCT incoming.RowIndex
        FROM OPENJSON(@candidates) WITH (
          RowIndex int '$.rowIndex',
          AccountId int '$.accountId',
          TransactionDate date '$.transactionDate',
          Direction varchar(7) '$.direction',
          Amount decimal(19, 2) '$.amount'
        ) AS incoming
        INNER JOIN dbo.Movements AS movement
          ON movement.AccountId = incoming.AccountId
         AND movement.TransactionDate = incoming.TransactionDate
         AND movement.Direction = incoming.Direction
         AND movement.Amount = incoming.Amount;
      `);
    for (const duplicate of duplicatesResult.recordset as Array<{
      RowIndex: number;
    }>) {
      const stagedRow = stagedRows[duplicate.RowIndex];
      if (!stagedRow) {
        continue;
      }
      stagedRow.status = 'NeedsReview';
      const message = 'Possibile duplicato di un movimento già registrato';
      stagedRow.reviewMessage = stagedRow.reviewMessage
        ? `${stagedRow.reviewMessage}; ${message}`.slice(0, 500)
        : message;
    }
  }

  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const importResult = await transaction
      .request()
      .input('fileName', sql.NVarChar(255), fileName)
      .input('fileSha256', sql.Char(64), fileSha256)
      .query(`
        INSERT INTO dbo.SpreadsheetImports (OriginalFileName, FileSha256)
        OUTPUT INSERTED.SpreadsheetImportId
        VALUES (@fileName, @fileSha256);
      `);
    const spreadsheetImportId = String(
      importResult.recordset[0]?.SpreadsheetImportId
    );
    if (!/^\d+$/.test(spreadsheetImportId)) {
      throw new Error('The spreadsheet import did not return an identifier.');
    }

    if (stagedRows.length > 0) {
      await transaction
        .request()
        .input('spreadsheetImportId', sql.BigInt, spreadsheetImportId)
        .input(
          'rows',
          sql.NVarChar(sql.MAX),
          JSON.stringify(
            stagedRows.map((row) => ({
              ...row,
              isTransfer: row.isTransfer ? 1 : 0
            }))
          )
        )
        .query(`
          INSERT INTO dbo.SpreadsheetImportRows (
            SpreadsheetImportId,
            RowNumber,
            OriginalValuesJson,
            TransactionDate,
            Description,
            IsTransfer,
            ExpenseAmount,
            IncomeAmount,
            ExpensePaymentMethodId,
            IncomePaymentMethodId,
            ExpensePaymentMethodName,
            IncomePaymentMethodName,
            ExpenseAccountName,
            IncomeAccountName,
            MacroCategory,
            CategoryName,
            SubcategoryName,
            Status,
            ReviewMessage
          )
          SELECT
            @spreadsheetImportId,
            imported.RowNumber,
            imported.OriginalValuesJson,
            imported.TransactionDate,
            imported.Description,
            CONVERT(bit, imported.IsTransfer),
            imported.ExpenseAmount,
            imported.IncomeAmount,
            imported.ExpensePaymentMethodId,
            imported.IncomePaymentMethodId,
            imported.ExpensePaymentMethodName,
            imported.IncomePaymentMethodName,
            imported.ExpenseAccountName,
            imported.IncomeAccountName,
            imported.MacroCategory,
            imported.CategoryName,
            imported.SubcategoryName,
            imported.Status,
            imported.ReviewMessage
          FROM OPENJSON(@rows) WITH (
            RowNumber int '$.rowNumber',
            OriginalValuesJson nvarchar(max) '$.originalValuesJson',
            TransactionDate date '$.transactionDate',
            Description nvarchar(500) '$.description',
            IsTransfer int '$.isTransfer',
            ExpenseAmount decimal(19, 2) '$.expenseAmount',
            IncomeAmount decimal(19, 2) '$.incomeAmount',
            ExpensePaymentMethodId int '$.expensePaymentMethodId',
            IncomePaymentMethodId int '$.incomePaymentMethodId',
            ExpensePaymentMethodName nvarchar(80) '$.expensePaymentMethodName',
            IncomePaymentMethodName nvarchar(80) '$.incomePaymentMethodName',
            ExpenseAccountName nvarchar(120) '$.expenseAccountName',
            IncomeAccountName nvarchar(120) '$.incomeAccountName',
            MacroCategory nvarchar(100) '$.macroCategory',
            CategoryName nvarchar(100) '$.categoryName',
            SubcategoryName nvarchar(100) '$.subcategoryName',
            Status varchar(20) '$.status',
            ReviewMessage nvarchar(500) '$.reviewMessage'
          ) AS imported;
        `);
    }

    await transaction.commit();
    return redirect(`/spreadsheet-imports/${spreadsheetImportId}`, 303);
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        'Spreadsheet import creation failed and its transaction could not be rolled back.'
      );
    }

    if (isUniqueViolation(error)) {
      const duplicateId = await findDuplicateImport(pool, fileSha256);
      if (duplicateId !== undefined) {
        return redirect(`/imports?spreadsheetDuplicate=${duplicateId}`, 303);
      }
    }

    throw error;
  }
};
