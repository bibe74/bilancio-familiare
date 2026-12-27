import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import sql from 'mssql';

const baseUrl = process.env.AUTH_TEST_URL ?? 'http://app:4321';
const origin = new URL(baseUrl).origin;
const username = process.env.APP_INITIAL_USERNAME;
const password = process.env.APP_INITIAL_PASSWORD;
if (!username || !password) {
  throw new Error(
    'APP_INITIAL_USERNAME and APP_INITIAL_PASSWORD are required for the reference data smoke test.'
  );
}

const pool = await new sql.ConnectionPool({
  server: process.env.DB_SERVER,
  port: Number(process.env.DB_PORT),
  database: process.env.DB_NAME,
  user: process.env.DB_USER ?? 'bilancio_app',
  password: process.env.DB_PASSWORD ?? process.env.APP_DB_PASSWORD,
  options: {
    encrypt: false,
    trustServerCertificate: true
  }
}).connect();

const suffix = randomUUID().slice(0, 8);
const accountName = `Smoke Conto ${suffix}`;
const movementDescription = `Account smoke movement ${suffix}`;
const methodAName = `Smoke Modalità A ${suffix}`;
const methodARenamed = `Smoke Modalità A rinominata ${suffix}`;
const methodBName = `Smoke Modalità B ${suffix}`;
const legacyTempName = `Smoke Legacy ${suffix}`;
let cookie;
let accountId = null;
let legacyPaymentMethodId = null;
let legacyPaymentMethodCreated = false;

