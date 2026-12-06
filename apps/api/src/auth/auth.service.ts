import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  Logger,
  HttpException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { Session, SupabaseClient, User } from '@supabase/supabase-js';
import { createSupabaseUserClient } from '../supabase/supabase-admin.client';
import { AdminAuditService } from '../audit/admin-audit.service';
import {
  SUPABASE_ADMIN_CLIENT,
  SUPABASE_CLIENT,
  SUPABASE_CONFIG,
} from '../supabase/supabase.constants';
import type { SupabaseRuntimeConfig } from '../supabase/supabase.types';
import type {
  AuthResponseDto,
  AuthSessionDto,
  ProfileDto,
  ProfileRow,
} from './auth.types';
import {
  deriveAccountPassword,
  normalizeIndianPhone,
  toE164India,
} from './auth.utils';
import type { LoginDto } from './dto/login.dto';
import type { RegisterDto } from './dto/register.dto';
import type { SendAdminOtpDto } from './dto/send-admin-otp.dto';
import type { SendOtpDto } from './dto/send-otp.dto';
import type { UpdateProfileDto } from './dto/update-profile.dto';
import {
  CustomerOnboardingPermissionService,
} from './customer-onboarding-permission.service';
import { AuthSessionService } from './auth-session.service';
import { CustomerTermsService } from './customer-terms.service';
import { OtpService } from './otp.service';

const REGISTER_ONBOARDING_PERMISSIONS = [
  'customer_onboarding.register_account',
  'customer_onboarding.verify_mobile_otp',
  'customer_onboarding.accept_terms',
] as const;
const LOGIN_ONBOARDING_PERMISSIONS = [
  'customer_onboarding.login_logout',
  'customer_onboarding.verify_mobile_otp',
] as const;
const ADMIN_CONSOLE_ROLE_CODES = ['admin', 'cook', 'delivery_partner'] as const;
const GENERIC_LOGIN_OTP_FAILURE =
  "That OTP isn't correct. Check the code and try again.";
const DEMO_LOGIN_PHONE = '7019297965';
const DEMO_LOGIN_OTP = '1234';
const CUSTOMER_OTP_UNAVAILABLE =
  'Unable to send OTP. Use the verified mobile number registered with your account.';
const ADMIN_OTP_UNAVAILABLE =
  'Unable to send OTP. Use the verified mobile number registered with an admin account.';

function isDemoOtpEnabled(): boolean {
  return process.env.DEMO_OTP_ENABLED === 'true';
}

type OtpSendResponse = {
  ok: true;
  cooldownSeconds: number;
  expiresInSeconds: number;
  maskedPhone?: string;
};

@Injectable()
export class AuthService {
  private readonly logger = new Logger(AuthService.name);

  constructor(
    @Inject(SUPABASE_CONFIG) private readonly config: SupabaseRuntimeConfig,
    @Inject(SUPABASE_CLIENT) private readonly anon: SupabaseClient | null,
    @Inject(SUPABASE_ADMIN_CLIENT) private readonly admin: SupabaseClient | null,
    private readonly otpService: OtpService,
    private readonly auditService: AdminAuditService,
    private readonly customerOnboardingPermissions: CustomerOnboardingPermissionService,
    private readonly customerTerms: CustomerTermsService,
    private readonly authSessions: AuthSessionService,
  ) {}

  /** Issues a hashed OTP challenge and sends it via AquaSMS. */
  async sendOtp(
    dto: SendOtpDto,
    requestIp?: string | null,
  ): Promise<OtpSendResponse> {
    this.assertConfigured();
    const phone10 = normalizeIndianPhone(dto.phone);
    if (phone10.length !== 10) {
      throw new BadRequestException(
        'phone must be a 10-digit Indian mobile number',
      );
    }

    this.logger.log(
      `OTP send request received purpose=${dto.purpose} phoneTail=${phone10.slice(-4)}`,
    );

    if (dto.purpose === 'login') {
      if (
        isDemoOtpEnabled() &&
        phone10 === DEMO_LOGIN_PHONE
      ) {
        this.otpService.enforceRequestRateLimits(phone10, requestIp);
        this.otpService.noteRequestRateLimits(phone10, requestIp);
        return {
          ok: true,
          cooldownSeconds: 60,
          expiresInSeconds: 300,
          maskedPhone: this.maskRegisteredPhone(phone10),
        };
      }
      return this.sendLoginOtp(phone10, requestIp);
    }

    await this.otpService.assertResendAllowed(phone10, 'register');

    const fullName = (dto.fullName ?? '').trim();
    const email = (dto.email ?? '').trim().toLowerCase();
    if (fullName.length < 2) {
      throw new BadRequestException('fullName is required for registration OTP');
    }
    if (!email) {
      throw new BadRequestException('email is required for registration OTP');
    }

    await this.customerOnboardingPermissions.assertCustomerPermissions(
      REGISTER_ONBOARDING_PERMISSIONS,
    );
    const result = await this.otpService.issueAndSendOtp({
      phone: phone10,
      purpose: 'register',
      requestIp,
    });
    this.logger.log(
      `OTP send completed purpose=register phoneTail=${phone10.slice(-4)} smsDispatched=true`,
    );
    return { ok: true, ...result };
  }

