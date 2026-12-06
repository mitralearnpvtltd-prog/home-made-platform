import { createHash } from 'node:crypto';
import {
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Session, SupabaseClient } from '@supabase/supabase-js';
import { createSupabaseAnonClient } from '../supabase/supabase.client';
import {
  SUPABASE_ADMIN_CLIENT,
  SUPABASE_CONFIG,
} from '../supabase/supabase.constants';
import type { SupabaseRuntimeConfig } from '../supabase/supabase.types';
import type { AuthSessionDto } from './auth.types';

export const AUTH_SESSION_MAX_AGE_MS = 6 * 24 * 60 * 60 * 1000;

const SESSION_TABLE = 'aahaa_auth_sessions';
const SESSION_ID_PATTERN =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type TokenClaims = {
  sub?: unknown;
  session_id?: unknown;
};

type AuthSessionRow = {
  session_id: string;
  user_id: string;
  refresh_token_hash: string | null;
  max_expires_at: string;
  revoked_at: string | null;
};

type ProviderSessionDetails = {
  session_id: string;
  user_id: string;
  created_at: string | null;
  not_after: string | null;
};

@Injectable()
export class AuthSessionService {
  private readonly logger = new Logger(AuthSessionService.name);

  constructor(
    @Inject(SUPABASE_CONFIG) private readonly config: SupabaseRuntimeConfig,
    @Inject(SUPABASE_ADMIN_CLIENT)
    private readonly admin: SupabaseClient | null,
  ) {}

  async createSession(
    userId: string,
    session: AuthSessionDto,
  ): Promise<void> {
    const claims = this.readTokenClaims(session.accessToken);
    if (
      !claims ||
      claims.sub !== userId ||
      typeof claims.session_id !== 'string' ||
      !SESSION_ID_PATTERN.test(claims.session_id) ||
      !session.refreshToken
    ) {
      throw new UnauthorizedException(
        'The authentication provider returned an invalid session.',
      );
    }

    const details = await this.readProviderSessionDetails(
      claims.session_id,
      userId,
    );
    const { issuedAt, maxExpiresAt } =
      this.getProviderSessionLifetime(details);
    if (maxExpiresAt <= Date.now()) {
      throw new UnauthorizedException(
        'The authentication provider returned an expired session.',
      );
    }

    const { error } = await this.requireAdmin().from(SESSION_TABLE).insert({
      session_id: claims.session_id,
      user_id: userId,
      refresh_token_hash: this.hashRefreshToken(session.refreshToken),
      issued_at: new Date(issuedAt).toISOString(),
      max_expires_at: new Date(maxExpiresAt).toISOString(),
    });

    if (error) {
      this.logger.error(
        `Unable to persist authentication session code=${error.code ?? 'unknown'}`,
      );
      throw new ServiceUnavailableException(
        'Unable to create a persistent login session. Please try again.',
      );
    }
  }

  async assertActiveSession(accessToken: string, userId: string): Promise<void> {
    const claims = this.readTokenClaims(accessToken);
    if (
      !claims ||
      claims.sub !== userId ||
      typeof claims.session_id !== 'string' ||
      !SESSION_ID_PATTERN.test(claims.session_id)
    ) {
      throw new UnauthorizedException(
        'Invalid or expired session. Please log in again.',
      );
    }

    const { data, error } = await this.requireAdmin()
      .from(SESSION_TABLE)
      .select(
        'session_id,user_id,refresh_token_hash,max_expires_at,revoked_at',
      )
      .eq('session_id', claims.session_id)
      .maybeSingle();

    if (error) {
      this.logger.error(
        `Unable to validate authentication session code=${error.code ?? 'unknown'}`,
      );
      throw new ServiceUnavailableException(
        'Unable to validate the login session. Please try again.',
      );
    }

    let row = data as AuthSessionRow | null;
    if (!row) {
      row = await this.adoptLegacySession(claims.session_id, userId);
    }
    if (
      row.user_id !== userId ||
      row.revoked_at !== null ||
      !this.hasValidMaximumLifetime(row.max_expires_at)
    ) {
      throw new UnauthorizedException(
        'Your login session has expired. Please log in again.',
      );
    }
  }

