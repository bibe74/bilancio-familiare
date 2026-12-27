import type { APIRoute } from 'astro';
import sql from 'mssql';
import { evaluateAllocations } from '../../../shared/allocation.mjs';
import { getDatabasePool } from '../../lib/db';
import { isSameOriginRequest } from '../../lib/request-security';

export const POST: APIRoute = async ({ request, redirect }) => {
  if (!isSameOriginRequest(request)) {
    console.warn('Rejected cross-origin grandma advance request.');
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
    console.warn('Rejected malformed grandma advance form:', message);
    return new Response('Invalid form submission.', { status: 400 });
  }

  const movementField = form.get('movementId');
  const grandmotherField = form.get('grandmotherId');
  const amountField = form.get('amount');
  const movementId =
    typeof movementField === 'string' ? Number(movementField) : NaN;
  const grandmotherId =
    typeof grandmotherField === 'string' ? Number(grandmotherField) : NaN;
  const amount = typeof amountField === 'string' ? amountField : '';
  if (
    !Number.isSafeInteger(movementId) ||
    movementId < 1 ||
    !Number.isSafeInteger(grandmotherId) ||
    grandmotherId < 1
  ) {
    return new Response('Select a valid movement and grandmother.', {
      status: 400
    });
  }

  const pool = await getDatabasePool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

  try {
    const movementResult = await transaction
      .request()
      .input('movementId', sql.BigInt, movementId)
      .query(`
        SELECT
          movement.Direction,
          CONVERT(varchar(50), movement.Amount) AS Amount,
          CASE WHEN EXISTS (
            SELECT 1
            FROM dbo.InternalTransfers AS transfer
            WHERE transfer.ExpenseMovementId = movement.MovementId
               OR transfer.IncomeMovementId = movement.MovementId
          ) THEN 1 ELSE 0 END AS IsTransfer,
          CONVERT(varchar(50), COALESCE((
            SELECT SUM(advance.Amount)
            FROM dbo.GrandmaAdvances AS advance
            WHERE advance.MovementId = movement.MovementId
          ), 0)) AS ExistingAdvanceAmount
        FROM dbo.Movements AS movement WITH (UPDLOCK, HOLDLOCK)
        WHERE movement.MovementId = @movementId;
      `);
    const movement = movementResult.recordset[0] as
      | {
          Direction: string;
          Amount: string;
          IsTransfer: number;
          ExistingAdvanceAmount: string;
        }
      | undefined;
    if (!movement) {
      await transaction.rollback();
      return new Response('Movement not found.', { status: 404 });
    }
    if (movement.Direction !== 'Expense' || movement.IsTransfer) {
      await transaction.rollback();
      return new Response('Select a non-transfer expense movement.', {
        status: 400
      });
    }

    const grandmotherResult = await transaction
      .request()
      .input('grandmotherId', sql.Int, grandmotherId)
      .query(`
        SELECT 1
        FROM dbo.Grandmothers WITH (UPDLOCK, HOLDLOCK)
        WHERE GrandmotherId = @grandmotherId AND IsActive = 1;
      `);
    if (grandmotherResult.recordset.length !== 1) {
      await transaction.rollback();
      return new Response('Select an active grandmother.', { status: 400 });
    }

    let status: ReturnType<typeof evaluateAllocations>;
    try {
      status = evaluateAllocations(movement.Amount, [
        ...(movement.ExistingAdvanceAmount === '0' ||
        movement.ExistingAdvanceAmount === '0.00'
          ? []
          : [movement.ExistingAdvanceAmount]),
        amount
      ]);
    } catch (error) {
      if (error instanceof TypeError || error instanceof RangeError) {
        await transaction.rollback();
        return new Response(error.message, { status: 400 });
      }

      throw error;
    }
    if (status.remainingAmount.startsWith('-')) {
      await transaction.rollback();
      return new Response('Advance amounts cannot exceed the expense movement.', {
        status: 409
      });
    }

    await transaction
      .request()
      .input('movementId', sql.BigInt, movementId)
      .input('grandmotherId', sql.Int, grandmotherId)
      .input('amount', sql.Decimal(19, 2), amount)
      .query(`
        INSERT INTO dbo.GrandmaAdvances
          (MovementId, GrandmotherId, Amount)
        VALUES (@movementId, @grandmotherId, @amount);
      `);
    await transaction.commit();
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        'Grandma advance failed and its transaction could not be rolled back.'
      );
    }

    throw error;
  }

  return redirect('/grandmas?success=advance-created', 303);
};
