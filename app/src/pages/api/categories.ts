import type { APIRoute } from 'astro';
import sql from 'mssql';
import { getDatabasePool } from '../../lib/db';
import { isSameOriginRequest } from '../../lib/request-security';
import {
  createsCategoryCycle,
  findSiblingNameConflict
} from '../../../shared/categories.mjs';

const isUniqueViolation = (error: unknown) =>
  error instanceof sql.RequestError && [2601, 2627].includes(error.number);

type CategoryRecord = {
  CategoryId: number;
  Name: string;
  Direction: 'Income' | 'Expense';
  IsActive: boolean;
  ParentCategoryId: number | null;
};

const loadCategories = async (pool: sql.ConnectionPool) => {
  const result = await pool.request().query(`
    SELECT CategoryId, Name, Direction, IsActive, ParentCategoryId
    FROM dbo.Categories;
  `);
  return result.recordset as CategoryRecord[];
};

const parseOptionalParentId = (value: FormDataEntryValue | null) => {
  if (typeof value !== 'string' || value.trim() === '') {
    return null;
  }
  const parsed = Number(value);
  return Number.isSafeInteger(parsed) && parsed >= 1 ? parsed : Number.NaN;
};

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
  const parentCategoryIdField = form.get('parentCategoryId');
  const categoryId =
    typeof categoryIdField === 'string' ? Number(categoryIdField) : NaN;
  if (
    categoryIdField !== null &&
    (!Number.isSafeInteger(categoryId) || categoryId < 1)
  ) {
    return new Response('Invalid category identifier.', { status: 400 });
  }

  const pool = await getDatabasePool();
  const categories = await loadCategories(pool);
  const categoriesById = new Map(
    categories.map((category) => [category.CategoryId, category])
  );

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

    const parentCategoryId = parseOptionalParentId(parentCategoryIdField);
    if (Number.isNaN(parentCategoryId)) {
      return new Response('Select a valid parent category.', { status: 400 });
    }

    if (parentCategoryId !== null) {
      const parent = categoriesById.get(parentCategoryId);
      if (!parent || !parent.IsActive) {
        return new Response('Select an active parent category.', {
          status: 400
        });
      }
      if (parent.Direction !== directionField) {
        return new Response(
          'The parent category must share the category direction.',
          { status: 400 }
        );
      }
      if (
        findSiblingNameConflict(categories, {
          parentId: parentCategoryId,
          direction: directionField,
          name
        })
      ) {
        return new Response(
          'A category with this name already exists under the selected parent.',
          { status: 409 }
        );
      }
    }

    try {
      await pool
        .request()
        .input('name', sql.NVarChar(100), name)
        .input('direction', sql.VarChar(7), directionField)
        .input('parentCategoryId', sql.Int, parentCategoryId)
        .query(`
          INSERT INTO dbo.Categories (Name, Direction, ParentCategoryId)
          VALUES (@name, @direction, @parentCategoryId);
        `);
    } catch (error) {
      if (isUniqueViolation(error)) {
        return new Response(
          'A category with this name already exists under the selected parent.',
          { status: 409 }
        );
      }

      throw error;
    }

    return redirect('/categories?success=created', 303);
  }

  if (action === 'move') {
    if (!Number.isSafeInteger(categoryId)) {
      return new Response('Select a valid category.', { status: 400 });
    }

    const category = categoriesById.get(categoryId);
    if (!category || !category.IsActive) {
      return new Response('Active category not found.', { status: 404 });
    }

    const parentCategoryId = parseOptionalParentId(parentCategoryIdField);
    if (Number.isNaN(parentCategoryId)) {
      return new Response('Select a valid parent category.', { status: 400 });
    }

    if (parentCategoryId !== null) {
      const parent = categoriesById.get(parentCategoryId);
      if (!parent || !parent.IsActive) {
        return new Response('Select an active parent category.', {
          status: 400
        });
      }
      if (parent.Direction !== category.Direction) {
        return new Response(
          'The parent category must share the category direction.',
          { status: 400 }
        );
      }
      if (createsCategoryCycle(categories, categoryId, parentCategoryId)) {
        return new Response(
          'A category cannot be moved under itself or one of its descendants.',
          { status: 400 }
        );
      }
      if (
        findSiblingNameConflict(categories, {
          parentId: parentCategoryId,
          direction: category.Direction,
          name: category.Name,
          excludeCategoryId: categoryId
        })
      ) {
        return new Response(
          'A category with this name already exists under the selected parent.',
          { status: 409 }
        );
      }
    } else if (
      findSiblingNameConflict(categories, {
        parentId: null,
        direction: category.Direction,
        name: category.Name,
        excludeCategoryId: categoryId
      })
    ) {
      return new Response(
        'A root category with this name already exists.',
        { status: 409 }
      );
    }

    try {
      await pool
        .request()
        .input('categoryId', sql.Int, categoryId)
        .input('parentCategoryId', sql.Int, parentCategoryId)
        .query(`
          UPDATE dbo.Categories
          SET ParentCategoryId = @parentCategoryId
          WHERE CategoryId = @categoryId AND IsActive = 1;
        `);
    } catch (error) {
      if (isUniqueViolation(error)) {
        return new Response(
          'A category with this name already exists under the selected parent.',
          { status: 409 }
        );
      }

      throw error;
    }

    return redirect('/categories?success=moved', 303);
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

    const current = categoriesById.get(categoryId);
    if (!current || !current.IsActive) {
      return new Response('Active category not found.', { status: 404 });
    }
    if (
      findSiblingNameConflict(categories, {
        parentId: current.ParentCategoryId,
        direction: current.Direction,
        name,
        excludeCategoryId: categoryId
      })
    ) {
      return new Response(
        'A category with this name already exists under the same parent.',
        { status: 409 }
      );
    }

    const transaction = new sql.Transaction(pool);
    await transaction.begin(sql.ISOLATION_LEVEL.SERIALIZABLE);
    try {
      const locked = await transaction
        .request()
        .input('categoryId', sql.Int, categoryId)
        .query(`
          SELECT Direction, ParentCategoryId
          FROM dbo.Categories WITH (UPDLOCK, HOLDLOCK)
          WHERE CategoryId = @categoryId AND IsActive = 1;
        `);
      const lockedCategory = locked.recordset[0] as
        | { Direction: 'Income' | 'Expense'; ParentCategoryId: number | null }
        | undefined;
      if (!lockedCategory) {
        await transaction.rollback();
        return new Response('Active category not found.', { status: 404 });
      }

      await transaction
        .request()
        .input('name', sql.NVarChar(100), name)
        .input('direction', sql.VarChar(7), lockedCategory.Direction)
        .input('parentCategoryId', sql.Int, lockedCategory.ParentCategoryId)
        .query(`
          INSERT INTO dbo.Categories (Name, Direction, ParentCategoryId)
          VALUES (@name, @direction, @parentCategoryId);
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
        return new Response(
          'A category with this name already exists under the same parent.',
          { status: 409 }
        );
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
