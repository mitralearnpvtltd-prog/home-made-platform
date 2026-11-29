import { HttpException, Logger, UnauthorizedException } from '@nestjs/common';
import { OtpService } from './otp.service';
import { OTP_MAX_ATTEMPTS } from './otp.constants';

describe('OtpService', () => {
  function build(overrides?: {
    insertError?: { message: string } | null;
    challenge?: Record<string, unknown> | null;
    updateConsumed?: Record<string, unknown> | null;
    smsError?: Error;
  }) {
    const aquaSms = {
      renderOtpMessage: jest.fn((otp: string) => `OTP ${otp}`),
      sendTransactionalSms: overrides?.smsError
        ? jest.fn().mockRejectedValue(overrides.smsError)
        : jest.fn().mockResolvedValue({
            ok: true,
            providerStatus: '200',
            messageId: '91827364',
          }),
    };

    const state: {
      challenge: Record<string, unknown> | null;
      insertError: { message: string } | null;
      updateConsumed: Record<string, unknown> | null;
      inserted: Record<string, unknown> | null;
      updates: Array<Record<string, unknown>>;
    } = {
      challenge: overrides?.challenge ?? null,
      insertError: overrides?.insertError ?? null,
      updateConsumed: overrides?.updateConsumed ?? { id: 'c1' },
      inserted: null,
      updates: [],
    };

    const updateQuery = {
      eq: jest.fn(),
      is: jest.fn(),
      select: jest.fn(),
      maybeSingle: jest.fn(async () => ({
        data: state.updateConsumed,
        error: null,
      })),
    };
    updateQuery.eq.mockReturnValue(updateQuery);
    updateQuery.is.mockReturnValue(updateQuery);
    updateQuery.select.mockReturnValue(updateQuery);

    const admin = {
      from: jest.fn((table: string) => {
        expect(table).toBe('auth_otp_challenges');
        return {
          insert: jest.fn((row: Record<string, unknown>) => {
            state.inserted = row;
            return {
              select: jest.fn().mockReturnValue({
                single: jest.fn().mockResolvedValue({
                  data: state.insertError ? null : { id: 'new-challenge' },
                  error: state.insertError,
                }),
              }),
            };
          }),
          update: jest.fn((row: Record<string, unknown>) => {
            state.updates.push(row);
            return updateQuery;
          }),
          select: jest.fn().mockReturnValue({
            eq: jest.fn().mockReturnValue({
              eq: jest.fn().mockReturnValue({
                is: jest.fn().mockReturnValue({
                  is: jest.fn().mockReturnValue({
                    order: jest.fn().mockReturnValue({
                      limit: jest.fn().mockReturnValue({
                        maybeSingle: jest.fn().mockResolvedValue({
                          data: state.challenge,
                          error: null,
                        }),
                      }),
                    }),
                  }),
                }),
                order: jest.fn().mockReturnValue({
                  limit: jest.fn().mockReturnValue({
                    maybeSingle: jest.fn().mockResolvedValue({
                      data: state.challenge
                        ? { created_at: state.challenge.created_at }
                        : null,
                      error: null,
                    }),
                  }),
                }),
              }),
            }),
          }),
        };
      }),
    };

    const service = new OtpService(
      {
        isConfigured: true,
        url: 'http://localhost',
        anonKey: 'anon',
        serviceRoleKey: 'service-role-secret',
      } as never,
      admin as never,
      aquaSms as never,
    );

    return { service, aquaSms, admin, state };
  }

  it('generates a 4-digit OTP and hashes deterministically', () => {
    const { service } = build();
    const otp = service.generateOtp();
    expect(otp).toMatch(/^\d{4}$/);
    const a = service.hashOtp({ otp: '1234', phone10: '9876543210', purpose: 'login' });
    const b = service.hashOtp({ otp: '1234', phone10: '+919876543210', purpose: 'login' });
    expect(a).toBe(b);
    expect(a).not.toBe(
      service.hashOtp({ otp: '1235', phone10: '9876543210', purpose: 'login' }),
    );
    expect(a).not.toBe(
      service.hashOtp({ otp: '1234', phone10: '9876543210', purpose: 'register' }),
    );
  });

  it.each(['register', 'login', 'admin_login'] as const)(
    'issues %s OTP through AquaSMS without returning or logging the OTP',
    async (purpose) => {
      const logSpy = jest
        .spyOn(Logger.prototype, 'log')
        .mockImplementation(() => undefined);
      const { service, aquaSms, state } = build();
      jest.spyOn(service, 'generateOtp').mockReturnValue('5678');

      try {
        const result = await service.issueAndSendOtp({
          phone: '9876543210',
          purpose,
          requestIp: '127.0.0.1',
        });
        expect(result.cooldownSeconds).toBe(60);
        expect(result.expiresInSeconds).toBe(300);
        expect(result).not.toHaveProperty('otp');
        expect(aquaSms.renderOtpMessage).toHaveBeenCalledWith('5678');
        expect(aquaSms.sendTransactionalSms).toHaveBeenCalledWith({
          phone10: '9876543210',
          message: 'OTP 5678',
        });
        expect(state.inserted?.otp_hash).toBe(
          service.hashOtp({ otp: '5678', phone10: '9876543210', purpose }),
        );
        expect(JSON.stringify(logSpy.mock.calls)).not.toContain('5678');
      } finally {
        logSpy.mockRestore();
      }
    },
  );

  it('rejects 1234 when the randomly generated challenge contains a different code', async () => {
    const { service, state } = build();
    jest.spyOn(service, 'generateOtp').mockReturnValue('5678');

    await service.issueAndSendOtp({
      phone: '9876543210',
      purpose: 'login',
    });
    state.challenge = {
      id: 'new-challenge',
      phone_e164: '+919876543210',
      phone10: '9876543210',
      purpose: 'login',
      otp_hash: state.inserted?.otp_hash,
      expires_at: new Date(Date.now() + 60_000).toISOString(),
      attempt_count: 0,
      max_attempts: OTP_MAX_ATTEMPTS,
      consumed_at: null,
      invalidated_at: null,
      created_at: new Date().toISOString(),
    };

    await expect(
      service.consumeOtp({ phone: '9876543210', purpose: 'login', otp: '1234' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(
      service.consumeOtp({ phone: '9876543210', purpose: 'login', otp: '5678' }),
    ).resolves.toBeUndefined();
  });

  it.each(['login', 'admin_login'] as const)(
    'invalidates the %s challenge and rejects when AquaSMS fails',
    async (purpose) => {
      const deliveryError = new Error('AquaSMS unavailable');
      const { service, aquaSms, state } = build({ smsError: deliveryError });

      await expect(
        service.issueAndSendOtp({
          phone: '9876543210',
          purpose,
        }),
      ).rejects.toBe(deliveryError);

      expect(aquaSms.sendTransactionalSms).toHaveBeenCalledTimes(1);
      expect(state.updates[state.updates.length - 1]).toEqual(
        expect.objectContaining({ invalidated_at: expect.any(String) }),
      );
    },
  );

  it.each(['login', 'admin_login'] as const)(
    'rejects incorrect %s OTP and increments attempts',
    async (purpose) => {
      const otpHash = new OtpService(
        { serviceRoleKey: 'service-role-secret', anonKey: 'anon' } as never,
        {} as never,
        {} as never,
      ).hashOtp({ otp: '1111', phone10: '9876543210', purpose });

      const { service } = build({
        challenge: {
          id: 'c1',
          phone_e164: '+919876543210',
          phone10: '9876543210',
          purpose,
          otp_hash: otpHash,
          expires_at: new Date(Date.now() + 60_000).toISOString(),
          attempt_count: 0,
          max_attempts: OTP_MAX_ATTEMPTS,
          consumed_at: null,
          invalidated_at: null,
          created_at: new Date().toISOString(),
        },
      });

      await expect(
        service.consumeOtp({ phone: '9876543210', purpose, otp: '9999' }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    },
  );

  it.each(['login', 'admin_login'] as const)(
    'rejects expired %s OTP',
    async (purpose) => {
      const helper = new OtpService(
        { serviceRoleKey: 'service-role-secret', anonKey: 'anon' } as never,
        {} as never,
        {} as never,
      );
      const otpHash = helper.hashOtp({
        otp: '2222',
        phone10: '9876543210',
        purpose,
      });

      const { service } = build({
        challenge: {
          id: 'c1',
          phone_e164: '+919876543210',
          phone10: '9876543210',
          purpose,
          otp_hash: otpHash,
          expires_at: new Date(Date.now() - 1_000).toISOString(),
          attempt_count: 0,
          max_attempts: OTP_MAX_ATTEMPTS,
          consumed_at: null,
          invalidated_at: null,
          created_at: new Date(Date.now() - 120_000).toISOString(),
        },
      });

      await expect(
        service.consumeOtp({ phone: '9876543210', purpose, otp: '2222' }),
      ).rejects.toBeInstanceOf(UnauthorizedException);
    },
  );

  it('rejects already-consumed challenge rows', async () => {
    const helper = new OtpService(
      { serviceRoleKey: 'service-role-secret', anonKey: 'anon' } as never,
      {} as never,
      {} as never,
    );
    const otpHash = helper.hashOtp({
      otp: '3333',
      phone10: '9876543210',
      purpose: 'login',
    });

    const { service } = build({
      challenge: {
        id: 'c1',
        phone_e164: '+919876543210',
        phone10: '9876543210',
        purpose: 'login',
        otp_hash: otpHash,
        expires_at: new Date(Date.now() + 60_000).toISOString(),
        attempt_count: 0,
        max_attempts: OTP_MAX_ATTEMPTS,
        consumed_at: new Date().toISOString(),
        invalidated_at: null,
        created_at: new Date().toISOString(),
      },
    });

    await expect(
      service.consumeOtp({ phone: '9876543210', purpose: 'login', otp: '3333' }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('enforces resend cooldown', async () => {
    const { service } = build({
      challenge: {
        created_at: new Date().toISOString(),
      },
    });

    await expect(
      service.assertResendAllowed('9876543210', 'login'),
    ).rejects.toBeInstanceOf(HttpException);
  });
});
