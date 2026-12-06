import {
  BadRequestException,
  ForbiddenException,
  Logger,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import { CustomerOnboardingPermissionService } from './customer-onboarding-permission.service';

type LoginOptions = {
  authError?: { message: string; status?: number } | null;
  signInError?: Error;
  roleCode?: 'admin' | 'cook' | 'delivery_partner' | 'customer';
  otpError?: Error;
  auditError?: Error;
  phoneConfirmed?: boolean;
  authPhone?: string | null;
  profilePhone?: string;
  rolloutCodes?: string[];
  grantedPermissionCodes?: string[];
  profileMissing?: boolean;
};

function createLoginMocks(options: LoginOptions = {}) {
  const profile = {
    id: 'customer-profile-id',
    full_name: 'Existing Customer',
    phone: options.profilePhone ?? '+919876543210',
    email: 'customer@example.com',
    avatar_url: null,
  };
  const session = {
    access_token: 'access-token',
    refresh_token: 'refresh-token',
    expires_in: 3600,
    expires_at: 1_700_000_000,
    token_type: 'bearer',
  };
  const profileQuery = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    maybeSingle: jest.fn().mockResolvedValue({
      data: options.profileMissing ? null : profile,
      error: null,
    }),
    not: jest.fn().mockReturnThis(),
    limit: jest.fn().mockResolvedValue({
      data: options.profileMissing ? [] : [profile],
      error: null,
    }),
    upsert: jest.fn().mockReturnThis(),
    single: jest.fn().mockResolvedValue({ data: profile, error: null }),
  };
  const signInWithPassword = options.signInError
    ? jest.fn().mockRejectedValue(options.signInError)
    : jest.fn().mockResolvedValue({
        data: {
          session: options.authError ? null : session,
        },
        error: options.authError ?? null,
      });
  const updateUser = jest.fn();
  const updateUserById = jest.fn();
  let userRoleSelection = '';
  const userRolesQuery: {
    select: jest.Mock;
    eq: jest.Mock;
    in: jest.Mock;
  } = {
    select: jest.fn((selection: string) => {
      userRoleSelection = selection;
      return userRolesQuery;
    }),
    eq: jest.fn(() => {
      if (userRoleSelection === 'roles(code)') {
        return Promise.resolve({
          data:
            options.roleCode && options.roleCode !== 'customer'
              ? [{ roles: { code: options.roleCode } }]
              : [],
          error: null,
        });
      }
      return userRolesQuery;
    }),
    in: jest.fn(async () => ({
      data:
        options.roleCode && options.roleCode !== 'customer'
          ? [{ role_id: `${options.roleCode}-role-id` }]
          : [],
      error: null,
    })),
  };
  const customerRoleQuery = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    in: jest.fn(async (_column: string, codes: string[]) => ({
      data: codes
        .filter((code) => ['admin', 'cook', 'delivery_partner'].includes(code))
        .map((code) => ({ id: `${code}-role-id`, code })),
      error: null,
    })),
    maybeSingle: jest
      .fn()
      .mockResolvedValue({ data: { id: 'customer-role-id' }, error: null }),
  };
  const customerGrantsQuery = {
    select: jest.fn().mockReturnThis(),
    eq: jest.fn().mockReturnThis(),
    in: jest.fn(async (_column: string, codes: string[]) => ({
      data: (options.grantedPermissionCodes ?? []).filter((code) =>
        codes.includes(code),
      ).map((permission_code) => ({ permission_code })),
      error: null,
    })),
  };
  const admin = {
    from: jest.fn((table: string) => {
      if (table === 'user_roles') return userRolesQuery;
      if (table === 'roles') return customerRoleQuery;
      if (table === 'admin_role_permissions') return customerGrantsQuery;
      if (table !== 'profiles') {
        throw new Error(`Unexpected table: ${table}`);
      }
      return profileQuery;
    }),
    auth: {
      admin: {
        updateUserById,
        getUserById: jest.fn().mockResolvedValue({
          data: {
            user: {
              id: profile.id,
              phone: options.authPhone ?? profile.phone,
              phone_confirmed_at:
                options.phoneConfirmed === false ? null : '2026-01-01T00:00:00Z',
            },
          },
          error: null,
        }),
        listUsers: jest.fn().mockResolvedValue({
          data: { users: [] },
          error: null,
        }),
      },
    },
  };
  const anon = {
    auth: {
      signInWithPassword,
      updateUser,
    },
  };
  const otpService = {
    assertResendAllowed: jest.fn().mockResolvedValue(undefined),
    issueAndSendOtp: jest
      .fn()
      .mockResolvedValue({ cooldownSeconds: 60, expiresInSeconds: 300 }),
    enforceRequestRateLimits: jest.fn(),
    noteRequestRateLimits: jest.fn(),
    consumeOtp: options.otpError
      ? jest.fn().mockRejectedValue(options.otpError)
      : jest.fn().mockResolvedValue(undefined),
  };
  const auditService = {
    record: options.auditError
      ? jest.fn().mockRejectedValue(options.auditError)
      : jest.fn().mockResolvedValue('audit-event-id'),
  };
  const config = {
    url: 'http://localhost',
    anonKey: 'anon',
    serviceRoleKey: 'service-role-key',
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
    auditService as never,
    new CustomerOnboardingPermissionService(
      admin as never,
      {
        get: jest.fn((key: string) =>
          key === 'customerPermissionRolloutCodes'
            ? options.rolloutCodes ?? []
            : undefined,
        ),
      } as never,
    ),
    {
      validateConsent: jest.fn(() => 'customer_terms_v1'),
      recordAcceptance: jest.fn().mockResolvedValue(undefined),
    } as never,
    authSessions as never,
  );

  return {
    service,
    authSessions,
    anon,
    admin,
    otpService,
    auditService,
    signInWithPassword,
    updateUser,
    updateUserById,
    customerGrantsQuery,
    profile,
    session,
  };
}

