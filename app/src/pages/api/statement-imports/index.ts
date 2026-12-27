import type { APIRoute } from 'astro';
import { createHash } from 'node:crypto';
import sql from 'mssql';
import { parseBankStatement, UnsupportedBankStatementError } from '../../../../shared/bank-statements.mjs';
import { getDatabasePool } from '../../../lib/db';
import { isSameOriginRequest } from '../../../lib/request-security';

const maximumRequestBytes = 26 * 1024 * 1024;

const isUniqueViolation = (error: unknown) =>
  error instanceof sql.RequestError && [2601, 2627].includes(error.number);

export const POST: APIRoute = async ({ request, redirect }) => {
  if (!isSameOriginRequest(request)) {
    console.warn('Rejected cross-origin statement import request.');
    return new Response('Forbidden', { status: 403 });
  }

  const contentLength = Number(request.headers.get('content-length') ?? '0');
  if (contentLength > maximumRequestBytes) {
    return new Response('The uploaded PDF exceeds the 25 MB size limit.', {
      status: 413
    });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Unknown form parsing error';
    console.warn('Rejected malformed statement import form:', message);
    return new Response('Invalid form submission.', { status: 400 });
  }

  const accountIdField = form.get('accountId');
  const file = form.get('file');
  const accountId =
    typeof accountIdField === 'string' ? Number(accountIdField) : NaN;
  if (
    !Number.isSafeInteger(accountId) ||
    accountId < 1 ||
    !(file instanceof File) ||
    file.size === 0 ||
    file.size > maximumRequestBytes - 1024 * 1024 ||
    file.name.length === 0 ||
    file.name.length > 255 ||
    !file.name.toLowerCase().endsWith('.pdf')
  ) {
    return new Response('Select an active account and a PDF up to 25 MB.', {
      status: 400
    });
  }

  const bytes = new Uint8Array(await file.arrayBuffer());
  if (new TextDecoder().decode(bytes.subarray(0, 5)) !== '%PDF-') {
    return new Response('The selected file is not a readable PDF.', {
      status: 422
    });
  }

  const pool = await getDatabasePool();
  const accountResult = await pool
    .request()
    .input('accountId', sql.Int, accountId)
    .query(`
      SELECT BankName, CurrencyCode
      FROM dbo.Accounts
      WHERE AccountId = @accountId AND IsActive = 1;
    `);
  const account = accountResult.recordset[0] as
    | { BankName: string; CurrencyCode: string }
    | undefined;
  if (!account) {
    return new Response('Active account not found.', { status: 404 });
  }

  const bank =
    account.BankName === 'ING Direct'
      ? 'ING'
      : account.BankName === 'Fineco'
        ? 'Fineco'
        : null;
  if (!bank) {
    return new Response('PDF import is not available for this bank yet.', {
      status: 422
    });
  }
  if (account.CurrencyCode !== 'EUR') {
    return new Response('Only EUR bank statements are currently supported.', {
      status: 422
    });
  }

  const fileSha256 = createHash('sha256').update(bytes).digest('hex');
  const existingImport = await pool
    .request()
    .input('accountId', sql.Int, accountId)
    .input('fileSha256', sql.Char(64), fileSha256)
    .query(`
      SELECT TOP (1) StatementImportId
      FROM dbo.StatementImports
      WHERE AccountId = @accountId AND FileSha256 = @fileSha256
      ORDER BY StatementImportId DESC;
    `);
  if (existingImport.recordset.length === 1) {
    return redirect(
      `/imports?duplicate=${existingImport.recordset[0].StatementImportId}`,
      303
    );
  }

  let parsed: Awaited<ReturnType<typeof parseBankStatement>>;
  try {
    parsed = await parseBankStatement(bank, bytes);
  } catch (error) {
    if (error instanceof UnsupportedBankStatementError) {
      return new Response(error.message, { status: 422 });
    }
    if (error instanceof Error) {
      console.error('The statement PDF could not be parsed:', error.name);
      return new Response('The selected PDF could not be read in this format.', {
        status: 422
      });
    }

    throw error;
  }

  const transaction = new sql.Transaction(pool);
  await transaction.begin();
  try {
    const importResult = await transaction
      .request()
      .input('accountId', sql.Int, accountId)
      .input('bankName', sql.VarChar(20), bank)
      .input('fileName', sql.NVarChar(255), file.name)
      .input('pageCount', sql.Int, parsed.pageCount)
      .input('fileSha256', sql.Char(64), fileSha256)
      .query(`
        INSERT INTO dbo.StatementImports
          (AccountId, BankName, OriginalFileName, PageCount, FileSha256)
        OUTPUT INSERTED.StatementImportId
        VALUES (@accountId, @bankName, @fileName, @pageCount, @fileSha256);
      `);
    const statementImportId = String(
      importResult.recordset[0]?.StatementImportId
    );
    if (!/^\d+$/.test(statementImportId)) {
      throw new Error('The statement import did not return an identifier.');
    }

    const rows = parsed.movements.map((movement, index) => ({
      rowNumber: index + 1,
      pageNumber: movement.pageNumber,
      originalDateText: movement.sourceDate,
      originalDirection: movement.direction,
      originalAmountText: movement.sourceAmount,
      originalDescription: movement.sourceDescription,
      transactionDate: movement.transactionDate,
      direction: movement.direction,
      amount: movement.amount,
      description: movement.description
    }));
    await transaction
      .request()
      .input('statementImportId', sql.BigInt, statementImportId)
      .input('rows', sql.NVarChar(sql.MAX), JSON.stringify(rows))
      .query(`
        INSERT INTO dbo.StatementImportRows (
          StatementImportId,
          RowNumber,
          PageNumber,
          OriginalTransactionDateText,
          OriginalDirection,
          OriginalAmountText,
          OriginalDescription,
          TransactionDate,
          Direction,
          Amount,
          Description
        )
        SELECT
          @statementImportId,
          imported.RowNumber,
          imported.PageNumber,
          imported.OriginalTransactionDateText,
          imported.OriginalDirection,
          imported.OriginalAmountText,
          imported.OriginalDescription,
          imported.TransactionDate,
          imported.Direction,
          imported.Amount,
          imported.Description
        FROM OPENJSON(@rows) WITH (
          RowNumber int '$.rowNumber',
          PageNumber int '$.pageNumber',
          OriginalTransactionDateText nvarchar(30) '$.originalDateText',
          OriginalDirection varchar(7) '$.originalDirection',
          OriginalAmountText nvarchar(50) '$.originalAmountText',
          OriginalDescription nvarchar(500) '$.originalDescription',
          TransactionDate date '$.transactionDate',
          Direction varchar(7) '$.direction',
          Amount decimal(19, 2) '$.amount',
          Description nvarchar(500) '$.description'
        ) AS imported;
      `);

    await transaction
      .request()
      .input('statementImportId', sql.BigInt, statementImportId)
      .input('accountId', sql.Int, accountId)
      .query(`
        UPDATE importRow
        SET Status = 'NeedsReview'
        FROM dbo.StatementImportRows AS importRow
        WHERE importRow.StatementImportId = @statementImportId
          AND EXISTS (
            SELECT 1
            FROM dbo.Movements AS movement
            WHERE movement.AccountId = @accountId
              AND movement.TransactionDate = importRow.TransactionDate
              AND movement.Direction = importRow.Direction
              AND movement.Amount = importRow.Amount
          );
      `);

    await transaction.commit();
    return redirect(`/imports/${statementImportId}`, 303);
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        'Statement import creation failed and its transaction could not be rolled back.'
      );
    }

    if (isUniqueViolation(error)) {
      const duplicate = await pool
        .request()
        .input('accountId', sql.Int, accountId)
        .input('fileSha256', sql.Char(64), fileSha256)
        .query(`
          SELECT TOP (1) StatementImportId
          FROM dbo.StatementImports
          WHERE AccountId = @accountId AND FileSha256 = @fileSha256
          ORDER BY StatementImportId DESC;
        `);
      if (duplicate.recordset.length === 1) {
        return redirect(
          `/imports?duplicate=${duplicate.recordset[0].StatementImportId}`,
          303
        );
      }
    }

    throw error;
  }
};
