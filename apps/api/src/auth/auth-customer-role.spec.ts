import {
  BadRequestException,
  ForbiddenException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import { CustomerOnboardingPermissionService } from './customer-onboarding-permission.service';

type FilterCall = { op: string; col?: string; val: unknown };

function createRegisterMocks(options: {
  roleId?: string | null;
  roleError?: { message: string; code?: string } | null;
  assignError?: { message: string; code?: string } | null;
  existingProfile?: { id: string } | null;
  createUserError?: { message: string } | null;
  profileUpsertError?: { message: string } | null;
  profileDeleteError?: { message: string; code?: string } | null;
  deleteUserError?: { message: string; code?: string } | null;
  termsPersistenceError?: Error;
  rolloutCodes?: string[];
  grantedPermissions?: string[];
}) {
  const {
    roleId = 'role-customer',
    roleError = null,
    assignError = null,
    existingProfile = null,
    createUserError = null,
    profileUpsertError = null,
    profileDeleteError = null,
    deleteUserError = null,
    termsPersistenceError,
    rolloutCodes = [],
    grantedPermissions = [],
  } = options;

  const createdUserId = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
  const userRolesUpserts: Array<Record<string, unknown>> = [];
  const userRolesUpsert = jest.fn(
    (row: Record<string, unknown>, opts: unknown) => {
      userRolesUpserts.push({ row, opts });
      return Promise.resolve({ error: assignError });
    },
  );
  const profileDelete = jest.fn(() => ({
    eq: jest.fn(() => Promise.resolve({ error: profileDeleteError })),
  }));
  const recordAcceptance = jest.fn(
    termsPersistenceError
      ? () => Promise.reject(termsPersistenceError)
      : () => Promise.resolve(),
  );
  const roleFilters: FilterCall[] = [];
  let deleteUserCalls = 0;

  const adminFrom = jest.fn((table: string) => {
    if (table === 'profiles') {
      const builder: Record<string, unknown> = {};
      builder.select = jest.fn(() => builder);
      builder.ilike = jest.fn(() => builder);
      builder.eq = jest.fn(() => builder);
      builder.not = jest.fn(() => builder);
      builder.delete = profileDelete;
      builder.limit = jest.fn(() =>
        Promise.resolve({ data: [], error: null }),
      );
      builder.or = jest.fn(() => builder);
      builder.maybeSingle = jest.fn(() =>
        Promise.resolve({ data: existingProfile, error: null }),
      );
      builder.upsert = jest.fn(() => builder);
      builder.single = jest.fn(() =>
        Promise.resolve({
          data: profileUpsertError
            ? null
            : {
                id: createdUserId,
                full_name: 'New Customer',
                phone: '+919876543210',
                email: 'new@example.com',
                avatar_url: null,
              },
          error: profileUpsertError,
        }),
      );
      return builder;
    }
    if (table === 'roles') {
      const builder: Record<string, unknown> = {};
      builder.select = jest.fn(() => builder);
      builder.eq = jest.fn((col: string, val: string) => {
        roleFilters.push({ op: 'eq', col, val });
        return builder;
      });
      builder.maybeSingle = jest.fn(() =>
        Promise.resolve({
          data: roleError || !roleId ? null : { id: roleId },
          error: roleError,
        }),
      );
      return builder;
    }
    if (table === 'user_roles') {
      const builder: Record<string, unknown> = {};
      builder.upsert = userRolesUpsert;
      return builder;
    }
    if (table === 'admin_role_permissions') {
      const builder: Record<string, unknown> = {};
      builder.select = jest.fn(() => builder);
      builder.eq = jest.fn(() => builder);
      builder.in = jest.fn((_column: string, codes: string[]) =>
        Promise.resolve({
          data: grantedPermissions
            .filter((code) => codes.includes(code))
            .map((permission_code) => ({ permission_code })),
          error: null,
        }),
      );
      return builder;
    }
    throw new Error(`Unexpected table: ${table}`);
  });

  const admin = {
    from: adminFrom,
    auth: {
      admin: {
        createUser: jest.fn(() =>
          Promise.resolve({
            data: createUserError
              ? { user: null }
              : { user: { id: createdUserId } },
            error: createUserError,
          }),
        ),
        deleteUser: jest.fn(() => {
          deleteUserCalls += 1;
          return Promise.resolve({
            data: null,
            error: deleteUserError,
          });
        }),
        updateUserById: jest.fn(() =>
          Promise.resolve({ data: { user: { id: createdUserId } }, error: null }),
        ),
      },
    },
  };

  const anon = {
    auth: {
      signInWithPassword: jest.fn(() =>
        Promise.resolve({
          data: {
            session: {
              access_token: 'access',
              refresh_token: 'refresh',
              expires_in: 3600,
              expires_at: 1_700_000_000,
              token_type: 'bearer',
            },
          },
          error: null,
        }),
      ),
    },
  };

  const otpService = {
    consumeOtp: jest.fn(() => Promise.resolve()),
    assertResendAllowed: jest.fn(() => Promise.resolve()),
    issueAndSendOtp: jest.fn(() =>
      Promise.resolve({ cooldownSeconds: 60, expiresInSeconds: 300 }),
    ),
    enforceRequestRateLimits: jest.fn(),
    noteRequestRateLimits: jest.fn(),
  };

  const config = {
    url: 'http://localhost',
    anonKey: 'anon',
    serviceRoleKey: 'service',
    isConfigured: true,
  };
  const authSessions = {
    createSession: jest.fn().mockResolvedValue(undefined),
    assertActiveSession: jest.fn().mockResolvedValue(undefined),
    refreshSession: jest.fn(),
    revokeSession: jest.fn().mockResolvedValue(undefined),
  };

  const service = new AuthService(
    config as never,
    anon as never,
    admin as never,
    otpService as never,
    { record: jest.fn().mockResolvedValue(undefined) } as never,
    new CustomerOnboardingPermissionService(
      admin as never,
      {
        get: jest.fn((key: string) =>
          key === 'customerPermissionRolloutCodes' ? rolloutCodes : undefined,
        ),
      } as never,
    ),
    {
      getCurrentVersion: jest.fn(() => 'customer_terms_v1'),
      validateConsent: jest.fn((accepted: unknown, version: unknown) => {
        if (accepted !== true || version !== 'customer_terms_v1') {
          throw new BadRequestException('Terms acceptance is required.');
        }
        return 'customer_terms_v1';
      }),
      recordAcceptance,
    } as never,
    authSessions as never,
  );

  return {
    service,
    authSessions,
    admin,
    anon,
    otpService,
    createdUserId,
    userRolesUpserts,
    userRolesUpsert,
    recordAcceptance,
    profileDelete,
    roleFilters,
    getDeleteUserCalls: () => deleteUserCalls,
  };
}

describe('AuthService.register customer role assignment', () => {
  const dto = {
    phone: '9876543210',
    otp: '1234',
    fullName: 'New Customer',
    email: 'new@example.com',
    termsAccepted: true,
    termsVersion: 'customer_terms_v1',
  };

  it('exposes the centrally configured terms version to the frontend', () => {
    const mock = createRegisterMocks({});

    expect(mock.service.getCustomerTermsVersion()).toEqual({
      termsVersion: 'customer_terms_v1',
    });
  });

  it('assigns the customer role after profile upsert (idempotent upsert)', async () => {
    const mock = createRegisterMocks({});
    const result = await mock.service.register(dto);

    expect(mock.otpService.consumeOtp).toHaveBeenCalledWith({
      phone: dto.phone,
      purpose: 'register',
      otp: dto.otp,
    });
    expect(result.profile.id).toBe(mock.createdUserId);
    expect(mock.authSessions.createSession).toHaveBeenCalledWith(
      mock.createdUserId,
      result.session,
    );
    expect(mock.roleFilters).toContainEqual({
      op: 'eq',
      col: 'code',
      val: 'customer',
    });
    expect(mock.userRolesUpserts).toHaveLength(1);
    expect(mock.recordAcceptance).toHaveBeenCalledWith(
      mock.createdUserId,
      'customer_terms_v1',
    );
    expect(mock.admin.auth.admin.createUser).toHaveBeenCalledWith(
      expect.objectContaining({
        email_confirm: false,
        phone_confirm: false,
      }),
    );
    expect(mock.admin.auth.admin.updateUserById).toHaveBeenCalledWith(
      mock.createdUserId,
      { email_confirm: true, phone_confirm: true },
    );
    expect(mock.recordAcceptance.mock.invocationCallOrder[0]).toBeLessThan(
      mock.admin.auth.admin.updateUserById.mock.invocationCallOrder[0],
    );
    expect(mock.recordAcceptance.mock.invocationCallOrder[0]).toBeLessThan(
      mock.userRolesUpsert.mock.invocationCallOrder[0],
    );
    expect(mock.userRolesUpserts[0]).toEqual({
      row: {
        profile_id: mock.createdUserId,
        role_id: 'role-customer',
      },
      opts: {
        onConflict: 'profile_id,role_id',
        ignoreDuplicates: true,
      },
    });
    expect(mock.getDeleteUserCalls()).toBe(0);
  });

  it('does not duplicate role rows when upsert ignores conflicts', async () => {
    const mock = createRegisterMocks({});
    await mock.service.register(dto);
    await mock.service.register({
      ...dto,
      email: 'other@example.com',
      phone: '9876543211',
    });
    expect(mock.userRolesUpserts).toHaveLength(2);
    for (const call of mock.userRolesUpserts) {
      expect(call.opts).toEqual({
        onConflict: 'profile_id,role_id',
        ignoreDuplicates: true,
      });
    }
  });

  it('rolls back the Auth user when customer role catalogue is missing', async () => {
    const mock = createRegisterMocks({ roleId: null });
    await expect(mock.service.register(dto)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(mock.getDeleteUserCalls()).toBe(1);
    expect(mock.userRolesUpserts).toHaveLength(0);
  });

  it('rolls back the Auth user when role assignment insert fails', async () => {
    const mock = createRegisterMocks({
      assignError: { message: 'boom', code: '42501' },
    });
    await expect(mock.service.register(dto)).rejects.toMatchObject({
      response: expect.objectContaining({
        message: expect.stringMatching(/customer role/i),
      }),
    });
    expect(mock.getDeleteUserCalls()).toBe(1);
  });

  it('rolls back the Auth user when terms acceptance cannot be persisted', async () => {
    const mock = createRegisterMocks({
      termsPersistenceError: new ServiceUnavailableException(
        'Unable to save Terms and Conditions acceptance.',
      ),
    });

    await expect(mock.service.register(dto)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(mock.recordAcceptance).toHaveBeenCalledWith(
      mock.createdUserId,
      'customer_terms_v1',
    );
    expect(mock.getDeleteUserCalls()).toBe(1);
    expect(mock.admin.auth.admin.updateUserById).not.toHaveBeenCalled();
  });

  it('cleans the profile and leaves Auth unconfirmed if cleanup deletion fails', async () => {
    const mock = createRegisterMocks({
      termsPersistenceError: new ServiceUnavailableException(
        'Unable to save Terms and Conditions acceptance.',
      ),
      deleteUserError: { message: 'temporary auth failure', code: '503' },
      profileDeleteError: { message: 'temporary database failure', code: 'XX000' },
    });

    await expect(mock.service.register(dto)).rejects.toMatchObject({
      response: {
        message: expect.stringContaining('cleanup requires support'),
      },
    });

    expect(mock.profileDelete).toHaveBeenCalled();
    expect(mock.userRolesUpserts).toHaveLength(0);
    expect(mock.getDeleteUserCalls()).toBe(1);
    expect(mock.admin.auth.admin.updateUserById).not.toHaveBeenCalled();
  });

  it('returns a generic registration error when an account already exists', async () => {
    const mock = createRegisterMocks({
      existingProfile: { id: 'existing' },
    });
    const registration = mock.service.register(dto);
    await expect(registration).rejects.toBeInstanceOf(BadRequestException);
    await expect(registration).rejects.toMatchObject({
      response: {
        message: 'Unable to complete registration with the supplied details.',
      },
    });
    expect(mock.admin.auth.admin.createUser).not.toHaveBeenCalled();
    expect(mock.userRolesUpserts).toHaveLength(0);
  });

  it('checks enabled registration permissions against the Customer role before creating an account', async () => {
    const mock = createRegisterMocks({
      rolloutCodes: [
        'customer_onboarding.register_account',
        'customer_onboarding.verify_mobile_otp',
      ],
      grantedPermissions: ['customer_onboarding.register_account'],
    });

    await expect(mock.service.register(dto)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(mock.admin.auth.admin.createUser).not.toHaveBeenCalled();
    expect(mock.otpService.consumeOtp).toHaveBeenCalledWith({
      phone: dto.phone,
      purpose: 'register',
      otp: dto.otp,
    });
  });

  it('requires the Customer accept-terms grant when that rollout is enabled', async () => {
    const mock = createRegisterMocks({
      rolloutCodes: ['customer_onboarding.accept_terms'],
      grantedPermissions: [],
    });

    await expect(mock.service.register(dto)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(mock.admin.auth.admin.createUser).not.toHaveBeenCalled();
  });

  it('rejects registration without current consent before consuming the OTP', async () => {
    const mock = createRegisterMocks({});

    await expect(
      mock.service.register({ ...dto, termsAccepted: false }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(mock.otpService.consumeOtp).not.toHaveBeenCalled();
    expect(mock.admin.auth.admin.createUser).not.toHaveBeenCalled();
  });

  it('does not expose existing-account status through registration OTP responses', async () => {
    const mock = createRegisterMocks({
      existingProfile: { id: 'existing' },
    });

    await expect(
      mock.service.sendOtp(
        {
          phone: dto.phone,
          purpose: 'register',
          fullName: dto.fullName,
          email: dto.email,
        },
        '127.0.0.1',
      ),
    ).resolves.toEqual({
      ok: true,
      cooldownSeconds: 60,
      expiresInSeconds: 300,
    });
    expect(mock.otpService.issueAndSendOtp).toHaveBeenCalledWith({
      phone: dto.phone,
      purpose: 'register',
      requestIp: '127.0.0.1',
    });
  });

  it('requires both enabled registration and OTP permissions before issuing a registration OTP', async () => {
    const mock = createRegisterMocks({
      rolloutCodes: [
        'customer_onboarding.register_account',
        'customer_onboarding.verify_mobile_otp',
      ],
      grantedPermissions: ['customer_onboarding.register_account'],
    });

    await expect(
      mock.service.sendOtp({
        phone: dto.phone,
        purpose: 'register',
        fullName: dto.fullName,
        email: dto.email,
      }),
    ).rejects.toBeInstanceOf(ForbiddenException);
    expect(mock.otpService.issueAndSendOtp).not.toHaveBeenCalled();
  });

  it('requires service-role client for registration (no silent role-less signup)', async () => {
    const otpService = { consumeOtp: jest.fn(() => Promise.resolve()) };
    const anon = {
      auth: {
        signUp: jest.fn(),
        signInWithPassword: jest.fn(),
      },
    };
    const service = new AuthService(
      {
        url: 'http://localhost',
        anonKey: 'anon',
        serviceRoleKey: null,
        isConfigured: true,
      } as never,
      anon as never,
      null,
      otpService as never,
      { record: jest.fn().mockResolvedValue(undefined) } as never,
      new CustomerOnboardingPermissionService(
        null,
        { get: jest.fn(() => []) } as never,
      ),
      {
        validateConsent: jest.fn(() => 'customer_terms_v1'),
        recordAcceptance: jest.fn().mockResolvedValue(undefined),
      } as never,
      {
        createSession: jest.fn().mockResolvedValue(undefined),
        assertActiveSession: jest.fn().mockResolvedValue(undefined),
        refreshSession: jest.fn(),
        revokeSession: jest.fn().mockResolvedValue(undefined),
      } as never,
    );
    await expect(service.register(dto)).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
    expect(anon.auth.signUp).not.toHaveBeenCalled();
  });
});

describe('AuthService.register does not alter other roles', () => {
  it('only upserts the customer role row (never deletes admin/cook/rider)', async () => {
    const mock = createRegisterMocks({});
    await mock.service.register({
      phone: '9876543210',
      otp: '1234',
      fullName: 'New Customer',
      email: 'new@example.com',
      termsAccepted: true,
      termsVersion: 'customer_terms_v1',
    });
    expect(mock.admin.from).not.toHaveBeenCalledWith('cooks');
    expect(mock.admin.from).not.toHaveBeenCalledWith('delivery_partners');
    const tables = mock.admin.from.mock.calls.map((call: [string]) => call[0]);
    expect(tables.filter((t: string) => t === 'user_roles')).toEqual([
      'user_roles',
    ]);
    expect(mock.userRolesUpserts[0]?.row).toEqual({
      profile_id: mock.createdUserId,
      role_id: 'role-customer',
    });
  });
});