  async refreshSession(refreshToken: string): Promise<AuthSessionDto> {
    if (!refreshToken.trim()) {
      throw new UnauthorizedException(
        'Your login session has expired. Please log in again.',
      );
    }

    const currentHash = this.hashRefreshToken(refreshToken);
    const { data, error: lookupError } = await this.requireAdmin()
      .from(SESSION_TABLE)
      .select(
        'session_id,user_id,refresh_token_hash,max_expires_at,revoked_at',
      )
      .eq('refresh_token_hash', currentHash)
      .maybeSingle();

    if (lookupError) {
      this.logger.error(
        `Unable to look up refresh session code=${lookupError.code ?? 'unknown'}`,
      );
      throw new ServiceUnavailableException(
        'Unable to refresh the login session. Please try again.',
      );
    }

    const row = data as AuthSessionRow | null;
    if (
      row &&
      (row.revoked_at !== null ||
        !this.hasValidMaximumLifetime(row.max_expires_at))
    ) {
      throw new UnauthorizedException(
        'Your login session has expired. Please log in again.',
      );
    }

    const refreshClient = createSupabaseAnonClient(this.config);
    if (!refreshClient) {
      throw new ServiceUnavailableException(
        'Authentication is not configured on the API.',
      );
    }

    const { data: refreshed, error: refreshError } =
      await refreshClient.auth.refreshSession({
        refresh_token: refreshToken,
      });

    if (refreshError || !refreshed.session) {
      if (refreshError?.status === 400 || refreshError?.status === 401) {
        if (row) await this.revokeRefreshHash(row, currentHash);
        throw new UnauthorizedException(
          'Your login session has expired. Please log in again.',
        );
      }
      throw new ServiceUnavailableException(
        'Unable to refresh the login session. Please try again.',
      );
    }

    const nextSession = this.toSessionDto(refreshed.session);
    const nextClaims = this.readTokenClaims(nextSession.accessToken);
    if (
      !nextClaims ||
      typeof nextClaims.sub !== 'string' ||
      typeof nextClaims.session_id !== 'string' ||
      !SESSION_ID_PATTERN.test(nextClaims.session_id) ||
      (row &&
        (nextClaims.sub !== row.user_id ||
          nextClaims.session_id !== row.session_id))
    ) {
      if (row) await this.revokeRefreshHash(row, currentHash);
      throw new UnauthorizedException(
        'The authentication provider returned an invalid session.',
      );
    }

    const sessionRow = row ?? await this.findSessionById(nextClaims.session_id);
    const activeRow =
      sessionRow ??
      (await this.adoptLegacySession(nextClaims.session_id, nextClaims.sub));
    if (
      activeRow.user_id !== nextClaims.sub ||
      activeRow.revoked_at !== null ||
      !this.hasValidMaximumLifetime(activeRow.max_expires_at) ||
      (!row && activeRow.refresh_token_hash !== null)
    ) {
      throw new UnauthorizedException(
        'Your login session has expired. Please log in again.',
      );
    }

    let update = this.requireAdmin()
      .from(SESSION_TABLE)
      .update({
        refresh_token_hash: this.hashRefreshToken(nextSession.refreshToken),
        last_refreshed_at: new Date().toISOString(),
      })
      .eq('session_id', activeRow.session_id)
      .is('revoked_at', null);
    update = row
      ? update.eq('refresh_token_hash', currentHash)
      : update.is('refresh_token_hash', null);
    const { data: updated, error: updateError } = await update
      .select('session_id')
      .maybeSingle();

    if (updateError) {
      this.logger.error(
        `Unable to rotate refresh token code=${updateError.code ?? 'unknown'}`,
      );
      throw new ServiceUnavailableException(
        'Unable to save the refreshed login session. Please try again.',
      );
    }
    if (!updated) {
      throw new UnauthorizedException(
        'This refresh token is no longer valid. Please log in again.',
      );
    }

    return nextSession;
  }

  async revokeSession(accessToken: string, userId: string): Promise<void> {
    const claims = this.readTokenClaims(accessToken);
    if (
      !claims ||
      claims.sub !== userId ||
      typeof claims.session_id !== 'string' ||
      !SESSION_ID_PATTERN.test(claims.session_id)
    ) {
      throw new UnauthorizedException(
        'Invalid or expired session. Please log in again.',
      );
    }

    const { error } = await this.requireAdmin()
      .from(SESSION_TABLE)
      .update({
        revoked_at: new Date().toISOString(),
        refresh_token_hash: null,
      })
      .eq('session_id', claims.session_id)
      .eq('user_id', userId)
      .is('revoked_at', null);

    if (error) {
      this.logger.error(
        `Unable to revoke authentication session code=${error.code ?? 'unknown'}`,
      );
      throw new ServiceUnavailableException(
        'Unable to revoke the login session. Please try again.',
      );
    }
  }

  private async revokeRefreshHash(
    row: AuthSessionRow,
    refreshTokenHash: string,
  ): Promise<void> {
    const { error } = await this.requireAdmin()
      .from(SESSION_TABLE)
      .update({
        revoked_at: new Date().toISOString(),
        refresh_token_hash: null,
      })
      .eq('session_id', row.session_id)
      .eq('refresh_token_hash', refreshTokenHash)
      .is('revoked_at', null);

    if (error) {
      this.logger.error(
        `Unable to revoke invalid refresh session code=${error.code ?? 'unknown'}`,
      );
      throw new ServiceUnavailableException(
        'Unable to invalidate the expired login session.',
      );
    }
  }

