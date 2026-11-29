import { BadRequestException } from '@nestjs/common';
import { AdminAuditLogsService } from './admin-audit-logs.service';

type MockQuery = {
  filters: Array<[string, ...unknown[]]>;
  then: (resolve: (value: unknown) => unknown) => Promise<unknown>;
  [key: string]: unknown;
};

function createQuery(results: unknown[]) {
  const queries: MockQuery[] = [];
  const from = jest.fn(() => {
    const resultIndex = queries.length;
    const query: MockQuery = {
      filters: [],
      select: jest.fn().mockReturnThis(),
      eq: jest.fn(function (this: MockQuery, ...args: unknown[]) {
        this.filters.push(['eq', ...args]);
        return this;
      }),
      gte: jest.fn(function (this: MockQuery, ...args: unknown[]) {
        this.filters.push(['gte', ...args]);
        return this;
      }),
      lte: jest.fn(function (this: MockQuery, ...args: unknown[]) {
        this.filters.push(['lte', ...args]);
        return this;
      }),
      lt: jest.fn(function (this: MockQuery, ...args: unknown[]) {
        this.filters.push(['lt', ...args]);
        return this;
      }),
      ilike: jest.fn(function (this: MockQuery, ...args: unknown[]) {
        this.filters.push(['ilike', ...args]);
        return this;
      }),
      or: jest.fn(function (this: MockQuery, ...args: unknown[]) {
        this.filters.push(['or', ...args]);
        return this;
      }),
      textSearch: jest.fn(function (this: MockQuery, ...args: unknown[]) {
        this.filters.push(['textSearch', ...args]);
        return this;
      }),
      order: jest.fn().mockReturnThis(),
      range: jest.fn(function (this: MockQuery, ...args: unknown[]) {
        this.filters.push(['range', ...args]);
        return this;
      }),
      then: (resolve) => Promise.resolve(results[resultIndex]).then(resolve),
    };
    queries.push(query);
    return query;
  });
  return { from, queries };
}

describe('AdminAuditLogsService', () => {
  it('returns exact page counts and KPI aggregates with validated filters', async () => {
    const { from, queries } = createQuery([
      {
        data: [
          {
            id: 'event-1',
            actor_profile_id: 'admin-id',
            admin_name: 'Admin Example',
            action_code: 'order.completed',
            module_code: 'order_management',
            summary: 'Order marked completed',
            occurred_at: '2026-11-27T00:00:00.000Z',
            status: 'success',
          },
        ],
        count: 1,
        error: null,
      },
      { data: null, count: 10, error: null },
      { data: null, count: 3, error: null },
      { data: null, count: 5, error: null },
      { data: null, count: 2, error: null },
    ]);
    const service = new AdminAuditLogsService({ from } as never);

    const result = await service.list({
      category: 'order_activities',
      adminName: 'Admin',
      activity: 'completed',
      module: 'order_management',
      status: 'success',
      from: '2026-11-27',
      to: '2026-11-27',
      page: 2,
      pageSize: 10,
    });

    expect(result).toEqual({
      items: [
        {
          id: 'event-1',
          actorProfileId: 'admin-id',
          adminName: 'Admin Example',
          action: 'order.completed',
          module: 'order_management',
          description: 'Order marked completed',
          occurredAt: '2026-11-27T00:00:00.000Z',
          status: 'success',
        },
      ],
      page: 2,
      pageSize: 10,
      total: 1,
      kpis: {
        totalActivities: 10,
        loginActivities: 3,
        updateActivities: 5,
        failedActions: 2,
      },
    });

    expect(from).toHaveBeenCalledWith('admin_audit_events_read');
    expect(queries[0].filters).toContainEqual(['eq', 'status', 'success']);
    expect(queries[1].filters).not.toContainEqual([
      'eq',
      'status',
      'success',
    ]);
    expect(queries[0].filters).toContainEqual([
      'lt',
      'occurred_at',
      '2026-11-28T00:00:00.000Z',
    ]);
    expect(queries[0].filters).toContainEqual(['range', 10, 19]);
  });

  it('rejects an inverted or excessively large date range before querying', async () => {
    const from = jest.fn();
    const service = new AdminAuditLogsService({ from } as never);

    await expect(
      service.list({
        from: '2026-11-28',
        to: '2026-11-27',
        page: 1,
        pageSize: 50,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      service.list({
        from: '2024-01-01',
        to: '2026-11-27',
        page: 1,
        pageSize: 50,
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(from).not.toHaveBeenCalled();
  });
});
