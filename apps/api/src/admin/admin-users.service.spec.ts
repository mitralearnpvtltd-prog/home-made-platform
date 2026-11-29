import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AdminUsersService } from './admin-users.service';
import {
  ADMIN_LEAF_PERMISSION_CODES,
  ADMIN_PERMISSION_CATALOG,
  ROLE_PERMISSION_CATALOG,
  type AdminPermissionModule,
} from './admin-permissions.catalog';
import type { CreateAdminUserDto } from './dto/admin-users.dto';

function makeCatalogRows(modules: AdminPermissionModule[]) {
  return modules.flatMap((module, index) => [
    {
      permission_code: module.code,
      label: module.label,
      parent_code: null,
      is_module: true,
      sort_order: index + 1,
    },
    ...module.submodules.map((submodule, subIndex) => ({
      permission_code: submodule.code,
      label: submodule.label,
      parent_code: module.code,
      is_module: false,
      sort_order: subIndex + 1,
    })),
  ]);
}

function makeCatalogQuery(catalogRows: ReturnType<typeof makeCatalogRows>) {
  return {
    select: jest.fn().mockReturnThis(),
    order: jest
      .fn()
      .mockReturnThis()
      .mockImplementationOnce(function (this: unknown) {
        return this;
      })
      .mockResolvedValue({ data: catalogRows, error: null }),
  };
}

function createProfileBuilder(result: {
  data?: unknown;
  error?: { code?: string; message: string } | null;
}) {
  return {
    upsert: jest.fn().mockResolvedValue({
      data: result.data ?? null,
      error: result.error ?? null,
    }),
  };
}