  async sendAdminOtp(
    dto: SendAdminOtpDto,
    requestIp?: string | null,
  ): Promise<OtpSendResponse & { maskedPhone: string }> {
    this.assertConfigured();
    if (!this.admin) {
      throw new ServiceUnavailableException(
        'Unable to verify administrator access.',
      );
    }

    const phone10 = normalizeIndianPhone(dto.phone);
    if (phone10.length !== 10) {
      throw new BadRequestException(
        'phone must be a 10-digit Indian mobile number',
      );
    }

    let requestRateLimitChecked = false;
    let requestRateLimitRecorded = false;
    try {
      this.otpService.enforceRequestRateLimits(phone10, requestIp);
      requestRateLimitChecked = true;
      await this.otpService.assertResendAllowed(phone10, 'admin_login');

      const profile = await this.findProfileByPhone(
        this.admin,
        toE164India(phone10),
      );
      if (!profile?.email) {
        throw new BadRequestException(ADMIN_OTP_UNAVAILABLE);
      }

      const registeredPhone10 = await this.getVerifiedRegisteredPhone(
        profile.id,
        profile.phone,
      );
      if (registeredPhone10 !== phone10) {
        throw new BadRequestException(ADMIN_OTP_UNAVAILABLE);
      }

      const roleCode = await this.getAdminOtpRoleCode(profile.id);
      if (!roleCode) {
        throw new BadRequestException(ADMIN_OTP_UNAVAILABLE);
      }

      const result = await this.otpService.issueAndSendOtp({
        phone: registeredPhone10,
        purpose: 'admin_login',
        requestIp,
      });
      requestRateLimitRecorded = true;
      this.logger.log(
        `OTP send completed purpose=admin_login phoneTail=${registeredPhone10.slice(-4)} smsDispatched=true`,
      );
      return {
        ok: true,
        ...result,
        maskedPhone: this.maskRegisteredPhone(registeredPhone10),
      };
    } finally {
      if (requestRateLimitChecked && !requestRateLimitRecorded) {
        this.otpService.noteRequestRateLimits(phone10, requestIp);
      }
    }
  }

  async register(dto: RegisterDto): Promise<AuthResponseDto> {
    const acceptedTermsVersion = this.customerTerms.validateConsent(
      dto.termsAccepted,
      dto.termsVersion,
    );
    await this.otpService.consumeOtp({
      phone: dto.phone,
      purpose: 'register',
      otp: dto.otp,
    });
    await this.customerOnboardingPermissions.assertCustomerPermissions(
      REGISTER_ONBOARDING_PERMISSIONS,
    );
    this.assertConfigured();
    const anon = this.requireAnon();

    const fullName = dto.fullName.trim();
    const phone10 = normalizeIndianPhone(dto.phone);
    if (phone10.length !== 10) {
      throw new BadRequestException(
        'phone must be a 10-digit Indian mobile number',
      );
    }
    const email = dto.email.trim().toLowerCase();
    const phoneE164 = toE164India(phone10);
    const password = this.accountPassword(phone10, email);

    if (this.admin) {
      const existing = await this.findProfileByPhoneOrEmail(phoneE164, email);
      if (existing) {
        throw new BadRequestException(
          'Unable to complete registration with the supplied details.',
        );
      }

      const { data: created, error: createError } =
        await this.admin.auth.admin.createUser({
          email,
          password,
          email_confirm: false,
          phone: phoneE164,
          phone_confirm: false,
          user_metadata: {
            full_name: fullName,
            phone: phoneE164,
          },
        });

      if (createError || !created.user) {
        throw this.mapAuthWriteError(
          createError?.message ?? 'Unable to create account',
        );
      }

      let profile: ProfileRow;
      try {
        profile = await this.upsertProfileRow(this.admin, {
          id: created.user.id,
          full_name: fullName,
          phone: phoneE164,
          email,
          avatar_url: null,
        });
        await this.customerTerms.recordAcceptance(
          profile.id,
          acceptedTermsVersion,
        );
        // Fail closed: an account without the customer role cannot appear in
        // admin Customers / dashboard registeredCustomers.
        await this.assignCustomerRole(created.user.id);
        const { error: confirmationError } =
          await this.admin.auth.admin.updateUserById(created.user.id, {
            email_confirm: true,
            phone_confirm: true,
          });
        if (confirmationError) {
          throw new ServiceUnavailableException(
            'Unable to activate the account after saving Terms and Conditions acceptance.',
          );
        }
      } catch (error) {
        const cleanupSucceeded = await this.cleanupNewRegistration(
          created.user.id,
        );
        if (!cleanupSucceeded) {
          throw new ServiceUnavailableException(
            'Registration could not be completed. Account cleanup requires support.',
          );
        }
        throw error;
      }

      const session = await this.signInWithPassword(anon, email, password);
      await this.authSessions.createSession(profile.id, session);
      return { profile: this.toProfileDto(profile), session };
    }

    // Customer registration requires service-role so user_roles can be written.
    // Do not create Auth users that silently omit the customer role.
    throw new ServiceUnavailableException(
      'Customer registration requires SUPABASE_SERVICE_ROLE_KEY so the customer role can be assigned.',
    );
  }

