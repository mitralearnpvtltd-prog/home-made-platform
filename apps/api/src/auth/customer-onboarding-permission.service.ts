import {
  ForbiddenException,
  Inject,
  Injectable,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_ADMIN_CLIENT } from '../supabase/supabase.constants';
import { getCustomerPermissionRolloutCodes } from './customer-permission.guard';

export const CUSTOMER_ONBOARDING_PERMISSION_CODES = new Set([
  'customer_onboarding.register_account',
  'customer_onboarding.verify_mobile_otp',
  'customer_onboarding.login_logout',
  'customer_onboarding.accept_terms',
]);

export type LegacyAdminConsoleRole =
  | 'admin'
  | 'cook'
  | 'delivery_partner';

@Injectable()
export class CustomerOnboardingPermissionService {
  private readonly rolloutCodes: ReadonlySet<string>;

  constructor(
    @Inject(SUPABASE_ADMIN_CLIENT)
    private readonly adminClient: SupabaseClient | null,
    configService: ConfigService,
  ) {
    this.rolloutCodes = getCustomerPermissionRolloutCodes(configService);
  }

  isAnyEnabled(permissionCodes: readonly string[]): boolean {
    return permissionCodes.some((code) => this.rolloutCodes.has(code));
  }

  async assertCustomerPermissions(
    permissionCodes: readonly string[],
  ): Promise<void> {
    if (
      permissionCodes.some(
        (code) => !CUSTOMER_ONBOARDING_PERMISSION_CODES.has(code),
      )
    ) {
      throw new Error(
        'Only Customer onboarding permissions may use the pre-authentication policy.',
      );
    }

    const enabledCodes = permissionCodes.filter(
      (code) => this.rolloutCodes.has(code),
    );
    if (enabledCodes.length === 0) return;

    if (!this.adminClient) {
      throw new ServiceUnavailableException(
        'Customer onboarding permissions are unavailable.',
      );
    }

    const { data: customerRole, error: roleError } = await this.adminClient
      .from('roles')
      .select('id')
      .eq('code', 'customer')
      .maybeSingle();
    if (roleError || typeof customerRole?.id !== 'string') {
      throw new ServiceUnavailableException(
        'Customer onboarding permissions are unavailable.',
      );
    }

    const { data: grants, error: grantsError } = await this.adminClient
      .from('admin_role_permissions')
      .select('permission_code')
      .eq('role_id', customerRole.id)
      .in('permission_code', enabledCodes);
    if (grantsError) {
      throw new ServiceUnavailableException(
        'Customer onboarding permissions are unavailable.',
      );
    }

    const grantedCodes = new Set(
      (grants ?? [])
        .map((grant) => grant?.permission_code)
        .filter((code): code is string => typeof code === 'string'),
    );
    if (enabledCodes.some((code) => !grantedCodes.has(code))) {
      throw new ForbiddenException(
        'Customer onboarding is unavailable.',
      );
    }
  }

  async getLegacyAdminConsoleRole(
    profileId: string,
  ): Promise<LegacyAdminConsoleRole | null> {
    if (!this.adminClient) {
      throw new ServiceUnavailableException(
        'Unable to verify the account role.',
      );
    }

    const { data, error } = await this.adminClient
      .from('user_roles')
      .select('roles(code)')
      .eq('profile_id', profileId);
    if (error) {
      throw new ServiceUnavailableException(
        'Unable to verify the account role.',
      );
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
}
