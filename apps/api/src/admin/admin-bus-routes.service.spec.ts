import {
  BadRequestException,
  ConflictException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AdminBusRoutesService } from './admin-bus-routes.service';
import { AdminController } from './admin.controller';
import { AdminGuard } from '../auth/admin.guard';
import { AuthGuard } from '../auth/auth.guard';

const fromLoc = {
  id: '11111111-1111-4111-8111-111111111111',
  name: 'Anand Rao Circle',
  city: 'Bengaluru',
  state: 'Karnataka',
  location_type: 'from_locality',
};

const toLoc = {
  id: '22222222-2222-4222-8222-222222222222',
  name: 'Mysore',
  city: 'Mysuru',
  state: 'Karnataka',
  location_type: 'to_destination',
};

const routeRow = {
  id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
  name: 'Bangalore → Mysore',
  bus_number: 'KA 01 AB 1234',
  status: 'active',
  created_at: '2026-11-24T10:00:00.000Z',
  updated_at: '2026-11-24T10:00:00.000Z',
  from_location_id: fromLoc.id,
  to_location_id: toLoc.id,
  from_location: fromLoc,
  to_location: toLoc,
};

function createMock(options: {
  routeRows?: unknown[];
  routeCount?: number;
  routeError?: { message: string } | null;
  locations?: Array<{ id: string; location_type: string }>;
  tripCount?: number;
  tripRows?: unknown[];
  writeError?: { message: string } | null;
  deleteError?: { message: string } | null;
  counts?: Record<string, number>;
}) {
  const {
    routeRows = [routeRow],
    routeCount = routeRows.length,
    routeError = null,
    locations = [
      { id: fromLoc.id, location_type: 'from_locality' },
      { id: toLoc.id, location_type: 'to_destination' },
    ],
    tripCount = 0,
    tripRows = [],
    writeError = null,
    deleteError = null,
    counts = {
      bus_routes: 3,
      bus_routes_active: 2,
      bus_routes_inactive: 1,
      trips_cancelled: 4,
    },
  } = options;

  const filters: Array<{ table: string; op: string; col?: string; val: unknown }> =
    [];

  return {
    filters,
    client: {
      from: jest.fn((table: string) => {
        const builder: Record<string, unknown> = {};
        let headCount = false;
        let statusFilter: string | null = null;

        builder.select = jest.fn((_cols?: string, opts?: { count?: string; head?: boolean }) => {
          headCount = Boolean(opts?.head);
          return builder;
        });
        builder.eq = jest.fn((col: string, val: string) => {
          filters.push({ table, op: 'eq', col, val });
          if (col === 'status') statusFilter = val;
          return builder;
        });
        builder.ilike = jest.fn((col: string, val: string) => {
          filters.push({ table, op: 'ilike', col, val });
          return builder;
        });
        builder.in = jest.fn((col: string, val: string[]) => {
          filters.push({ table, op: 'in', col, val });
          return builder;
        });
        builder.gte = jest.fn((col: string, val: string) => {
          filters.push({ table, op: 'gte', col, val });
          return builder;
        });
        builder.lte = jest.fn((col: string, val: string) => {
          filters.push({ table, op: 'lte', col, val });
          return builder;
        });
        builder.order = jest.fn(() => builder);
        builder.range = jest.fn(() => builder);
        builder.insert = jest.fn(() => builder);
        builder.update = jest.fn(() => builder);
        builder.delete = jest.fn(() => builder);
        builder.single = jest.fn(() =>
          Promise.resolve({
            data: writeError ? null : routeRow,
            error: writeError,
          }),
        );
        builder.maybeSingle = jest.fn(() =>
          Promise.resolve({
            data: routeError ? null : routeRows[0] ?? null,
            error: routeError,
          }),
        );
        builder.then = (
          onFulfilled?: (value: unknown) => unknown,
          onRejected?: (reason: unknown) => unknown,
        ) => {
          if (table === 'locations') {
            return Promise.resolve({
              data: locations,
              error: null,
            }).then(onFulfilled, onRejected);
          }
          if (headCount) {
            let countVal = 0;
            if (table === 'bus_routes') {
              if (statusFilter === 'active') countVal = counts.bus_routes_active ?? 0;
              else if (statusFilter === 'inactive') {
                countVal = counts.bus_routes_inactive ?? 0;
              } else countVal = counts.bus_routes ?? 0;
            } else if (table === 'trips') {
              if (statusFilter === 'cancelled') {
                countVal = counts.trips_cancelled ?? 0;
              } else if (filters.some((f) => f.col === 'bus_route_id')) {
                countVal = tripCount;
              } else countVal = tripRows.length;
            }
            return Promise.resolve({
              data: null,
              error: null,
              count: countVal,
            }).then(onFulfilled, onRejected);
          }
          if (table === 'trips') {
            return Promise.resolve({
              data: tripRows,
              error: null,
              count: tripRows.length,
            }).then(onFulfilled, onRejected);
          }
          if (table === 'bus_routes' && deleteError) {
            return Promise.resolve({
              data: null,
              error: deleteError,
            }).then(onFulfilled, onRejected);
          }
          return Promise.resolve({
            data: routeError ? null : routeRows,
            error: routeError,
            count: routeError ? null : routeCount,
          }).then(onFulfilled, onRejected);
        };
        return builder;
      }),
    },
  };
}