describe('AuthService.login', () => {
  const credentials = { phone: '9876543210', otp: '1234' };

  const originalDemoOtpEnabled = process.env.DEMO_OTP_ENABLED;
  const originalNodeEnv = process.env.NODE_ENV;

  afterEach(() => {
    if (originalDemoOtpEnabled === undefined) {
      delete process.env.DEMO_OTP_ENABLED;
    } else {
      process.env.DEMO_OTP_ENABLED = originalDemoOtpEnabled;
    }
    if (originalNodeEnv === undefined) {
      delete process.env.NODE_ENV;
    } else {
      process.env.NODE_ENV = originalNodeEnv;
    }
  });

  it('accepts the exact demo phone and OTP when enabled outside production', async () => {
    process.env.DEMO_OTP_ENABLED = 'true';
    process.env.NODE_ENV = 'development';
    const mock = createLoginMocks({ profilePhone: '+917019297965' });

    await expect(
      mock.service.login({ phone: '7019297965', otp: '1234' }),
    ).resolves.toMatchObject({ profile: { id: mock.profile.id } });

    expect(mock.otpService.consumeOtp).not.toHaveBeenCalled();
    expect(mock.signInWithPassword).toHaveBeenCalledTimes(1);
    expect(mock.authSessions.createSession).toHaveBeenCalledWith(
      mock.profile.id,
      expect.any(Object),
    );
  });

  it('uses AquaSMS verification when the demo phone submits an incorrect OTP', async () => {
    process.env.DEMO_OTP_ENABLED = 'true';
    process.env.NODE_ENV = 'production';
    const otpError = new UnauthorizedException(
      "That OTP isn't correct. Check the code and try again.",
    );
    const mock = createLoginMocks({ otpError });

    await expect(
      mock.service.login({ phone: '7019297965', otp: '4321' }),
    ).rejects.toBe(otpError);

    expect(mock.otpService.consumeOtp).toHaveBeenCalledWith({
      phone: '7019297965',
      purpose: 'login',
      otp: '4321',
    });
    expect(mock.signInWithPassword).not.toHaveBeenCalled();
  });

  it('uses AquaSMS verification for other phone numbers in production even with the demo OTP', async () => {
    process.env.DEMO_OTP_ENABLED = 'true';
    process.env.NODE_ENV = 'production';
    const otpError = new UnauthorizedException(
      "That OTP isn't correct. Check the code and try again.",
    );
    const mock = createLoginMocks({ otpError });

    await expect(
      mock.service.login({ phone: '7019297966', otp: '1234' }),
    ).rejects.toBe(otpError);

    expect(mock.otpService.consumeOtp).toHaveBeenCalledWith({
      phone: '7019297966',
      purpose: 'login',
      otp: '1234',
    });
    expect(mock.signInWithPassword).not.toHaveBeenCalled();
  });

  it('uses AquaSMS verification in production when demo mode is disabled', async () => {
    const otpError = new UnauthorizedException(
      "That OTP isn't correct. Check the code and try again.",
    );
    delete process.env.DEMO_OTP_ENABLED;
    process.env.NODE_ENV = 'production';
    const production = createLoginMocks({ otpError });
    await expect(
      production.service.login({ phone: '7019297965', otp: '1234' }),
    ).rejects.toBe(otpError);
    expect(production.otpService.consumeOtp).toHaveBeenCalledTimes(1);
  });

  it('accepts the exact demo phone and OTP in production when demo mode is enabled', async () => {
    process.env.DEMO_OTP_ENABLED = 'true';
    process.env.NODE_ENV = 'production';
    const mock = createLoginMocks({ profilePhone: '+917019297965' });

    await expect(
      mock.service.login({ phone: '7019297965', otp: '1234' }),
    ).resolves.toMatchObject({ profile: { id: mock.profile.id } });

    expect(mock.otpService.consumeOtp).not.toHaveBeenCalled();
    expect(mock.signInWithPassword).toHaveBeenCalledTimes(1);
    expect(mock.authSessions.createSession).toHaveBeenCalledWith(
      mock.profile.id,
      {
        accessToken: mock.session.access_token,
        refreshToken: mock.session.refresh_token,
        expiresIn: mock.session.expires_in,
        expiresAt: mock.session.expires_at,
        tokenType: mock.session.token_type,
      },
    );
  });

  it('uses the rate-limited demo OTP flow for the demo phone in production when enabled', async () => {
    process.env.DEMO_OTP_ENABLED = 'true';
    process.env.NODE_ENV = 'production';
    const mock = createLoginMocks({ profilePhone: '+917019297965' });

    await expect(
      mock.service.sendOtp(
        { phone: '7019297965', purpose: 'login' },
        '127.0.0.1',
      ),
    ).resolves.toMatchObject({
      ok: true,
      maskedPhone: '+91 ******7965',
    });

    expect(mock.otpService.enforceRequestRateLimits).toHaveBeenCalledWith(
      '7019297965',
      '127.0.0.1',
    );
    expect(mock.otpService.noteRequestRateLimits).toHaveBeenCalledWith(
      '7019297965',
      '127.0.0.1',
    );
    expect(mock.otpService.assertResendAllowed).not.toHaveBeenCalled();
    expect(mock.otpService.issueAndSendOtp).not.toHaveBeenCalled();
  });

  it('returns a masked demo destination without sending an AquaSMS OTP outside production', async () => {
    process.env.DEMO_OTP_ENABLED = 'true';
    process.env.NODE_ENV = 'development';
    const mock = createLoginMocks();

    await expect(
      mock.service.sendOtp(
        { phone: '7019297965', purpose: 'login' },
        '127.0.0.1',
      ),
    ).resolves.toEqual({
      ok: true,
      cooldownSeconds: 60,
      expiresInSeconds: 300,
      maskedPhone: '+91 ******7965',
    });

    expect(mock.otpService.enforceRequestRateLimits).toHaveBeenCalledWith(
      '7019297965',
      '127.0.0.1',
    );
    expect(mock.otpService.noteRequestRateLimits).toHaveBeenCalledWith(
      '7019297965',
      '127.0.0.1',
    );
    expect(mock.otpService.assertResendAllowed).not.toHaveBeenCalled();
    expect(mock.otpService.issueAndSendOtp).not.toHaveBeenCalled();
  });

  it('keeps AquaSMS OTP sending for other phone numbers', async () => {
    process.env.DEMO_OTP_ENABLED = 'true';
    process.env.NODE_ENV = 'production';
    const mock = createLoginMocks();

    await expect(
      mock.service.sendOtp({ phone: '9876543210', purpose: 'login' }),
    ).resolves.toMatchObject({
      ok: true,
      maskedPhone: '+91 ******3210',
    });

    expect(mock.otpService.issueAndSendOtp).toHaveBeenCalledWith({
      phone: '9876543210',
      purpose: 'login',
      requestIp: undefined,
    });
  });

  it('keeps normal registered-phone checks when demo mode is disabled in production', async () => {
    delete process.env.DEMO_OTP_ENABLED;
    process.env.NODE_ENV = 'production';
    const mock = createLoginMocks();

    await expect(
      mock.service.sendOtp({ phone: '7019297965', purpose: 'login' }),
    ).rejects.toBeInstanceOf(BadRequestException);

    expect(mock.otpService.assertResendAllowed).toHaveBeenCalledWith(
      '7019297965',
      'login',
    );
    expect(mock.otpService.issueAndSendOtp).not.toHaveBeenCalled();
  });

  it('does not reset the password when Supabase rejects password sign-in', async () => {
    const mock = createLoginMocks({
      authError: { message: 'Invalid login credentials', status: 400 },
    });

    await expect(mock.service.login(credentials)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    expect(mock.signInWithPassword).toHaveBeenCalledTimes(1);
    expect(mock.updateUser).not.toHaveBeenCalled();
    expect(mock.updateUserById).not.toHaveBeenCalled();
    expect(mock.otpService.consumeOtp).toHaveBeenCalledWith({
      phone: credentials.phone,
      purpose: 'login',
      otp: credentials.otp,
    });
  });

  it('does not change the password after a temporary Supabase error', async () => {
    const temporaryError = new Error('Temporary Supabase network failure');
    const mock = createLoginMocks({ signInError: temporaryError });

    await expect(mock.service.login(credentials)).rejects.toBe(temporaryError);

    expect(mock.signInWithPassword).toHaveBeenCalledTimes(1);
    expect(mock.updateUser).not.toHaveBeenCalled();
    expect(mock.updateUserById).not.toHaveBeenCalled();
  });

  it('continues to sign in an existing user after successful OTP verification', async () => {
    const mock = createLoginMocks();

    const result = await mock.service.login(credentials);

    expect(mock.otpService.consumeOtp).toHaveBeenCalledWith({
      phone: credentials.phone,
      purpose: 'login',
      otp: credentials.otp,
    });
    expect(mock.signInWithPassword).toHaveBeenCalledTimes(1);
    expect(result.profile).toEqual({
      id: mock.profile.id,
      fullName: mock.profile.full_name,
      phone: mock.profile.phone,
      email: mock.profile.email,
      avatarUrl: mock.profile.avatar_url,
    });
    expect(result.session).toEqual({
      accessToken: mock.session.access_token,
      refreshToken: mock.session.refresh_token,
      expiresIn: mock.session.expires_in,
      expiresAt: mock.session.expires_at,
      tokenType: mock.session.token_type,
    });
    expect(mock.authSessions.createSession).toHaveBeenCalledWith(
      mock.profile.id,
      result.session,
    );
    expect(mock.updateUser).not.toHaveBeenCalled();
    expect(mock.updateUserById).not.toHaveBeenCalled();
    expect(mock.auditService.record).not.toHaveBeenCalled();
  });

  it('requires configured Customer role permissions when login rollout is enabled', async () => {
    const mock = createLoginMocks({
      rolloutCodes: [
        'customer_onboarding.login_logout',
        'customer_onboarding.verify_mobile_otp',
      ],
      grantedPermissionCodes: [
        'customer_onboarding.login_logout',
        'customer_onboarding.verify_mobile_otp',
      ],
    });

    await expect(mock.service.login(credentials)).resolves.toMatchObject({
      profile: { id: mock.profile.id },
    });

    expect(mock.customerGrantsQuery.in).toHaveBeenCalledWith(
      'permission_code',
      [
        'customer_onboarding.login_logout',
        'customer_onboarding.verify_mobile_otp',
      ],
    );
    expect(mock.signInWithPassword).toHaveBeenCalledTimes(1);
  });

  it('rejects unknown customer accounts and Customers lacking enabled login grants', async () => {
    const rolloutCodes = [
      'customer_onboarding.login_logout',
      'customer_onboarding.verify_mobile_otp',
    ];
    const unknownAccount = createLoginMocks({
      rolloutCodes,
      profileMissing: true,
    });
    const customerWithoutGrant = createLoginMocks({ rolloutCodes });

    await expect(
      unknownAccount.service.sendOtp({
        phone: credentials.phone,
        purpose: 'login',
      }),
    ).rejects.toMatchObject({
      constructor: BadRequestException,
    });
    await expect(
      customerWithoutGrant.service.sendOtp({
        phone: credentials.phone,
        purpose: 'login',
      }),
    ).rejects.toMatchObject({
      constructor: ForbiddenException,
      response: { message: 'Customer onboarding is unavailable.' },
    });
    expect(unknownAccount.otpService.issueAndSendOtp).not.toHaveBeenCalled();
    expect(customerWithoutGrant.otpService.issueAndSendOtp).not.toHaveBeenCalled();
  });

  it('issues a customer login OTP to the verified registered phone and masks the destination', async () => {
    const mock = createLoginMocks({
      rolloutCodes: [
        'customer_onboarding.login_logout',
        'customer_onboarding.verify_mobile_otp',
      ],
      grantedPermissionCodes: [
        'customer_onboarding.login_logout',
        'customer_onboarding.verify_mobile_otp',
      ],
    });

    await expect(
      mock.service.sendOtp({
        phone: credentials.phone,
        purpose: 'login',
      }),
    ).resolves.toEqual({
      ok: true,
      cooldownSeconds: 60,
      expiresInSeconds: 300,
      maskedPhone: '+91 ******3210',
    });
    expect(mock.otpService.issueAndSendOtp).toHaveBeenCalledWith({
      phone: credentials.phone,
      purpose: 'login',
      requestIp: undefined,
    });
  });

  it('rejects customer OTP requests when the registered phone is unverified', async () => {
    const mock = createLoginMocks({ phoneConfirmed: false });

    await expect(
      mock.service.sendOtp({
        phone: credentials.phone,
        purpose: 'login',
      }),
    ).rejects.toMatchObject({
      constructor: BadRequestException,
      response: expect.objectContaining({
        message: expect.stringContaining('verified mobile number'),
      }),
    });
    expect(mock.otpService.issueAndSendOtp).not.toHaveBeenCalled();
  });

  it('does not send customer OTP to a phone that differs from the verified Auth phone', async () => {
    const mock = createLoginMocks({ authPhone: '+919876543211' });

    await expect(
      mock.service.sendOtp({
        phone: credentials.phone,
        purpose: 'login',
      }),
    ).rejects.toMatchObject({
      constructor: BadRequestException,
    });
    expect(mock.otpService.issueAndSendOtp).not.toHaveBeenCalled();
  });

  it('sends admin OTPs only to verified admin phones and masks the destination', async () => {
    const mock = createLoginMocks({ roleCode: 'admin' });

    await expect(
      mock.service.sendAdminOtp({ phone: credentials.phone }),
    ).resolves.toEqual({
      ok: true,
      cooldownSeconds: 60,
      expiresInSeconds: 300,
      maskedPhone: '+91 ******3210',
    });
    expect(mock.otpService.issueAndSendOtp).toHaveBeenCalledWith({
      phone: credentials.phone,
      purpose: 'admin_login',
      requestIp: undefined,
    });
  });

  it('does not send admin OTPs to unverified phones or non-admin accounts', async () => {
    const unverified = createLoginMocks({
      roleCode: 'admin',
      phoneConfirmed: false,
    });
    const customer = createLoginMocks({ roleCode: 'customer' });

    await expect(
      unverified.service.sendAdminOtp({ phone: credentials.phone }),
    ).rejects.toBeInstanceOf(BadRequestException);
    await expect(
      customer.service.sendAdminOtp({ phone: credentials.phone }),
    ).rejects.toBeInstanceOf(BadRequestException);
    expect(unverified.otpService.issueAndSendOtp).not.toHaveBeenCalled();
    expect(customer.otpService.issueAndSendOtp).not.toHaveBeenCalled();
  });

  it('requires an admin OTP and an Admin Console role before returning an admin session', async () => {
    const admin = createLoginMocks({ roleCode: 'admin' });
    await expect(admin.service.loginAdmin(credentials)).resolves.toMatchObject({
      profile: { id: admin.profile.id },
    });
    expect(admin.authSessions.createSession).toHaveBeenCalledWith(
      admin.profile.id,
      expect.any(Object),
    );
    expect(admin.otpService.consumeOtp).toHaveBeenCalledWith({
      phone: credentials.phone,
      purpose: 'admin_login',
      otp: credentials.otp,
    });

    const customer = createLoginMocks({ roleCode: 'customer' });
    await expect(customer.service.loginAdmin(credentials)).rejects.toBeInstanceOf(
      ForbiddenException,
    );
    expect(customer.signInWithPassword).not.toHaveBeenCalled();
  });

  it('does not grant an admin session when OTP verification fails', async () => {
    const otpError = new UnauthorizedException(
      "That OTP isn't correct. Check the code and try again.",
    );
    const mock = createLoginMocks({ roleCode: 'admin', otpError });

    await expect(mock.service.loginAdmin(credentials)).rejects.toBe(otpError);
    expect(mock.signInWithPassword).not.toHaveBeenCalled();
  });

  it('rejects a Customer without configured login grants using a generic OTP error', async () => {
    const mock = createLoginMocks({
      rolloutCodes: [
        'customer_onboarding.login_logout',
        'customer_onboarding.verify_mobile_otp',
      ],
    });

    await expect(mock.service.login(credentials)).rejects.toMatchObject({
      constructor: UnauthorizedException,
      response: {
        message: "That OTP isn't correct. Check the code and try again.",
      },
    });
    expect(mock.signInWithPassword).not.toHaveBeenCalled();
  });

  it.each(['admin', 'cook', 'delivery_partner'] as const)(
    'preserves %s login when Customer onboarding permissions are rolled out',
    async (roleCode) => {
      const mock = createLoginMocks({
        roleCode,
        rolloutCodes: [
          'customer_onboarding.login_logout',
          'customer_onboarding.verify_mobile_otp',
        ],
      });

      await expect(mock.service.login(credentials)).resolves.toMatchObject({
        profile: { id: mock.profile.id },
      });
      expect(mock.customerGrantsQuery.in).not.toHaveBeenCalled();
      expect(mock.signInWithPassword).toHaveBeenCalledTimes(1);
    },
  );

  it('records a successful login only after the account has a verified Admin Console role', async () => {
    const mock = createLoginMocks({ roleCode: 'admin' });

    await expect(mock.service.login(credentials)).resolves.toMatchObject({
      profile: { id: mock.profile.id },
    });

    expect(mock.auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        actorProfileId: mock.profile.id,
        actorRoleCode: 'admin',
        actionCode: 'auth.login.succeeded',
        activityKind: 'login',
        category: 'login_security',
        status: 'success',
      }),
    );
    expect(JSON.stringify(mock.auditService.record.mock.calls)).not.toContain(
      credentials.otp,
    );
    expect(JSON.stringify(mock.auditService.record.mock.calls)).not.toContain(
      credentials.phone,
    );
  });

  it('records a known Admin Console login failure without logging credentials', async () => {
    const mock = createLoginMocks({
      roleCode: 'delivery_partner',
      authError: { message: 'invalid credentials', status: 400 },
    });

    await expect(mock.service.login(credentials)).rejects.toBeInstanceOf(
      UnauthorizedException,
    );

    expect(mock.auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        actorProfileId: mock.profile.id,
        actorRoleCode: 'delivery_partner',
        actionCode: 'auth.login.failed',
        status: 'failed',
        resultCode: 'authentication_rejected',
      }),
    );
    expect(JSON.stringify(mock.auditService.record.mock.calls)).not.toContain(
      credentials.otp,
    );
    expect(JSON.stringify(mock.auditService.record.mock.calls)).not.toContain(
      credentials.phone,
    );
  });

  it('records rejected OTP challenges without attributing or logging credentials', async () => {
    const otpError = new UnauthorizedException(
      "That OTP isn't correct. Check the code and try again.",
    );
    const mock = createLoginMocks({ otpError });

    await expect(mock.service.login(credentials)).rejects.toBe(otpError);

    expect(mock.auditService.record).toHaveBeenCalledWith(
      expect.objectContaining({
        actorProfileId: null,
        actorRoleCode: 'system',
        actionCode: 'auth.login.otp_rejected',
        activityKind: 'security',
        category: 'login_security',
        status: 'failed',
        resultCode: 'otp_rejected',
        metadata: { failure_category: 'otp_rejected' },
      }),
    );
    const auditPayload = JSON.stringify(mock.auditService.record.mock.calls);
    expect(auditPayload).not.toContain(credentials.phone);
    expect(auditPayload).not.toContain(credentials.otp);
    expect(mock.signInWithPassword).not.toHaveBeenCalled();
  });

  it('keeps OTP rejection behavior safe when audit persistence fails', async () => {
    const otpError = new UnauthorizedException(
      "That OTP isn't correct. Check the code and try again.",
    );
    const loggerError = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const mock = createLoginMocks({
      otpError,
      auditError: new Error(
        `database error phone=${credentials.phone} otp=${credentials.otp}`,
      ),
    });

    try {
      await expect(mock.service.login(credentials)).rejects.toBe(otpError);

      expect(loggerError).toHaveBeenCalledWith(
        expect.stringContaining(
          'Anonymous OTP challenge audit event failed code=audit_failure',
        ),
      );
      expect(JSON.stringify(loggerError.mock.calls)).not.toContain(
        credentials.phone,
      );
      expect(JSON.stringify(loggerError.mock.calls)).not.toContain(
        credentials.otp,
      );
      expect(mock.signInWithPassword).not.toHaveBeenCalled();
    } finally {
      loggerError.mockRestore();
    }
  });

});
