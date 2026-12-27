import type { APIRoute } from 'astro';
import sql from 'mssql';
import {
  mapExcelRows,
  type ExcelColumnMapping,
  type ExcelWorksheetData
} from '../../../../shared/excel-reconciliation.mjs';
import { getDatabasePool } from '../../../lib/db';
import { isSameOriginRequest } from '../../../lib/request-security';

const maximumBigInt = 9223372036854775807n;
const maximumFormBytes = 2 * 1024 * 1024;

const parseIdentifier = (value: string | undefined) => {
  if (!value || !/^\d{1,19}$/.test(value)) {
    return null;
  }
  const parsed = BigInt(value);
  return parsed > 0n && parsed <= maximumBigInt ? value : null;
};

const parseColumn = (value: FormDataEntryValue | null) => {
  if (typeof value !== 'string' || !/^\d{1,2}$/.test(value)) {
    return null;
  }
  const column = Number(value);
  return Number.isSafeInteger(column) ? column : null;
};

const parseOptionalColumn = (value: FormDataEntryValue | null) =>
  value === '' ? null : parseColumn(value);

type ReviewChoice = {
  rowId: string;
  decision: 'match' | 'none' | 'exclude';
  movementId: string | null;
};

export const POST: APIRoute = async ({ request, params, redirect }) => {
  if (!isSameOriginRequest(request)) {
    console.warn('Rejected cross-origin Excel reconciliation review.');
    return new Response('Forbidden', { status: 403 });
  }

  const contentLength = Number(request.headers.get('content-length') ?? '0');
  if (contentLength > maximumFormBytes) {
    return new Response('The reconciliation form is too large.', {
      status: 413
    });
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch (error) {
    const message =
      error instanceof Error ? error.message : 'Unknown form parsing error';
    console.warn('Rejected malformed Excel reconciliation review:', message);
    return new Response('Invalid form submission.', { status: 400 });
  }

  const reconciliationId = parseIdentifier(params.excelReconciliationId);
  if (!reconciliationId) {
    return new Response('Invalid Excel reconciliation identifier.', {
      status: 400
    });
  }

  const action = form.get('action');
  if (action !== 'map' && action !== 'confirm') {
    return new Response('Unsupported Excel reconciliation action.', {
      status: 400
    });
  }

  const pool = await getDatabasePool();
  if (action === 'map') {
    const sheetIndexField = form.get('sheetIndex');
    const sheetIndex =
      typeof sheetIndexField === 'string' && /^\d{1,2}$/.test(sheetIndexField)
        ? Number(sheetIndexField)
        : -1;
    const dateColumn = parseColumn(form.get('dateColumn'));
    const amountColumn = parseColumn(form.get('amountColumn'));
    const directionColumnField = form.get('directionColumn');
    const directionColumn = parseOptionalColumn(directionColumnField);
    const descriptionColumn = parseColumn(form.get('descriptionColumn'));
    if (
      sheetIndex < 0 ||
      dateColumn === null ||
      amountColumn === null ||
      descriptionColumn === null ||
      (directionColumnField !== null &&
        directionColumnField !== '' &&
        directionColumn === null)
    ) {
      return new Response('Select a worksheet and valid columns.', {
        status: 400
      });
    }

    const transaction = new sql.Transaction(pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      const reconciliationResult = await transaction
        .request()
        .input('reconciliationId', sql.BigInt, reconciliationId)
        .query(`
          SELECT AccountId, Status, WorkbookSheetsJson
          FROM dbo.ExcelReconciliations WITH (UPDLOCK, HOLDLOCK)
          WHERE ExcelReconciliationId = @reconciliationId;
        `);
      const reconciliation = reconciliationResult.recordset[0] as
        | {
            AccountId: number;
            Status: string;
            WorkbookSheetsJson: string | null;
          }
        | undefined;
      if (!reconciliation) {
        await transaction.rollback();
        return new Response('Excel reconciliation not found.', { status: 404 });
      }
      if (
        reconciliation.Status !== 'MappingRequired' ||
        !reconciliation.WorkbookSheetsJson
      ) {
        await transaction.rollback();
        return new Response('Column mapping has already been completed.', {
          status: 409
        });
      }

      const sheets = JSON.parse(
        reconciliation.WorkbookSheetsJson
      ) as ExcelWorksheetData[];
      const sheet = sheets[sheetIndex];
      if (!sheet) {
        await transaction.rollback();
        return new Response('Select a worksheet from this workbook.', {
          status: 400
        });
      }

      const mapping: ExcelColumnMapping = {
        dateColumn,
        amountColumn,
        directionColumn,
        descriptionColumn
      };
      let rows;
      try {
        rows = mapExcelRows(sheet, mapping);
      } catch (error) {
        if (error instanceof TypeError) {
          await transaction.rollback();
          return new Response(error.message, { status: 400 });
        }
        throw error;
      }

      const accountResult = await transaction
        .request()
        .input('accountId', sql.Int, reconciliation.AccountId)
        .query(`
          SELECT 1
          FROM dbo.Accounts WITH (UPDLOCK, HOLDLOCK)
          WHERE AccountId = @accountId AND IsActive = 1 AND CurrencyCode = 'EUR';
        `);
      if (accountResult.recordset.length !== 1) {
        await transaction.rollback();
        return new Response('The reconciliation account is no longer active.', {
          status: 409
        });
      }

      const fullMapping = {
        sheetIndex,
        sheetName: sheet.name,
        ...mapping
      };
      await transaction
        .request()
        .input('reconciliationId', sql.BigInt, reconciliationId)
        .input('rows', sql.NVarChar(sql.MAX), JSON.stringify(rows))
        .input('mapping', sql.NVarChar(sql.MAX), JSON.stringify(fullMapping))
        .query(`
          INSERT INTO dbo.ExcelReconciliationRows (
            ExcelReconciliationId,
            RowNumber,
            OriginalValuesJson,
            TransactionDate,
            Direction,
            Amount,
            Description,
            Status
          )
          SELECT
            @reconciliationId,
            imported.RowNumber,
            imported.OriginalValuesJson,
            imported.TransactionDate,
            imported.Direction,
            imported.Amount,
            imported.Description,
            imported.Status
          FROM OPENJSON(@rows) WITH (
            RowNumber int '$.rowNumber',
            OriginalValuesJson nvarchar(max) '$.originalValuesJson',
            TransactionDate date '$.transactionDate',
            Direction varchar(7) '$.direction',
            Amount decimal(19, 2) '$.amount',
            Description nvarchar(500) '$.description',
            Status varchar(20) '$.status'
          ) AS imported;

          UPDATE dbo.ExcelReconciliations
          SET
            WorkbookSheetsJson = NULL,
            ColumnMappingJson = @mapping,
            Status = 'PendingReview'
          WHERE ExcelReconciliationId = @reconciliationId
            AND Status = 'MappingRequired';
        `);
      await transaction.commit();
      return redirect(`/excel-reconciliations/${reconciliationId}`, 303);
    } catch (error) {
      try {
        await transaction.rollback();
      } catch (rollbackError) {
        throw new AggregateError(
          [error, rollbackError],
          'Excel column mapping failed and its transaction could not be rolled back.'
        );
      }
      throw error;
    }
  }

  const rowIds = form.getAll('rowId');
  const decisions = form.getAll('decision');
  if (
    rowIds.length === 0 ||
    rowIds.length > 3000 ||
    decisions.length !== rowIds.length ||
    [...rowIds, ...decisions].some((value) => typeof value !== 'string')
  ) {
    return new Response('Invalid Excel reconciliation rows.', {
      status: 400
    });
  }

  const choices: ReviewChoice[] = [];
  for (let index = 0; index < rowIds.length; index += 1) {
    const rowId = rowIds[index] as string;
    const decisionValue = decisions[index] as string;
    if (!parseIdentifier(rowId)) {
      return new Response('Invalid Excel reconciliation row identifier.', {
        status: 400
      });
    }
    if (decisionValue === 'none' || decisionValue === 'exclude') {
      choices.push({
        rowId,
        decision: decisionValue,
        movementId: null
      });
      continue;
    }
    const matchedMovement = /^match:(\d{1,19})$/.exec(decisionValue);
    const movementId = matchedMovement
      ? parseIdentifier(matchedMovement[1])
      : null;
    if (!movementId) {
      return new Response('Select a match, no match, or exclusion for each row.', {
        status: 400
      });
    }
    choices.push({ rowId, decision: 'match', movementId });
  }

  if (new Set(choices.map((choice) => choice.rowId)).size !== choices.length) {
    return new Response('Each reconciliation row must appear only once.', {
      status: 400
    });
  }

  const transaction = new sql.Transaction(pool);
  await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
  try {
    const reconciliationResult = await transaction
      .request()
      .input('reconciliationId', sql.BigInt, reconciliationId)
      .query(`
        SELECT AccountId, Status
        FROM dbo.ExcelReconciliations WITH (UPDLOCK, HOLDLOCK)
        WHERE ExcelReconciliationId = @reconciliationId;
      `);
    const reconciliation = reconciliationResult.recordset[0] as
      | { AccountId: number; Status: string }
      | undefined;
    if (!reconciliation) {
      await transaction.rollback();
      return new Response('Excel reconciliation not found.', { status: 404 });
    }
    if (reconciliation.Status !== 'PendingReview') {
      await transaction.rollback();
      return new Response('This reconciliation has already been confirmed.', {
        status: 409
      });
    }

    const choicesJson = JSON.stringify(choices);
    const rowsResult = await transaction
      .request()
      .input('reconciliationId', sql.BigInt, reconciliationId)
      .query(`
        SELECT ExcelReconciliationRowId, Status
        FROM dbo.ExcelReconciliationRows WITH (UPDLOCK, HOLDLOCK)
        WHERE ExcelReconciliationId = @reconciliationId
        ORDER BY RowNumber;
      `);
    const rows = rowsResult.recordset as Array<{
      ExcelReconciliationRowId: number | string | bigint;
      Status: string;
    }>;
    if (
      rows.length !== choices.length ||
      rows.some(
        (row, index) =>
          String(row.ExcelReconciliationRowId) !== choices[index].rowId
      )
    ) {
      await transaction.rollback();
      return new Response('Reconciliation rows changed; reload and try again.', {
        status: 409
      });
    }

    const invalidChoiceResult = await transaction
      .request()
      .input('reconciliationId', sql.BigInt, reconciliationId)
      .input('accountId', sql.Int, reconciliation.AccountId)
      .input('choices', sql.NVarChar(sql.MAX), choicesJson)
      .query(`
        SELECT submitted.RowId
        FROM OPENJSON(@choices) WITH (
          RowId bigint '$.rowId',
          Decision varchar(10) '$.decision',
          MovementId bigint '$.movementId'
        ) AS submitted
        INNER JOIN dbo.ExcelReconciliationRows AS reconciliationRow
          ON reconciliationRow.ExcelReconciliationRowId = submitted.RowId
         AND reconciliationRow.ExcelReconciliationId = @reconciliationId
        LEFT JOIN dbo.Movements AS movement WITH (UPDLOCK, HOLDLOCK)
          ON movement.MovementId = submitted.MovementId
        WHERE
          (reconciliationRow.Status = 'InvalidData' AND submitted.Decision <> 'exclude')
          OR
          (submitted.Decision = 'match' AND (
            movement.MovementId IS NULL
            OR movement.AccountId <> @accountId
            OR movement.TransactionDate <> reconciliationRow.TransactionDate
            OR movement.Direction <> reconciliationRow.Direction
            OR movement.Amount <> reconciliationRow.Amount
          ))
          OR
          (submitted.Decision <> 'match' AND submitted.MovementId IS NOT NULL)
          OR
          (submitted.Decision = 'match' AND EXISTS (
            SELECT 1
            FROM dbo.ExcelReconciliationRows AS otherRow WITH (UPDLOCK, HOLDLOCK)
            WHERE otherRow.MovementId = submitted.MovementId
              AND otherRow.ExcelReconciliationRowId <> submitted.RowId
          ));
      `);
    if (invalidChoiceResult.recordset.length > 0) {
      await transaction.rollback();
      return new Response(
        'A selected movement is no longer a valid match. Reload the reconciliation and try again.',
        { status: 409 }
      );
    }

    await transaction
      .request()
      .input('reconciliationId', sql.BigInt, reconciliationId)
      .input('choices', sql.NVarChar(sql.MAX), choicesJson)
      .query(`
        UPDATE reconciliationRow
        SET
          Status = CASE submitted.Decision
            WHEN 'match' THEN 'Matched'
            WHEN 'none' THEN 'NoMatch'
            ELSE 'Excluded'
          END,
          MovementId = submitted.MovementId
        FROM dbo.ExcelReconciliationRows AS reconciliationRow
        INNER JOIN OPENJSON(@choices) WITH (
          RowId bigint '$.rowId',
          Decision varchar(10) '$.decision',
          MovementId bigint '$.movementId'
        ) AS submitted
          ON submitted.RowId = reconciliationRow.ExcelReconciliationRowId
        WHERE reconciliationRow.ExcelReconciliationId = @reconciliationId;

        UPDATE dbo.ExcelReconciliations
        SET Status = 'Confirmed', ConfirmedAtUtc = SYSUTCDATETIME()
        WHERE ExcelReconciliationId = @reconciliationId
          AND Status = 'PendingReview';
      `);
    await transaction.commit();
  } catch (error) {
    try {
      await transaction.rollback();
    } catch (rollbackError) {
      throw new AggregateError(
        [error, rollbackError],
        'Excel reconciliation failed and its transaction could not be rolled back.'
      );
    }
    throw error;
  }

  return redirect(
    `/excel-reconciliations/${reconciliationId}?success=confirmed`,
    303
  );
};
