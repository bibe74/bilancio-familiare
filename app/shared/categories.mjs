const sortCategories = (categories) =>
  [...categories].sort((a, b) => {
    if (a.Direction !== b.Direction) {
      return a.Direction === 'Expense' ? -1 : 1;
    }
    if (a.IsActive !== b.IsActive) {
      return a.IsActive ? -1 : 1;
    }
    return a.Name.localeCompare(b.Name, 'it');
  });

const parentIdOf = (category) =>
  category.ParentCategoryId == null ? null : Number(category.ParentCategoryId);

export const buildCategoryTree = (categories) => {
  const byId = new Map(
    categories.map((category) => [Number(category.CategoryId), category])
  );
  const childrenByParent = new Map();
  const roots = [];

  for (const category of categories) {
    const parentId = parentIdOf(category);
    if (parentId === null) {
      roots.push(category);
    } else {
      const siblings = childrenByParent.get(parentId) ?? [];
      siblings.push(category);
      childrenByParent.set(parentId, siblings);
    }
  }

  for (const siblings of childrenByParent.values()) {
    sortCategories(siblings);
  }

  return { byId, childrenByParent, roots: sortCategories(roots) };
};

export const flattenCategoryTree = (categories) => {
  const { childrenByParent, roots } = buildCategoryTree(categories);
  const flattened = [];

  const walk = (category, depth, ancestors) => {
    const path = [...ancestors, category.Name].join(' \u203a ');
    flattened.push({ category, depth, path });
    const children = childrenByParent.get(Number(category.CategoryId)) ?? [];
    for (const child of children) {
      walk(child, depth + 1, [...ancestors, category.Name]);
    }
  };

  for (const root of roots) {
    walk(root, 0, []);
  }

  return flattened;
};

export const createsCategoryCycle = (categories, categoryId, newParentId) => {
  if (Number(categoryId) === Number(newParentId)) {
    return true;
  }

  const byId = new Map(
    categories.map((category) => [Number(category.CategoryId), category])
  );
  const seen = new Set();
  let current = newParentId;
  while (current != null) {
    if (Number(current) === Number(categoryId)) {
      return true;
    }
    if (seen.has(current)) {
      return true;
    }
    seen.add(current);
    const parent = byId.get(Number(current));
    current = parent == null ? null : parentIdOf(parent);
  }

  return false;
};

export const findSiblingNameConflict = (
  categories,
  { parentId, direction, name, excludeCategoryId }
) => {
  const normalizedParent = parentId == null ? null : Number(parentId);
  const normalizedName = name.trim();

  return categories.find((category) => {
    if (
      excludeCategoryId != null &&
      Number(category.CategoryId) === Number(excludeCategoryId)
    ) {
      return false;
    }
    return (
      parentIdOf(category) === normalizedParent &&
      category.Direction === direction &&
      category.Name.localeCompare(normalizedName, 'it', {
        sensitivity: 'accent'
      }) === 0
    );
  });
};
