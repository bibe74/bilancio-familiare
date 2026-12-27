export interface CategoryNode {
  CategoryId: number;
  Name: string;
  Direction: 'Income' | 'Expense';
  IsActive: boolean;
  ParentCategoryId: number | null;
}

export interface FlattenedCategory {
  category: CategoryNode;
  depth: number;
  path: string;
}

export function buildCategoryTree(categories: CategoryNode[]): {
  byId: Map<number, CategoryNode>;
  childrenByParent: Map<number | null, CategoryNode[]>;
  roots: CategoryNode[];
};

export function flattenCategoryTree(categories: CategoryNode[]): FlattenedCategory[];

export function createsCategoryCycle(
  categories: CategoryNode[],
  categoryId: number,
  newParentId: number | null
): boolean;

export function findSiblingNameConflict(
  categories: CategoryNode[],
  options: {
    parentId: number | null;
    direction: 'Income' | 'Expense';
    name: string;
    excludeCategoryId?: number | null;
  }
): CategoryNode | undefined;