  private async findSessionById(
    sessionId: string,
  ): Promise<AuthSessionRow | null> {
    const { data, error } = await this.requireAdmin()
      .from(SESSION_TABLE)
      .select(
        'session_id,user_id,refresh_token_hash,max_expires_at,revoked_at',
      )
      .eq('session_id', sessionId)
      .maybeSingle();

    if (error) {
      this.logger.error(
        `Unable to load authentication session code=${error.code ?? 'unknown'}`,
      );
      throw new ServiceUnavailableException(
        'Unable to verify the login session. Please try again.',
      );
    }

    return (data as AuthSessionRow | null) ?? null;
  }

  private async adoptLegacySession(
    sessionId: string,
    userId: string,
  ): Promise<AuthSessionRow> {
    const details = await this.readProviderSessionDetails(sessionId, userId);
    const { issuedAt, maxExpiresAt } =
      this.getProviderSessionLifetime(details);
    if (maxExpiresAt <= Date.now()) {
      throw new UnauthorizedException(
        'Your login session has expired. Please log in again.',
      );
    }

    const { error: insertError } = await this.requireAdmin()
      .from(SESSION_TABLE)
      .upsert(
        {
          session_id: sessionId,
          user_id: userId,
          refresh_token_hash: null,
          issued_at: new Date(issuedAt).toISOString(),
          max_expires_at: new Date(maxExpiresAt).toISOString(),
        },
        { onConflict: 'session_id', ignoreDuplicates: true },
      );

    if (insertError) {
      this.logger.error(
        `Unable to register legacy authentication session code=${insertError.code ?? 'unknown'}`,
      );
      throw new ServiceUnavailableException(
        'Unable to preserve the existing login session. Please try again.',
      );
    }

    const session = await this.findSessionById(sessionId);
    if (!session) {
      throw new ServiceUnavailableException(
        'Unable to preserve the existing login session. Please try again.',
      );
    }
    return session;
  }

  private async readProviderSessionDetails(
    sessionId: string,
    userId: string,
  ): Promise<ProviderSessionDetails> {
    const { data, error } = await this.requireAdmin().rpc(
      'aahaa_auth_session_details',
      {
        p_session_id: sessionId,
        p_user_id: userId,
      },
    );
    if (error) {
      this.logger.error(
        `Unable to load provider authentication session code=${error.code ?? 'unknown'}`,
      );
      throw new ServiceUnavailableException(
        'Unable to verify the login session. Please try again.',
      );
    }

    const details = (Array.isArray(data) ? data[0] : data) as
      | ProviderSessionDetails
      | null;
    if (
      !details ||
      details.session_id !== sessionId ||
      details.user_id !== userId ||
      !details.created_at ||
      !Number.isFinite(Date.parse(details.created_at)) ||
      (details.not_after !== null &&
        !Number.isFinite(Date.parse(details.not_after)))
    ) {
      throw new UnauthorizedException(
        'Your login session has expired. Please log in again.',
      );
    }

    return details;
  }

  private getProviderSessionLifetime(
    details: ProviderSessionDetails,
  ): { issuedAt: number; maxExpiresAt: number } {
    const issuedAt = Date.parse(details.created_at ?? '');
    const providerExpiry = details.not_after
      ? Date.parse(details.not_after)
      : Number.POSITIVE_INFINITY;
    if (providerExpiry <= issuedAt) {
      throw new UnauthorizedException(
        'Your login session has expired. Please log in again.',
      );
    }

    return {
      issuedAt,
      maxExpiresAt: Math.min(
        issuedAt + AUTH_SESSION_MAX_AGE_MS,
        providerExpiry,
      ),
    };
  }

  private readTokenClaims(accessToken: string): TokenClaims | null {
    const payload = accessToken.split('.')[1];
    if (!payload) return null;

    try {
      const claims: unknown = JSON.parse(
        Buffer.from(payload, 'base64url').toString('utf8'),
      );
      if (typeof claims !== 'object' || claims === null) return null;
      return claims as TokenClaims;
    } catch {
      return null;
    }
  }

  private hashRefreshToken(refreshToken: string): string {
    return createHash('sha256').update(refreshToken, 'utf8').digest('hex');
  }

  private hasValidMaximumLifetime(maxExpiresAt: string): boolean {
    const expiresAt = Date.parse(maxExpiresAt);
    return Number.isFinite(expiresAt) && expiresAt > Date.now();
  }

  private toSessionDto(session: Session): AuthSessionDto {
    return {
      accessToken: session.access_token,
      refreshToken: session.refresh_token,
      expiresIn: session.expires_in,
      expiresAt: session.expires_at ?? null,
      tokenType: session.token_type,
    };
  }

  private requireAdmin(): SupabaseClient {
    if (!this.admin) {
      throw new ServiceUnavailableException(
        'Authentication session storage is not configured on the API.',
      );
    }
    return this.admin;
  }
}
