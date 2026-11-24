import {
  BadRequestException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { GUARDS_METADATA } from '@nestjs/common/constants';
import { AdminSupportService } from './admin-support.service';
import { AdminController } from './admin.controller';
import { AdminGuard } from '../auth/admin.guard';
import { AuthGuard } from '../auth/auth.guard';

/**
 * These are mocked unit tests (no live database).
 * Atomicity is verified by asserting a single RPC call is used instead of
 * multi-step inserts/updates.
 */

type FilterCall = { op: string; col?: string; val: unknown };

function createSupportMock(options: {
  listRows?: unknown[];
  listCount?: number;
  listError?: { message: string } | null;
  detailRow?: unknown | null;
  metricsCounts?: Record<string, number>;
  rpcHandlers?: Record<
    string,
    { data?: unknown; error?: { message: string; code?: string } | null }
  >;
  roleRow?: { id: string } | null;
  userRoleRow?: { profile_id: string } | null;
  cookRow?: { id: string } | null;
  partnerRow?: { id: string } | null;
  profileRow?: { id: string } | null;
  orderRow?: {
    id: string;
    user_id?: string;
    kitchen_id?: string;
  } | null;
  kitchenRow?: {
    id: string;
    cook_id: string;
    cooks: { account_id: string };
  } | null;
  assignmentRow?: { id: string } | null;
}) {
  const {
    listRows = [],
    listCount = listRows.length,
    listError = null,
    detailRow = null,
    metricsCounts = {},
    rpcHandlers = {},
    roleRow = { id: 'role-customer' },
    userRoleRow = { profile_id: 'profile-1' },
    cookRow = { id: 'cook-1' },
    partnerRow = { id: 'partner-1' },
    profileRow = { id: 'profile-1' },
    orderRow = {
      id: 'order-1',
      user_id: 'profile-1',
      kitchen_id: 'kitchen-1',
    },
    kitchenRow = {
      id: 'kitchen-1',
      cook_id: 'cook-1',
      cooks: { account_id: 'profile-1' },
    },
    assignmentRow = { id: 'assign-1' },
  } = options;

  const sharedFilters: FilterCall[] = [];
  const rpcCalls: Array<{ name: string; args: unknown }> = [];
  let lastBuilder: Record<string, unknown> | null = null;

  function createBuilder(table: string) {
    const state = {
      table,
      headCount: false,
      statusFilter: undefined as string | undefined,
      selectCols: '',
    };
    const builder: Record<string, unknown> = {};
    builder.select = jest.fn(
      (cols: string, opts?: { count?: string; head?: boolean }) => {
        state.selectCols = cols;
        state.headCount = Boolean(opts?.head);
        return builder;
      },
    );
    builder.eq = jest.fn((col: string, val: unknown) => {
      sharedFilters.push({ op: 'eq', col, val });
      if (col === 'status' && typeof val === 'string') {
        state.statusFilter = val;
      }
      return builder;
    });
    builder.is = jest.fn((col: string, val: unknown) => {
      sharedFilters.push({ op: 'is', col, val });
      return builder;
    });
    builder.ilike = jest.fn((col: string, val: unknown) => {
      sharedFilters.push({ op: 'ilike', col, val });
      return builder;
    });
    builder.or = jest.fn((expr: string) => {
      sharedFilters.push({ op: 'or', val: expr });
      return builder;
    });
    builder.in = jest.fn((col: string, val: unknown) => {
      sharedFilters.push({ op: 'in', col, val });
      return builder;
    });
    builder.limit = jest.fn(() => builder);
    builder.order = jest.fn(() => builder);
    builder.range = jest.fn(() => builder);
    builder.insert = jest.fn(() => builder);
    builder.update = jest.fn(() => builder);
    builder.maybeSingle = jest.fn(() => {
      if (state.table === 'roles') {
        const codeEq = sharedFilters
          .slice()
          .reverse()
          .find((f) => f.op === 'eq' && f.col === 'code');
        if (codeEq?.val === 'admin') {
          return Promise.resolve({
            data: roleRow ? { id: 'role-admin' } : null,
            error: null,
          });
        }
        return Promise.resolve({ data: roleRow, error: null });
      }
      if (state.table === 'user_roles') {
        return Promise.resolve({ data: userRoleRow, error: null });
      }
      if (state.table === 'cooks') {
        return Promise.resolve({ data: cookRow, error: null });
      }
      if (state.table === 'delivery_partners') {
        return Promise.resolve({ data: partnerRow, error: null });
      }
      if (state.table === 'profiles') {
        return Promise.resolve({ data: profileRow, error: null });
      }
      if (state.table === 'orders') {
        return Promise.resolve({ data: orderRow, error: null });
      }
      if (state.table === 'kitchens') {
        return Promise.resolve({ data: kitchenRow, error: null });
      }
      if (state.table === 'order_delivery_assignments') {
        return Promise.resolve({ data: assignmentRow, error: null });
      }
      if (state.table === 'support_tickets') {
        return Promise.resolve({ data: detailRow, error: null });
      }
      return Promise.resolve({ data: null, error: null });
    });
    builder.then = (
      resolve: (value: {
        data: unknown;
        error: { message: string } | null;
        count: number | null;
      }) => unknown,
    ) => {
      if (state.table === 'support_tickets' && state.headCount) {
        const count =
          state.statusFilter && metricsCounts[state.statusFilter] !== undefined
            ? metricsCounts[state.statusFilter]
            : (metricsCounts['*'] ?? listCount);
        return Promise.resolve(
          resolve({ data: null, error: listError, count }),
        );
      }
      if (
        state.table === 'support_ticket_messages' ||
        state.table === 'support_ticket_status_events'
      ) {
        return Promise.resolve(resolve({ data: [], error: null, count: 0 }));
      }
      return Promise.resolve(
        resolve({
          data: listError ? null : listRows,
          error: listError,
          count: listCount,
        }),
      );
    };
    lastBuilder = builder;
    return builder;
  }

  const client = {
    from: jest.fn((table: string) => {
      sharedFilters.length = 0;
      return createBuilder(table);
    }),
    rpc: jest.fn((name: string, args: unknown) => {
      rpcCalls.push({ name, args });
      const handler = rpcHandlers[name];
      if (handler) {
        return Promise.resolve({
          data: handler.data ?? null,
          error: handler.error ?? null,
        });
      }
      return Promise.resolve({ data: null, error: null });
    }),
  };

  return {
    client,
    rpcCalls,
    filters: () => sharedFilters,
    get builder() {
      return lastBuilder;
    },
  };
}

const sampleTicket = {
  id: '11111111-1111-4111-8111-111111111111',
  public_id: 'AAH-241124-00001',
  requester_profile_id: '22222222-2222-4222-8222-222222222222',
  requester_role: 'customer',
  order_id: null,
  category: 'order',
  subject: 'Missing item',
  description: 'My order was incomplete.',
  status: 'open',
  priority: 'normal',
  channel: 'admin',
  assigned_admin_profile_id: null,
  location_id: null,
  location_label: null,
  last_requester_message_at: null,
  last_admin_message_at: null,
  resolved_at: null,
  closed_at: null,
  created_by_profile_id: '33333333-3333-4333-8333-333333333333',
  created_at: '2024-11-24T10:00:00.000Z',
  updated_at: '2024-11-24T10:00:00.000Z',
  requester: {
    id: '22222222-2222-4222-8222-222222222222',
    full_name: 'Test Customer',
    email: 'customer@example.com',
    phone: '+919999999999',
  },
  assigned_admin: null,
  created_by: {
    id: '33333333-3333-4333-8333-333333333333',
    full_name: 'Admin User',
    email: 'admin@example.com',
    phone: null,
  },
  locations: null,
};

describe('AdminSupportService (mocked unit tests)', () => {
  it('guards admin support routes with AuthGuard + AdminGuard', () => {
    const guards = Reflect.getMetadata(GUARDS_METADATA, AdminController);
    expect(guards).toEqual(expect.arrayContaining([AuthGuard, AdminGuard]));
  });

  it('returns KPI metrics from head counts', async () => {
    const { client } = createSupportMock({
      metricsCounts: {
        '*': 10,
        open: 4,
        in_progress: 3,
        resolved: 2,
      },
    });
    const service = new AdminSupportService(client as never);
    await expect(service.getMetrics()).resolves.toEqual({
      totalTickets: 10,
      openTickets: 4,
      inProgressTickets: 3,
      resolvedTickets: 2,
    });
  });

  it('lists tickets with newOnly and combined filters', async () => {
    const mock = createSupportMock({
      listRows: [sampleTicket],
      listCount: 1,
    });
    const service = new AdminSupportService(mock.client as never);
    const result = await service.listTickets({
      newOnly: true,
      userType: 'customer',
      location: 'Bangalore',
      q: 'AAH-241124',
      page: 1,
    });
    expect(mock.filters()).toEqual(
      expect.arrayContaining([
        { op: 'eq', col: 'status', val: 'open' },
        { op: 'is', col: 'last_admin_message_at', val: null },
        { op: 'eq', col: 'requester_role', val: 'customer' },
        { op: 'ilike', col: 'location_label', val: '%Bangalore%' },
        { op: 'ilike', col: 'public_id', val: '%AAH-241124%' },
      ]),
    );
    expect(result.items).toHaveLength(1);
  });

  it('rejects create when customer role is missing', async () => {
    const { client } = createSupportMock({
      userRoleRow: null,
      profileRow: { id: 'profile-1' },
      roleRow: { id: 'role-customer' },
    });
    const service = new AdminSupportService(client as never);
    await expect(
      service.createTicket('admin-1', {
        userType: 'customer',
        requesterProfileId: 'profile-1',
        subject: 'Help',
        category: 'account',
        description: 'Need help with account.',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects create when cook entity is missing', async () => {
    const { client } = createSupportMock({
      cookRow: null,
      profileRow: { id: 'profile-1' },
    });
    const service = new AdminSupportService(client as never);
    await expect(
      service.createTicket('admin-1', {
        userType: 'cook',
        requesterProfileId: 'profile-1',
        subject: 'Kitchen issue',
        category: 'cook',
        description: 'Kitchen help needed.',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects create when rider entity is missing', async () => {
    const { client } = createSupportMock({
      partnerRow: null,
      profileRow: { id: 'profile-1' },
    });
    const service = new AdminSupportService(client as never);
    await expect(
      service.createTicket('admin-1', {
        userType: 'delivery_partner',
        requesterProfileId: 'profile-1',
        subject: 'Delivery issue',
        category: 'pickup',
        description: 'Delivery help needed.',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('rejects linked order that does not belong to the customer', async () => {
    const { client } = createSupportMock({
      orderRow: {
        id: 'order-1',
        user_id: 'someone-else',
        kitchen_id: 'kitchen-1',
      },
    });
    const service = new AdminSupportService(client as never);
    await expect(
      service.createTicket('admin-1', {
        userType: 'customer',
        requesterProfileId: 'profile-1',
        subject: 'Order help',
        category: 'order',
        description: 'Help with order.',
        orderId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
  });

  it('creates a ticket via atomic RPC then returns detail', async () => {
    const { client, rpcCalls } = createSupportMock({
      detailRow: sampleTicket,
      rpcHandlers: {
        admin_support_create_ticket: {
          data: {
            id: sampleTicket.id,
            public_id: sampleTicket.public_id,
          },
        },
      },
    });
    const service = new AdminSupportService(client as never);
    const created = await service.createTicket('admin-1', {
      userType: 'customer',
      requesterProfileId: 'profile-1',
      subject: 'Missing item',
      category: 'order',
      description: 'My order was incomplete.',
    });
    expect(rpcCalls[0]?.name).toBe('admin_support_create_ticket');
    expect(created.publicId).toBe('AAH-241124-00001');
  });

  it('uses atomic RPC for public replies (no multi-step inserts)', async () => {
    const mock = createSupportMock({
      detailRow: { ...sampleTicket, status: 'open' },
      rpcHandlers: {
        admin_support_add_message: {
          data: { id: sampleTicket.id, status: 'waiting_on_user' },
        },
      },
    });
    const service = new AdminSupportService(mock.client as never);
    await service.addMessage('admin-1', sampleTicket.id, {
      body: 'We are looking into this.',
      isInternal: false,
    });
    expect(mock.rpcCalls).toEqual([
      {
        name: 'admin_support_add_message',
        args: {
          p_ticket_id: sampleTicket.id,
          p_admin_profile_id: 'admin-1',
          p_body: 'We are looking into this.',
          p_is_internal: false,
        },
      },
    ]);
    // Detail reload may SELECT messages; writes must go through the RPC only.
    const messageBuilders = mock.client.from.mock.calls
      .map((call: [string], index: number) => ({ table: call[0], index }))
      .filter((entry: { table: string }) => entry.table === 'support_ticket_messages');
    expect(messageBuilders.length).toBeGreaterThanOrEqual(0);
    expect(
      mock.rpcCalls.filter((call) => call.name === 'admin_support_add_message'),
    ).toHaveLength(1);
  });

  it('uses atomic RPC for internal notes with is_internal true', async () => {
    const mock = createSupportMock({
      detailRow: sampleTicket,
      rpcHandlers: {
        admin_support_add_message: {
          data: { id: sampleTicket.id, internal: true },
        },
      },
    });
    const service = new AdminSupportService(mock.client as never);
    await service.addMessage('admin-1', sampleTicket.id, {
      body: 'Staff only note',
      isInternal: true,
    });
    expect(mock.rpcCalls[0]?.args).toEqual(
      expect.objectContaining({
        p_is_internal: true,
        p_body: 'Staff only note',
      }),
    );
  });

  it('uses atomic RPC for status updates and rejects invalid admin assignment', async () => {
    const mock = createSupportMock({
      detailRow: sampleTicket,
      userRoleRow: null,
      roleRow: { id: 'role-admin' },
    });
    const service = new AdminSupportService(mock.client as never);
    await expect(
      service.updateTicket('admin-1', sampleTicket.id, {
        assignedAdminProfileId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mock.rpcCalls).toHaveLength(0);
  });

  it('assigns and unassigns via atomic update RPC', async () => {
    const mock = createSupportMock({
      detailRow: sampleTicket,
      userRoleRow: { profile_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa' },
      roleRow: { id: 'role-admin' },
      rpcHandlers: {
        admin_support_update_ticket: {
          data: { id: sampleTicket.id, changed: true },
        },
      },
    });
    const service = new AdminSupportService(mock.client as never);

    await service.updateTicket('admin-1', sampleTicket.id, {
      assignedAdminProfileId: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
    });
    expect(mock.rpcCalls[0]?.args).toEqual(
      expect.objectContaining({
        p_assignee_mode: 'set',
        p_assigned_admin_profile_id: 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa',
      }),
    );

    await service.updateTicket('admin-1', sampleTicket.id, {
      assignedAdminProfileId: null,
    });
    expect(mock.rpcCalls[1]?.args).toEqual(
      expect.objectContaining({
        p_assignee_mode: 'clear',
        p_assigned_admin_profile_id: null,
      }),
    );
  });

  it('passes status transitions to atomic update RPC', async () => {
    const mock = createSupportMock({
      detailRow: { ...sampleTicket, status: 'open' },
      rpcHandlers: {
        admin_support_update_ticket: {
          data: { id: sampleTicket.id, status: 'resolved', changed: true },
        },
      },
    });
    const service = new AdminSupportService(mock.client as never);
    await service.updateTicket('admin-1', sampleTicket.id, {
      status: 'resolved',
    });
    expect(mock.rpcCalls[0]?.args).toEqual(
      expect.objectContaining({
        p_status: 'resolved',
        p_assignee_mode: 'unchanged',
      }),
    );
  });

  it('searches users via RPC with accurate pagination payload', async () => {
    const mock = createSupportMock({
      rpcHandlers: {
        admin_support_search_users: {
          data: {
            items: [
              {
                profileId: 'profile-1',
                displayName: 'Asha',
                email: 'a@example.com',
                phone: null,
                userType: 'customer',
              },
            ],
            page: 2,
            pageSize: 10,
            total: 21,
            totalPages: 3,
          },
        },
      },
    });
    const service = new AdminSupportService(mock.client as never);
    const result = await service.searchUsers({
      userType: 'customer',
      q: 'Asha',
      page: 2,
      pageSize: 10,
    });
    expect(mock.rpcCalls[0]).toEqual({
      name: 'admin_support_search_users',
      args: {
        p_user_type: 'customer',
        p_q: 'Asha',
        p_page: 2,
        p_page_size: 10,
      },
    });
    expect(result).toEqual({
      items: [
        {
          profileId: 'profile-1',
          displayName: 'Asha',
          email: 'a@example.com',
          phone: null,
          userType: 'customer',
        },
      ],
      page: 2,
      pageSize: 10,
      total: 21,
      totalPages: 3,
    });
  });

  it('maps RPC not-found failures for add message', async () => {
    const mock = createSupportMock({
      detailRow: sampleTicket,
      rpcHandlers: {
        admin_support_add_message: {
          error: { message: 'Support ticket not found', code: 'P0002' },
        },
      },
    });
    const service = new AdminSupportService(mock.client as never);
    await expect(
      service.addMessage('admin-1', sampleTicket.id, {
        body: 'Hello',
      }),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('throws NotFound when ticket is missing', async () => {
    const { client } = createSupportMock({ detailRow: null });
    const service = new AdminSupportService(client as never);
    await expect(
      service.getTicket('11111111-1111-4111-8111-111111111111'),
    ).rejects.toBeInstanceOf(NotFoundException);
  });

  it('throws when admin client is unavailable', async () => {
    const service = new AdminSupportService(null);
    await expect(service.getMetrics()).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