  getCustomerTermsVersion(): { termsVersion: string } {
    return { termsVersion: this.customerTerms.getCurrentVersion() };
  }

  private async cleanupNewRegistration(userId: string): Promise<boolean> {
    try {
      const { error } = await this.admin!.auth.admin.deleteUser(userId);
      if (!error) return true;
      this.logger.error(
        `Registration cleanup failed profileId=${userId} step=auth-user code=${error.code ?? 'unknown'}`,
      );
    } catch (error) {
      this.logger.error(
        `Registration cleanup failed profileId=${userId} step=auth-user code=${this.getErrorCode(error)}`,
      );
    }

    try {
      const { error } = await this.admin!
        .from('profiles')
        .delete()
        .eq('id', userId);
      if (!error) return false;
      this.logger.error(
        `Registration cleanup failed profileId=${userId} step=profile code=${error.code ?? 'unknown'}`,
      );
    } catch (error) {
      this.logger.error(
        `Registration cleanup failed profileId=${userId} step=profile code=${this.getErrorCode(error)}`,
      );
    }

    return false;
  }

  private getErrorCode(error: unknown): string {
    if (
      typeof error === 'object' &&
      error !== null &&
      'code' in error &&
      typeof error.code === 'string'
    ) {
      return error.code;
    }
    return 'unknown';
  }

  private async sendLoginOtp(
    phone10: string,
    requestIp?: string | null,
  ): Promise<OtpSendResponse> {
    let rateLimitCheckPassed = false;
    let rateLimitRecorded = false;
    try {
      this.otpService.enforceRequestRateLimits(phone10, requestIp);
      rateLimitCheckPassed = true;
      await this.otpService.assertResendAllowed(phone10, 'login');

      let profileId: string | null = null;
      let registeredPhone10: string | null = null;
      if (!this.admin) {
        throw new ServiceUnavailableException(
          'Unable to verify the registered mobile number.',
        );
      }

      const profile = await this.findProfileByPhone(
        this.admin,
        toE164India(phone10),
      );
      if (profile?.email) {
        const verifiedPhone = await this.getVerifiedRegisteredPhone(
          profile.id,
          profile.phone,
        );
        if (verifiedPhone === phone10) {
          profileId = profile.id;
          registeredPhone10 = verifiedPhone;
        }
      } else {
        const authUser = await this.findAuthUserByPhone(phone10);
        const authPhone10 = normalizeIndianPhone(authUser?.phone ?? '');
        if (
          authUser?.email &&
          authUser.phone_confirmed_at &&
          authPhone10 === phone10
        ) {
          profileId = authUser.id;
          registeredPhone10 = authPhone10;
        }
      }

      if (!profileId || !registeredPhone10) {
        throw new BadRequestException(CUSTOMER_OTP_UNAVAILABLE);
      }

      if (
        this.customerOnboardingPermissions.isAnyEnabled(
          LOGIN_ONBOARDING_PERMISSIONS,
        )
      ) {
        const legacyRole =
          await this.customerOnboardingPermissions.getLegacyAdminConsoleRole(
            profileId,
          );
        if (!legacyRole) {
          await this.customerOnboardingPermissions.assertCustomerPermissions(
            LOGIN_ONBOARDING_PERMISSIONS,
          );
        }
      }

      const result = await this.otpService.issueAndSendOtp({
        phone: registeredPhone10,
        purpose: 'login',
        requestIp,
      });
      rateLimitRecorded = true;
      this.logger.log(
        `OTP send completed purpose=login phoneTail=${registeredPhone10.slice(-4)} smsDispatched=true`,
      );
      return {
        ok: true,
        ...result,
        maskedPhone: this.maskRegisteredPhone(registeredPhone10),
      };
    } catch (error) {
      if (rateLimitCheckPassed && !rateLimitRecorded) {
        this.otpService.noteRequestRateLimits(phone10, requestIp);
      }
      throw error;
    }
  }

