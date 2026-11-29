import {
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { CustomerOnboardingPermissionService } from './customer-onboarding-permission.service';

function createService(options: {
  rolloutCodes?: string[];
  grantedCodes?: string[];
  roleError?: { message: string } | null;
  grantsError?: { message: string } | null;
  legacyRoleCodes?: string[];
  userRolesError?: { message: string } | null;
} = {}) {
  const roleQuery = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn(async () => ({
      data: options.roleError ? null : { id: 'customer-role-id' },
      error: options.roleError ?? null,
    })),
  };
  const grantsQuery = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    in: jest.fn(async (_column: string, codes: string[]) => ({
      data: options.grantsError
        ? null
        : (options.grantedCodes ?? []).filter((code) => codes.includes(code)).map(
            (permission_code) => ({ permission_code }),
          ),
      error: options.grantsError ?? null,
    })),
  };
  const userRolesQuery = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn(async () => ({
      data: options.userRolesError
        ? null
        : (options.legacyRoleCodes ?? []).map((code) => ({
            roles: { code },
          })),
      error: options.userRolesError ?? null,
    })),
  };
  const adminClient = {
    from: jest.fn((table: string) => {
      if (table === 'roles') return roleQuery;
      if (table === 'admin_role_permissions') return grantsQuery;
      if (table === 'user_roles') return userRolesQuery;
      throw new Error(`Unexpected table: ${table}`);
    }),
  };
  const configService = {
    get: jest.fn((key: string) =>
      key === 'customerPermissionRolloutCodes'
        ? options.rolloutCodes ?? []
        : undefined,
    ),
  };
  const service = new CustomerOnboardingPermissionService(
    adminClient as never,
    configService as never,
  );
  return { service, adminClient, roleQuery, grantsQuery, userRolesQuery };
}

describe('CustomerOnboardingPermissionService', () => {
  const registerPermissions = [
    'customer_onboarding.register_account',
    'customer_onboarding.verify_mobile_otp',
    'customer_onboarding.accept_terms',
  ];

  it('does not consult the database until onboarding permissions are explicitly rolled out', async () => {
    const mock = createService();

    await expect(
      mock.service.assertCustomerPermissions(registerPermissions),
    ).resolves.toBeUndefined();
    expect(mock.adminClient.from).not.toHaveBeenCalled();
  });

  it('rejects permission codes outside the pre-authentication scope', async () => {
    const mock = createService();

    await expect(
      mock.service.assertCustomerPermissions([
        'customer_orders.place_orders',
      ]),
    ).rejects.toThrow(
      'Only Customer onboarding permissions may use the pre-authentication policy.',
    );
    expect(mock.adminClient.from).not.toHaveBeenCalled();
  });

  it('accepts the Terms permission only within the pre-auth Customer role policy', async () => {
    const mock = createService({
      rolloutCodes: ['customer_onboarding.accept_terms'],
      grantedCodes: ['customer_onboarding.accept_terms'],
    });

    await expect(
      mock.service.assertCustomerPermissions([
        'customer_onboarding.accept_terms',
      ]),
    ).resolves.toBeUndefined();
    expect(mock.grantsQuery.in).toHaveBeenCalledWith('permission_code', [
      'customer_onboarding.accept_terms',
    ]);
  });

  it('checks enabled permissions against the Customer role, not an individual user', async () => {
    const mock = createService({
      rolloutCodes: registerPermissions,
      grantedCodes: registerPermissions,
    });

    await expect(
      mock.service.assertCustomerPermissions(registerPermissions),
    ).resolves.toBeUndefined();

    expect(mock.adminClient.from.mock.calls.map(([table]) => table)).toEqual([
      'roles',
      'admin_role_permissions',
    ]);
    expect(mock.roleQuery.eq).toHaveBeenCalledWith('code', 'customer');
    expect(mock.grantsQuery.eq).toHaveBeenCalledWith(
      'role_id',
      'customer-role-id',
    );
    expect(mock.grantsQuery.in).toHaveBeenCalledWith(
      'permission_code',
      registerPermissions,
    );
  });

  it('rejects enabled Customer onboarding permissions that are not configured', async () => {
    const mock = createService({
      rolloutCodes: registerPermissions,
      grantedCodes: ['customer_onboarding.register_account'],
    });

    await expect(
      mock.service.assertCustomerPermissions(registerPermissions),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('fails closed when the Customer role or permission grants cannot be verified', async () => {
    const roleFailure = createService({
      rolloutCodes: registerPermissions,
      roleError: { message: 'unavailable' },
    });
    await expect(
      roleFailure.service.assertCustomerPermissions(registerPermissions),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    const grantsFailure = createService({
      rolloutCodes: registerPermissions,
      grantsError: { message: 'unavailable' },
    });
    await expect(
      grantsFailure.service.assertCustomerPermissions(registerPermissions),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });

  it.each([
    ['admin', 'admin'],
    ['cook', 'cook'],
    ['delivery_partner', 'delivery_partner'],
  ] as const)(
    'recognizes legacy %s assignments for login compatibility',
    async (roleCode, expected) => {
      const mock = createService({ legacyRoleCodes: [roleCode] });

      await expect(
        mock.service.getLegacyAdminConsoleRole('profile-id'),
      ).resolves.toBe(expected);
    },
  );

  it('fails closed if a legacy login role cannot be verified', async () => {
    const mock = createService({
      userRolesError: { message: 'unavailable' },
    });

    await expect(
      mock.service.getLegacyAdminConsoleRole('profile-id'),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
  });
});