describe('AdminUsersService', () => {
  it('creates Auth users with the supported role and removes the account if profile setup fails', async () => {
    const deleteUser = jest.fn().mockResolvedValue({ error: null });
    const createUser = jest.fn().mockResolvedValue({
      data: { user: { id: 'new-profile-id' } },
      error: null,
    });
    const upsert = jest.fn().mockResolvedValue({
      data: null,
      error: { code: '42501', message: 'profile write failed' },
    });
    const rpc = jest.fn();
    const client = {
      auth: { admin: { createUser, deleteUser } },
      from: jest.fn(() => ({ upsert })),
      rpc,
    } as unknown as SupabaseClient;
    const service = new AdminUsersService(client);
    const dto: CreateAdminUserDto = {
      email: ' New.User@example.com ',
      phone: '9876543210',
      password: 'Strong!Passw0rd',
      roleCode: 'cook',
    };

    await expect(service.createUser('admin-profile-id', dto)).rejects.toThrow(
      'Unable to save the new user profile.',
    );

    expect(createUser).toHaveBeenCalledWith({
      email: 'new.user@example.com',
      password: dto.password,
      phone: '+919876543210',
      email_confirm: false,
      user_metadata: { phone: '+919876543210' },
    });
    expect(deleteUser).toHaveBeenCalledWith('new-profile-id');
    expect(rpc).not.toHaveBeenCalled();
  });

  it('returns a created account without exposing the password and assigns the requested existing role', async () => {
    const createUser = jest.fn().mockResolvedValue({
      data: { user: { id: 'new-profile-id' } },
      error: null,
    });
    const deleteUser = jest.fn();
    const upsert = jest.fn().mockResolvedValue({ error: null });
    const rpc = jest.fn().mockResolvedValue({ data: true, error: null });
    const client = {
      auth: { admin: { createUser, deleteUser } },
      from: jest.fn(() => ({ upsert })),
      rpc,
    } as unknown as SupabaseClient;
    const service = new AdminUsersService(client);

    const result = await service.createUser('admin-profile-id', {
      email: 'new.user@example.com',
      phone: '9876543210',
      password: 'Strong!Passw0rd',
      roleCode: 'delivery_partner',
    });

    expect(rpc).toHaveBeenCalledWith('admin_assign_supported_role', {
      p_actor_profile_id: 'admin-profile-id',
      p_target_profile_id: 'new-profile-id',
      p_role_code: 'delivery_partner',
    });
    expect(result).toEqual({
      id: 'new-profile-id',
      email: 'new.user@example.com',
      phone: '+919876543210',
      role: { code: 'delivery_partner', label: 'Rider' },
    });
    expect(result).not.toHaveProperty('password');
    expect(deleteUser).not.toHaveBeenCalled();
  });

  it('rejects protected Admin assignment before calling the database', async () => {
    const rpc = jest.fn();
    const service = new AdminUsersService({
      rpc,
    } as unknown as SupabaseClient);

    await expect(
      service.assignRole('admin-profile-id', 'target-profile-id', 'admin'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('passes the interceptor started ID through the role-assignment RPC', async () => {
    const rpc = jest.fn().mockResolvedValue({
      data: { assigned: true, auditOutcomeRecorded: true },
      error: null,
    });
    const service = new AdminUsersService({
      rpc,
    } as unknown as SupabaseClient);

    await expect(
      service.assignRole(
        'admin-profile-id',
        'target-profile-id',
        'cook',
        'started-event-id',
      ),
    ).resolves.toEqual({
      assigned: true,
      roleCode: 'cook',
      auditOutcomeRecorded: true,
    });
    expect(rpc).toHaveBeenCalledWith('admin_assign_supported_role', {
      p_actor_profile_id: 'admin-profile-id',
      p_target_profile_id: 'target-profile-id',
      p_role_code: 'cook',
      p_audit_started_event_id: 'started-event-id',
    });
  });

  it('rolls back the newly created Auth account when role assignment fails', async () => {
    const createUser = jest.fn().mockResolvedValue({
      data: { user: { id: 'new-profile-id' } },
      error: null,
    });
    const deleteUser = jest.fn().mockResolvedValue({ error: null });
    const upsert = jest.fn().mockResolvedValue({ error: null });
    const rpc = jest.fn().mockResolvedValue({
      data: null,
      error: {
        code: 'P0001',
        message: 'An existing administrator assignment is required',
      },
    });
    const client = {
      auth: { admin: { createUser, deleteUser } },
      from: jest.fn(() => ({ upsert })),
      rpc,
    } as unknown as SupabaseClient;
    const service = new AdminUsersService(client);

    await expect(
      service.createUser('admin-profile-id', {
        email: 'new.user@example.com',
        phone: '9876543210',
        password: 'Strong!Passw0rd',
        roleCode: 'customer',
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(deleteUser).toHaveBeenCalledWith('new-profile-id');
  });

  it('rejects protected or invalid permissions without saving them', async () => {
    const rpc = jest.fn();
    const service = new AdminUsersService({
      rpc,
    } as unknown as SupabaseClient);

    await expect(
      service.saveRolePermissions('admin-profile-id', 'admin', [], 'started-id'),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      service.saveRolePermissions(
        'admin-profile-id',
        'cook',
        ['not.a.permission'],
        'started-id',
      ),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(rpc).not.toHaveBeenCalled();
  });

  it('saves non-admin role permissions through the audited database function', async () => {
    const rpc = jest.fn().mockResolvedValue({
      data: { changedPermissions: 1, auditOutcomeRecorded: true },
      error: null,
    });
    const service = new AdminUsersService({
      rpc,
    } as unknown as SupabaseClient);

    await expect(
      service.saveRolePermissions('admin-profile-id', 'cook', [
        'home_chef_management.applications',
      ], 'started-id'),
    ).resolves.toEqual({
      roleCode: 'cook',
      changedPermissions: 1,
      auditOutcomeRecorded: true,
    });
    expect(rpc).toHaveBeenCalledWith('admin_save_role_permissions', {
      p_actor_profile_id: 'admin-profile-id',
      p_role_code: 'cook',
      p_permission_codes: ['home_chef_management.applications'],
      p_audit_started_event_id: 'started-id',
    });
  });

  it('only assigns Customer permission codes to Customer and rejects Admin codes for Customer', async () => {
    const rpc = jest.fn().mockResolvedValue({
      data: { changedPermissions: 1, auditOutcomeRecorded: true },
      error: null,
    });
    const catalogQuery = makeCatalogQuery(makeCatalogRows(ROLE_PERMISSION_CATALOG));
    const service = new AdminUsersService({
      from: jest.fn(() => catalogQuery),
      rpc,
    } as unknown as SupabaseClient);

    await expect(
      service.saveRolePermissions('admin-profile-id', 'customer', [
        'customer_orders.view_own_orders',
      ], 'started-id'),
    ).resolves.toEqual({
      roleCode: 'customer',
      changedPermissions: 1,
      auditOutcomeRecorded: true,
    });
    await expect(
      service.saveRolePermissions('admin-profile-id', 'customer', [
        'order_management.all_orders',
      ], 'started-id'),
    ).rejects.toThrow('Customer role may only receive Customer permissions.');
    await expect(
      service.saveRolePermissions('admin-profile-id', 'cook', [
        'customer_orders.view_own_orders',
      ], 'started-id'),
    ).rejects.toThrow(
      'Customer permissions may only be assigned to the Customer role.',
    );
    expect(rpc).toHaveBeenCalledTimes(1);
  });

  it('passes independent started-event IDs for simultaneous saves to the same role', async () => {
    const rpc = jest.fn().mockResolvedValue({
      data: { changedPermissions: 1, auditOutcomeRecorded: true },
      error: null,
    });
    const service = new AdminUsersService({
      rpc,
    } as unknown as SupabaseClient);

    await Promise.all([
      service.saveRolePermissions(
        'admin-profile-id',
        'cook',
        ['home_chef_management.applications'],
        'started-event-a',
      ),
      service.saveRolePermissions(
        'admin-profile-id',
        'cook',
        ['home_chef_management.all_home_chefs'],
        'started-event-b',
      ),
    ]);

    expect(rpc).toHaveBeenCalledTimes(2);
    expect(rpc.mock.calls.map((call) => call[1].p_audit_started_event_id)).toEqual([
      'started-event-a',
      'started-event-b',
    ]);
  });

  it('reads recent role permission and assignment history', async () => {
    const historyRows = [
      {
        id: 'history-id',
        change_type: 'permission_granted',
        role_code: 'cook',
        permission_code: 'home_chef_management.applications',
      },
    ];
    const query = {
      select: jest.fn().mockReturnThis(),
      eq: jest.fn().mockReturnThis(),
      order: jest.fn().mockReturnThis(),
      limit: jest.fn().mockResolvedValue({ data: historyRows, error: null }),
    };
    const service = new AdminUsersService({
      from: jest.fn(() => query),
    } as unknown as SupabaseClient);

    await expect(service.listPermissionHistory('cook')).resolves.toEqual(
      historyRows,
    );
    expect(query.eq).toHaveBeenCalledWith('role_code', 'cook');
    expect(query.limit).toHaveBeenCalledWith(100);
  });

  it('lists profiles with existing supported role assignments and pagination', async () => {
    const profileQuery = {
      select: jest.fn().mockReturnThis(),
      order: jest.fn().mockReturnThis(),
      range: jest.fn().mockResolvedValue({
        data: [
          {
            id: 'profile-id',
            full_name: 'Home Chef',
            email: 'chef@example.com',
            phone: '+919876543210',
            created_at: '2026-01-01T00:00:00.000Z',
            user_roles: [
              { role: [{ code: 'cook', name: 'Home Chef' }] },
              { role: [{ code: 'unlisted_role', name: 'Unlisted' }] },
            ],
          },
        ],
        count: 1,
        error: null,
      }),
    };
    const service = new AdminUsersService({
      from: jest.fn(() => profileQuery),
    } as unknown as SupabaseClient);

    await expect(service.listUsers({ page: 2, pageSize: 5 })).resolves.toEqual({
      items: [
        {
          id: 'profile-id',
          fullName: 'Home Chef',
          email: 'chef@example.com',
          phone: '+919876543210',
          createdAt: '2026-01-01T00:00:00.000Z',
          roles: [{ code: 'cook', label: 'Home Chef' }],
        },
      ],
      page: 2,
      pageSize: 5,
      total: 1,
    });
    expect(profileQuery.range).toHaveBeenCalledWith(5, 9);
  });

  it('returns least-privilege permissions for the four existing roles', async () => {
    const roles = [
      { id: 'admin-id', code: 'admin', name: 'Admin' },
      { id: 'cook-id', code: 'cook', name: 'Home Chef' },
      {
        id: 'rider-id',
        code: 'delivery_partner',
        name: 'Delivery Partner',
      },
      { id: 'customer-id', code: 'customer', name: 'Customer' },
    ];
    const catalogRows = ROLE_PERMISSION_CATALOG.flatMap((module, index) => [
      {
        permission_code: module.code,
        label: module.label,
        parent_code: null,
        is_module: true,
        sort_order: index + 1,
      },
      ...module.submodules.map((submodule, subIndex) => ({
        permission_code: submodule.code,
        label: submodule.label,
        parent_code: module.code,
        is_module: false,
        sort_order: subIndex + 1,
      })),
    ]);

    const rolesQuery = {
      select: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({ data: roles, error: null }),
    };
    const catalogQuery = {
      select: jest.fn().mockReturnThis(),
      order: jest
        .fn()
        .mockReturnThis()
        .mockImplementationOnce(function (this: unknown) {
          return this;
        })
        .mockResolvedValue({ data: catalogRows, error: null }),
    };
    const permissionsForModules = (moduleCodes: string[]) =>
      ROLE_PERMISSION_CATALOG.filter((module) =>
        moduleCodes.includes(module.code),
      ).flatMap((module) =>
        module.submodules.map((submodule) => submodule.code),
      );
    const permissionsByRole: Record<string, string[]> = {
      admin: Array.from(ADMIN_LEAF_PERMISSION_CODES),
      cook: permissionsForModules([
        'home_chef_management',
        'food_menu_management',
      ]),
      delivery_partner: permissionsForModules([
        'rider_management',
        'delivery_location_tracking',
      ]),
      customer: [],
    };
    const roleIds = Object.fromEntries(
      roles.map((role) => [role.code, role.id]),
    );
    const assignmentsQuery = {
      select: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({
        data: Object.entries(permissionsByRole).flatMap(([roleCode, codes]) =>
          codes.map((permissionCode) => ({
            role_id: roleIds[roleCode],
            permission_code: permissionCode,
          })),
        ),
        error: null,
      }),
    };
    const client = {
      from: jest
        .fn()
        .mockReturnValueOnce(rolesQuery)
        .mockReturnValueOnce(catalogQuery)
        .mockReturnValueOnce(assignmentsQuery),
    } as unknown as SupabaseClient;
    const service = new AdminUsersService(client);

    const result = await service.listRolePermissions();

    expect(result.customerPermissionsAvailable).toBe(true);
    expect(result.roles.map((role) => role.code)).toEqual([
      'admin',
      'cook',
      'delivery_partner',
      'customer',
    ]);
    for (const role of result.roles) {
      expect(role.permissionCodes).toEqual(permissionsByRole[role.code]);
    }
    expect(result.roles.find((role) => role.code === 'admin')).toMatchObject({
      label: 'Admin',
      protected: true,
    });
    expect(result.modules).toHaveLength(17);
  });

  it('loads the original 14-module catalogue when Customer catalogue rows are absent', async () => {
    const rolesQuery = {
      select: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({
        data: [
          { id: 'admin-id', code: 'admin', name: 'Admin' },
          { id: 'cook-id', code: 'cook', name: 'Home Chef' },
          { id: 'rider-id', code: 'delivery_partner', name: 'Rider' },
          { id: 'customer-id', code: 'customer', name: 'Customer' },
        ],
        error: null,
      }),
    };
    const catalogQuery = makeCatalogQuery(
      makeCatalogRows(ADMIN_PERMISSION_CATALOG),
    );
    const roleIds = {
      admin: 'admin-id',
      cook: 'cook-id',
      delivery_partner: 'rider-id',
      customer: 'customer-id',
    };
    const assignmentsQuery = {
      select: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({
        data: [
          {
            role_id: roleIds.admin,
            permission_code: 'user_management.roles_permissions',
          },
          {
            role_id: roleIds.cook,
            permission_code: 'home_chef_management.applications',
          },
          {
            role_id: roleIds.delivery_partner,
            permission_code: 'rider_management.all_riders',
          },
        ],
        error: null,
      }),
    };
    const service = new AdminUsersService({
      from: jest
        .fn()
        .mockReturnValueOnce(rolesQuery)
        .mockReturnValueOnce(catalogQuery)
        .mockReturnValueOnce(assignmentsQuery),
    } as unknown as SupabaseClient);

    const result = await service.listRolePermissions();

    expect(result.customerPermissionsAvailable).toBe(false);
    expect(result.modules.map((module) => module.code)).toEqual(
      ADMIN_PERMISSION_CATALOG.map((module) => module.code),
    );
    expect(result.modules).toHaveLength(14);
    expect(result.roles.find((role) => role.code === 'admin')?.permissionCodes)
      .toEqual(['user_management.roles_permissions']);
    expect(result.roles.find((role) => role.code === 'cook')?.permissionCodes)
      .toEqual(['home_chef_management.applications']);
    expect(
      result.roles.find((role) => role.code === 'delivery_partner')
        ?.permissionCodes,
    ).toEqual(['rider_management.all_riders']);
  });

  it('rejects partial Customer catalogue data instead of treating it as the legacy catalogue', async () => {
    const rolesQuery = {
      select: jest.fn().mockReturnThis(),
      in: jest.fn().mockResolvedValue({
        data: [
          { id: 'admin-id', code: 'admin', name: 'Admin' },
          { id: 'cook-id', code: 'cook', name: 'Home Chef' },
          { id: 'rider-id', code: 'delivery_partner', name: 'Rider' },
          { id: 'customer-id', code: 'customer', name: 'Customer' },
        ],
        error: null,
      }),
    };
    const partialRows = [
      ...makeCatalogRows(ADMIN_PERMISSION_CATALOG),
      ...makeCatalogRows(ROLE_PERMISSION_CATALOG.slice(-1)),
    ];
    const catalogQuery = makeCatalogQuery(partialRows);
    const service = new AdminUsersService({
      from: jest.fn().mockReturnValueOnce(rolesQuery).mockReturnValueOnce(catalogQuery),
    } as unknown as SupabaseClient);

    await expect(service.listRolePermissions()).rejects.toThrow(
      'The permission catalogue is incomplete; access is unavailable.',
    );
  });

  it('does not save Customer permissions until the complete Customer catalogue exists', async () => {
    const rpc = jest.fn();
    const catalogQuery = makeCatalogQuery(
      makeCatalogRows(ADMIN_PERMISSION_CATALOG),
    );
    const service = new AdminUsersService({
      from: jest.fn(() => catalogQuery),
      rpc,
    } as unknown as SupabaseClient);

    await expect(
      service.saveRolePermissions('admin-profile-id', 'customer', [
        'customer_orders.view_own_orders',
      ], 'started-id'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    expect(rpc).not.toHaveBeenCalled();
  });
});