  async login(dto: LoginDto): Promise<AuthResponseDto> {
    const isDemoLogin =
      isDemoOtpEnabled() &&
      dto.phone === DEMO_LOGIN_PHONE &&
      dto.otp === DEMO_LOGIN_OTP;

    if (!isDemoLogin) {
      try {
        await this.otpService.consumeOtp({
          phone: dto.phone,
          purpose: 'login',
          otp: dto.otp,
        });
      } catch (error) {
        if (error instanceof UnauthorizedException) {
          await this.recordRejectedOtpChallenge();
        }
        throw error;
      }
    }
    this.assertConfigured();
    const anon = this.requireAnon();

    const phone10 = normalizeIndianPhone(dto.phone);
    if (phone10.length !== 10) {
      throw new BadRequestException(
        'phone must be a 10-digit Indian mobile number',
      );
    }
    const phoneE164 = toE164India(phone10);

    if (!this.admin) {
      throw new ServiceUnavailableException(
        'Phone login requires SUPABASE_SERVICE_ROLE_KEY on the API server (to resolve the account by mobile number securely).',
      );
    }

    let profile = await this.findProfileByPhone(this.admin, phoneE164);

    // Auth user exists but profiles row is missing — rebuild from Auth claims.
    if (!profile) {
      const authUser = await this.findAuthUserByPhone(phone10);
      if (!authUser?.email) {
        throw new UnauthorizedException(
          "That OTP isn't correct. Check the code and try again.",
        );
      }
      profile = await this.upsertProfileRow(this.admin, {
        id: authUser.id,
        full_name:
          typeof authUser.user_metadata?.full_name === 'string'
            ? authUser.user_metadata.full_name
            : null,
        phone: phoneE164,
        email: authUser.email.toLowerCase(),
        avatar_url: null,
      });
    }

    if (!profile.email) {
      throw new UnauthorizedException(
        "That OTP isn't correct. Check the code and try again.",
      );
    }

    const registeredPhone10 = await this.getVerifiedRegisteredPhone(
      profile.id,
      profile.phone,
    );
    if (registeredPhone10 !== phone10) {
      throw new UnauthorizedException(GENERIC_LOGIN_OTP_FAILURE);
    }

    const actorRoleCode = await this.getAdminConsoleRoleCode(profile.id);
    await this.assertCustomerLoginPermissions(profile.id);
    const password = this.accountPassword(phone10, profile.email);
    try {
      const session = await this.signInWithPassword(
        anon,
        profile.email,
        password,
      );
      const fresh = await this.upsertProfileRow(this.admin, {
        id: profile.id,
        full_name: profile.full_name,
        phone: phoneE164,
        email: profile.email,
        avatar_url: profile.avatar_url,
      });
      await this.authSessions.createSession(profile.id, session);

      if (actorRoleCode) {
        await this.recordAdminLogin(profile.id, actorRoleCode, 'success');
      }
      return { profile: this.toProfileDto(fresh), session };
    } catch (error) {
      if (actorRoleCode) {
        await this.recordAdminLogin(profile.id, actorRoleCode, 'failed', error);
      }
      throw error;
    }
  }

  async loginAdmin(dto: LoginDto): Promise<AuthResponseDto> {
    try {
      await this.otpService.consumeOtp({
        phone: dto.phone,
        purpose: 'admin_login',
        otp: dto.otp,
      });
    } catch (error) {
      if (error instanceof UnauthorizedException) {
        await this.recordRejectedOtpChallenge();
      }
      throw error;
    }

    this.assertConfigured();
    const anon = this.requireAnon();
    if (!this.admin) {
      throw new ServiceUnavailableException(
        'Unable to verify administrator access.',
      );
    }

    const phone10 = normalizeIndianPhone(dto.phone);
    if (phone10.length !== 10) {
      throw new BadRequestException(
        'phone must be a 10-digit Indian mobile number',
      );
    }

    const profile = await this.findProfileByPhone(
      this.admin,
      toE164India(phone10),
    );
    if (!profile?.email) {
      throw new UnauthorizedException(GENERIC_LOGIN_OTP_FAILURE);
    }

    const registeredPhone10 = await this.getVerifiedRegisteredPhone(
      profile.id,
      profile.phone,
    );
    if (registeredPhone10 !== phone10) {
      throw new UnauthorizedException(GENERIC_LOGIN_OTP_FAILURE);
    }

    const actorRoleCode = await this.getAdminOtpRoleCode(profile.id);
    if (!actorRoleCode) {
      throw new ForbiddenException('Admin-console access required.');
    }

    const password = this.accountPassword(phone10, profile.email);
    try {
      const session = await this.signInWithPassword(
        anon,
        profile.email,
        password,
      );
      await this.authSessions.createSession(profile.id, session);
      await this.recordAdminLogin(profile.id, actorRoleCode, 'success');
      return { profile: this.toProfileDto(profile), session };
    } catch (error) {
      await this.recordAdminLogin(profile.id, actorRoleCode, 'failed', error);
      throw error;
    }
  }

