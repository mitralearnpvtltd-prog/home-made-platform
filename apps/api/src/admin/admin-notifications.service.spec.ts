import {
  BadRequestException,
  NotFoundException,
} from '@nestjs/common';
import { AdminNotificationsService } from './admin-notifications.service';

type MockResult = {
  data: unknown;
  count?: number | null;
  error: { code?: string } | null;
};

function createQuery(result: MockResult) {
  const calls: Array<[string, ...unknown[]]> = [];
  const builder: any = {};
  for (const method of [
    'select',
    'eq',
    'is',
    'gte',
    'lte',
    'lt',
    'or',
    'order',
    'range',
    'in',
    'update',
  ]) {
    builder[method] = jest.fn((...args: unknown[]) => {
      calls.push([method, ...args]);
      return builder;
    });
  }
  builder.maybeSingle = jest.fn(async () => result);
  builder.then = (
    resolve: (value: MockResult) => unknown,
    reject?: (reason: unknown) => unknown,
  ) => Promise.resolve(result).then(resolve, reject);
  return { builder, calls };
}

function createAdminClient(results: Record<string, MockResult[]>) {
  const queries: Array<{
    table: string;
    calls: Array<[string, ...unknown[]]>;
    builder: any;
  }> = [];
  const from = jest.fn((table: string) => {
    const result = results[table]?.shift() ?? {
      data: [],
      count: 0,
      error: null,
    };
    const query = createQuery(result);
    queries.push({ table, ...query });
    return query.builder;
  });
  return { client: { from }, from, queries };
}

const row = {
  id: '00000000-0000-4000-8000-000000000001',
  user_id: '00000000-0000-4000-8000-000000000002',
  category: 'order_updates',
  admin_category: 'orders',
  priority: 'important',
  title: 'Order update',
  body: 'Your order is confirmed.',
  icon_type: 'order',
  action_url: '/my-orders',
  metadata: { orderId: 'order-1' },
  is_read: false,
  read_at: null,
  created_at: '2026-11-27T09:00:00.000Z',
  archived_at: null,
};

describe('AdminNotificationsService', () => {
  it('returns a paginated, filtered list with exact active KPIs and recipient roles', async () => {
    const { client, queries } = createAdminClient({
      notifications: [
        { data: [row], count: 1, error: null },
        { data: null, count: 12, error: null },
        { data: null, count: 4, error: null },
        { data: null, count: 8, error: null },
        { data: null, count: 2, error: null },
      ],
      profiles: [
        {
          data: [{ id: row.user_id, full_name: 'Customer Example' }],
          error: null,
        },
      ],
      user_roles: [
        {
          data: [
            {
              profile_id: row.user_id,
              role_id: '00000000-0000-4000-8000-000000000003',
            },
          ],
          error: null,
        },
      ],
      roles: [
        {
          data: [
            {
              id: '00000000-0000-4000-8000-000000000003',
              code: 'customer',
            },
          ],
          error: null,
        },
      ],
    });
    const service = new AdminNotificationsService(client as never);

    const result = await service.list({
      category: 'orders',
      readStatus: 'unread',
      priority: 'important',
      search: 'order',
      from: '2026-11-27',
      to: '2026-11-27',
      page: 2,
      pageSize: 10,
    });

    expect(result).toMatchObject({
      page: 2,
      pageSize: 10,
      total: 1,
      kpis: { total: 12, unread: 4, read: 8, important: 2 },
      items: [
        {
          id: row.id,
          title: 'Order update',
          description: 'Your order is confirmed.',
          category: 'orders',
          priority: 'important',
          isRead: false,
          recipient: {
            id: row.user_id,
            name: 'Customer Example',
            roleCodes: ['customer'],
          },
        },
      ],
    });
    const listQuery = queries.find(
      (query) =>
        query.table === 'notifications' &&
        query.calls.some((call) => call[0] === 'range'),
    );
    expect(listQuery?.calls).toContainEqual(['eq', 'admin_category', 'orders']);
    expect(listQuery?.calls).toContainEqual(['eq', 'is_read', false]);
    expect(listQuery?.calls).toContainEqual(['eq', 'priority', 'important']);
    expect(listQuery?.calls).toContainEqual([
      'lt',
      'created_at',
      '2026-11-28T00:00:00.000Z',
    ]);
    expect(listQuery?.calls).toContainEqual(['range', 10, 19]);
    expect(listQuery?.calls.some(([method]) => method === 'or')).toBe(true);
  });

  it('marks a notification read and archives it without deleting the row', async () => {
    const updateResult = {
      data: { ...row, is_read: true, read_at: '2026-11-27T10:00:00.000Z' },
      error: null,
    };
    const archivedResult = {
      data: { id: row.id, archived_at: '2026-11-27T11:00:00.000Z' },
      error: null,
    };
    const { client, queries } = createAdminClient({
      notifications: [updateResult, archivedResult],
      profiles: [
        { data: [{ id: row.user_id, full_name: 'Customer Example' }], error: null },
      ],
      user_roles: [{ data: [], error: null }],
    });
    const service = new AdminNotificationsService(client as never);

    await expect(service.markRead(row.id)).resolves.toMatchObject({
      id: row.id,
      isRead: true,
    });
    await expect(
      service.archive(row.id, '00000000-0000-4000-8000-000000000004'),
    ).resolves.toMatchObject({ id: row.id, archived: true });

    const writes = queries.filter(
      (query) =>
        query.table === 'notifications' &&
        query.calls.some((call) => call[0] === 'update'),
    );
    expect(writes[0].calls).toContainEqual(['eq', 'is_read', false]);
    expect(writes[1].calls.some(([method]) => method === 'update')).toBe(true);
    expect(writes[1].calls.some(([method]) => method === 'delete')).toBe(false);
  });

  it('returns not found when a notification does not exist', async () => {
    const { client } = createAdminClient({
      notifications: [{ data: null, error: null }],
    });
    const service = new AdminNotificationsService(client as never);
    await expect(service.get(row.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('rejects invalid date ranges before querying', async () => {
    const { client, from } = createAdminClient({});
    const service = new AdminNotificationsService(client as never);

    await expect(
      service.list({
        from: '2026-11-28',
        to: '2026-11-27',
        page: 1,
        pageSize: 50,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(from).not.toHaveBeenCalled();
  });
});
