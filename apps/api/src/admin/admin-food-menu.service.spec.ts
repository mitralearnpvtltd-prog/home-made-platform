import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AdminFoodMenuService } from './admin-food-menu.service';
import { AdminController } from './admin.controller';
import { AdminGuard } from '../auth/admin.guard';
import { AuthGuard } from '../auth/auth.guard';

type FilterCall = { op: string; col?: string; val: unknown };

function createFoodMenuMock(options: {
  listRows?: unknown[];
  listCount?: number;
  listError?: { message: string } | null;
  detailRow?: unknown | null;
  categoryRows?: unknown[];
  kitchenSearchRows?: unknown[];
  cookSearchRows?: unknown[];
  kitchensByCookRows?: unknown[];
  countTotal?: number;
  countAvailable?: number;
  countOutOfStock?: number;
  updateError?: { message: string } | null;
  deleteError?: { message: string } | null;
}) {
  const {
    listRows = [],
    listCount = listRows.length,
    listError = null,
    detailRow = null,
    categoryRows = [
      { id: 'cat-meals', code: 'meals', name: 'Meals', sort_order: 1 },
      { id: 'cat-breakfast', code: 'breakfast', name: 'Breakfast', sort_order: 2 },
      { id: 'cat-snacks', code: 'snacks', name: 'Snacks', sort_order: 3 },
    ],
    kitchenSearchRows = [],
    cookSearchRows = [],
    kitchensByCookRows = [],
    countTotal = listCount,
    countAvailable = 0,
    countOutOfStock = 0,
    updateError = null,
    deleteError = null,
  } = options;

  const filters: FilterCall[] = [];
  let lastTable = '';
  let selectCols = '';
  let headCount = false;
  let availableFilter: boolean | undefined;
  const updates: Array<{ table: string; payload: unknown }> = [];

  const builder: Record<string, unknown> = {};
  builder.select = jest.fn((cols: string, opts?: { count?: string; head?: boolean }) => {
    selectCols = cols;
    headCount = Boolean(opts?.head);
    return builder;
  });
  builder.eq = jest.fn((col: string, val: unknown) => {
    filters.push({ op: 'eq', col, val });
    if (col === 'is_available' && typeof val === 'boolean') {
      availableFilter = val;
    }
    return builder;
  });
  builder.ilike = jest.fn((col: string, val: unknown) => {
    filters.push({ op: 'ilike', col, val });
    return builder;
  });
  builder.or = jest.fn((expr: string) => {
    filters.push({ op: 'or', val: expr });
    return builder;
  });
  builder.in = jest.fn((col: string, vals: unknown) => {
    filters.push({ op: 'in', col, val: vals });
    return builder;
  });
  builder.order = jest.fn(() => builder);
  builder.range = jest.fn(() => builder);
  builder.update = jest.fn((payload: unknown) => {
    updates.push({ table: lastTable, payload });
    return builder;
  });
  builder.delete = jest.fn(() => builder);
  builder.maybeSingle = jest.fn(() => {
    if (lastTable === 'food_categories') {
      const codeEq = filters.find((f) => f.op === 'eq' && f.col === 'code');
      const idEq = filters.find((f) => f.op === 'eq' && f.col === 'id');
      const row = (categoryRows as Array<{ id: string; code: string }>).find(
        (c) =>
          (codeEq && c.code === codeEq.val) || (idEq && c.id === idEq.val),
      );
      return Promise.resolve({
        data: row ?? null,
        error: null,
      });
    }
    if (lastTable === 'dishes' && selectCols === 'id') {
      return Promise.resolve({
        data: detailRow ? { id: (detailRow as { id: string }).id } : null,
        error: null,
      });
    }
    return Promise.resolve({
      data: detailRow,
      error: null,
    });
  });
  builder.then = (
    onFulfilled?: (value: unknown) => unknown,
    onRejected?: (reason: unknown) => unknown,
  ) => {
    if (lastTable === 'food_categories' && !headCount) {
      return Promise.resolve({
        data: categoryRows,
        error: null,
        count: categoryRows.length,
      }).then(onFulfilled, onRejected);
    }
    if (lastTable === 'cooks') {
      return Promise.resolve({
        data: cookSearchRows,
        error: null,
      }).then(onFulfilled, onRejected);
    }
    if (lastTable === 'kitchens') {
      const hasCookIdIn = filters.some(
        (f) => f.op === 'in' && f.col === 'cook_id',
      );
      return Promise.resolve({
        data: hasCookIdIn ? kitchensByCookRows : kitchenSearchRows,
        error: null,
      }).then(onFulfilled, onRejected);
    }
    if (headCount && lastTable === 'dishes') {
      // Capture availability filter at settle time for this thenable.
      const availability = availableFilter;
      let count = countTotal;
      if (availability === true) count = countAvailable;
      if (availability === false) count = countOutOfStock;
      return Promise.resolve({
        data: null,
        error: null,
        count,
      }).then(onFulfilled, onRejected);
    }
    if ((builder.delete as jest.Mock).mock.calls.length > 0) {
      return Promise.resolve({
        data: null,
        error: deleteError,
      }).then(onFulfilled, onRejected);
    }
    if ((builder.update as jest.Mock).mock.calls.length > 0) {
      return Promise.resolve({
        data: null,
        error: updateError,
      }).then(onFulfilled, onRejected);
    }
    return Promise.resolve({
      data: listError ? null : listRows,
      error: listError,
      count: listError ? null : listCount,
    }).then(onFulfilled, onRejected);
  };

  return {
    filters,
    updates,
    client: {
      from: jest.fn((table: string) => {
        lastTable = table;
        selectCols = '';
        headCount = false;
        availableFilter = undefined;
        (builder.update as jest.Mock).mockClear?.();
        (builder.delete as jest.Mock).mockClear?.();
        const tableAtFrom = table;
        const wrapper: any = new Proxy(builder, {
          get(target, prop) {
            if (prop === 'then') {
              return (onFulfilled?: (value: unknown) => unknown, onRejected?: (reason: unknown) => unknown) => {
                lastTable = tableAtFrom;
                return (target.then as any)(onFulfilled, onRejected);
              };
            }
            const value = (target as any)[prop];
            if (typeof value === 'function') {
              return (...args: unknown[]) => {
                const result = value.apply(target, args);
                return result === target ? wrapper : result;
              };
            }
            return value;
          },
        });
        return wrapper;
      }),
    },
    builder,
  };
}

