import { createHash } from 'node:crypto';
import { UnauthorizedException } from '@nestjs/common';
import { createSupabaseAnonClient } from '../supabase/supabase.client';
import {
  AuthSessionService,
  AUTH_SESSION_MAX_AGE_MS,
} from './auth-session.service';

jest.mock('../supabase/supabase.client', () => ({
  createSupabaseAnonClient: jest.fn(),
}));

const userId = '93b87e17-fdea-4e31-b303-6e9a29ac1524';
const secondUserId = '30ef9871-dbad-4265-8182-55914cce3be0';
const sessionId = '33b7749a-ab7e-45c1-bc35-0115ac028a17';
const secondSessionId = 'c13876fe-426d-43e4-954b-d6add8a5daea';

function accessToken(sub = userId, session = sessionId): string {
  const payload = Buffer.from(
    JSON.stringify({ sub, session_id: session }),
  ).toString('base64url');
  return `header.${payload}.signature`;
}

function makeQuery(result: Record<string, unknown> = { error: null }) {
  const query = {} as {
    insert: jest.Mock;
    upsert: jest.Mock;
    select: jest.Mock;
    eq: jest.Mock;
    is: jest.Mock;
    update: jest.Mock;
    maybeSingle: jest.Mock;
    then: (
      resolve: (value: unknown) => unknown,
      reject?: (reason: unknown) => unknown,
    ) => Promise<unknown>;
  };
  query.insert = jest.fn().mockReturnValue(query);
  query.upsert = jest.fn().mockReturnValue(query);
  query.select = jest.fn().mockReturnValue(query);
  query.eq = jest.fn().mockReturnValue(query);
  query.is = jest.fn().mockReturnValue(query);
  query.update = jest.fn().mockReturnValue(query);
  query.maybeSingle = jest.fn().mockResolvedValue(result);
  query.then = (resolve, reject) => Promise.resolve(result).then(resolve, reject);
  return query;
}

function sessionRow(overrides: Record<string, unknown> = {}) {
  return {
    session_id: sessionId,
    user_id: userId,
    refresh_token_hash: 'old-token-hash',
    max_expires_at: new Date(Date.now() + AUTH_SESSION_MAX_AGE_MS).toISOString(),
    revoked_at: null,
    ...overrides,
  };
}

function createService(
  admin: { from: jest.Mock; rpc?: jest.Mock },
  providerDetails: Partial<{
    session_id: string;
    user_id: string;
    created_at: string | null;
    not_after: string | null;
  }> = {},
) {
  const rpc =
    admin.rpc ??
    jest.fn().mockImplementation(
      (
        _functionName: string,
        params: { p_session_id: string; p_user_id: string },
      ) =>
        Promise.resolve({
          data: [
            {
              session_id: params.p_session_id,
              user_id: params.p_user_id,
              created_at: new Date(Date.now() - 1000).toISOString(),
              not_after: null,
              ...providerDetails,
            },
          ],
          error: null,
        }),
    );
  return new AuthSessionService(
    { isConfigured: true, url: 'https://example.test', anonKey: 'anon' } as never,
    { ...admin, rpc } as never,
  );
}

