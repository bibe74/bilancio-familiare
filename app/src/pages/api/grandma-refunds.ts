import type { APIRoute } from 'astro';
import sql from 'mssql';
import { evaluateAllocations } from '../../../shared/allocation.mjs';
import { getDatabasePool } from '../../lib/db';
import { isSameOriginRequest } from '../../lib/request-security';

type RefundAllocationInput = {
  advanceId: number;
  amount: string;
};

const isUniqueViolation = (error: unknown) =>
  error instanceof sql.RequestError && [2601, 2627].includes(error.number);

export const POST: APIRoute = async ({ request, redirect }) => {
  if (!isSameOriginRequest(request)) {
    console.warn('Rejected cross-origin grandma refund request.');
    return new Response('Forbidden', { status: 403 });
  }

  const contentLength = Number(request.headers.get('content-length') ?? '0');
  if (contentLength > 32768) {
    return new Response('Form submission is too large.', { status: 413 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Unknown form parsing error';
    console.warn('Rejected malformed grandma refund form:', message);
    return new Response('Invalid form submission.', { status: 400 });
  }

  const movementField = form.get('movementId');
  const grandmotherField = form.get('grandmotherId');
  const movementId =
    typeof movementField === 'string' ? Number(movementField) : NaN;
  const grandmotherId =
    typeof grandmotherField === 'string' ? Number(grandmotherField) : NaN;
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

  const advanceIds = form.getAll('advanceId');
  const amounts = form.getAll('amount');
  if (
    advanceIds.length !== amounts.length ||
    advanceIds.length > 100 ||
    advanceIds.some((value) => typeof value !== 'string') ||
    amounts.some((value) => typeof value !== 'string')
  ) {
    return new Response('Add at least one valid refund allocation.', {
      status: 400
    });
  }

  const allocations: RefundAllocationInput[] = [];
  const seenAdvanceIds = new Set<number>();
  for (let index = 0; index < advanceIds.length; index += 1) {
    if (advanceIds[index] === '' && amounts[index] === '') {
      continue;
    }

    const advanceId = Number(advanceIds[index]);
    const amount = amounts[index] as string;
    if (!Number.isSafeInteger(advanceId) || advanceId < 1) {
      return new Response('Select valid advance records.', { status: 400 });
    }
    if (seenAdvanceIds.has(advanceId)) {
      return new Response('Each advance can appear only once per refund.', {
        status: 400
      });
    }
    seenAdvanceIds.add(advanceId);
    allocations.push({ advanceId, amount });
  }
  if (allocations.length === 0) {
    return new Response('Add at least one refund allocation.', {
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
          CASE WHEN EXISTS (
            SELECT 1 FROM dbo.GrandmaRefunds AS refund
            WHERE refund.MovementId = movement.MovementId
          ) THEN 1 ELSE 0 END AS AlreadyLinked
        FROM dbo.Movements AS movement WITH (UPDLOCK, HOLDLOCK)
        WHERE movement.MovementId = @movementId;
      `);
    const movement = movementResult.recordset[0] as
      | {
          Direction: string;
          Amount: string;
          IsTransfer: number;
          AlreadyLinked: number;
        }
      | undefined;
    if (!movement) {
      await transaction.rollback();
      return new Response('Movement not found.', { status: 404 });
    }
    if (
      movement.Direction !== 'Income' ||
      movement.IsTransfer ||
      movement.AlreadyLinked
    ) {
      await transaction.rollback();
      return new Response(
        'Select an unlinked, non-transfer income movement.',
        { status: 400 }
      );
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

    let refundStatus: ReturnType<typeof evaluateAllocations>;
    try {
      refundStatus = evaluateAllocations(
        movement.Amount,
        allocations.map((allocation) => allocation.amount)
      );
    } catch (error) {
      if (error instanceof TypeError || error instanceof RangeError) {
        await transaction.rollback();
        return new Response(error.message, { status: 400 });
      }

      throw error;
    }
    if (!refundStatus.isFullyAllocated) {
      await transaction.rollback();
      return new Response(
        `Refund allocations must match the bank movement; remaining amount: ${refundStatus.remainingAmount}.`,
        { status: 400 }
      );
    }

    for (const allocation of allocations) {
      const advanceResult = await transaction
        .request()
        .input('advanceId', sql.BigInt, allocation.advanceId)
        .query(`
          SELECT
            GrandmotherId,
            CONVERT(varchar(50), RemainingAmount) AS RemainingAmount
          FROM dbo.v_GrandmaAdvanceBalances WITH (UPDLOCK, HOLDLOCK)
          WHERE AdvanceId = @advanceId;
        `);
      const advance = advanceResult.recordset[0] as
        | { GrandmotherId: number; RemainingAmount: string }
        | undefined;
      if (!advance || advance.GrandmotherId !== grandmotherId) {
        await transaction.rollback();
        return new Response(
          'Refund allocations must belong to the selected grandmother.',
          { status: 400 }
        );
      }

      let allocationStatus: ReturnType<typeof evaluateAllocations>;
      try {
        allocationStatus = evaluateAllocations(advance.RemainingAmount, [
          allocation.amount
        ]);
      } catch (error) {
        if (error instanceof TypeError || error instanceof RangeError) {
          await transaction.rollback();
          return new Response(error.message, { status: 400 });
        }

        throw error;
      }
      if (allocationStatus.remainingAmount.startsWith('-')) {
        await transaction.rollback();
        return new Response('Refund exceeds the advance residual.', {
          status: 409
        });
      }
    }

    const refundResult = await transaction
      .request()
      .input('movementId', sql.BigInt, movementId)
      .input('grandmotherId', sql.Int, grandmotherId)
      .query(`
        INSERT INTO dbo.GrandmaRefunds (MovementId, GrandmotherId)
        VALUES (@movementId, @grandmotherId);
        SELECT CONVERT(bigint, SCOPE_IDENTITY()) AS RefundId;
      `);
    const refundId = refundResult.recordset[0].RefundId;

    for (const allocation of allocations) {
      await transaction
        .request()
        .input('refundId', sql.BigInt, refundId)
        .input('advanceId', sql.BigInt, allocation.advanceId)
        .input('amount', sql.Decimal(19, 2), allocation.amount)
        .query(`
          INSERT INTO dbo.GrandmaRefundAllocations
            (RefundId, AdvanceId, Amount)
          VALUES (@refundId, @advanceId, @amount);
        `);
    }

    await transaction.commit();
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        'Grandma refund failed and its transaction could not be rolled back.'
      );
    }
    if (isUniqueViolation(error)) {
      return new Response('This refund movement is already linked.', {
        status: 409
      });
    }

    throw error;
  }

  return redirect('/grandmas?success=refund-created', 303);
};
