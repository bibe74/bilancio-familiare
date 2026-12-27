import type { APIRoute } from 'astro';
import sql from 'mssql';
import { getDatabasePool } from '../../../lib/db';
import { isSameOriginRequest } from '../../../lib/request-security';
import { getTransferValidationError } from '../../../../shared/payment-methods.mjs';

const maximumBigInt = 9223372036854775807n;
const formFields = [
  'rowId',
  'transactionDate',
  'description',
  'rowStatus'
] as const;

type SubmittedRow = {
  id: string;
  transactionDate: string | null;
  description: string | null;
  status: 'Pending' | 'NeedsReview' | 'DuplicateAccepted' | 'Excluded';
};

type DatabaseRow = {
  SpreadsheetImportRowId: number | string | bigint;
  RowNumber: number;
  Status: string;
  TransactionDate: string | null;
  Description: string | null;
  IsTransfer: boolean;
  ExpenseAmount: string | null;
  IncomeAmount: string | null;
  ExpensePaymentMethodId: number | null;
  IncomePaymentMethodId: number | null;
  ExpenseAccountName: string | null;
  IncomeAccountName: string | null;
  MacroCategory: string | null;
  CategoryName: string | null;
  SubcategoryName: string | null;
};

const normalize = (value: string) =>
  value.trim().toLocaleLowerCase('it-IT').replace(/\s+/g, ' ');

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
  return (
    !Number.isNaN(parsed.getTime()) && parsed.toISOString().startsWith(value)
  );
};

const parseMovementId = (value: unknown) => {
  const text = String(value ?? '');
  return /^\d+$/.test(text) ? text : null;
};

