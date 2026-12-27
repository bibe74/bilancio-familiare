import type { APIRoute } from 'astro';
import sql from 'mssql';
import { evaluateAllocations } from '../../../../shared/allocation.mjs';
import { getDatabasePool } from '../../../lib/db';
import { isSameOriginRequest } from '../../../lib/request-security';

const maximumBigInt = 9223372036854775807n;
const formFields = [
  'rowId',
  'transactionDate',
  'direction',
  'amount',
  'description',
  'rowStatus'
] as const;

type SubmittedRow = {
  id: string;
  transactionDate: string;
  direction: 'Income' | 'Expense';
  amount: string;
  description: string;
  status: 'Pending' | 'NeedsReview' | 'DuplicateAccepted' | 'Excluded';
  categoryId: number | null;
  paymentMethodId: number | null;
};

const parseIdentifier = (value: string | undefined) => {
  if (!value || !/^\d{1,19}$/.test(value)) {
    return null;
  }
  const parsed = BigInt(value);
  return parsed > 0n && parsed <= maximumBigInt ? value : null;
};

const isDate = (value: string) => {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) {
    return false;
  }
  const parsed = new Date(`${value}T00:00:00.000Z`);
  return !Number.isNaN(parsed.getTime()) &&
    parsed.toISOString().startsWith(value);
};

