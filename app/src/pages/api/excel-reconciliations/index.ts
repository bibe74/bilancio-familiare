import type { APIRoute } from 'astro';
import sql from 'mssql';
import {
  parseExcelWorkbook,
  UnsupportedExcelWorkbookError
} from '../../../../shared/excel-reconciliation.mjs';
import { getDatabasePool } from '../../../lib/db';
import { isSameOriginRequest } from '../../../lib/request-security';

const maximumFileBytes = 5 * 1024 * 1024;
const maximumRequestBytes = maximumFileBytes + 1024 * 1024;

export const POST: APIRoute = async ({ request, redirect }) => {
  if (!isSameOriginRequest(request)) {
    console.warn('Rejected cross-origin Excel reconciliation request.');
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
    console.warn('Rejected malformed Excel reconciliation form:', message);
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
    file.size > maximumFileBytes ||
    file.name.length === 0 ||
    file.name.length > 255 ||
    !file.name.toLowerCase().endsWith('.xlsx')
  ) {
    return new Response(
      'Select an active account and a .xlsx workbook up to 5 MB.',
      { status: 400 }
    );
  }

  const fileName = file.name.split(/[\\/]/).pop() ?? '';
  if (!fileName || fileName.includes('\0')) {
    return new Response('The workbook filename is invalid.', { status: 400 });
  }

  let parsed;
  try {
    parsed = await parseExcelWorkbook(new Uint8Array(await file.arrayBuffer()));
  } catch (error) {
    if (error instanceof UnsupportedExcelWorkbookError) {
      return new Response(error.message, { status: 422 });
    }
    throw error;
  }

  const pool = await getDatabasePool();
  const accountResult = await pool
    .request()
    .input('accountId', sql.Int, accountId)
    .query(`
      SELECT AccountId
      FROM dbo.Accounts
      WHERE AccountId = @accountId
        AND IsActive = 1
        AND CurrencyCode = 'EUR';
    `);
  if (accountResult.recordset.length !== 1) {
    return new Response('Active EUR account not found.', { status: 404 });
  }

  const reconciliationResult = await pool
    .request()
    .input('accountId', sql.Int, accountId)
    .input('fileName', sql.NVarChar(255), fileName)
    .input('sheetsJson', sql.NVarChar(sql.MAX), parsed.json)
    .query(`
      INSERT INTO dbo.ExcelReconciliations
        (AccountId, OriginalFileName, WorkbookSheetsJson)
      OUTPUT INSERTED.ExcelReconciliationId
      VALUES (@accountId, @fileName, @sheetsJson);
    `);
  const reconciliationId = String(
    reconciliationResult.recordset[0]?.ExcelReconciliationId
  );
  if (!/^\d+$/.test(reconciliationId)) {
    throw new Error('The Excel reconciliation did not return an identifier.');
  }

  return redirect(`/excel-reconciliations/${reconciliationId}`, 303);
};
