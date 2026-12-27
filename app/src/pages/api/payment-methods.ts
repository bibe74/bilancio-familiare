import type { APIRoute } from 'astro';
import sql from 'mssql';
import { getDatabasePool } from '../../lib/db';
import { isSameOriginRequest } from '../../lib/request-security';

const isUniqueViolation = (error: unknown) =>
  error instanceof sql.RequestError && [2601, 2627].includes(error.number);

const isTransferProtectionError = (error: unknown) =>
  error instanceof sql.RequestError && error.number === 51005;

const parsePositiveId = (value: FormDataEntryValue | null) => {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    return Number.NaN;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : Number.NaN;
};

export const POST: APIRoute = async ({ request, redirect }) => {
  if (!isSameOriginRequest(request)) {
    console.warn('Rejected cross-origin payment method request.');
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
    console.warn('Rejected malformed payment method form:', message);
    return new Response('Invalid form submission.', { status: 400 });
  }

  const action = form.get('action');
  const paymentMethodId = parsePositiveId(form.get('paymentMethodId'));

  if (action === 'activate' || action === 'deactivate') {
    if (!Number.isSafeInteger(paymentMethodId)) {
      return new Response('Select a valid payment method.', { status: 400 });
    }

    const pool = await getDatabasePool();
    const result = await pool
      .request()
      .input('paymentMethodId', sql.Int, paymentMethodId)
      .input('isActive', sql.Bit, action === 'activate')
      .query(`
        UPDATE dbo.PaymentMethods
        SET IsActive = @isActive
        WHERE PaymentMethodId = @paymentMethodId;
      `);
    if (result.rowsAffected[0] !== 1) {
      return new Response('Payment method not found.', { status: 404 });
    }

    return redirect('/payment-methods?success=updated', 303);
  }

  if (action !== 'create' && action !== 'update') {
    return new Response('Unsupported payment method action.', { status: 400 });
  }

  if (action === 'update' && !Number.isSafeInteger(paymentMethodId)) {
    return new Response('Select a valid payment method.', { status: 400 });
  }

  const nameField = form.get('name');
  const name = typeof nameField === 'string' ? nameField.trim() : '';
  const accountId = parsePositiveId(form.get('accountId'));
  if (
    name.length === 0 ||
    name.length > 80 ||
    !Number.isSafeInteger(accountId)
  ) {
    return new Response(
      'Enter a valid payment method name and an active reference account.',
      { status: 400 }
    );
  }

  const pool = await getDatabasePool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

  try {
    const account = await transaction
      .request()
      .input('accountId', sql.Int, accountId)
      .query(`
        SELECT 1
        FROM dbo.Accounts WITH (UPDLOCK, HOLDLOCK)
        WHERE AccountId = @accountId AND IsActive = 1;
      `);
    if (account.recordset.length !== 1) {
      await transaction.rollback();
      return new Response('Active reference account not found.', {
        status: 400
      });
    }

    if (action === 'create') {
      await transaction
        .request()
        .input('name', sql.NVarChar(80), name)
        .input('accountId', sql.Int, accountId)
        .query(`
          INSERT INTO dbo.PaymentMethods (Name, AccountId)
          VALUES (@name, @accountId);
        `);
    } else {
      const locked = await transaction
        .request()
        .input('paymentMethodId', sql.Int, paymentMethodId)
        .query(`
          SELECT AccountId
          FROM dbo.PaymentMethods WITH (UPDLOCK, HOLDLOCK)
          WHERE PaymentMethodId = @paymentMethodId;
        `);
      if (locked.recordset.length !== 1) {
        await transaction.rollback();
        return new Response('Payment method not found.', { status: 404 });
      }

      const affectsSameAccountTransfer = await transaction
        .request()
        .input('paymentMethodId', sql.Int, paymentMethodId)
        .input('accountId', sql.Int, accountId)
        .query(`
          SELECT TOP (1) 1
          FROM dbo.Movements AS movement
          INNER JOIN dbo.InternalTransfers AS transfer
            ON transfer.ExpenseMovementId = movement.MovementId
            OR transfer.IncomeMovementId = movement.MovementId
          INNER JOIN dbo.Movements AS expense
            ON expense.MovementId = transfer.ExpenseMovementId
          INNER JOIN dbo.Movements AS income
            ON income.MovementId = transfer.IncomeMovementId
          WHERE movement.PaymentMethodId = @paymentMethodId
            AND expense.AccountId = income.AccountId
            AND expense.AccountId <> @accountId;
        `);
      if (affectsSameAccountTransfer.recordset.length > 0) {
        await transaction.rollback();
        return new Response(
          'The reference account cannot change while used by a same-account transfer.',
          { status: 400 }
        );
      }

      const updated = await transaction
        .request()
        .input('paymentMethodId', sql.Int, paymentMethodId)
        .input('name', sql.NVarChar(80), name)
        .input('accountId', sql.Int, accountId)
        .query(`
          UPDATE dbo.PaymentMethods
          SET Name = @name, AccountId = @accountId
          WHERE PaymentMethodId = @paymentMethodId;
        `);
      if (updated.rowsAffected[0] !== 1) {
        throw new Error(
          'The payment method changed while it was being updated.'
        );
      }
    }

    await transaction.commit();
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        'Payment method update failed and its transaction could not be rolled back.'
      );
    }
    if (isUniqueViolation(error)) {
      return new Response('A payment method with this name already exists.', {
        status: 409
      });
    }
    if (isTransferProtectionError(error)) {
      return new Response(
        'The reference account cannot change while used by a same-account transfer.',
        { status: 400 }
      );
    }

    throw error;
  }

  return redirect(
    `/payment-methods?success=${action === 'create' ? 'created' : 'updated'}`,
    303
  );
};
