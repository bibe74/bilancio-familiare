import type { APIRoute } from 'astro';
import sql from 'mssql';
import { evaluateAllocations } from '../../../../../shared/allocation.mjs';
import { getDatabasePool } from '../../../../lib/db';
import { isSameOriginRequest } from '../../../../lib/request-security';

type AllocationInput = {
  categoryId: number;
  memberId: number | null;
  scopeId: number;
  amount: string;
};

export const POST: APIRoute = async ({ request, params, redirect }) => {
  if (!isSameOriginRequest(request)) {
    console.warn('Rejected cross-origin allocation request.');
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
    console.warn('Rejected malformed allocation form:', message);
    return new Response('Invalid form submission.', { status: 400 });
  }

  const movementId = Number(params.movementId);
  if (!Number.isSafeInteger(movementId) || movementId < 1) {
    return new Response('Invalid movement identifier.', { status: 400 });
  }

  const fields = ['categoryId', 'memberId', 'scopeId', 'amount'] as const;
  const values = Object.fromEntries(
    fields.map((field) => [field, form.getAll(field)])
  ) as Record<(typeof fields)[number], FormDataEntryValue[]>;
  const rowCount = values.categoryId.length;
  if (
    fields.some((field) => values[field].length !== rowCount) ||
    rowCount > 100 ||
    fields.some((field) =>
      values[field].some((value) => typeof value !== 'string')
    )
  ) {
    return new Response('Invalid allocation rows.', { status: 400 });
  }

  const allocations: AllocationInput[] = [];
  for (let index = 0; index < rowCount; index += 1) {
    const row = {
      categoryId: values.categoryId[index] as string,
      memberId: values.memberId[index] as string,
      scopeId: values.scopeId[index] as string,
      amount: values.amount[index] as string
    };
    if (
      row.categoryId === '' &&
      row.memberId === '' &&
      row.scopeId === '' &&
      row.amount === ''
    ) {
      continue;
    }

    const categoryId = Number(row.categoryId);
    const memberId = row.memberId === '' ? null : Number(row.memberId);
    const scopeId = Number(row.scopeId);
    if (
      !Number.isSafeInteger(categoryId) ||
      categoryId < 1 ||
      (memberId !== null &&
        (!Number.isSafeInteger(memberId) || memberId < 1)) ||
      !Number.isSafeInteger(scopeId) ||
      scopeId < 1
    ) {
      return new Response('Each allocation needs a category and scope.', {
        status: 400
      });
    }

    allocations.push({
      categoryId,
      memberId,
      scopeId,
      amount: row.amount
    });
  }

  const pool = await getDatabasePool();
  const movementResult = await pool
    .request()
    .input('movementId', sql.BigInt, movementId)
    .query(`
      SELECT Direction, CONVERT(varchar(50), Amount) AS Amount
      FROM dbo.Movements
      WHERE MovementId = @movementId;
    `);
  const movement = movementResult.recordset[0] as
    | { Direction: 'Income' | 'Expense'; Amount: string }
    | undefined;
  if (!movement) {
    return new Response('Movement not found.', { status: 404 });
  }

  try {
    evaluateAllocations(
      movement.Amount,
      allocations.map((allocation) => allocation.amount)
    );
  } catch (error) {
    if (error instanceof TypeError || error instanceof RangeError) {
      return new Response(error.message, { status: 400 });
    }

    throw error;
  }

  const existingAllocations = await pool
    .request()
    .input('movementId', sql.BigInt, movementId)
    .query(`
      SELECT DISTINCT CategoryId
      FROM dbo.MovementAllocations
      WHERE MovementId = @movementId;
    `);
  const existingCategoryIds = new Set(
    existingAllocations.recordset.map(
      (allocation: { CategoryId: number }) => allocation.CategoryId
    )
  );
  const categoryIds = [...new Set(allocations.map((item) => item.categoryId))];
  const categories = new Map<number, { Direction: string; IsActive: boolean }>();
  for (const categoryId of categoryIds) {
    const result = await pool
      .request()
      .input('categoryId', sql.Int, categoryId)
      .query(`
        SELECT Direction, IsActive
        FROM dbo.Categories
        WHERE CategoryId = @categoryId;
      `);
    const category = result.recordset[0] as
      | { Direction: string; IsActive: boolean }
      | undefined;
    if (
      !category ||
      category.Direction !== movement.Direction ||
      (!category.IsActive && !existingCategoryIds.has(categoryId))
    ) {
      return new Response(
        'Select active categories matching the movement direction.',
        { status: 400 }
      );
    }
    categories.set(categoryId, category);
  }

  const memberIds = [...new Set(
    allocations
      .map((allocation) => allocation.memberId)
      .filter((memberId): memberId is number => memberId !== null)
  )];
  for (const memberId of memberIds) {
    const result = await pool
      .request()
      .input('memberId', sql.Int, memberId)
      .query('SELECT 1 FROM dbo.Members WHERE MemberId = @memberId;');
    if (result.recordset.length !== 1) {
      return new Response('Select a valid family member.', { status: 400 });
    }
  }

  const scopeIds = [...new Set(allocations.map((allocation) => allocation.scopeId))];
  for (const scopeId of scopeIds) {
    const result = await pool
      .request()
      .input('scopeId', sql.Int, scopeId)
      .query(`
        SELECT 1 FROM dbo.FinanceScopes
        WHERE ScopeId = @scopeId AND IsActive = 1;
      `);
    if (result.recordset.length !== 1) {
      return new Response('Select a valid financial scope.', { status: 400 });
    }
  }

  const transaction = new sql.Transaction(pool);
  await transaction.begin();
  try {
    await transaction
      .request()
      .input('movementId', sql.BigInt, movementId)
      .query('DELETE FROM dbo.MovementAllocations WHERE MovementId = @movementId;');

    for (const allocation of allocations) {
      await transaction
        .request()
        .input('movementId', sql.BigInt, movementId)
        .input('categoryId', sql.Int, allocation.categoryId)
        .input('memberId', sql.Int, allocation.memberId)
        .input('scopeId', sql.Int, allocation.scopeId)
        .input('amount', sql.Decimal(19, 2), allocation.amount)
        .query(`
          INSERT INTO dbo.MovementAllocations
            (MovementId, CategoryId, MemberId, ScopeId, Amount)
          VALUES (@movementId, @categoryId, @memberId, @scopeId, @amount);
        `);
    }

    await transaction.commit();
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        'Allocation update failed and its transaction could not be rolled back.'
      );
    }

    throw error;
  }

  return redirect('/?success=allocations-saved', 303);
};
