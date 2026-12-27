import type { APIRoute } from 'astro';
import sql from 'mssql';
import { getDatabasePool } from '../../lib/db';
import { isSameOriginRequest } from '../../lib/request-security';

const isUniqueViolation = (error: unknown) =>
  error instanceof sql.RequestError && [2601, 2627].includes(error.number);

const parsePositiveId = (value: FormDataEntryValue | null) => {
  if (typeof value !== 'string' || !/^\d+$/.test(value)) {
    return Number.NaN;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : Number.NaN;
};

const parseOpeningBalance = (value: FormDataEntryValue | null) => {
  if (typeof value !== 'string' || !/^-?(0|[1-9]\d{0,16})(\.\d{1,2})?$/.test(value)) {
    return null;
  }
  return value === '-0' ? '0' : value;
};

const parseHolderIds = (form: FormData) => {
  const ids = new Set<number>();
  for (const value of form.getAll('holderMemberIds')) {
    const id = parsePositiveId(value);
    if (!Number.isSafeInteger(id)) {
      return null;
    }
    ids.add(id);
  }
  return ids.size > 0 ? ids : null;
};

export const POST: APIRoute = async ({ request, redirect }) => {
  if (!isSameOriginRequest(request)) {
    console.warn('Rejected cross-origin account request.');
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
    console.warn('Rejected malformed account form:', message);
    return new Response('Invalid form submission.', { status: 400 });
  }

  const action = form.get('action');
  const accountIdField = form.get('accountId');
  const accountId = parsePositiveId(accountIdField);

  if (action === 'activate' || action === 'deactivate') {
    if (!Number.isSafeInteger(accountId)) {
      return new Response('Select a valid account.', { status: 400 });
    }

    const pool = await getDatabasePool();
    const result = await pool
      .request()
      .input('accountId', sql.Int, accountId)
      .input('isActive', sql.Bit, action === 'activate')
      .query(`
        UPDATE dbo.Accounts
        SET IsActive = @isActive
        WHERE AccountId = @accountId;
      `);
    if (result.rowsAffected[0] !== 1) {
      return new Response('Account not found.', { status: 404 });
    }

    return redirect('/accounts?success=updated', 303);
  }

  if (action !== 'create' && action !== 'update') {
    return new Response('Unsupported account action.', { status: 400 });
  }

  if (action === 'update' && !Number.isSafeInteger(accountId)) {
    return new Response('Select a valid account.', { status: 400 });
  }

  const nameField = form.get('name');
  const bankNameField = form.get('bankName');
  const currencyCodeField = form.get('currencyCode');
  const openingBalance = parseOpeningBalance(form.get('openingBalance'));
  const holderIds = parseHolderIds(form);
  const primaryHolderId = parsePositiveId(form.get('primaryHolderMemberId'));
  const name = typeof nameField === 'string' ? nameField.trim() : '';
  const bankName = typeof bankNameField === 'string' ? bankNameField.trim() : '';
  const currencyCode =
    typeof currencyCodeField === 'string'
      ? currencyCodeField.trim().toUpperCase()
      : '';
  if (
    name.length === 0 ||
    name.length > 120 ||
    bankName.length === 0 ||
    bankName.length > 80 ||
    !/^[A-Z]{3}$/.test(currencyCode) ||
    openingBalance === null ||
    holderIds === null ||
    !Number.isSafeInteger(primaryHolderId) ||
    !holderIds.has(primaryHolderId)
  ) {
    return new Response('Enter valid account details and holders.', {
      status: 400
    });
  }

  const pool = await getDatabasePool();
  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);

  try {
    const membersResult = await transaction
      .request()
      .query('SELECT MemberId FROM dbo.Members;');
    const memberIds = new Set(
      (membersResult.recordset as Array<{ MemberId: number }>).map((member) =>
        Number(member.MemberId)
      )
    );
    if ([...holderIds].some((holderId) => !memberIds.has(holderId))) {
      await transaction.rollback();
      return new Response('Select valid account holders.', { status: 400 });
    }

    let targetAccountId = accountId;

    if (action === 'create') {
      const inserted = await transaction
        .request()
        .input('name', sql.NVarChar(120), name)
        .input('bankName', sql.NVarChar(80), bankName)
        .input('currencyCode', sql.Char(3), currencyCode)
        .input('openingBalance', sql.Decimal(19, 2), openingBalance)
        .query(`
          INSERT INTO dbo.Accounts (Name, BankName, CurrencyCode, OpeningBalance)
          OUTPUT INSERTED.AccountId
          VALUES (@name, @bankName, @currencyCode, @openingBalance);
        `);
      targetAccountId = Number(inserted.recordset[0]?.AccountId);
      if (!Number.isSafeInteger(targetAccountId) || targetAccountId < 1) {
        throw new Error('The created account identifier was not returned.');
      }
    } else {
      const locked = await transaction
        .request()
        .input('accountId', sql.Int, accountId)
        .query(`
          SELECT CurrencyCode
          FROM dbo.Accounts WITH (UPDLOCK, HOLDLOCK)
          WHERE AccountId = @accountId;
        `);
      if (locked.recordset.length !== 1) {
        await transaction.rollback();
        return new Response('Account not found.', { status: 404 });
      }
      const currentCurrency = locked.recordset[0].CurrencyCode.trim();
      if (currentCurrency !== currencyCode) {
        const movements = await transaction
          .request()
          .input('accountId', sql.Int, accountId)
          .query(`
            SELECT COUNT(*) AS MovementCount
            FROM dbo.Movements
            WHERE AccountId = @accountId;
          `);
        if (Number(movements.recordset[0]?.MovementCount ?? 0) > 0) {
          await transaction.rollback();
          return new Response(
            'The currency cannot change on an account with movements.',
            { status: 400 }
          );
        }
      }

      const updated = await transaction
        .request()
        .input('accountId', sql.Int, accountId)
        .input('name', sql.NVarChar(120), name)
        .input('bankName', sql.NVarChar(80), bankName)
        .input('currencyCode', sql.Char(3), currencyCode)
        .input('openingBalance', sql.Decimal(19, 2), openingBalance)
        .query(`
          UPDATE dbo.Accounts
          SET
            Name = @name,
            BankName = @bankName,
            CurrencyCode = @currencyCode,
            OpeningBalance = @openingBalance
          WHERE AccountId = @accountId;
        `);
      if (updated.rowsAffected[0] !== 1) {
        throw new Error('The account changed while it was being updated.');
      }

      await transaction
        .request()
        .input('accountId', sql.Int, accountId)
        .query('DELETE FROM dbo.AccountHolders WHERE AccountId = @accountId;');
    }

    for (const holderId of holderIds) {
      await transaction
        .request()
        .input('accountId', sql.Int, targetAccountId)
        .input('memberId', sql.Int, holderId)
        .input('isPrimary', sql.Bit, holderId === primaryHolderId)
        .query(`
          INSERT INTO dbo.AccountHolders (AccountId, MemberId, IsPrimaryHolder)
          VALUES (@accountId, @memberId, @isPrimary);
        `);
    }

    await transaction.commit();
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        'Account update failed and its transaction could not be rolled back.'
      );
    }
    if (isUniqueViolation(error)) {
      return new Response('An account with this name already exists.', {
        status: 409
      });
    }

    throw error;
  }

  return redirect(
    `/accounts?success=${action === 'create' ? 'created' : 'updated'}`,
    303
  );
};
