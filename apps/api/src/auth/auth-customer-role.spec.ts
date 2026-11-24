import { ConflictException, ServiceUnavailableException } from '@nestjs/common';
import { AuthService } from './auth.service';

type FilterCall = { op: string; col?: string; val: unknown };

function createRegisterMocks(options: {
  roleId?: string | null;
  roleError?: { message: string; code?: string } | null;
  assignError?: { message: string; code?: string } | null;
  existingProfile?: { id: string } | null;
  createUserError?: { message: string } | null;
  profileUpsertError?: { message: string } | null;
  deleteUserError?: { message: string } | null;
}) {
  const {
    roleId = 'role-customer',
    roleError = null,
    assignError = null,
    existingProfile = null,
    createUserError = null,
    profileUpsertError = null,
    deleteUserError = null,
  } = options;

  const createdUserId = 'cccccccc-cccc-cccc-cccc-cccccccccccc';
  const userRolesUpserts: Array<Record<string, unknown>> = [];
  const roleFilters: FilterCall[] = [];
  let deleteUserCalls = 0;

  const adminFrom = jest.fn((table: string) => {
    if (table === 'profiles') {
      const builder: Record<string, unknown> = {};
      builder.select = jest.fn(() => builder);
      builder.ilike = jest.fn(() => builder);
      builder.eq = jest.fn(() => builder);
      builder.not = jest.fn(() => builder);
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
      builder.upsert = jest.fn((row: Record<string, unknown>, opts: unknown) => {
        userRolesUpserts.push({ row, opts });
        return Promise.resolve({ error: assignError });
      });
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
  };

  const config = {
    url: 'http://localhost',
    anonKey: 'anon',
    serviceRoleKey: 'service',
    isConfigured: true,
  };

  const service = new AuthService(
    config as never,
    anon as never,
    admin as never,
    otpService as never,
  );

  return {
    service,
    admin,
    anon,
    otpService,
    createdUserId,
    userRolesUpserts,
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
  };

  it('assigns the customer role after profile upsert (idempotent upsert)', async () => {
    const mock = createRegisterMocks({});
    const result = await mock.service.register(dto);

    expect(mock.otpService.consumeOtp).toHaveBeenCalledWith({
      phone: dto.phone,
      purpose: 'register',
      otp: dto.otp,
    });
    expect(result.profile.id).toBe(mock.createdUserId);
    expect(mock.roleFilters).toContainEqual({
      op: 'eq',
      col: 'code',
      val: 'customer',
    });
    expect(mock.userRolesUpserts).toHaveLength(1);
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

  it('rejects registration when an account already exists (no role write)', async () => {
    const mock = createRegisterMocks({
      existingProfile: { id: 'existing' },
    });
    await expect(mock.service.register(dto)).rejects.toBeInstanceOf(
      ConflictException,
    );
    expect(mock.admin.auth.admin.createUser).not.toHaveBeenCalled();
    expect(mock.userRolesUpserts).toHaveLength(0);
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
