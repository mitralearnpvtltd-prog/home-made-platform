import {
  ExecutionContext,
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import {
  CUSTOMER_PERMISSION_ACCESS_MODE_METADATA_KEY,
  CUSTOMER_PERMISSION_METADATA_KEY,
  CUSTOMER_PERMISSION_REQUIRE_ROLLOUT_METADATA_KEY,
  CUSTOMER_PERMISSION_STRICT_ROLE_METADATA_KEY,
  CustomerPermissionGuard,
  EXISTING_ENFORCED_CUSTOMER_PERMISSION_CODES,
} from './customer-permission.guard';

type GuardOptions = {
  assignedRoleCodes?: string[];
  grantedPermissions?: string[];
  rolesError?: { message: string } | null;
  assignmentsError?: { message: string } | null;
  grantsError?: { message: string } | null;
  statusError?: { message: string } | null;
  deactivatedAt?: string | null;
  permissionCode?: string | undefined;
  rolloutCodes?: string[];
  accessMode?: 'authenticated' | 'public';
  authenticated?: boolean;
  requireCustomerRole?: boolean;
  requireRolloutEnabled?: boolean;
  requestMethod?: string;
  requestBody?: unknown;
};

type FluentQuery = {
  select: jest.Mock;
  eq: jest.Mock;
  in: jest.Mock;
  maybeSingle: jest.Mock;
};

function createGuard(options: GuardOptions = {}) {
  const roles = [
    { id: 'role-admin', code: 'admin' },
    { id: 'role-cook', code: 'cook' },
    { id: 'role-rider', code: 'delivery_partner' },
    { id: 'role-customer', code: 'customer' },
  ];
  const roleIdsByCode = new Map(roles.map((role) => [role.code, role.id]));
  const assignedRoleIds = (options.assignedRoleCodes ?? ['customer'])
    .map((code) => roleIdsByCode.get(code))
    .filter((id): id is string => Boolean(id));
  const profileFilters: Array<[string, unknown]> = [];
  const grantFilters: Array<[string, unknown]> = [];

  const rolesQuery = {
    select: jest.fn().mockReturnThis(),
    in: jest.fn().mockResolvedValue({
      data: options.rolesError ? null : roles,
      error: options.rolesError ?? null,
    }),
  };
  const assignmentsQuery: FluentQuery = {
    select: jest.fn(),
    eq: jest.fn(),
    in: jest.fn(),
    maybeSingle: jest.fn(),
  };
  assignmentsQuery.select.mockReturnValue(assignmentsQuery);
  assignmentsQuery.eq.mockImplementation(
    (column: string, value: unknown): FluentQuery => {
      profileFilters.push([column, value]);
      return assignmentsQuery;
    },
  );
  assignmentsQuery.in.mockResolvedValue({
      data: options.assignmentsError
        ? null
        : assignedRoleIds.map((role_id) => ({ role_id })),
      error: options.assignmentsError ?? null,
    });
  const grantsQuery: FluentQuery = {
    select: jest.fn(),
    eq: jest.fn(),
    in: jest.fn(),
    maybeSingle: jest.fn(),
  };
  const statusQuery: FluentQuery = {
    select: jest.fn(),
    eq: jest.fn(),
    in: jest.fn(),
    maybeSingle: jest.fn(),
  };
  statusQuery.select.mockReturnValue(statusQuery);
  statusQuery.eq.mockReturnValue(statusQuery);
  statusQuery.maybeSingle.mockResolvedValue({
    data: options.statusError
      ? null
      : options.deactivatedAt
        ? { deactivated_at: options.deactivatedAt }
        : null,
    error: options.statusError ?? null,
  });
  grantsQuery.select.mockReturnValue(grantsQuery);
  grantsQuery.eq.mockImplementation(
    (column: string, value: unknown): FluentQuery => {
      grantFilters.push([column, value]);
      return grantsQuery;
    },
  );
  grantsQuery.maybeSingle.mockImplementation(async () => {
      const requestedCode = grantFilters.find(
        ([name]) => name === 'permission_code',
      )?.[1];
      const granted = (options.grantedPermissions ?? [
        'customer_orders.view_own_orders',
      ]).includes(String(requestedCode));

      return {
        data:
          !options.grantsError && granted
            ? { permission_code: requestedCode }
            : null,
        error: options.grantsError ?? null,
      };
    });
  const adminClient = {
    from: jest.fn((table: string) => {
      if (table === 'roles') return rolesQuery;
      if (table === 'user_roles') return assignmentsQuery;
      if (table === 'admin_role_permissions') return grantsQuery;
      if (table === 'customer_account_deactivations') return statusQuery;
      throw new Error(`Unexpected table: ${table}`);
    }),
  };
  const reflector = new Reflector();
  jest
    .spyOn(reflector, 'getAllAndOverride')
    .mockImplementation((metadataKey: unknown) => {
      if (metadataKey === CUSTOMER_PERMISSION_METADATA_KEY) {
        return options.permissionCode === undefined
          ? 'customer_orders.view_own_orders'
          : options.permissionCode;
      }
      if (metadataKey === CUSTOMER_PERMISSION_ACCESS_MODE_METADATA_KEY) {
        return options.accessMode;
      }
      if (metadataKey === CUSTOMER_PERMISSION_STRICT_ROLE_METADATA_KEY) {
        return options.requireCustomerRole ?? false;
      }
      if (metadataKey === CUSTOMER_PERMISSION_REQUIRE_ROLLOUT_METADATA_KEY) {
        return options.requireRolloutEnabled ?? false;
      }
      return undefined;
    });
  const configService = {
    get: jest.fn((key: string) =>
      key === 'customerPermissionRolloutCodes'
        ? options.rolloutCodes ?? []
        : undefined,
    ),
  };
  const guard = new CustomerPermissionGuard(
    reflector,
    adminClient as never,
    configService as never,
  );
  const request = {
    authUser:
      options.authenticated === false ? undefined : { id: 'customer-a' },
    params: { userId: 'customer-b' },
    query: { userId: 'customer-b' },
    body: options.requestBody ?? { userId: 'customer-b' },
    method: options.requestMethod,
  };
  const context = {
    getHandler: jest.fn(),
    getClass: jest.fn(),
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;

  return {
    guard,
    context,
    profileFilters,
    grantFilters,
    adminClient,
    configService,
  };
}

describe('CustomerPermissionGuard', () => {
  it('checks role assignment and permission using only the verified token identity', async () => {
    const mock = createGuard();

    await expect(mock.guard.canActivate(mock.context)).resolves.toBe(true);

    expect(mock.profileFilters).toContainEqual(['profile_id', 'customer-a']);
    expect(mock.grantFilters).toContainEqual([
      'permission_code',
      'customer_orders.view_own_orders',
    ]);
  });

  it('denies a Customer when the role permission is not granted', async () => {
    const mock = createGuard({ grantedPermissions: [] });

    await expect(mock.guard.canActivate(mock.context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('keeps all seven existing permission checks enforced when rollout codes are empty', async () => {
    for (const permissionCode of EXISTING_ENFORCED_CUSTOMER_PERMISSION_CODES) {
      const mock = createGuard({
        permissionCode,
        grantedPermissions: [],
        rolloutCodes: [],
      });

      await expect(
        mock.guard.canActivate(mock.context),
      ).rejects.toBeInstanceOf(ForbiddenException);
      expect(mock.grantFilters).toContainEqual([
        'permission_code',
        permissionCode,
      ]);
    }
  });

  it('allows a future authenticated permission through while its rollout is disabled', async () => {
    const mock = createGuard({
      permissionCode: 'customer_orders.browse_kitchens',
      grantedPermissions: [],
      rolloutCodes: [],
    });

    await expect(mock.guard.canActivate(mock.context)).resolves.toBe(true);
    expect(mock.adminClient.from).not.toHaveBeenCalled();
  });

  it('blocks new endpoints until their permission rollout is explicitly enabled', async () => {
    const mock = createGuard({
      permissionCode: 'customer_profile_management.manage_delivery_addresses',
      requireCustomerRole: true,
      requireRolloutEnabled: true,
    });

    await expect(mock.guard.canActivate(mock.context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(mock.adminClient.from).not.toHaveBeenCalled();
  });

  it('does not let legacy roles use Customer-only endpoints', async () => {
    const mock = createGuard({
      permissionCode: 'customer_orders.reorder',
      assignedRoleCodes: ['admin'],
      grantedPermissions: ['customer_orders.reorder'],
      rolloutCodes: ['customer_orders.reorder'],
      requireCustomerRole: true,
      requireRolloutEnabled: true,
    });

    await expect(mock.guard.canActivate(mock.context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('blocks deactivated Customer accounts on protected routes regardless of account permission rollout', async () => {
    const mock = createGuard({
      permissionCode: 'customer_orders.view_own_orders',
      deactivatedAt: '2026-01-01T00:00:00.000Z',
    });

    await expect(mock.guard.canActivate(mock.context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(mock.adminClient.from).toHaveBeenCalledWith(
      'customer_account_deactivations',
    );
  });

  it('fails closed when Customer deactivation state cannot be verified', async () => {
    const mock = createGuard({
      statusError: { message: 'status table unavailable' },
    });

    await expect(mock.guard.canActivate(mock.context)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('allows only the explicit reactivation action for a deactivated Customer', async () => {
    const mock = createGuard({
      permissionCode: 'customer_profile_management.manage_account',
      rolloutCodes: ['customer_profile_management.manage_account'],
      grantedPermissions: ['customer_profile_management.manage_account'],
      deactivatedAt: '2026-01-01T00:00:00.000Z',
      requireCustomerRole: true,
      requireRolloutEnabled: true,
      requestMethod: 'PATCH',
      requestBody: { action: 'reactivate' },
    });

    await expect(mock.guard.canActivate(mock.context)).resolves.toBe(true);
    expect(mock.adminClient.from).toHaveBeenCalledWith('customer_account_deactivations');
  });

  it('blocks account status reads and deactivation requests after deactivation', async () => {
    for (const [requestMethod, requestBody] of [
      ['GET', undefined],
      ['PATCH', { action: 'deactivate' }],
    ] as const) {
      const mock = createGuard({
        permissionCode: 'customer_profile_management.manage_account',
        rolloutCodes: ['customer_profile_management.manage_account'],
        grantedPermissions: ['customer_profile_management.manage_account'],
        deactivatedAt: '2026-01-01T00:00:00.000Z',
        requireCustomerRole: true,
        requireRolloutEnabled: true,
        requestMethod,
        requestBody,
      });

      await expect(mock.guard.canActivate(mock.context)).rejects.toBeInstanceOf(
        ForbiddenException,
      );
    }
  });

  it('preserves non-Customer role behavior without querying Customer status', async () => {
    const mock = createGuard({
      assignedRoleCodes: ['admin'],
      grantedPermissions: [],
    });

    await expect(mock.guard.canActivate(mock.context)).resolves.toBe(true);
    expect(mock.adminClient.from).not.toHaveBeenCalledWith(
      'customer_account_deactivations',
    );
  });

  it('enforces a future permission after its code is explicitly enabled', async () => {
    const mock = createGuard({
      permissionCode: 'customer_orders.browse_kitchens',
      grantedPermissions: [],
      rolloutCodes: ['customer_orders.browse_kitchens'],
    });

    await expect(mock.guard.canActivate(mock.context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('allows a future permission only when explicitly enabled and granted', async () => {
    const mock = createGuard({
      permissionCode: 'customer_orders.browse_kitchens',
      grantedPermissions: ['customer_orders.browse_kitchens'],
      rolloutCodes: ['customer_orders.browse_kitchens'],
    });

    await expect(mock.guard.canActivate(mock.context)).resolves.toBe(true);
    expect(mock.grantFilters).toContainEqual([
      'permission_code',
      'customer_orders.browse_kitchens',
    ]);
  });

  it('preserves public access while a future public permission is disabled or enabled', async () => {
    for (const rolloutCodes of [
      [],
      ['customer_orders.browse_kitchens'],
    ]) {
      const mock = createGuard({
        permissionCode: 'customer_orders.browse_kitchens',
        accessMode: 'public',
        authenticated: false,
        rolloutCodes,
      });

      await expect(mock.guard.canActivate(mock.context)).resolves.toBe(true);
      expect(mock.adminClient.from).not.toHaveBeenCalled();
    }
  });

  it('requires authentication for staged authenticated routes even before permission rollout', async () => {
    const mock = createGuard({
      permissionCode: 'customer_profile_management.manage_account',
      authenticated: false,
      rolloutCodes: [],
    });

    await expect(mock.guard.canActivate(mock.context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('does not allow public rollout metadata to bypass existing permission checks', async () => {
    const mock = createGuard({
      accessMode: 'public',
      authenticated: false,
      rolloutCodes: [],
    });

    await expect(mock.guard.canActivate(mock.context)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('denies callers without a Customer or existing legacy role assignment', async () => {
    const mock = createGuard({ assignedRoleCodes: [] });

    await expect(mock.guard.canActivate(mock.context)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
  });

  it('preserves existing Admin, Home Chef, and Rider access on shared endpoints', async () => {
    for (const roleCode of ['admin', 'cook', 'delivery_partner']) {
      const mock = createGuard({ assignedRoleCodes: [roleCode] });
      await expect(mock.guard.canActivate(mock.context)).resolves.toBe(true);
      expect(mock.adminClient.from).not.toHaveBeenCalledWith(
        'admin_role_permissions',
      );
    }
  });

  it('preserves Admin, Home Chef, and Rider access when a future permission is enabled', async () => {
    for (const roleCode of ['admin', 'cook', 'delivery_partner']) {
      const mock = createGuard({
        permissionCode: 'customer_orders.browse_kitchens',
        assignedRoleCodes: [roleCode],
        rolloutCodes: ['customer_orders.browse_kitchens'],
      });

      await expect(mock.guard.canActivate(mock.context)).resolves.toBe(true);
      expect(mock.adminClient.from).not.toHaveBeenCalledWith(
        'admin_role_permissions',
      );
    }
  });

  it('requires valid Customer catalogue codes and fails closed on database errors', async () => {
    const unknownPermission = createGuard({
      permissionCode: 'finance_payments.all_transactions',
    });
    await expect(
      unknownPermission.guard.canActivate(unknownPermission.context),
    ).rejects.toBeInstanceOf(ForbiddenException);

    expect(() =>
      createGuard({
        rolloutCodes: ['customer_orders.not_a_permission'],
      }),
    ).toThrow('CUSTOMER_PERMISSION_ROLLOUT_CODES contains an unsupported permission.');

    expect(() =>
      createGuard({
        rolloutCodes: ['customer_orders.view_own_orders'],
      }),
    ).toThrow('CUSTOMER_PERMISSION_ROLLOUT_CODES contains an unsupported permission.');

    const databaseError = createGuard({
      rolesError: { message: 'database unavailable' },
    });
    await expect(
      databaseError.guard.canActivate(databaseError.context),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
