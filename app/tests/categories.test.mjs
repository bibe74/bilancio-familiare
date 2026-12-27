import assert from 'node:assert/strict';
import test from 'node:test';
import {
  buildCategoryTree,
  flattenCategoryTree,
  createsCategoryCycle,
  findSiblingNameConflict
} from '../shared/categories.mjs';

const category = (overrides) => ({
  CategoryId: 1,
  Name: 'Categoria',
  Direction: 'Expense',
  IsActive: true,
  ParentCategoryId: null,
  ...overrides
});

const sample = [
  category({ CategoryId: 1, Name: 'Casa', Direction: 'Expense' }),
  category({ CategoryId: 2, Name: 'Bollette', Direction: 'Expense', ParentCategoryId: 1 }),
  category({ CategoryId: 3, Name: 'Luce', Direction: 'Expense', ParentCategoryId: 2 }),
  category({ CategoryId: 4, Name: 'Stipendio', Direction: 'Income' }),
  category({ CategoryId: 5, Name: 'Affitto', Direction: 'Expense', ParentCategoryId: 1 })
];

test('buildCategoryTree groups children under their parents', () => {
  const tree = buildCategoryTree(sample);
  assert.deepEqual(
    tree.roots.map((node) => node.CategoryId),
    [1, 4]
  );
  assert.deepEqual(
    tree.childrenByParent.get(1).map((node) => node.CategoryId).sort(),
    [2, 5]
  );
  assert.deepEqual(
    tree.childrenByParent.get(2).map((node) => node.CategoryId),
    [3]
  );
});

test('flattenCategoryTree emits nested categories with depth and full path', () => {
  const flattened = flattenCategoryTree(sample);
  const luce = flattened.find((entry) => entry.category.CategoryId === 3);
  assert.ok(luce);
  assert.equal(luce.depth, 2);
  assert.equal(luce.path, 'Casa \u203a Bollette \u203a Luce');
});

test('createsCategoryCycle detects direct and indirect cycles', () => {
  assert.equal(createsCategoryCycle(sample, 1, 1), true);
  // Making "Casa" a child of "Luce" (a descendant) would create a cycle.
  assert.equal(createsCategoryCycle(sample, 1, 3), true);
  // A legitimate reparenting (no cycle) is allowed.
  assert.equal(createsCategoryCycle(sample, 3, 1), false);
});

test('findSiblingNameConflict respects parent scope and case-insensitive names', () => {
  // Same name under a different parent is not a conflict.
  assert.equal(
    findSiblingNameConflict(sample, {
      parentId: 2,
      direction: 'Expense',
      name: 'Affitto'
    }),
    undefined
  );
  // Same name, same parent, same direction conflicts (case-insensitively).
  const conflict = findSiblingNameConflict(sample, {
    parentId: 1,
    direction: 'Expense',
    name: 'affitto'
  });
  assert.ok(conflict);
  assert.equal(conflict.CategoryId, 5);
  // The excluded category is ignored (rename keeps its own name).
  assert.equal(
    findSiblingNameConflict(sample, {
      parentId: 1,
      direction: 'Expense',
      name: 'Affitto',
      excludeCategoryId: 5
    }),
    undefined
  );
  // A different direction never conflicts.
  assert.equal(
    findSiblingNameConflict(sample, {
      parentId: 1,
      direction: 'Income',
      name: 'Affitto'
    }),
    undefined
  );
});
