import type { APIRoute } from 'astro';
import sql from 'mssql';
import { getDatabasePool } from '../../lib/db';
import { isSameOriginRequest } from '../../lib/request-security';
import { getTransferValidationError } from '../../../shared/payment-methods.mjs';

const isUniqueViolation = (error: unknown) =>
  error instanceof sql.RequestError && [2601, 2627].includes(error.number);

export const POST: APIRoute = async ({ request, redirect }) => {
  if (!isSameOriginRequest(request)) {
    console.warn('Rejected cross-origin transfer request.');
    return new Response('Forbidden', { status: 403 });
  }

  const contentLength = Number(request.headers.get('content-length') ?? '0');
  if (contentLength > 8192) {
    return new Response('Form submission is too large.', { status: 413 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Unknown form parsing error';
    console.warn('Rejected malformed transfer form:', message);
    return new Response('Invalid form submission.', { status: 400 });
  }

  const action = form.get('action');
  const movementField = form.get('movementId');
  const counterpartField = form.get('counterpartId');
  const movementId =
    typeof movementField === 'string' ? Number(movementField) : NaN;
  const counterpartId =
    typeof counterpartField === 'string' ? Number(counterpartField) : NaN;
  if (!Number.isSafeInteger(movementId) || movementId < 1) {
    return new Response('Select a valid movement.', { status: 400 });
  }

  const pool = await getDatabasePool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

  try {
    if (action === 'unlink') {
      const result = await transaction
        .request()
        .input('movementId', sql.BigInt, movementId)
        .query(`
          DELETE FROM dbo.InternalTransfers
          WHERE ExpenseMovementId = @movementId
             OR IncomeMovementId = @movementId;
        `);
      if (result.rowsAffected[0] !== 1) {
        await transaction.rollback();
        return new Response('Transfer link not found.', { status: 404 });
      }
    } else if (action === 'link') {
      if (
        !Number.isSafeInteger(counterpartId) ||
        counterpartId < 1 ||
        counterpartId === movementId
      ) {
        await transaction.rollback();
        return new Response('Select a different counterpart movement.', {
          status: 400
        });
      }

      const movements = await transaction
        .request()
        .input('movementId', sql.BigInt, movementId)
        .input('counterpartId', sql.BigInt, counterpartId)
        .query(`
          SELECT movement.MovementId, movement.Direction, movement.AccountId,
                 movement.PaymentMethodId,
                 account.CurrencyCode,
                 paymentMethod.AccountId AS PaymentMethodAccountId
          FROM dbo.Movements AS movement WITH (UPDLOCK, HOLDLOCK)
          INNER JOIN dbo.Accounts AS account
            ON account.AccountId = movement.AccountId
          LEFT JOIN dbo.PaymentMethods AS paymentMethod
            ON paymentMethod.PaymentMethodId = movement.PaymentMethodId
          WHERE movement.MovementId IN (@movementId, @counterpartId);
        `);
      if (movements.recordset.length !== 2) {
        await transaction.rollback();
        return new Response('One or both movements were not found.', {
          status: 404
        });
      }

      const selected = new Map(
        movements.recordset.map(
          (movement: {
            MovementId: number | string;
            Direction: 'Income' | 'Expense';
            AccountId: number;
            CurrencyCode: string;
            PaymentMethodId: number | null;
            PaymentMethodAccountId: number | null;
          }) => [Number(movement.MovementId), movement]
        )
      );
      const first = selected.get(movementId);
      const second = selected.get(counterpartId);
      if (!first || !second) {
        await transaction.rollback();
        return new Response('One or both movements were not found.', {
          status: 404
        });
      }
      const validationError = getTransferValidationError(first, second);
      if (validationError) {
        await transaction.rollback();
        return new Response(validationError, { status: 400 });
      }

      const existing = await transaction
        .request()
        .input('movementId', sql.BigInt, movementId)
        .input('counterpartId', sql.BigInt, counterpartId)
        .query(`
          SELECT 1
          FROM dbo.InternalTransfers WITH (UPDLOCK, HOLDLOCK)
          WHERE ExpenseMovementId IN (@movementId, @counterpartId)
             OR IncomeMovementId IN (@movementId, @counterpartId);
        `);
      if (existing.recordset.length > 0) {
        await transaction.rollback();
        return new Response('One of these movements is already linked.', {
          status: 409
        });
      }

      const expenseMovementId =
        first.Direction === 'Expense' ? movementId : counterpartId;
      const incomeMovementId =
        first.Direction === 'Income' ? movementId : counterpartId;
      await transaction
        .request()
        .input('expenseMovementId', sql.BigInt, expenseMovementId)
        .input('incomeMovementId', sql.BigInt, incomeMovementId)
        .query(`
          INSERT INTO dbo.InternalTransfers
            (ExpenseMovementId, IncomeMovementId)
          VALUES (@expenseMovementId, @incomeMovementId);
        `);
    } else {
      await transaction.rollback();
      return new Response('Unsupported transfer action.', { status: 400 });
    }

    await transaction.commit();
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        'Transfer update failed and its transaction could not be rolled back.'
      );
    }
    if (isUniqueViolation(error)) {
      return new Response('One of these movements is already linked.', {
        status: 409
      });
    }

    throw error;
  }

  return redirect('/?success=transfer-updated', 303);
};