describe('AuthSessionService', () => {
  afterEach(() => {
    jest.clearAllMocks();
  });

  it('stores only a refresh-token hash with a fixed six-day expiry', async () => {
    const query = makeQuery();
    const providerCreatedAt = new Date(Date.now() - 10_000);
    const service = createService(
      { from: jest.fn(() => query) },
      { created_at: providerCreatedAt.toISOString() },
    );

    await service.createSession(
      userId,
      {
        accessToken: accessToken(),
        refreshToken: 'refresh-token-value',
        expiresIn: 3600,
        expiresAt: null,
        tokenType: 'bearer',
      },
    );

    const inserted = query.insert.mock.calls[0][0] as Record<string, unknown>;
    const issuedAt = Date.parse(String(inserted.issued_at));
    const maxExpiresAt = Date.parse(String(inserted.max_expires_at));
    expect(issuedAt).toBe(providerCreatedAt.getTime());
    expect(maxExpiresAt - issuedAt).toBe(AUTH_SESSION_MAX_AGE_MS);
    expect(inserted.refresh_token_hash).toBe(
      createHash('sha256').update('refresh-token-value').digest('hex'),
    );
    expect(inserted.refresh_token_hash).not.toBe('refresh-token-value');
    expect(inserted).not.toHaveProperty('otp');
  });

  it('caps a new session at the provider not-after time', async () => {
    const query = makeQuery();
    const providerCreatedAt = new Date(Date.now() - 60_000);
    const providerExpiry = new Date(providerCreatedAt.getTime() + 2 * 60_000);
    const service = createService(
      { from: jest.fn(() => query) },
      {
        created_at: providerCreatedAt.toISOString(),
        not_after: providerExpiry.toISOString(),
      },
    );

    await service.createSession(userId, {
      accessToken: accessToken(),
      refreshToken: 'refresh-token-value',
      expiresIn: 3600,
      expiresAt: null,
      tokenType: 'bearer',
    });

    expect(query.insert.mock.calls[0][0]).toMatchObject({
      issued_at: providerCreatedAt.toISOString(),
      max_expires_at: providerExpiry.toISOString(),
    });
  });

  it('does not create a session when provider metadata is unavailable', async () => {
    const query = makeQuery();
    const service = createService(
      { from: jest.fn(() => query) },
      { created_at: null },
    );

    await expect(
      service.createSession(userId, {
        accessToken: accessToken(),
        refreshToken: 'refresh-token-value',
        expiresIn: 3600,
        expiresAt: null,
        tokenType: 'bearer',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
    expect(query.insert).not.toHaveBeenCalled();
  });

  it('applies the same fixed six-day expiry to every login flow', async () => {
    const query = makeQuery();
    const service = createService({ from: jest.fn(() => query) });

    await service.createSession(
      userId,
      {
        accessToken: accessToken(),
        refreshToken: 'admin-refresh-token',
        expiresIn: 3600,
        expiresAt: null,
        tokenType: 'bearer',
      },
    );

    expect(query.insert.mock.calls[0][0]).toMatchObject({
      max_expires_at: expect.any(String),
    });
  });

  it('stores different users as independent session rows', async () => {
    const firstInsert = makeQuery();
    const secondInsert = makeQuery();
    const admin = {
      from: jest.fn().mockReturnValueOnce(firstInsert).mockReturnValueOnce(secondInsert),
    };
    const service = createService(admin);

    await service.createSession(userId, {
      accessToken: accessToken(userId, sessionId),
      refreshToken: 'first-refresh-token',
      expiresIn: 3600,
      expiresAt: null,
      tokenType: 'bearer',
    });
    await service.createSession(secondUserId, {
      accessToken: accessToken(secondUserId, secondSessionId),
      refreshToken: 'second-refresh-token',
      expiresIn: 3600,
      expiresAt: null,
      tokenType: 'bearer',
    });

    expect(firstInsert.insert.mock.calls[0][0]).toMatchObject({
      session_id: sessionId,
      user_id: userId,
    });
    expect(secondInsert.insert.mock.calls[0][0]).toMatchObject({
      session_id: secondSessionId,
      user_id: secondUserId,
    });
  });

  it('keeps the fixed expiry while rotating the refresh-token hash', async () => {
    const lookup = makeQuery({ data: sessionRow(), error: null });
    const update = makeQuery({ data: { session_id: sessionId }, error: null });
    const admin = {
      from: jest.fn().mockReturnValueOnce(lookup).mockReturnValueOnce(update),
    };
    const refreshSession = jest.fn().mockResolvedValue({
      data: {
        session: {
          access_token: accessToken(),
          refresh_token: 'rotated-refresh-token',
          expires_in: 3600,
          expires_at: 1_800_000_000,
          token_type: 'bearer',
        },
      },
      error: null,
    });
    jest.mocked(createSupabaseAnonClient).mockReturnValue({
      auth: { refreshSession },
    } as never);
    const service = createService(admin);

    const refreshed = await service.refreshSession('old-refresh-token');

    expect(refreshed.refreshToken).toBe('rotated-refresh-token');
    expect(refreshSession).toHaveBeenCalledWith({
      refresh_token: 'old-refresh-token',
    });
    expect(update.eq).toHaveBeenCalledWith(
      'refresh_token_hash',
      createHash('sha256').update('old-refresh-token').digest('hex'),
    );
    const updated = update.update.mock.calls[0][0] as Record<string, unknown>;
    expect(updated.refresh_token_hash).toBe(
      createHash('sha256').update('rotated-refresh-token').digest('hex'),
    );
    expect(updated).not.toHaveProperty('max_expires_at');
  });

  it('rejects refresh after the fixed six-day maximum expires', async () => {
    const lookup = makeQuery({
      data: sessionRow({ max_expires_at: new Date(Date.now() - 1).toISOString() }),
      error: null,
    });
    const service = createService({ from: jest.fn(() => lookup) });
    const refreshSession = jest.fn();
    jest.mocked(createSupabaseAnonClient).mockReturnValue({
      auth: { refreshSession },
    } as never);

    await expect(service.refreshSession('old-refresh-token')).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
    expect(refreshSession).not.toHaveBeenCalled();
  });

  it('adopts a valid pre-registry session without resetting its original expiry', async () => {
    const issuedAt = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    const cappedAt = new Date(issuedAt.getTime() + 4 * 24 * 60 * 60 * 1000);
    const missing = makeQuery({ data: null, error: null });
    const insert = makeQuery({ error: null });
    const adopted = makeQuery({
      data: sessionRow({
        refresh_token_hash: null,
        max_expires_at: cappedAt.toISOString(),
      }),
      error: null,
    });
    const admin = {
      from: jest
        .fn()
        .mockReturnValueOnce(missing)
        .mockReturnValueOnce(insert)
        .mockReturnValueOnce(adopted),
      rpc: jest.fn().mockResolvedValue({
        data: [
          {
            session_id: sessionId,
            user_id: userId,
            created_at: issuedAt.toISOString(),
            not_after: cappedAt.toISOString(),
          },
        ],
        error: null,
      }),
    };
    const service = createService(admin);

    await expect(
      service.assertActiveSession(accessToken(), userId),
    ).resolves.toBeUndefined();

    expect(admin.rpc).toHaveBeenCalledWith('aahaa_auth_session_details', {
      p_session_id: sessionId,
      p_user_id: userId,
    });
    expect(insert.upsert.mock.calls[0][0]).toMatchObject({
      session_id: sessionId,
      user_id: userId,
      refresh_token_hash: null,
      issued_at: issuedAt.toISOString(),
      max_expires_at: cappedAt.toISOString(),
    });
  });

  it('binds a legacy refresh token to its existing row without extending expiry', async () => {
    const issuedAt = new Date(Date.now() - 2 * 24 * 60 * 60 * 1000);
    const maxExpiresAt = new Date(
      issuedAt.getTime() + AUTH_SESSION_MAX_AGE_MS,
    ).toISOString();
    const lookup = makeQuery({ data: null, error: null });
    const legacy = makeQuery({
      data: sessionRow({
        refresh_token_hash: null,
        max_expires_at: maxExpiresAt,
      }),
      error: null,
    });
    const update = makeQuery({ data: { session_id: sessionId }, error: null });
    const admin = {
      from: jest
        .fn()
        .mockReturnValueOnce(lookup)
        .mockReturnValueOnce(legacy)
        .mockReturnValueOnce(update),
      rpc: jest.fn(),
    };
    const refreshSession = jest.fn().mockResolvedValue({
      data: {
        session: {
          access_token: accessToken(),
          refresh_token: 'legacy-rotated-token',
          expires_in: 3600,
          expires_at: 1_800_000_000,
          token_type: 'bearer',
        },
      },
      error: null,
    });
    jest.mocked(createSupabaseAnonClient).mockReturnValue({
      auth: { refreshSession },
    } as never);
    const service = createService(admin);

    await expect(service.refreshSession('legacy-refresh-token')).resolves.toMatchObject({
      refreshToken: 'legacy-rotated-token',
    });

    expect(admin.rpc).not.toHaveBeenCalled();
    expect(update.update.mock.calls[0][0]).not.toHaveProperty('max_expires_at');
    expect(update.is).toHaveBeenCalledWith('refresh_token_hash', null);
    expect(update.eq).toHaveBeenCalledWith('session_id', sessionId);
  });

  it('rejects API access immediately after the session is revoked', async () => {
    const query = makeQuery({
      data: sessionRow({ revoked_at: new Date().toISOString() }),
      error: null,
    });
    const service = createService({ from: jest.fn(() => query) });

    await expect(
      service.assertActiveSession(accessToken(), userId),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('rejects a session row that has no fixed expiry', async () => {
    const query = makeQuery({
      data: sessionRow({ max_expires_at: null }),
      error: null,
    });
    const service = createService({ from: jest.fn(() => query) });

    await expect(
      service.assertActiveSession(accessToken(), userId),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('revokes the server session and removes the refresh-token hash on logout', async () => {
    const query = makeQuery();
    const service = createService({ from: jest.fn(() => query) });

    await service.revokeSession(accessToken(), userId);

    expect(query.update.mock.calls[0][0]).toMatchObject({
      refresh_token_hash: null,
    });
    expect(query.eq).toHaveBeenCalledWith('session_id', sessionId);
    expect(query.eq).toHaveBeenCalledWith('user_id', userId);
  });
});