  async getProfile(accessToken: string): Promise<ProfileDto> {
    const user = await this.requireUserFromToken(accessToken);
    const row = await this.readOwnProfile(user.id, accessToken);

    if (row) {
      return this.toProfileDto(row);
    }

    // Missing profile row for an authenticated user — create from Auth claims.
    const shell: ProfileRow = {
      id: user.id,
      full_name:
        typeof user.user_metadata?.full_name === 'string'
          ? user.user_metadata.full_name
          : null,
      phone:
        typeof user.user_metadata?.phone === 'string'
          ? user.user_metadata.phone
          : (user.phone ?? null),
      email: user.email?.toLowerCase() ?? null,
      avatar_url: null,
    };

    if (shell.phone) {
      try {
        shell.phone = toE164India(shell.phone);
      } catch {
        // keep raw phone if normalization fails
      }
    }

    if (this.admin) {
      return this.toProfileDto(await this.upsertProfileRow(this.admin, shell));
    }

    return this.toProfileDto(
      await this.upsertOwnProfile(accessToken, shell),
    );
  }

  refreshSession(refreshToken: string): Promise<AuthSessionDto> {
    return this.authSessions.refreshSession(refreshToken);
  }

  logout(accessToken: string, userId: string): Promise<void> {
    return this.authSessions.revokeSession(accessToken, userId);
  }

  async updateProfile(
    accessToken: string,
    dto: UpdateProfileDto,
  ): Promise<ProfileDto> {
    const user = await this.requireUserFromToken(accessToken);

    const patch: Partial<ProfileRow> = { id: user.id };
    if (dto.fullName !== undefined) patch.full_name = dto.fullName.trim();
    if (dto.phone !== undefined) {
      const phone10 = normalizeIndianPhone(dto.phone);
      if (phone10.length !== 10) {
        throw new BadRequestException(
          'phone must be a 10-digit Indian mobile number',
        );
      }
      patch.phone = toE164India(phone10);
    }
    if (dto.email !== undefined) patch.email = dto.email.trim().toLowerCase();

    if (Object.keys(patch).length === 1) {
      return this.getProfile(accessToken);
    }

    const existing = await this.readOwnProfile(user.id, accessToken);
    const next: ProfileRow = {
      id: user.id,
      full_name: patch.full_name ?? existing?.full_name ?? null,
      phone: patch.phone ?? existing?.phone ?? null,
      email: patch.email ?? existing?.email ?? null,
      avatar_url: existing?.avatar_url ?? null,
    };

    await this.assertProfileIdentifiersAvailable(user.id, next);

    // Prefer RLS user client; fall back to admin for the verified caller's own row only.
    try {
      const client = this.userClient(accessToken);
      const { data, error } = await client
        .from('profiles')
        .upsert(next, { onConflict: 'id' })
        .select('id, full_name, phone, email, avatar_url')
        .single();
      if (!error && data) {
        return this.toProfileDto(data as ProfileRow);
      }
      if (error && !this.admin) {
        throw new BadRequestException(
          error.message || 'Unable to update profile',
        );
      }
    } catch (error) {
      if (!this.admin) {
        if (error instanceof BadRequestException) throw error;
        throw new BadRequestException('Unable to update profile');
      }
    }

    if (!this.admin) {
      throw new BadRequestException('Unable to update profile');
    }

    return this.toProfileDto(await this.upsertProfileRow(this.admin, next));
  }

  private async readOwnProfile(
    userId: string,
    accessToken: string,
  ): Promise<ProfileRow | null> {
    try {
      const client = this.userClient(accessToken);
      const { data, error } = await client
        .from('profiles')
        .select('id, full_name, phone, email, avatar_url')
        .eq('id', userId)
        .maybeSingle();
      if (!error && data) {
        return data as ProfileRow;
      }
    } catch {
      // fall through
    }

    if (!this.admin) {
      return null;
    }

    const { data, error } = await this.admin
      .from('profiles')
      .select('id, full_name, phone, email, avatar_url')
      .eq('id', userId)
      .maybeSingle();

    if (error) {
      throw new ServiceUnavailableException(
        `Unable to load profile: ${error.message}`,
      );
    }

    return (data as ProfileRow | null) ?? null;
  }

  async requireUserFromToken(accessToken: string): Promise<User> {
    this.assertConfigured();
    const anon = this.requireAnon();
    const { data, error } = await anon.auth.getUser(accessToken);
    if (error || !data.user) {
      throw new UnauthorizedException(
        'Invalid or expired session. Please log in again.',
      );
    }
    await this.authSessions.assertActiveSession(accessToken, data.user.id);
    return data.user;
  }

  private assertConfigured(): void {
    if (!this.config.isConfigured) {
      throw new ServiceUnavailableException(
        'Authentication is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY on the API.',
      );
    }
  }

  private requireAnon(): SupabaseClient {
    if (!this.anon) {
      throw new ServiceUnavailableException(
        'Authentication is not configured. Set SUPABASE_URL and SUPABASE_ANON_KEY on the API.',
      );
    }
    return this.anon;
  }

  private userClient(accessToken: string): SupabaseClient {
    const client = createSupabaseUserClient(this.config, accessToken);
    if (!client) {
      throw new ServiceUnavailableException(
        'Unable to create authenticated database client.',
      );
    }
    return client;
  }