const sampleDish = {
  id: '11111111-1111-4111-8111-111111111111',
  code: 'veg-lunch',
  name: 'Homestyle veg lunch',
  description: 'Rice, sambar, poriyal & curd',
  price: 140,
  spice_level: null,
  is_available: true,
  sort_order: 1,
  created_at: '2026-11-10T10:00:00.000Z',
  updated_at: '2026-11-10T10:00:00.000Z',
  kitchen_id: 'b0eebc99-9c0b-4ef8-bb6d-6bb9bd380b11',
  category_id: 'cat-meals',
  category: {
    id: 'cat-meals',
    code: 'meals',
    name: 'Meals',
    sort_order: 1,
  },
  kitchen: {
    id: 'b0eebc99-9c0b-4ef8-bb6d-6bb9bd380b11',
    name: "Swathi's Kitchen",
    cook: {
      id: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11',
      display_name: 'Swathi',
    },
  },
  images: [],
  allergens: [{ label: 'Dairy' }],
  tags: [{ label: 'Veg', sort_order: 1 }],
  ingredients: [{ name: 'Rice', sort_order: 1 }],
};

describe('AdminFoodMenuService', () => {
  it('computes KPIs from is_available and leaves pendingApproval null', async () => {
    const mock = createFoodMenuMock({
      countTotal: 10,
      countAvailable: 7,
      countOutOfStock: 3,
    });
    const service = new AdminFoodMenuService(mock.client as never);
    const metrics = await service.getMetrics();
    expect(metrics.totalFoodItems).toBe(10);
    expect(metrics.availableItems).toBe(7);
    expect(metrics.outOfStock).toBe(3);
    expect(metrics.pendingApproval).toBeNull();
    expect(metrics.pendingApprovalNote).toMatch(/moderation/i);
  });

  it('lists categories from food_categories', async () => {
    const mock = createFoodMenuMock({});
    const service = new AdminFoodMenuService(mock.client as never);
    const cats = await service.listCategories();
    expect(cats.map((c) => c.code)).toEqual(['meals', 'breakfast', 'snacks']);
  });

  it('lists items and maps kitchen/chef/category', async () => {
    const mock = createFoodMenuMock({ listRows: [sampleDish] });
    const service = new AdminFoodMenuService(mock.client as never);
    const result = await service.listItems({ page: 1, pageSize: 20 });
    expect(result.total).toBe(1);
    expect(result.items[0]?.name).toBe('Homestyle veg lunch');
    expect(result.items[0]?.chefName).toBe('Swathi');
    expect(result.items[0]?.category?.code).toBe('meals');
    expect(result.items[0]?.isAvailable).toBe(true);
  });

  it('searches by chef name through kitchen/cook lookup', async () => {
    const mock = createFoodMenuMock({
      listRows: [sampleDish],
      kitchenSearchRows: [],
      cookSearchRows: [{ id: 'a0eebc99-9c0b-4ef8-bb6d-6bb9bd380a11' }],
      kitchensByCookRows: [
        { id: 'b0eebc99-9c0b-4ef8-bb6d-6bb9bd380b11' },
      ],
    });
    const service = new AdminFoodMenuService(mock.client as never);
    const result = await service.listItems({
      page: 1,
      pageSize: 20,
      q: 'Swathi',
    });

    expect(result.items).toHaveLength(1);
    const orFilter = mock.filters.find((f) => f.op === 'or');
    expect(String(orFilter?.val)).toContain('name.ilike.%Swathi%');
    expect(String(orFilter?.val)).toContain(
      'kitchen_id.in.(b0eebc99-9c0b-4ef8-bb6d-6bb9bd380b11)',
    );
  });

  it('filters out-of-stock via available=false', async () => {
    const mock = createFoodMenuMock({
      listRows: [{ ...sampleDish, is_available: false }],
    });
    const service = new AdminFoodMenuService(mock.client as never);
    await service.listItems({ available: false });
    expect(mock.filters.some((f) => f.op === 'eq' && f.col === 'is_available' && f.val === false)).toBe(
      true,
    );
  });

  it('gets detail with allergens and ingredients', async () => {
    const mock = createFoodMenuMock({ detailRow: sampleDish });
    const service = new AdminFoodMenuService(mock.client as never);
    const detail = await service.getItem(sampleDish.id);
    expect(detail.allergens).toEqual(['Dairy']);
    expect(detail.ingredients).toEqual(['Rice']);
    expect(detail.tags).toEqual(['Veg']);
  });

  it('rejects update with empty patch', async () => {
    const mock = createFoodMenuMock({ detailRow: sampleDish });
    const service = new AdminFoodMenuService(mock.client as never);
    await expect(service.updateItem(sampleDish.id, {})).rejects.toBeInstanceOf(
      BadRequestException,
    );
  });

  it('marks out of stock and restores availability', async () => {
    const mock = createFoodMenuMock({ detailRow: sampleDish });
    const service = new AdminFoodMenuService(mock.client as never);
    const oos = await service.setAvailability(sampleDish.id, false);
    expect(oos.id).toBe(sampleDish.id);
    const restored = await service.setAvailability(sampleDish.id, true);
    expect(restored.id).toBe(sampleDish.id);
    expect(mock.updates).toEqual([
      { table: 'dishes', payload: { is_available: false } },
      { table: 'dishes', payload: { is_available: true } },
    ]);
  });

  it('deletes an item', async () => {
    const mock = createFoodMenuMock({ detailRow: sampleDish });
    const service = new AdminFoodMenuService(mock.client as never);
    const result = await service.deleteItem(sampleDish.id);
    expect(result).toEqual({ id: sampleDish.id, deleted: true });
  });

  it('throws NotFound when dish is missing', async () => {
    const mock = createFoodMenuMock({ detailRow: null });
    const service = new AdminFoodMenuService(mock.client as never);
    await expect(service.getItem(sampleDish.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('throws when service role client is missing', async () => {
    const service = new AdminFoodMenuService(null);
    await expect(service.getMetrics()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('protects food-menu controller routes with AuthGuard + AdminGuard', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, AdminController);
    expect(guards).toEqual(expect.arrayContaining([AuthGuard, AdminGuard]));
  });
});