try {
  const login = await fetch(`${baseUrl}/api/auth/login`, {
    method: 'POST',
    redirect: 'manual',
    headers: {
      origin,
      'content-type': 'application/x-www-form-urlencoded'
    },
    body: new URLSearchParams({ username, password })
  });
  assert.equal(login.status, 303);
  const sessionCookie = login
    .headers
    .getSetCookie()
    .find((value) => value.startsWith('bilancio_session='));
  assert.ok(sessionCookie);
  cookie = sessionCookie.split(';', 1)[0];

  const members = await pool
    .request()
    .query('SELECT TOP (2) MemberId FROM dbo.Members ORDER BY MemberId;');
  assert.equal(members.recordset.length, 2);
  const [firstMember, secondMember] = members.recordset;

  const postForm = (path, values) => {
    const form = new URLSearchParams();
    for (const [key, value] of Object.entries(values)) {
      if (Array.isArray(value)) {
        for (const item of value) {
          form.append(key, String(item));
        }
      } else {
        form.append(key, String(value));
      }
    }
    return fetch(`${baseUrl}${path}`, {
      method: 'POST',
      redirect: 'manual',
      headers: {
        origin,
        cookie,
        'content-type': 'application/x-www-form-urlencoded'
      },
      body: form
    });
  };

  const createAccount = await postForm('/api/accounts', {
    action: 'create',
    name: accountName,
    bankName: 'Banca Smoke',
    currencyCode: 'EUR',
    openingBalance: '-12.50',
    holderMemberIds: [firstMember.MemberId, secondMember.MemberId],
    primaryHolderMemberId: firstMember.MemberId
  });
  assert.equal(createAccount.status, 303, await createAccount.text());

  const created = await pool
    .request()
    .input('name', sql.NVarChar(120), accountName)
    .query(`
      SELECT AccountId, CurrencyCode, OpeningBalance, IsActive
      FROM dbo.Accounts
      WHERE Name = @name;
    `);
  assert.equal(created.recordset.length, 1);
  accountId = created.recordset[0].AccountId;
  assert.equal(created.recordset[0].CurrencyCode.trim(), 'EUR');
  assert.equal(Number(created.recordset[0].OpeningBalance), -12.5);
  assert.equal(created.recordset[0].IsActive, true);

  const holders = await pool
    .request()
    .input('accountId', sql.Int, accountId)
    .query(`
      SELECT MemberId, IsPrimaryHolder
      FROM dbo.AccountHolders
      WHERE AccountId = @accountId;
    `);
  assert.equal(holders.recordset.length, 2);
  assert.equal(
    holders.recordset.find((holder) => holder.IsPrimaryHolder).MemberId,
    firstMember.MemberId
  );

  const page = await fetch(`${baseUrl}/accounts`, {
    headers: { cookie },
    redirect: 'manual'
  });
  assert.equal(page.status, 200);
  assert.ok((await page.text()).includes(accountName));

  const duplicate = await postForm('/api/accounts', {
    action: 'create',
    name: accountName.toLowerCase(),
    bankName: 'Altra banca',
    currencyCode: 'EUR',
    openingBalance: '0',
    holderMemberIds: [firstMember.MemberId],
    primaryHolderMemberId: firstMember.MemberId
  });
  assert.equal(duplicate.status, 409);

  const missingHolder = await postForm('/api/accounts', {
    action: 'create',
    name: `Senza intestatari ${suffix}`,
    bankName: 'Banca Smoke',
    currencyCode: 'EUR',
    openingBalance: '0',
    primaryHolderMemberId: firstMember.MemberId
  });
  assert.equal(missingHolder.status, 400);

  const primaryNotHolder = await postForm('/api/accounts', {
    action: 'create',
    name: `Principale errato ${suffix}`,
    bankName: 'Banca Smoke',
    currencyCode: 'EUR',
    openingBalance: '0',
    holderMemberIds: [firstMember.MemberId],
    primaryHolderMemberId: secondMember.MemberId
  });
  assert.equal(primaryNotHolder.status, 400);

  const updateAccount = (overrides = {}) =>
    postForm('/api/accounts', {
      action: 'update',
      accountId,
      name: accountName,
      bankName: 'Banca Smoke',
      currencyCode: 'EUR',
      openingBalance: '250.75',
      holderMemberIds: [secondMember.MemberId],
      primaryHolderMemberId: secondMember.MemberId,
      ...overrides
    });

  const updated = await updateAccount({ currencyCode: 'USD' });
  assert.equal(updated.status, 303, await updated.text());
  const afterCurrencyUpdate = await pool
    .request()
    .input('accountId', sql.Int, accountId)
    .query('SELECT CurrencyCode, OpeningBalance FROM dbo.Accounts WHERE AccountId = @accountId;');
  assert.equal(afterCurrencyUpdate.recordset[0].CurrencyCode.trim(), 'USD');
  assert.equal(Number(afterCurrencyUpdate.recordset[0].OpeningBalance), 250.75);
  const replacedHolders = await pool
    .request()
    .input('accountId', sql.Int, accountId)
    .query('SELECT MemberId, IsPrimaryHolder FROM dbo.AccountHolders WHERE AccountId = @accountId;');
  assert.equal(replacedHolders.recordset.length, 1);
  assert.equal(replacedHolders.recordset[0].MemberId, secondMember.MemberId);
  assert.equal(replacedHolders.recordset[0].IsPrimaryHolder, true);

  const restoredCurrency = await updateAccount();
  assert.equal(restoredCurrency.status, 303, await restoredCurrency.text());

  const movement = await postForm('/api/movements', {
    accountId,
    transactionDate: '2026-01-20',
    direction: 'Expense',
    amount: '5.00',
    description: movementDescription
  });
  assert.equal(movement.status, 303, await movement.text());

  const blockedCurrency = await updateAccount({ currencyCode: 'USD' });
  assert.equal(blockedCurrency.status, 400);
  const stillEur = await pool
    .request()
    .input('accountId', sql.Int, accountId)
    .query('SELECT CurrencyCode FROM dbo.Accounts WHERE AccountId = @accountId;');
  assert.equal(stillEur.recordset[0].CurrencyCode.trim(), 'EUR');

  const deactivate = await postForm('/api/accounts', {
    action: 'deactivate',
    accountId
  });
  assert.equal(deactivate.status, 303);
  const archived = await pool
    .request()
    .input('accountId', sql.Int, accountId)
    .query('SELECT IsActive FROM dbo.Accounts WHERE AccountId = @accountId;');
  assert.equal(archived.recordset[0].IsActive, false);

  const archivedPage = await fetch(`${baseUrl}/accounts`, {
    headers: { cookie },
    redirect: 'manual'
  });
  assert.equal(archivedPage.status, 200);
  const archivedHtml = await archivedPage.text();
  assert.ok(archivedHtml.includes(accountName));
  assert.ok(archivedHtml.includes('Archiviato'));

  const activate = await postForm('/api/accounts', {
    action: 'activate',
    accountId
  });
  assert.equal(activate.status, 303);
  const reactivated = await pool
    .request()
    .input('accountId', sql.Int, accountId)
    .query('SELECT IsActive FROM dbo.Accounts WHERE AccountId = @accountId;');
  assert.equal(reactivated.recordset[0].IsActive, true);

  const otherAccount = await pool
    .request()
    .input('accountId', sql.Int, accountId)
    .query(`
      SELECT TOP (1) AccountId
      FROM dbo.Accounts
      WHERE IsActive = 1 AND AccountId <> @accountId
      ORDER BY AccountId;
    `);
  assert.equal(otherAccount.recordset.length, 1);
  const otherAccountId = otherAccount.recordset[0].AccountId;

  const createMethodA = await postForm('/api/payment-methods', {
    action: 'create',
    name: methodAName,
    accountId
  });
  assert.equal(createMethodA.status, 303, await createMethodA.text());
  const createMethodB = await postForm('/api/payment-methods', {
    action: 'create',
    name: methodBName,
    accountId
  });
  assert.equal(createMethodB.status, 303, await createMethodB.text());

  const methodsResult = await pool
    .request()
    .input('methodAName', sql.NVarChar(80), methodAName)
    .input('methodBName', sql.NVarChar(80), methodBName)
    .query(`
      SELECT PaymentMethodId, Name, AccountId, IsActive
      FROM dbo.PaymentMethods
      WHERE Name IN (@methodAName, @methodBName);
    `);
  assert.equal(methodsResult.recordset.length, 2);
  const methodA = methodsResult.recordset.find(
    (method) => method.Name === methodAName
  );
  const methodB = methodsResult.recordset.find(
    (method) => method.Name === methodBName
  );
  assert.ok(methodA && methodB);
  assert.equal(methodA.AccountId, accountId);
  assert.equal(methodB.AccountId, accountId);

  const methodsPage = await fetch(`${baseUrl}/payment-methods`, {
    headers: { cookie },
    redirect: 'manual'
  });
  assert.equal(methodsPage.status, 200);
  const methodsHtml = await methodsPage.text();
  assert.ok(methodsHtml.includes(methodAName));
  assert.ok(methodsHtml.includes(methodBName));

  const duplicateMethod = await postForm('/api/payment-methods', {
    action: 'create',
    name: methodAName.toLowerCase(),
    accountId
  });
  assert.equal(duplicateMethod.status, 409);

  const methodWithoutAccount = await postForm('/api/payment-methods', {
    action: 'create',
    name: `Senza conto ${suffix}`,
    accountId: ''
  });
  assert.equal(methodWithoutAccount.status, 400);

  const changeReferenceAccount = await postForm('/api/payment-methods', {
    action: 'update',
    paymentMethodId: methodA.PaymentMethodId,
    name: methodARenamed,
    accountId: otherAccountId
  });
  assert.equal(changeReferenceAccount.status, 303, await changeReferenceAccount.text());
  const changedMethod = await pool
    .request()
    .input('paymentMethodId', sql.Int, methodA.PaymentMethodId)
    .query('SELECT Name, AccountId FROM dbo.PaymentMethods WHERE PaymentMethodId = @paymentMethodId;');
  assert.equal(changedMethod.recordset[0].Name, methodARenamed);
  assert.equal(changedMethod.recordset[0].AccountId, otherAccountId);

  const restoreReferenceAccount = await postForm('/api/payment-methods', {
    action: 'update',
    paymentMethodId: methodA.PaymentMethodId,
    name: methodARenamed,
    accountId
  });
  assert.equal(restoreReferenceAccount.status, 303, await restoreReferenceAccount.text());

  const legacyMethod = await pool.request().query(`
    SELECT TOP (1) PaymentMethodId, Name
    FROM dbo.PaymentMethods
    WHERE AccountId IS NULL;
  `);
  if (legacyMethod.recordset.length > 0) {
    legacyPaymentMethodId = legacyMethod.recordset[0].PaymentMethodId;
  } else {
    const insertedLegacy = await pool
      .request()
      .input('name', sql.NVarChar(80), legacyTempName)
      .query(`
        INSERT INTO dbo.PaymentMethods (Name, AccountId)
        OUTPUT INSERTED.PaymentMethodId
        VALUES (@name, NULL);
      `);
    legacyPaymentMethodId = insertedLegacy.recordset[0].PaymentMethodId;
    legacyPaymentMethodCreated = true;
  }
  const legacyMethodRow = await pool
    .request()
    .input('paymentMethodId', sql.Int, legacyPaymentMethodId)
    .query('SELECT Name, AccountId FROM dbo.PaymentMethods WHERE PaymentMethodId = @paymentMethodId;');
  assert.equal(legacyMethodRow.recordset[0].AccountId, null);

  const updateLegacyWithoutAccount = await postForm('/api/payment-methods', {
    action: 'update',
    paymentMethodId: legacyPaymentMethodId,
    name: legacyMethodRow.recordset[0].Name,
    accountId: ''
  });
  assert.equal(updateLegacyWithoutAccount.status, 400);
  const legacyStillWithoutAccount = await pool
    .request()
    .input('paymentMethodId', sql.Int, legacyPaymentMethodId)
    .query('SELECT AccountId FROM dbo.PaymentMethods WHERE PaymentMethodId = @paymentMethodId;');
  assert.equal(legacyStillWithoutAccount.recordset[0].AccountId, null);

  const deactivateMethod = await postForm('/api/payment-methods', {
    action: 'deactivate',
    paymentMethodId: methodB.PaymentMethodId
  });
  assert.equal(deactivateMethod.status, 303);
  const archivedMethod = await pool
    .request()
    .input('paymentMethodId', sql.Int, methodB.PaymentMethodId)
    .query('SELECT IsActive FROM dbo.PaymentMethods WHERE PaymentMethodId = @paymentMethodId;');
  assert.equal(archivedMethod.recordset[0].IsActive, false);
  const archivedMethodsPage = await fetch(`${baseUrl}/payment-methods`, {
    headers: { cookie },
    redirect: 'manual'
  });
  assert.equal(archivedMethodsPage.status, 200);
  assert.ok((await archivedMethodsPage.text()).includes(methodBName));

  const activateMethod = await postForm('/api/payment-methods', {
    action: 'activate',
    paymentMethodId: methodB.PaymentMethodId
  });
  assert.equal(activateMethod.status, 303);
  const reactivatedMethod = await pool
    .request()
    .input('paymentMethodId', sql.Int, methodB.PaymentMethodId)
    .query('SELECT IsActive FROM dbo.PaymentMethods WHERE PaymentMethodId = @paymentMethodId;');
  assert.equal(reactivatedMethod.recordset[0].IsActive, true);

  console.info('Reference data smoke test passed.');
} finally {
  try {
    await pool
      .request()
      .query(`
        DELETE FROM dbo.PaymentMethods
        WHERE Name IN (N'${methodAName.replaceAll("'", "''")}', N'${methodARenamed.replaceAll("'", "''")}', N'${methodBName.replaceAll("'", "''")}');
      `);
    if (legacyPaymentMethodCreated && legacyPaymentMethodId !== null) {
      await pool
        .request()
        .input('paymentMethodId', sql.Int, legacyPaymentMethodId)
        .query('DELETE FROM dbo.PaymentMethods WHERE PaymentMethodId = @paymentMethodId;');
    }
    if (accountId !== null) {
      await pool
        .request()
        .input('accountId', sql.Int, accountId)
        .input('description', sql.NVarChar(500), movementDescription)
        .query(`
          DELETE FROM dbo.InternalTransfers
          WHERE ExpenseMovementId IN (
            SELECT MovementId FROM dbo.Movements
            WHERE AccountId = @accountId OR Description = @description
          )
             OR IncomeMovementId IN (
            SELECT MovementId FROM dbo.Movements
            WHERE AccountId = @accountId OR Description = @description
          );
          DELETE FROM dbo.MovementAllocations
          WHERE MovementId IN (
            SELECT MovementId FROM dbo.Movements
            WHERE AccountId = @accountId OR Description = @description
          );
          DELETE FROM dbo.Movements
          WHERE AccountId = @accountId OR Description = @description;
          DELETE FROM dbo.AccountHolders WHERE AccountId = @accountId;
          DELETE FROM dbo.Accounts WHERE AccountId = @accountId;
        `);
    }
    if (cookie) {
      await fetch(`${baseUrl}/api/auth/logout`, {
        method: 'POST',
        redirect: 'manual',
        headers: { origin, cookie }
      });
    }
  } finally {
    await pool.close();
  }
}