const parseOptionalId = (value: string) => {
  if (value === '') {
    return null;
  }
  if (!/^\d{1,10}$/.test(value)) {
    return Number.NaN;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : Number.NaN;
};

export const POST: APIRoute = async ({ request, params, redirect }) => {
  if (!isSameOriginRequest(request)) {
    console.warn('Rejected cross-origin statement review request.');
    return new Response('Forbidden', { status: 403 });
  }

  const contentLength = Number(request.headers.get('content-length') ?? '0');
  if (contentLength > 2 * 1024 * 1024) {
    return new Response('The review form is too large.', { status: 413 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Unknown form parsing error';
    console.warn('Rejected malformed statement review form:', message);
    return new Response('Invalid form submission.', { status: 400 });
  }

  const importId = parseIdentifier(params.statementImportId);
  const action = form.get('action');
  if (!importId) {
    return new Response('Invalid statement import identifier.', { status: 400 });
  }
  if (action !== 'save' && action !== 'confirm') {
    return new Response('Unsupported statement review action.', {
      status: 400
    });
  }

  const fields = Object.fromEntries(
    formFields.map((field) => [field, form.getAll(field)])
  ) as Record<(typeof formFields)[number], FormDataEntryValue[]>;
  const rowCount = fields.rowId.length;
  const optionalFieldValues = (values: FormDataEntryValue[]) => {
    if (values.length === 0) {
      return Array.from({ length: rowCount }, () => '');
    }
    if (
      values.length !== rowCount ||
      values.some((value) => typeof value !== 'string')
    ) {
      return null;
    }
    return values as string[];
  };
  const categoryIdValues = optionalFieldValues(form.getAll('categoryId'));
  const paymentMethodIdValues = optionalFieldValues(
    form.getAll('paymentMethodId')
  );
  if (
    rowCount === 0 ||
    rowCount > 1000 ||
    formFields.some((field) => fields[field].length !== rowCount) ||
    formFields.some((field) =>
      fields[field].some((value) => typeof value !== 'string')
    ) ||
    categoryIdValues === null ||
    paymentMethodIdValues === null
  ) {
    return new Response('Invalid statement review rows.', { status: 400 });
  }

  const submittedRows: SubmittedRow[] = [];
  for (let index = 0; index < rowCount; index += 1) {
    const row = {
      id: fields.rowId[index] as string,
      transactionDate: fields.transactionDate[index] as string,
      direction: fields.direction[index] as string,
      amount: fields.amount[index] as string,
      description: fields.description[index] as string,
      status: fields.rowStatus[index] as string
    };
    if (!parseIdentifier(row.id)) {
      return new Response('Invalid statement row identifier.', { status: 400 });
    }
    if (
      !['Pending', 'NeedsReview', 'DuplicateAccepted', 'Excluded'].includes(
        row.status
      )
    ) {
      return new Response('Select a valid review decision for each row.', {
        status: 400
      });
    }

    if (row.status !== 'Excluded') {
      if (
        !isDate(row.transactionDate) ||
        (row.direction !== 'Income' && row.direction !== 'Expense') ||
        row.description.trim().length === 0 ||
        row.description.length > 500
      ) {
        return new Response('Correct the date, direction, and description of each included row.', {
          status: 400
        });
      }
      try {
        evaluateAllocations(row.amount, []);
      } catch (error) {
        if (error instanceof TypeError || error instanceof RangeError) {
          return new Response(error.message, { status: 400 });
        }
        throw error;
      }
    }

    const categoryId = parseOptionalId(categoryIdValues[index]);
    const paymentMethodId = parseOptionalId(paymentMethodIdValues[index]);
    if (Number.isNaN(categoryId) || Number.isNaN(paymentMethodId)) {
      return new Response('Select a valid category and payment method.', {
        status: 400
      });
    }

    submittedRows.push({
      ...row,
      direction: row.direction as SubmittedRow['direction'],
      status: row.status as SubmittedRow['status'],
      categoryId: row.status === 'Excluded' ? null : categoryId,
      paymentMethodId: row.status === 'Excluded' ? null : paymentMethodId
    });
  }

  if (
    action === 'confirm' &&
    submittedRows.some((row) => row.status === 'NeedsReview')
  ) {
    return new Response('Resolve every possible duplicate before confirming.', {
      status: 409
    });
  }
  if (
    action === 'confirm' &&
    submittedRows.every((row) => row.status === 'Excluded')
  ) {
    return new Response('Include at least one row before confirming.', {
      status: 400
    });
  }

  const pool = await getDatabasePool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

  try {
    const importResult = await transaction
      .request()
      .input('statementImportId', sql.BigInt, importId)
      .query(`
        SELECT AccountId, Status
        FROM dbo.StatementImports WITH (UPDLOCK, HOLDLOCK)
        WHERE StatementImportId = @statementImportId;
      `);
    const statementImport = importResult.recordset[0] as
      | { AccountId: number; Status: string }
      | undefined;
    if (!statementImport) {
      await transaction.rollback();
      return new Response('Statement import not found.', { status: 404 });
    }
    if (statementImport.Status !== 'PendingReview') {
      await transaction.rollback();
      return new Response('This statement import has already been confirmed.', {
        status: 409
      });
    }

    const accountResult = await transaction
      .request()
      .input('accountId', sql.Int, statementImport.AccountId)
      .query(`
        SELECT 1
        FROM dbo.Accounts WITH (UPDLOCK, HOLDLOCK)
        WHERE AccountId = @accountId AND IsActive = 1 AND CurrencyCode = 'EUR';
      `);
    if (accountResult.recordset.length !== 1) {
      await transaction.rollback();
      return new Response('The import account is no longer active or supported.', {
        status: 409
      });
    }

    const categoryResult = await transaction.request().query(`
      SELECT CategoryId, Direction, IsActive
      FROM dbo.Categories;
    `);
    const categoriesById = new Map<
      number,
      { Direction: string; IsActive: boolean }
    >();
    for (const category of categoryResult.recordset) {
      categoriesById.set(category.CategoryId, category);
    }

    const paymentMethodResult = await transaction.request().query(`
      SELECT PaymentMethodId
      FROM dbo.PaymentMethods
      WHERE IsActive = 1;
    `);
    const activePaymentMethodIds = new Set(
      paymentMethodResult.recordset.map(
        (paymentMethod: { PaymentMethodId: number }) =>
          paymentMethod.PaymentMethodId
      )
    );

    for (const row of submittedRows) {
      if (row.status === 'Excluded') {
        continue;
      }
      if (row.categoryId !== null) {
        const category = categoriesById.get(row.categoryId);
        if (
          !category ||
          !category.IsActive ||
          category.Direction !== row.direction
        ) {
          await transaction.rollback();
          return new Response(
            'Select active categories matching each row direction.',
            { status: 400 }
          );
        }
      }
      if (
        row.paymentMethodId !== null &&
        !activePaymentMethodIds.has(row.paymentMethodId)
      ) {
        await transaction.rollback();
        return new Response('Select a valid payment method.', { status: 400 });
      }
    }

    let householdScopeId: number | null = null;
    if (
      action === 'confirm' &&
      submittedRows.some(
        (row) => row.status !== 'Excluded' && row.categoryId !== null
      )
    ) {
      const householdScopeResult = await transaction.request().query(`
        SELECT ScopeId
        FROM dbo.FinanceScopes
        WHERE ScopeKey = N'Household' AND IsActive = 1;
      `);
      householdScopeId = householdScopeResult.recordset[0]?.ScopeId ?? null;
      if (householdScopeId === null) {
        await transaction.rollback();
        return new Response('The household scope is unavailable.', {
          status: 409
        });
      }
    }

    const existingRows = await transaction
      .request()
      .input('statementImportId', sql.BigInt, importId)
      .query(`
        SELECT StatementImportRowId, Status
        FROM dbo.StatementImportRows WITH (UPDLOCK, HOLDLOCK)
        WHERE StatementImportId = @statementImportId
        ORDER BY RowNumber;
      `);
    const databaseRows = existingRows.recordset as Array<{
      StatementImportRowId: number | string | bigint;
      Status: string;
    }>;
    if (
      databaseRows.length !== submittedRows.length ||
      databaseRows.some(
        (row, index) =>
          String(row.StatementImportRowId) !== submittedRows[index].id ||
          !['Pending', 'NeedsReview', 'DuplicateAccepted', 'Excluded'].includes(
            row.Status
          )
      )
    ) {
      await transaction.rollback();
      return new Response('The review rows changed; reload the preview and try again.', {
        status: 409
      });
    }

    const ordinaryPendingRows = submittedRows.filter(
      (row) => row.status === 'Pending'
    );
    if (ordinaryPendingRows.length > 0) {
      const duplicateCandidates = await transaction
        .request()
        .input('accountId', sql.Int, statementImport.AccountId)
        .input(
          'rows',
          sql.NVarChar(sql.MAX),
          JSON.stringify(ordinaryPendingRows.map((row) => ({
            rowId: row.id,
            transactionDate: row.transactionDate,
            direction: row.direction,
            amount: row.amount
          })))
        )
        .query(`
          SELECT incoming.RowId
          FROM OPENJSON(@rows) WITH (
            RowId bigint '$.rowId',
            TransactionDate date '$.transactionDate',
            Direction varchar(7) '$.direction',
            Amount decimal(19, 2) '$.amount'
          ) AS incoming
          INNER JOIN dbo.Movements AS movement WITH (UPDLOCK, HOLDLOCK)
            ON movement.AccountId = @accountId
           AND movement.TransactionDate = incoming.TransactionDate
           AND movement.Direction = incoming.Direction
           AND movement.Amount = incoming.Amount;
        `);
      if (duplicateCandidates.recordset.length > 0) {
        await transaction.rollback();
        return new Response(
          'Possible duplicates were found; reload the preview and explicitly include or exclude them.',
          { status: 409 }
        );
      }
    }

    for (let index = 0; index < submittedRows.length; index += 1) {
      const row = submittedRows[index];
      const request = transaction
        .request()
        .input('rowId', sql.BigInt, row.id)
        .input('statementImportId', sql.BigInt, importId);

      if (row.status === 'Excluded') {
        await request.query(`
          UPDATE dbo.StatementImportRows
          SET
            Status = 'Excluded',
            CategoryId = NULL,
            PaymentMethodId = NULL
          WHERE StatementImportRowId = @rowId
            AND StatementImportId = @statementImportId;
        `);
        continue;
      }

      request
        .input(
          'transactionDate',
          sql.Date,
          new Date(`${row.transactionDate}T00:00:00.000Z`)
        )
        .input('direction', sql.VarChar(7), row.direction)
        .input('amount', sql.Decimal(19, 2), row.amount)
        .input('description', sql.NVarChar(500), row.description.trim())
        .input('rowStatus', sql.VarChar(20), row.status)
        .input('categoryId', sql.Int, row.categoryId)
        .input('paymentMethodId', sql.Int, row.paymentMethodId);

      if (action === 'save') {
        await request.query(`
          UPDATE dbo.StatementImportRows
          SET
            TransactionDate = @transactionDate,
            Direction = @direction,
            Amount = @amount,
            Description = @description,
            Status = @rowStatus,
            CategoryId = @categoryId,
            PaymentMethodId = @paymentMethodId
          WHERE StatementImportRowId = @rowId
            AND StatementImportId = @statementImportId;
        `);
        continue;
      }

      const movementResult = await request
        .input('accountId', sql.Int, statementImport.AccountId)
        .input('scopeId', sql.Int, householdScopeId)
        .query(`
          DECLARE @createdMovement TABLE (MovementId bigint NOT NULL);

          INSERT INTO dbo.Movements
            (AccountId, TransactionDate, Direction, Amount, Description, PaymentMethodId)
          OUTPUT INSERTED.MovementId INTO @createdMovement
          VALUES (
            @accountId,
            @transactionDate,
            @direction,
            @amount,
            @description,
            @paymentMethodId
          );

          DECLARE @movementId bigint = (SELECT MovementId FROM @createdMovement);

          IF @categoryId IS NOT NULL
          BEGIN
            INSERT INTO dbo.MovementAllocations
              (MovementId, CategoryId, MemberId, ScopeId, Amount)
            VALUES (@movementId, @categoryId, NULL, @scopeId, @amount);
          END;

          UPDATE dbo.StatementImportRows
          SET
            TransactionDate = @transactionDate,
            Direction = @direction,
            Amount = @amount,
            Description = @description,
            Status = 'Imported',
            MovementId = @movementId,
            CategoryId = @categoryId,
            PaymentMethodId = @paymentMethodId
          WHERE StatementImportRowId = @rowId
            AND StatementImportId = @statementImportId;

          SELECT MovementId FROM @createdMovement;
        `);
      if (movementResult.recordset.length !== 1) {
        throw new Error('The imported movement identifier was not returned.');
      }
    }

    if (action === 'confirm') {
      const updatedImport = await transaction
        .request()
        .input('statementImportId', sql.BigInt, importId)
        .query(`
          UPDATE dbo.StatementImports
          SET Status = 'Confirmed', ConfirmedAtUtc = SYSUTCDATETIME()
          WHERE StatementImportId = @statementImportId
            AND Status = 'PendingReview';
        `);
      if (updatedImport.rowsAffected[0] !== 1) {
        throw new Error('The statement import changed before confirmation.');
      }
    }

    await transaction.commit();
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        'Statement review failed and its transaction could not be rolled back.'
      );
    }

    throw error;
  }

  return redirect(
    `/imports/${importId}?success=${action === 'confirm' ? 'confirmed' : 'saved'}`,
    303
  );
};
