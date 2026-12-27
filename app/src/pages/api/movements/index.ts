import type { APIRoute } from 'astro';
import sql from 'mssql';
import { evaluateAllocations } from '../../../../shared/allocation.mjs';
import { getDatabasePool } from '../../../lib/db';
import { isSameOriginRequest } from '../../../lib/request-security';

export const POST: APIRoute = async ({ request, redirect }) => {
  if (!isSameOriginRequest(request)) {
    console.warn('Rejected cross-origin movement request.');
    return new Response('Forbidden', { status: 403 });
  }

  const contentLength = Number(request.headers.get('content-length') ?? '0');
  if (contentLength > 16384) {
    return new Response('Form submission is too large.', { status: 413 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Unknown form parsing error';
    console.warn('Rejected malformed movement form:', message);
    return new Response('Invalid form submission.', { status: 400 });
  }

  const accountIdField = form.get('accountId');
  const dateField = form.get('transactionDate');
  const directionField = form.get('direction');
  const amountField = form.get('amount');
  const descriptionField = form.get('description');
  const paymentMethodIdField = form.get('paymentMethodId');
  const accountId =
    typeof accountIdField === 'string' ? Number(accountIdField) : NaN;
  const transactionDate =
    typeof dateField === 'string' ? dateField : '';
  const amount = typeof amountField === 'string' ? amountField : '';
  const description =
    typeof descriptionField === 'string' ? descriptionField.trim() : '';
  const paymentMethodId =
    typeof paymentMethodIdField === 'string' && paymentMethodIdField !== ''
      ? Number(paymentMethodIdField)
      : null;
  if (
    paymentMethodId !== null &&
    (!Number.isSafeInteger(paymentMethodId) || paymentMethodId < 1)
  ) {
    return new Response('Enter valid movement details.', { status: 400 });
  }
  if (
    !Number.isSafeInteger(accountId) ||
    accountId < 1 ||
    !/^\d{4}-\d{2}-\d{2}$/.test(transactionDate) ||
    Number.isNaN(new Date(`${transactionDate}T00:00:00.000Z`).getTime()) ||
    new Date(`${transactionDate}T00:00:00.000Z`)
      .toISOString()
      .startsWith(transactionDate) === false ||
    (directionField !== 'Income' && directionField !== 'Expense') ||
    description.length === 0 ||
    description.length > 500
  ) {
    return new Response('Enter valid movement details.', { status: 400 });
  }

  try {
    evaluateAllocations(amount, []);
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) {
      return new Response(error.message, { status: 400 });
    }

    throw error;
  }

  const pool = await getDatabasePool();
  if (paymentMethodId !== null) {
    const paymentMethodResult = await pool
      .request()
      .input('paymentMethodId', sql.Int, paymentMethodId)
      .query(`
        SELECT AccountId
        FROM dbo.PaymentMethods
        WHERE PaymentMethodId = @paymentMethodId AND IsActive = 1;
      `);
    if (paymentMethodResult.recordset.length !== 1) {
      return new Response('Active payment method not found.', { status: 400 });
    }
    const referenceAccountId = paymentMethodResult.recordset[0].AccountId;
    if (
      referenceAccountId !== null &&
      Number(referenceAccountId) !== accountId
    ) {
      return new Response(
        'The payment method does not belong to the selected account.',
        { status: 400 }
      );
    }
  }

  const result = await pool
    .request()
    .input('accountId', sql.Int, accountId)
    .input('transactionDate', sql.Date, new Date(`${transactionDate}T00:00:00.000Z`))
    .input('direction', sql.VarChar(7), directionField)
    .input('amount', sql.Decimal(19, 2), amount)
    .input('description', sql.NVarChar(500), description)
    .input('paymentMethodId', sql.Int, paymentMethodId)
    .query(`
      INSERT INTO dbo.Movements
        (AccountId, TransactionDate, Direction, Amount, Description, PaymentMethodId)
      OUTPUT INSERTED.MovementId
      SELECT account.AccountId, @transactionDate, @direction, @amount, @description, @paymentMethodId
      FROM dbo.Accounts AS account
      WHERE account.AccountId = @accountId AND account.IsActive = 1;
    `);
  if (result.recordset.length !== 1) {
    return new Response('Active account not found.', { status: 404 });
  }

  return redirect('/?success=movement-created', 303);
};