  private accountPassword(phone10: string, email: string): string {
    const secret =
      this.config.serviceRoleKey ||
      this.config.anonKey ||
      'aahaa-dev-password-secret';
    return deriveAccountPassword({ phone10, email, secret });
  }

  private mapAuthWriteError(message: string): never {
    if (/already|registered|exists/i.test(message)) {
      throw new BadRequestException(
        'Unable to complete registration with the supplied details.',
      );
    }
    if (/rate limit|too many/i.test(message)) {
      throw new BadRequestException(
        'Too many sign-up attempts. Please wait a few minutes and try again.',
      );
    }
    throw new BadRequestException(message);
  }

  private async signInWithPassword(
    client: SupabaseClient,
    email: string,
    password: string,
  ): Promise<AuthSessionDto> {
    const { data, error } = await client.auth.signInWithPassword({
      email,
      password,
    });
    if (error || !data.session) {
      throw new UnauthorizedException(
        error?.message ?? 'Unable to create a signed-in session.',
      );
    }
    return this.toSessionDto(data.session);
  }

  private async getAdminConsoleRoleCode(
    profileId: string,
  ): Promise<'admin' | 'cook' | 'delivery_partner' | null> {
    if (!this.admin) return null;
    const { data, error } = await this.admin
      .from('user_roles')
      .select('roles(code)')
      .eq('profile_id', profileId);
    if (error) {
      this.logger.error(
        `Admin login role lookup failed code=${error.code ?? 'unknown'}`,
      );
      return null;
    }

    const assignments = (data ?? []) as Array<{
      roles: { code: string }[] | { code: string } | null;
    }>;
    const codes = assignments.flatMap((assignment) =>
      Array.isArray(assignment.roles)
        ? assignment.roles.map((role) => role.code)
        : assignment.roles
          ? [assignment.roles.code]
          : [],
    );
    if (codes.includes('admin')) return 'admin';
    if (codes.includes('cook')) return 'cook';
    if (codes.includes('delivery_partner')) return 'delivery_partner';
    return null;
  }

  private async assertCustomerLoginPermissions(
    profileId: string,
    preserveServiceErrors = false,
  ): Promise<void> {
    if (
      !this.customerOnboardingPermissions.isAnyEnabled(
        LOGIN_ONBOARDING_PERMISSIONS,
      )
    ) {
      return;
    }

    try {
      const legacyRole =
        await this.customerOnboardingPermissions.getLegacyAdminConsoleRole(
          profileId,
        );
      if (!legacyRole) {
        await this.customerOnboardingPermissions.assertCustomerPermissions(
          LOGIN_ONBOARDING_PERMISSIONS,
        );
      }
    } catch (error) {
      if (
        preserveServiceErrors &&
        error instanceof ServiceUnavailableException
      ) {
        throw error;
      }
      const errorType = error instanceof Error ? error.name : 'unknown';
      this.logger.warn(
        `Customer login rejected by the onboarding permission policy error=${errorType}.`,
      );
      throw new UnauthorizedException(GENERIC_LOGIN_OTP_FAILURE);
    }
  }

  private async getAdminOtpRoleCode(
    profileId: string,
  ): Promise<'admin' | 'cook' | 'delivery_partner' | null> {
    if (!this.admin) {
      throw new ServiceUnavailableException(
        'Unable to verify administrator access.',
      );
    }

    const { data: roleRows, error: roleError } = await this.admin
      .from('roles')
      .select('id, code')
      .in('code', ADMIN_CONSOLE_ROLE_CODES);
    if (roleError) {
      this.logger.error(
        `Admin OTP role catalogue lookup failed code=${roleError.code ?? 'unknown'}`,
      );
      throw new ServiceUnavailableException(
        'Unable to verify administrator access.',
      );
    }

    const roles = (roleRows ?? []).flatMap((role) => {
      const code = ADMIN_CONSOLE_ROLE_CODES.find(
        (candidate) => candidate === role.code,
      );
      return typeof role.id === 'string' && code
        ? [{ id: role.id, code }]
        : [];
    });
    if (roles.length === 0) return null;

    const { data: assignments, error: assignmentError } = await this.admin
      .from('user_roles')
      .select('role_id')
      .eq('profile_id', profileId)
      .in(
        'role_id',
        roles.map((role) => role.id),
      );
    if (assignmentError) {
      this.logger.error(
        `Admin OTP role assignment lookup failed code=${assignmentError.code ?? 'unknown'}`,
      );
      throw new ServiceUnavailableException(
        'Unable to verify administrator access.',
      );
    }

    const assignedRoleIds = new Set(
      ((assignments ?? []) as Array<{ role_id: string }>).map(
        (assignment) => assignment.role_id,
      ),
    );
    return roles.find((role) => assignedRoleIds.has(role.id))?.code ?? null;
  }