export const POST: APIRoute = async ({ request, params, redirect }) => {
  if (!isSameOriginRequest(request)) {
    console.warn('Rejected cross-origin spreadsheet review request.');
    return new Response('Forbidden', { status: 403 });
  }

  const contentLength = Number(request.headers.get('content-length') ?? '0');
  if (contentLength > 4 * 1024 * 1024) {
    return new Response('The review form is too large.', { status: 413 });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Unknown form parsing error';
    console.warn('Rejected malformed spreadsheet review form:', message);
    return new Response('Invalid form submission.', { status: 400 });
  }

  const importId = parseIdentifier(params.spreadsheetImportId);
  const action = form.get('action');
  if (!importId) {
    return new Response('Invalid spreadsheet import identifier.', {
      status: 400
    });
  }
  if (action !== 'save' && action !== 'confirm') {
    return new Response('Unsupported spreadsheet review action.', {
      status: 400
    });
  }

  const fields = Object.fromEntries(
    formFields.map((field) => [field, form.getAll(field)])
  ) as Record<(typeof formFields)[number], FormDataEntryValue[]>;
  const rowCount = fields.rowId.length;
  if (
    rowCount === 0 ||
    rowCount > 5000 ||
    formFields.some((field) => fields[field].length !== rowCount) ||
    formFields.some((field) =>
      fields[field].some((value) => typeof value !== 'string')
    )
  ) {
    return new Response('Invalid spreadsheet review rows.', { status: 400 });
  }

  const submittedRows: SubmittedRow[] = [];
  for (let index = 0; index < rowCount; index += 1) {
    const id = fields.rowId[index] as string;
    const status = fields.rowStatus[index] as string;
    const rawDate = (fields.transactionDate[index] as string).trim();
    const rawDescription = (fields.description[index] as string).trim();
    if (!parseIdentifier(id)) {
      return new Response('Invalid spreadsheet row identifier.', {
        status: 400
      });
    }
    if (
      !['Pending', 'NeedsReview', 'DuplicateAccepted', 'Excluded'].includes(
        status
      )
    ) {
      return new Response('Select a valid review decision for each row.', {
        status: 400
      });
    }

    if (status === 'Pending' || status === 'DuplicateAccepted') {
      if (!isDate(rawDate) || rawDescription.length === 0 || rawDescription.length > 500) {
        return new Response(
          'Correct the date and description of each included row.',
          { status: 400 }
        );
      }
    } else {
      if (rawDate !== '' && !isDate(rawDate)) {
        return new Response('Enter a valid date or leave it empty.', {
          status: 400
        });
      }
      if (rawDescription.length > 500) {
        return new Response('Descriptions may contain at most 500 characters.', {
          status: 400
        });
      }
    }

    submittedRows.push({
      id,
      transactionDate: rawDate === '' ? null : rawDate,
      description: rawDescription === '' ? null : rawDescription,
      status: status as SubmittedRow['status']
    });
  }

  if (
    action === 'confirm' &&
    submittedRows.some((row) => row.status === 'NeedsReview')
  ) {
    return new Response('Resolve every row needing review before confirming.', {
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
      .input('spreadsheetImportId', sql.BigInt, importId)
      .query(`
        SELECT SpreadsheetImportId, Status
        FROM dbo.SpreadsheetImports WITH (UPDLOCK, HOLDLOCK)
        WHERE SpreadsheetImportId = @spreadsheetImportId;
      `);
    const spreadsheetImport = importResult.recordset[0] as
      | { SpreadsheetImportId: number | string | bigint; Status: string }
      | undefined;
    if (!spreadsheetImport) {
      await transaction.rollback();
      return new Response('Spreadsheet import not found.', { status: 404 });
    }
    if (spreadsheetImport.Status !== 'PendingReview') {
      await transaction.rollback();
      return new Response(
        'This spreadsheet import has already been confirmed.',
        { status: 409 }
      );
    }

    const existingRows = await transaction
      .request()
      .input('spreadsheetImportId', sql.BigInt, importId)
      .query(`
        SELECT
          SpreadsheetImportRowId,
          RowNumber,
          Status,
          CONVERT(char(10), TransactionDate, 23) AS TransactionDate,
          Description,
          IsTransfer,
          CONVERT(varchar(50), ExpenseAmount) AS ExpenseAmount,
          CONVERT(varchar(50), IncomeAmount) AS IncomeAmount,
          ExpensePaymentMethodId,
          IncomePaymentMethodId,
          ExpenseAccountName,
          IncomeAccountName,
          MacroCategory,
          CategoryName,
          SubcategoryName
        FROM dbo.SpreadsheetImportRows WITH (UPDLOCK, HOLDLOCK)
        WHERE SpreadsheetImportId = @spreadsheetImportId
        ORDER BY RowNumber;
      `);
    const databaseRows = existingRows.recordset as DatabaseRow[];
    if (
      databaseRows.length !== submittedRows.length ||
      databaseRows.some(
        (row, index) =>
          String(row.SpreadsheetImportRowId) !== submittedRows[index].id ||
          !['Pending', 'NeedsReview', 'DuplicateAccepted', 'Excluded'].includes(
            row.Status
          )
      )
    ) {
      await transaction.rollback();
      return new Response(
        'The review rows changed; reload the preview and try again.',
        { status: 409 }
      );
    }

    if (action === 'save') {
      for (let index = 0; index < submittedRows.length; index += 1) {
        const row = submittedRows[index];
        await transaction
          .request()
          .input('rowId', sql.BigInt, row.id)
          .input('spreadsheetImportId', sql.BigInt, importId)
          .input(
            'transactionDate',
            sql.Date,
            row.transactionDate === null
              ? null
              : new Date(`${row.transactionDate}T00:00:00.000Z`)
          )
          .input('description', sql.NVarChar(500), row.description)
          .input('rowStatus', sql.VarChar(20), row.status)
          .query(`
            UPDATE dbo.SpreadsheetImportRows
            SET
              TransactionDate = @transactionDate,
              Description = @description,
              Status = @rowStatus
            WHERE SpreadsheetImportRowId = @rowId
              AND SpreadsheetImportId = @spreadsheetImportId;
          `);
      }
      await transaction.commit();
      return redirect(
        `/spreadsheet-imports/${importId}?success=saved`,
        303
      );
    }

    const scopeResult = await transaction.request().query(`
      SELECT ScopeId
      FROM dbo.FinanceScopes
      WHERE ScopeKey = N'Household' AND IsActive = 1;
    `);
    const scopeId = scopeResult.recordset[0]?.ScopeId as number | undefined;
    if (!scopeId) {
      await transaction.rollback();
      return new Response('The household scope is unavailable.', {
        status: 409
      });
    }

    const accountsResult = await transaction.request().query(`
      SELECT AccountId, Name, BankName, IsActive, CurrencyCode
      FROM dbo.Accounts WITH (UPDLOCK, HOLDLOCK);
    `);
    const paymentMethodsResult = await transaction.request().query(`
      SELECT PaymentMethodId, AccountId
      FROM dbo.PaymentMethods WITH (UPDLOCK, HOLDLOCK)
      WHERE IsActive = 1;
    `);
    const categoriesResult = await transaction.request().query(`
      SELECT CategoryId, Name, Direction, ParentCategoryId, IsActive
      FROM dbo.Categories WITH (UPDLOCK, HOLDLOCK);
    `);

    const activeEurAccountsById = new Map<
      number,
      { AccountId: number; Name: string }
    >();
    const accountsByName = new Map<string, number>();
    const accountsByBank = new Map<string, number>();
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
      accountsByName.set(normalize(account.Name), accountId);
      const bankKey = normalize(account.BankName);
      if (!accountsByBank.has(bankKey)) {
        accountsByBank.set(bankKey, accountId);
      }
    }
    const resolveAccountId = (accountName: string | null) => {
      if (!accountName) {
        return null;
      }
      const key = normalize(accountName);
      return accountsByName.get(key) ?? accountsByBank.get(key) ?? null;
    };
    const ensureAccountId = async (accountName: string) => {
      const existing = resolveAccountId(accountName);
      if (existing !== null) {
        return existing;
      }
      const inserted = await transaction
        .request()
        .input('name', sql.NVarChar(120), accountName)
        .query(`
          INSERT INTO dbo.Accounts (Name, BankName)
          OUTPUT INSERTED.AccountId
          VALUES (@name, @name);
        `);
      const accountId = inserted.recordset[0]?.AccountId as number | undefined;
      if (!accountId) {
        throw new Error('The new account identifier was not returned.');
      }
      accountsByName.set(normalize(accountName), accountId);
      return accountId;
    };

    const activePaymentMethods = new Map<
      number,
      { PaymentMethodId: number; AccountId: number | null }
    >();
    for (const paymentMethod of paymentMethodsResult.recordset as Array<{
      PaymentMethodId: number;
      AccountId: number | null;
    }>) {
      activePaymentMethods.set(Number(paymentMethod.PaymentMethodId), {
        PaymentMethodId: Number(paymentMethod.PaymentMethodId),
        AccountId:
          paymentMethod.AccountId === null
            ? null
            : Number(paymentMethod.AccountId)
      });
    }
    const activePaymentMethodIds = new Set(activePaymentMethods.keys());
    const resolveEffectiveAccountId = (
      paymentMethodId: number | null,
      stagedAccountName: string | null
    ) => {
      const paymentMethod =
        paymentMethodId === null
          ? undefined
          : activePaymentMethods.get(Number(paymentMethodId));
      if (paymentMethod?.AccountId != null) {
        const referenced = activeEurAccountsById.get(paymentMethod.AccountId);
        if (referenced) {
          return referenced.AccountId;
        }
      }
      return resolveAccountId(stagedAccountName);
    };
    const resolveCurrentLegAccount = async (
      paymentMethodId: number | null,
      stagedAccountName: string | null
    ) => {
      const paymentMethod =
        paymentMethodId === null
          ? undefined
          : activePaymentMethods.get(Number(paymentMethodId));
      if (paymentMethod?.AccountId != null) {
        const referenced = activeEurAccountsById.get(paymentMethod.AccountId);
        return referenced ? { accountId: referenced.AccountId } : null;
      }
      return { accountId: await ensureAccountId(stagedAccountName ?? '') };
    };

    const categoryKey = (
      direction: string,
      parentCategoryId: number | null,
      name: string
    ) => `${direction}|${parentCategoryId ?? 0}|${normalize(name)}`;
    const categoriesByKey = new Map<
      string,
      { categoryId: number; isActive: boolean }
    >();
    for (const category of categoriesResult.recordset as Array<{
      CategoryId: number;
      Name: string;
      Direction: string;
      ParentCategoryId: number | null;
      IsActive: boolean;
    }>) {
      categoriesByKey.set(
        categoryKey(
          category.Direction,
          category.ParentCategoryId,
          category.Name
        ),
        { categoryId: category.CategoryId, isActive: category.IsActive }
      );
    }
    const ensureCategoryNode = async (
      parentCategoryId: number | null,
      name: string,
      direction: 'Income' | 'Expense'
    ) => {
      const key = categoryKey(direction, parentCategoryId, name);
      const existing = categoriesByKey.get(key);
      if (existing) {
        if (!existing.isActive) {
          await transaction
            .request()
            .input('categoryId', sql.Int, existing.categoryId)
            .query(`
              UPDATE dbo.Categories
              SET IsActive = 1
              WHERE CategoryId = @categoryId;
            `);
          existing.isActive = true;
        }
        return existing.categoryId;
      }
      const inserted = await transaction
        .request()
        .input('name', sql.NVarChar(100), name)
        .input('direction', sql.VarChar(7), direction)
        .input('parentCategoryId', sql.Int, parentCategoryId)
        .query(`
          INSERT INTO dbo.Categories (Name, Direction, ParentCategoryId)
          OUTPUT INSERTED.CategoryId
          VALUES (@name, @direction, @parentCategoryId);
        `);
      const categoryId = inserted.recordset[0]?.CategoryId as
        | number
        | undefined;
      if (!categoryId) {
        throw new Error('The new category identifier was not returned.');
      }
      categoriesByKey.set(key, { categoryId, isActive: true });
      return categoryId;
    };
    const leafCategoryCache = new Map<string, number>();
    const ensureCategoryLeaf = async (
      direction: 'Income' | 'Expense',
      macroCategory: string,
      categoryName: string,
      subcategoryName: string
    ) => {
      const cacheKey = `${direction}|${normalize(macroCategory)}|${normalize(
        categoryName
      )}|${normalize(subcategoryName)}`;
      const cached = leafCategoryCache.get(cacheKey);
      if (cached !== undefined) {
        return cached;
      }
      const root = await ensureCategoryNode(null, macroCategory, direction);
      const middle = await ensureCategoryNode(root, categoryName, direction);
      const leaf = await ensureCategoryNode(middle, subcategoryName, direction);
      leafCategoryCache.set(cacheKey, leaf);
      return leaf;
    };

    if (
      action === 'confirm' &&
      submittedRows.some((row) => row.status === 'Pending')
    ) {
      const candidates: Array<{
        rowIndex: number;
        accountId: number;
        transactionDate: string;
        direction: 'Expense' | 'Income';
        amount: string;
      }> = [];
      for (let index = 0; index < submittedRows.length; index += 1) {
        const submitted = submittedRows[index];
        if (submitted.status !== 'Pending' || !submitted.transactionDate) {
          continue;
        }
        const databaseRow = databaseRows[index];
        if (databaseRow.IsTransfer) {
          const expenseAccountId = resolveEffectiveAccountId(
            databaseRow.ExpensePaymentMethodId,
            databaseRow.ExpenseAccountName
          );
          if (
            expenseAccountId !== null &&
            databaseRow.ExpenseAmount !== null
          ) {
            candidates.push({
              rowIndex: index,
              accountId: expenseAccountId,
              transactionDate: submitted.transactionDate,
              direction: 'Expense',
              amount: databaseRow.ExpenseAmount
            });
          }
          const incomeAccountId = resolveEffectiveAccountId(
            databaseRow.IncomePaymentMethodId,
            databaseRow.IncomeAccountName
          );
          if (incomeAccountId !== null && databaseRow.IncomeAmount !== null) {
            candidates.push({
              rowIndex: index,
              accountId: incomeAccountId,
              transactionDate: submitted.transactionDate,
              direction: 'Income',
              amount: databaseRow.IncomeAmount
            });
          }
        } else if (databaseRow.ExpenseAmount !== null) {
          const accountId = resolveEffectiveAccountId(
            databaseRow.ExpensePaymentMethodId,
            databaseRow.ExpenseAccountName
          );
          if (accountId !== null) {
            candidates.push({
              rowIndex: index,
              accountId,
              transactionDate: submitted.transactionDate,
              direction: 'Expense',
              amount: databaseRow.ExpenseAmount
            });
          }
        } else if (databaseRow.IncomeAmount !== null) {
          const accountId = resolveEffectiveAccountId(
            databaseRow.IncomePaymentMethodId,
            databaseRow.IncomeAccountName
          );
          if (accountId !== null) {
            candidates.push({
              rowIndex: index,
              accountId,
              transactionDate: submitted.transactionDate,
              direction: 'Income',
              amount: databaseRow.IncomeAmount
            });
          }
        }
      }

      if (candidates.length > 0) {
        const duplicateCandidates = await transaction
          .request()
          .input(
            'candidates',
            sql.NVarChar(sql.MAX),
            JSON.stringify(candidates)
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
            INNER JOIN dbo.Movements AS movement WITH (UPDLOCK, HOLDLOCK)
              ON movement.AccountId = incoming.AccountId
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
    }

    const insertMovement = async ({
      accountId,
      transactionDate,
      direction,
      amount,
      description,
      paymentMethodId,
      categoryId
    }: {
      accountId: number;
      transactionDate: string;
      direction: 'Income' | 'Expense';
      amount: string;
      description: string;
      paymentMethodId: number;
      categoryId: number;
    }) => {
      const result = await transaction
        .request()
        .input('accountId', sql.Int, accountId)
        .input(
          'transactionDate',
          sql.Date,
          new Date(`${transactionDate}T00:00:00.000Z`)
        )
        .input('direction', sql.VarChar(7), direction)
        .input('amount', sql.Decimal(19, 2), amount)
        .input('description', sql.NVarChar(500), description)
        .input('paymentMethodId', sql.Int, paymentMethodId)
        .input('categoryId', sql.Int, categoryId)
        .input('scopeId', sql.Int, scopeId)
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

          INSERT INTO dbo.MovementAllocations
            (MovementId, CategoryId, MemberId, ScopeId, Amount)
          VALUES (@movementId, @categoryId, NULL, @scopeId, @amount);

          SELECT @movementId AS MovementId;
        `);
      const movementId = parseMovementId(result.recordset[0]?.MovementId);
      if (!movementId) {
        throw new Error('The imported movement identifier was not returned.');
      }
      return movementId;
    };

    for (let index = 0; index < submittedRows.length; index += 1) {
      const submitted = submittedRows[index];
      const databaseRow = databaseRows[index];

      if (submitted.status === 'Excluded') {
        await transaction
          .request()
          .input('rowId', sql.BigInt, submitted.id)
          .input('spreadsheetImportId', sql.BigInt, importId)
          .input(
            'transactionDate',
            sql.Date,
            submitted.transactionDate === null
              ? null
              : new Date(`${submitted.transactionDate}T00:00:00.000Z`)
          )
          .input('description', sql.NVarChar(500), submitted.description)
          .query(`
            UPDATE dbo.SpreadsheetImportRows
            SET
              TransactionDate = @transactionDate,
              Description = @description,
              Status = 'Excluded',
              ExpenseMovementId = NULL,
              IncomeMovementId = NULL
            WHERE SpreadsheetImportRowId = @rowId
              AND SpreadsheetImportId = @spreadsheetImportId;
          `);
        continue;
      }

      if (!submitted.transactionDate || !submitted.description) {
        await transaction.rollback();
        return new Response(
          'Every included row needs a valid date and description.',
          { status: 400 }
        );
      }
      const hasExpense = databaseRow.ExpenseAmount !== null;
      const hasIncome = databaseRow.IncomeAmount !== null;
      if (!hasExpense && !hasIncome) {
        await transaction.rollback();
        return new Response('An included row has no amount.', { status: 409 });
      }
      if (databaseRow.IsTransfer && (!hasExpense || !hasIncome)) {
        await transaction.rollback();
        return new Response(
          'A transfer row needs both an expense and an income amount.',
          { status: 409 }
        );
      }
      if (
        !databaseRow.ExpenseAccountName &&
        !databaseRow.IncomeAccountName
      ) {
        await transaction.rollback();
        return new Response('An included row has no account.', { status: 409 });
      }
      if (
        !databaseRow.MacroCategory ||
        !databaseRow.CategoryName ||
        !databaseRow.SubcategoryName
      ) {
        await transaction.rollback();
        return new Response('An included row has no category.', { status: 409 });
      }
      if (
        hasExpense &&
        (databaseRow.ExpensePaymentMethodId === null ||
          !activePaymentMethodIds.has(databaseRow.ExpensePaymentMethodId))
      ) {
        await transaction.rollback();
        return new Response('An included row has no valid expense payment method.', {
          status: 409
        });
      }
      if (
        hasIncome &&
        (databaseRow.IncomePaymentMethodId === null ||
          !activePaymentMethodIds.has(databaseRow.IncomePaymentMethodId))
      ) {
        await transaction.rollback();
        return new Response('An included row has no valid income payment method.', {
          status: 409
        });
      }

      const expenseAccount = hasExpense
        ? await resolveCurrentLegAccount(
            databaseRow.ExpensePaymentMethodId,
            databaseRow.ExpenseAccountName
          )
        : null;
      const incomeAccount = hasIncome
        ? await resolveCurrentLegAccount(
            databaseRow.IncomePaymentMethodId,
            databaseRow.IncomeAccountName
          )
        : null;
      if ((hasExpense && !expenseAccount) || (hasIncome && !incomeAccount)) {
        await transaction.rollback();
        return new Response(
          'A payment method reference account is no longer active or in EUR.',
          { status: 409 }
        );
      }
      const expenseAccountId = expenseAccount?.accountId ?? null;
      const incomeAccountId = incomeAccount?.accountId ?? null;
      if (databaseRow.IsTransfer) {
        if (expenseAccountId === null || incomeAccountId === null) {
          await transaction.rollback();
          return new Response('A transfer row needs both accounts.', {
            status: 409
          });
        }
        const expenseMethod =
          databaseRow.ExpensePaymentMethodId === null
            ? undefined
            : activePaymentMethods.get(
                Number(databaseRow.ExpensePaymentMethodId)
              );
        const incomeMethod =
          databaseRow.IncomePaymentMethodId === null
            ? undefined
            : activePaymentMethods.get(
                Number(databaseRow.IncomePaymentMethodId)
              );
        const transferError = getTransferValidationError(
          {
            AccountId: expenseAccountId,
            CurrencyCode: 'EUR',
            Direction: 'Expense',
            PaymentMethodId: databaseRow.ExpensePaymentMethodId,
            PaymentMethodAccountId: expenseMethod?.AccountId ?? null
          },
          {
            AccountId: incomeAccountId,
            CurrencyCode: 'EUR',
            Direction: 'Income',
            PaymentMethodId: databaseRow.IncomePaymentMethodId,
            PaymentMethodAccountId: incomeMethod?.AccountId ?? null
          }
        );
        if (transferError) {
          await transaction.rollback();
          return new Response(transferError, { status: 409 });
        }
      }

      const expenseCategoryId =
        hasExpense && expenseAccountId !== null
          ? await ensureCategoryLeaf(
              'Expense',
              databaseRow.MacroCategory,
              databaseRow.CategoryName,
              databaseRow.SubcategoryName
            )
          : null;
      const incomeCategoryId =
        hasIncome && incomeAccountId !== null
          ? await ensureCategoryLeaf(
              'Income',
              databaseRow.MacroCategory,
              databaseRow.CategoryName,
              databaseRow.SubcategoryName
            )
          : null;

      const expenseMovementId =
        hasExpense &&
        expenseAccountId !== null &&
        databaseRow.ExpenseAmount !== null &&
        databaseRow.ExpensePaymentMethodId !== null &&
        expenseCategoryId !== null
          ? await insertMovement({
              accountId: expenseAccountId,
              transactionDate: submitted.transactionDate,
              direction: 'Expense',
              amount: databaseRow.ExpenseAmount,
              description: submitted.description,
              paymentMethodId: databaseRow.ExpensePaymentMethodId,
              categoryId: expenseCategoryId
            })
          : null;
      const incomeMovementId =
        hasIncome &&
        incomeAccountId !== null &&
        databaseRow.IncomeAmount !== null &&
        databaseRow.IncomePaymentMethodId !== null &&
        incomeCategoryId !== null
          ? await insertMovement({
              accountId: incomeAccountId,
              transactionDate: submitted.transactionDate,
              direction: 'Income',
              amount: databaseRow.IncomeAmount,
              description: submitted.description,
              paymentMethodId: databaseRow.IncomePaymentMethodId,
              categoryId: incomeCategoryId
            })
          : null;

      if (databaseRow.IsTransfer) {
        if (expenseMovementId === null || incomeMovementId === null) {
          throw new Error('A transfer movement leg was not created.');
        }
        await transaction
          .request()
          .input('expenseMovementId', sql.BigInt, expenseMovementId)
          .input('incomeMovementId', sql.BigInt, incomeMovementId)
          .query(`
            INSERT INTO dbo.InternalTransfers
              (ExpenseMovementId, IncomeMovementId)
            VALUES (@expenseMovementId, @incomeMovementId);
          `);
      }

      const updated = await transaction
        .request()
        .input('rowId', sql.BigInt, submitted.id)
        .input('spreadsheetImportId', sql.BigInt, importId)
        .input(
          'transactionDate',
          sql.Date,
          new Date(`${submitted.transactionDate}T00:00:00.000Z`)
        )
        .input('description', sql.NVarChar(500), submitted.description)
        .input('expenseMovementId', sql.BigInt, expenseMovementId)
        .input('incomeMovementId', sql.BigInt, incomeMovementId)
        .query(`
          UPDATE dbo.SpreadsheetImportRows
          SET
            TransactionDate = @transactionDate,
            Description = @description,
            Status = 'Imported',
            ExpenseMovementId = @expenseMovementId,
            IncomeMovementId = @incomeMovementId
          WHERE SpreadsheetImportRowId = @rowId
            AND SpreadsheetImportId = @spreadsheetImportId;
        `);
      if (updated.rowsAffected[0] !== 1) {
        throw new Error('The imported spreadsheet row could not be updated.');
      }
    }

    const updatedImport = await transaction
      .request()
      .input('spreadsheetImportId', sql.BigInt, importId)
      .query(`
        UPDATE dbo.SpreadsheetImports
        SET Status = 'Confirmed', ConfirmedAtUtc = SYSUTCDATETIME()
        WHERE SpreadsheetImportId = @spreadsheetImportId
          AND Status = 'PendingReview';
      `);
    if (updatedImport.rowsAffected[0] !== 1) {
      throw new Error('The spreadsheet import changed before confirmation.');
    }

    await transaction.commit();
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        'Spreadsheet review failed and its transaction could not be rolled back.'
      );
    }

    throw error;
  }

  return redirect(
    `/spreadsheet-imports/${importId}?success=confirmed`,
    303
  );
};