describe('AdminBusRoutesService', () => {
  it('returns route metrics including cancelled trips', async () => {
    const mock = createMock({});
    const service = new AdminBusRoutesService(mock.client as never);
    const metrics = await service.getMetrics();
    expect(metrics).toEqual({
      totalRoutes: 3,
      activeRoutes: 2,
      inactiveRoutes: 1,
      cancelledTrips: 4,
    });
  });

  it('lists routes with name/busNumber filters escaped', async () => {
    const mock = createMock({});
    const service = new AdminBusRoutesService(mock.client as never);
    const result = await service.listRoutes({
      name: 'Bang%_lore',
      busNumber: 'KA%01',
      status: 'active',
    });
    expect(result.total).toBe(1);
    expect(result.items[0]?.busNumber).toBe('KA 01 AB 1234');
    expect(mock.filters).toContainEqual({
      table: 'bus_routes',
      op: 'ilike',
      col: 'name',
      val: '%Bang\\%\\_lore%',
    });
  });

  it('rejects identical origin and destination', async () => {
    const mock = createMock({});
    const service = new AdminBusRoutesService(mock.client as never);
    await expect(
      service.createRoute({
        name: 'Same',
        fromLocationId: fromLoc.id,
        toLocationId: fromLoc.id,
        busNumber: 'KA 01 AB 1234',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects wrong location types', async () => {
    const mock = createMock({
      locations: [
        { id: fromLoc.id, location_type: 'to_destination' },
        { id: toLoc.id, location_type: 'to_destination' },
      ],
    });
    const service = new AdminBusRoutesService(mock.client as never);
    await expect(
      service.createRoute({
        name: 'Bad',
        fromLocationId: fromLoc.id,
        toLocationId: toLoc.id,
        busNumber: 'KA 01 AB 1234',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('blocks delete when trips reference the route', async () => {
    const mock = createMock({ tripCount: 2 });
    const service = new AdminBusRoutesService(mock.client as never);
    await expect(service.deleteRoute(routeRow.id)).rejects.toBeInstanceOf(
      ConflictException,
    );
  });

  it('deletes when no trips exist', async () => {
    const mock = createMock({ tripCount: 0 });
    const service = new AdminBusRoutesService(mock.client as never);
    await expect(service.deleteRoute(routeRow.id)).resolves.toEqual({
      id: routeRow.id,
      deleted: true,
    });
  });

  it('lists cancelled trips for the Cancelled tab', async () => {
    const mock = createMock({
      tripRows: [
        {
          id: 'tttttttt-tttt-4ttt-8ttt-tttttttttttt',
          bus_route_id: routeRow.id,
          service_date: '2026-11-20',
          status: 'cancelled',
          notes: null,
          created_at: '2026-11-20T08:00:00.000Z',
          updated_at: '2026-11-20T08:00:00.000Z',
          bus_routes: {
            id: routeRow.id,
            name: routeRow.name,
            bus_number: routeRow.bus_number,
            status: 'active',
          },
        },
      ],
    });
    const service = new AdminBusRoutesService(mock.client as never);
    const result = await service.listTrips({ status: 'cancelled' });
    expect(result.total).toBe(1);
    expect(result.items[0]?.status).toBe('cancelled');
    expect(result.items[0]?.route?.name).toBe('Bangalore → Mysore');
  });

  it('throws 404 when route is missing', async () => {
    const mock = createMock({ routeRows: [] });
    const service = new AdminBusRoutesService(mock.client as never);
    await expect(service.getRoute(routeRow.id)).rejects.toBeInstanceOf(
      NotFoundException,
    );
  });

  it('surfaces permission errors as 503 with migration hint', async () => {
    const mock = createMock({
      writeError: { message: 'permission denied for table bus_routes' },
    });
    const service = new AdminBusRoutesService(mock.client as never);
    await expect(
      service.createRoute({
        name: 'Bangalore → Mysore',
        fromLocationId: fromLoc.id,
        toLocationId: toLoc.id,
        busNumber: 'KA 01 AB 1234',
      }),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});

describe('AdminController bus-routes guards (metadata)', () => {
  it('keeps AuthGuard and AdminGuard on the controller', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, AdminController) as
      | unknown[]
      | undefined;
    expect(guards).toEqual(expect.arrayContaining([AuthGuard, AdminGuard]));
  });
});