  private async getVerifiedRegisteredPhone(
    profileId: string,
    profilePhone: string | null,
  ): Promise<string | null> {
    const profilePhone10 = normalizeIndianPhone(profilePhone ?? '');
    if (profilePhone10.length !== 10) return null;
    if (!this.admin) {
      throw new ServiceUnavailableException(
        'Unable to verify the registered mobile number.',
      );
    }

    const { data, error } = await this.admin.auth.admin.getUserById(profileId);
    if (error) {
      this.logger.error(
        `Registered phone verification lookup failed profileId=${profileId.slice(0, 8)} code=${error.code ?? 'unknown'}`,
      );
      throw new ServiceUnavailableException(
        'Unable to verify the registered mobile number.',
      );
    }

    const user = data.user;
    const authPhone10 = normalizeIndianPhone(user?.phone ?? '');
    if (
      !user?.phone_confirmed_at ||
      authPhone10.length !== 10 ||
      authPhone10 !== profilePhone10
    ) {
      return null;
    }
    return profilePhone10;
  }

  private maskRegisteredPhone(phone10: string): string {
    return `+91 ******${phone10.slice(-4)}`;
  }

  private async recordAdminLogin(
    profileId: string,
    roleCode: 'admin' | 'cook' | 'delivery_partner',
    status: 'success' | 'failed',
    error?: unknown,
  ): Promise<void> {
    let resultCode: string | null = null;
    let httpStatus: number | null = null;
    if (status === 'failed') {
      httpStatus = error instanceof HttpException ? error.getStatus() : 500;
      resultCode =
        httpStatus === 401
          ? 'authentication_rejected'
          : httpStatus < 500
            ? 'authentication_validation_failed'
            : 'authentication_service_error';
    }

    try {
      await this.auditService.record({
        actorProfileId: profileId,
        actorRoleCode: roleCode,
        actionCode:
          status === 'success' ? 'auth.login.succeeded' : 'auth.login.failed',
        activityKind: 'login',
        category: 'login_security',
        moduleCode: 'settings_security',
        status,
        summary:
          status === 'success'
            ? 'Admin Console login succeeded'
            : 'Admin Console login failed',
        resultCode,
        httpStatus,
      });
    } catch (auditError) {
      const code =
        typeof auditError === 'object' &&
        auditError !== null &&
        'status' in auditError
          ? String(auditError.status)
          : 'invalid_event';
      this.logger.error(
        `Admin login audit event failed status=${status} code=${code}`,
      );
    }
  }

  private async recordRejectedOtpChallenge(): Promise<void> {
    try {
      await this.auditService.record({
        actorProfileId: null,
        actorRoleCode: 'system',
        actionCode: 'auth.login.otp_rejected',
        activityKind: 'security',
        category: 'login_security',
        moduleCode: 'settings_security',
        status: 'failed',
        summary: 'OTP login challenge rejected',
        resultCode: 'otp_rejected',
        httpStatus: 401,
        metadata: { failure_category: 'otp_rejected' },
      });
    } catch (auditError) {
      const code =
        typeof auditError === 'object' &&
        auditError !== null &&
        'status' in auditError
          ? String(auditError.status)
          : 'audit_failure';
      this.logger.error(
        `Anonymous OTP challenge audit event failed code=${code}`,
      );
    }
  }

  private async assertProfileIdentifiersAvailable(
    userId: string,
    next: ProfileRow,
  ): Promise<void> {
    if (!this.admin) {
      return;
    }

    if (next.email) {
      const { data: byEmail } = await this.admin
        .from('profiles')
        .select('id')
        .ilike('email', next.email)
        .neq('id', userId)
        .maybeSingle();
      if (byEmail) {
        throw new ConflictException(
          'Another account already uses this email address.',
        );
      }
    }

    if (next.phone) {
      const other = await this.findProfileByPhone(this.admin, next.phone);
      if (other && other.id !== userId) {
        throw new ConflictException(
          'Another account already uses this mobile number.',
        );
      }
    }
  }

  private async findProfileByPhoneOrEmail(
    phoneE164: string,
    email: string,
  ): Promise<ProfileRow | null> {
    if (!this.admin) {
      return null;
    }

    const { data: byEmail } = await this.admin
      .from('profiles')
      .select('id, full_name, phone, email, avatar_url')
      .ilike('email', email)
      .maybeSingle();
    if (byEmail) return byEmail as ProfileRow;

    return this.findProfileByPhone(this.admin, phoneE164);
  }

