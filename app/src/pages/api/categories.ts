import type { APIRoute } from 'astro';
import sql from 'mssql';
import { getDatabasePool } from '../../lib/db';
import { isSameOriginRequest } from '../../lib/request-security';

const isUniqueViolation = (error: unknown) =>
  error instanceof sql.RequestError && [2601, 2627].includes(error.number);

export const POST: APIRoute = async ({ request, redirect }) => {
  if (!isSameOriginRequest(request)) {
    console.warn('Rejected cross-origin category request.');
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
    console.warn('Rejected malformed category form:', message);
    return new Response('Invalid form submission.', { status: 400 });
  }

  const action = form.get('action');
  const categoryIdField = form.get('categoryId');
  const nameField = form.get('name');
  const directionField = form.get('direction');
  const categoryId =
    typeof categoryIdField === 'string' ? Number(categoryIdField) : NaN;
  if (
    categoryIdField !== null &&
    (!Number.isSafeInteger(categoryId) || categoryId < 1)
  ) {
    return new Response('Invalid category identifier.', { status: 400 });
  }

  const pool = await getDatabasePool();
  if (action === 'create') {
    const name = typeof nameField === 'string' ? nameField.trim() : '';
    if (
      name.length === 0 ||
      name.length > 100 ||
      (directionField !== 'Income' && directionField !== 'Expense')
    ) {
      return new Response('Enter a valid name and category direction.', {
        status: 400
      });
    }

    try {
      await pool
        .request()
        .input('name', sql.NVarChar(100), name)
        .input('direction', sql.VarChar(7), directionField)
        .query(`
          INSERT INTO dbo.Categories (Name, Direction)
          VALUES (@name, @direction);
        `);
    } catch (error) {
      if (isUniqueViolation(error)) {
        return new Response('A category with this name and direction already exists.', {
          status: 409
        });
      }

      throw error;
    }

    return redirect('/categories?success=created', 303);
  }

  if (action === 'rename') {
    const name = typeof nameField === 'string' ? nameField.trim() : '';
    if (
      !Number.isSafeInteger(categoryId) ||
      name.length === 0 ||
      name.length > 100
    ) {
      return new Response('Enter a valid category and name.', { status: 400 });
    }

    const transaction = new sql.Transaction(pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      const current = await transaction
        .request()
        .input('categoryId', sql.Int, categoryId)
        .query(`
          SELECT Direction
          FROM dbo.Categories WITH (UPDLOCK, HOLDLOCK)
          WHERE CategoryId = @categoryId AND IsActive = 1;
        `);
      const direction = current.recordset[0]?.Direction as
        | 'Income'
        | 'Expense'
        | undefined;
      if (!direction) {
        await transaction.rollback();
        return new Response('Active category not found.', { status: 404 });
      }

      await transaction
        .request()
        .input('name', sql.NVarChar(100), name)
        .input('direction', sql.VarChar(7), direction)
        .query(`
          INSERT INTO dbo.Categories (Name, Direction)
          VALUES (@name, @direction);
        `);
      const deactivated = await transaction
        .request()
        .input('categoryId', sql.Int, categoryId)
        .query(`
          UPDATE dbo.Categories
          SET IsActive = 0
          WHERE CategoryId = @categoryId AND IsActive = 1;
        `);
      if (deactivated.rowsAffected[0] !== 1) {
        throw new Error('The category changed while it was being renamed.');
      }

      await transaction.commit();
    } catch (error) {
      try {
        await transaction.rollback();
      } catch (rollbackError) {
        throw new AggregateError(
          [error, rollbackError],
          'Category rename failed and its transaction could not be rolled back.'
        );
      }
      if (isUniqueViolation(error)) {
        return new Response('A category with this name and direction already exists.', {
          status: 409
        });
      }

      throw error;
    }

    return redirect('/categories?success=renamed', 303);
  }

  if (action === 'activate' || action === 'deactivate') {
    if (!Number.isSafeInteger(categoryId)) {
      return new Response('Select a valid category.', { status: 400 });
    }

    const result = await pool
      .request()
      .input('categoryId', sql.Int, categoryId)
      .input('isActive', sql.Bit, action === 'activate')
      .query(`
        UPDATE dbo.Categories
        SET IsActive = @isActive
        WHERE CategoryId = @categoryId;
      `);
    if (result.rowsAffected[0] !== 1) {
      return new Response('Category not found.', { status: 404 });
    }

    return redirect('/categories?success=updated', 303);
  }

  return new Response('Unsupported category action.', { status: 400 });
};