  private async findProfileByPhone(
    client: SupabaseClient,
    phone: string,
  ): Promise<ProfileRow | null> {
    const phone10 = normalizeIndianPhone(phone);
    const e164 = toE164India(phone10);
    const variants = Array.from(
      new Set([phone, phone10, e164, `91${phone10}`].filter(Boolean)),
    );

    for (const value of variants) {
      const { data, error } = await client
        .from('profiles')
        .select('id, full_name, phone, email, avatar_url')
        .eq('phone', value)
        .maybeSingle();
      if (error) {
        this.logger.error(
          `Profile phone lookup failed code=${error.code ?? 'unknown'}`,
        );
        throw new ServiceUnavailableException(
          'Unable to verify the registered mobile number.',
        );
      }
      if (data) return data as ProfileRow;
    }

    // Fallback: match last 10 digits when stored formats differ.
    const { data: rows, error } = await client
      .from('profiles')
      .select('id, full_name, phone, email, avatar_url')
      .not('phone', 'is', null)
      .limit(500);
    if (error) {
      this.logger.error(
        `Profile phone fallback lookup failed code=${error.code ?? 'unknown'}`,
      );
      throw new ServiceUnavailableException(
        'Unable to verify the registered mobile number.',
      );
    }

    const match = (rows as ProfileRow[] | null)?.find(
      (row) => normalizeIndianPhone(row.phone ?? '') === phone10,
    );
    return match ?? null;
  }

  /** Locates an Auth user by phone when its profiles row is missing. */
  private async findAuthUserByPhone(phone10: string): Promise<User | null> {
    if (!this.admin) {
      return null;
    }

    const e164 = toE164India(phone10);
    const perPage = 200;
    const maxPages = 5;

    for (let page = 1; page <= maxPages; page += 1) {
      const { data, error } = await this.admin.auth.admin.listUsers({
        page,
        perPage,
      });
      if (error) {
        throw new ServiceUnavailableException(
          `Unable to look up account: ${error.message}`,
        );
      }

      const users = data.users ?? [];
      const match = users.find((user) => {
        const metaPhone =
          typeof user.user_metadata?.phone === 'string'
            ? user.user_metadata.phone
            : '';
        const candidates = [user.phone ?? '', metaPhone];
        return candidates.some(
          (value) =>
            value &&
            (normalizeIndianPhone(value) === phone10 || value === e164),
        );
      });
      if (match) {
        return match;
      }
      if (users.length < perPage) {
        break;
      }
    }

    return null;
  }

  /**
   * Idempotent customer role assignment for new registrations only.
   * Never removes or overwrites admin / cook / delivery_partner roles.
   */
  private async assignCustomerRole(profileId: string): Promise<void> {
    if (!this.admin) {
      throw new ServiceUnavailableException(
        'Customer registration requires SUPABASE_SERVICE_ROLE_KEY so the customer role can be assigned.',
      );
    }

    const { data: role, error: roleError } = await this.admin
      .from('roles')
      .select('id')
      .eq('code', 'customer')
      .maybeSingle();

    if (roleError) {
      this.logger.error(
        `Customer role lookup failed code=${roleError.code ?? 'unknown'}`,
      );
      throw new ServiceUnavailableException(
        'Customer role catalogue is unavailable. Unable to complete registration.',
      );
    }
    if (!role?.id) {
      throw new ServiceUnavailableException(
        'Customer role catalogue is unavailable. Unable to complete registration.',
      );
    }

    const { error: assignError } = await this.admin.from('user_roles').upsert(
      {
        profile_id: profileId,
        role_id: role.id,
      },
      {
        onConflict: 'profile_id,role_id',
        ignoreDuplicates: true,
      },
    );

    if (assignError) {
      this.logger.error(
        `Customer role assignment failed code=${assignError.code ?? 'unknown'}`,
      );
      if (/permission denied/i.test(assignError.message)) {
        throw new ServiceUnavailableException(
          'Customer role storage is not ready on the database. Apply migration 20261145000000_customer_role_assignment.sql, then retry.',
        );
      }
      throw new ServiceUnavailableException(
        'Unable to assign the customer role. Registration was not completed.',
      );
    }
  }

  private async upsertProfileRow(
    client: SupabaseClient,
    row: ProfileRow,
  ): Promise<ProfileRow> {
    const { data, error } = await client
      .from('profiles')
      .upsert(
        {
          id: row.id,
          full_name: row.full_name,
          phone: row.phone,
          email: row.email,
          avatar_url: row.avatar_url,
        },
        { onConflict: 'id' },
      )
      .select('id, full_name, phone, email, avatar_url')
      .single();

    if (error || !data) {
      const message = error?.message ?? 'Unable to save profile details.';
      if (/permission denied/i.test(message)) {
        throw new ServiceUnavailableException(
          'Profile storage is not ready on the database. Apply migrations 20261117000000_profiles_auth_rls.sql and 20261118000000_backfill_missing_profiles.sql (grants + own-row RLS), then retry.',
        );
      }
      throw new BadRequestException(message);
    }

    return data as ProfileRow;
  }

  private async upsertOwnProfile(
    accessToken: string,
    row: ProfileRow,
  ): Promise<ProfileRow> {
    try {
      return await this.upsertProfileRow(this.userClient(accessToken), row);
    } catch (error) {
      if (this.admin) {
        return this.upsertProfileRow(this.admin, row);
      }
      throw error;
    }
  }

  private toProfileDto(row: ProfileRow): ProfileDto {
    return {
      id: row.id,
      fullName: row.full_name,
      phone: row.phone,
      email: row.email,
      avatarUrl: row.avatar_url,
    };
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
}
