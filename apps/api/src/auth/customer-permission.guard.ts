import {
  CanActivate,
  ExecutionContext,
  ForbiddenException,
  Inject,
  Injectable,
  ServiceUnavailableException,
  SetMetadata,
  UnauthorizedException,
  applyDecorators,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Reflector } from '@nestjs/core';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  CUSTOMER_LEAF_PERMISSION_CODES,
  SUPPORTED_ADMIN_ROLE_CODES,
} from '../admin/admin-permissions.catalog';
import { SUPABASE_ADMIN_CLIENT } from '../supabase/supabase.constants';
import type { AuthedRequest } from './auth.guard';

export const CUSTOMER_PERMISSION_METADATA_KEY = 'customer_permission';
export const CUSTOMER_PERMISSION_ACCESS_MODE_METADATA_KEY =
  'customer_permission_access_mode';
export const CUSTOMER_PERMISSION_STRICT_ROLE_METADATA_KEY =
  'customer_permission_strict_role';
export const CUSTOMER_PERMISSION_REQUIRE_ROLLOUT_METADATA_KEY =
  'customer_permission_require_rollout';

export type CustomerPermissionAccessMode = 'authenticated' | 'public';

export function RequireCustomerPermission(
  permissionCode: string,
  options?: {
    accessMode?: CustomerPermissionAccessMode;
    requireCustomerRole?: boolean;
    requireRolloutEnabled?: boolean;
  },
) {
  const permissionMetadata = SetMetadata(
    CUSTOMER_PERMISSION_METADATA_KEY,
    permissionCode,
  );
  if (!options) return permissionMetadata;

  return applyDecorators(
    permissionMetadata,
    SetMetadata(
      CUSTOMER_PERMISSION_ACCESS_MODE_METADATA_KEY,
      options.accessMode,
    ),
    SetMetadata(
      CUSTOMER_PERMISSION_STRICT_ROLE_METADATA_KEY,
      options.requireCustomerRole ?? false,
    ),
    SetMetadata(
      CUSTOMER_PERMISSION_REQUIRE_ROLLOUT_METADATA_KEY,
      options.requireRolloutEnabled ?? false,
    ),
  );
}

export const EXISTING_ENFORCED_CUSTOMER_PERMISSION_CODES = new Set([
  'customer_profile_management.view_own_profile',
  'customer_profile_management.edit_own_profile',
  'customer_orders.place_orders',
  'customer_orders.view_own_orders',
  'customer_orders.track_own_orders',
  'customer_orders.cancel_own_orders',
  'customer_orders.view_own_payment_details',
]);

const LEGACY_NON_CUSTOMER_ROLE_CODES = new Set([
  'admin',
  'cook',
  'delivery_partner',
]);
const SUPPORTED_ROLE_CODE_SET = new Set<string>(SUPPORTED_ADMIN_ROLE_CODES);

export function getCustomerPermissionRolloutCodes(
  configService: ConfigService,
): ReadonlySet<string> {
  const configuredRolloutCodes =
    configService.get<string[]>('customerPermissionRolloutCodes') ?? [];
  if (
    !Array.isArray(configuredRolloutCodes) ||
    configuredRolloutCodes.some(
      (code) =>
        typeof code !== 'string' ||
        !CUSTOMER_LEAF_PERMISSION_CODES.has(code) ||
        EXISTING_ENFORCED_CUSTOMER_PERMISSION_CODES.has(code),
    )
  ) {
    throw new Error(
      'CUSTOMER_PERMISSION_ROLLOUT_CODES contains an unsupported permission.',
    );
  }
  return new Set(configuredRolloutCodes);
}

@Injectable()
export class CustomerPermissionGuard implements CanActivate {
  private readonly rolloutCodes: ReadonlySet<string>;

  constructor(
    private readonly reflector: Reflector,
    @Inject(SUPABASE_ADMIN_CLIENT)
    private readonly adminClient: SupabaseClient | null,
    private readonly configService: ConfigService,
  ) {
    this.rolloutCodes = getCustomerPermissionRolloutCodes(configService);
  }

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const permissionCode = this.reflector.getAllAndOverride<string>(
      CUSTOMER_PERMISSION_METADATA_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (
      !permissionCode ||
      !CUSTOMER_LEAF_PERMISSION_CODES.has(permissionCode)
    ) {
      throw new ForbiddenException('Customer permission is not configured.');
    }

    const accessMode =
      this.reflector.getAllAndOverride<CustomerPermissionAccessMode>(
        CUSTOMER_PERMISSION_ACCESS_MODE_METADATA_KEY,
        [context.getHandler(), context.getClass()],
      ) ?? 'authenticated';
    if (accessMode !== 'authenticated' && accessMode !== 'public') {
      throw new ForbiddenException(
        'Customer permission access mode is not configured.',
      );
    }
    const requireCustomerRole =
      this.reflector.getAllAndOverride<boolean>(
        CUSTOMER_PERMISSION_STRICT_ROLE_METADATA_KEY,
        [context.getHandler(), context.getClass()],
      ) ?? false;
    const requireRolloutEnabled =
      this.reflector.getAllAndOverride<boolean>(
        CUSTOMER_PERMISSION_REQUIRE_ROLLOUT_METADATA_KEY,
        [context.getHandler(), context.getClass()],
      ) ?? false;

    const request = context.switchToHttp().getRequest<AuthedRequest>();
    const profileId = request.authUser?.id;

    const permissionIsAlreadyEnforced =
      EXISTING_ENFORCED_CUSTOMER_PERMISSION_CODES.has(permissionCode);
    const permissionRolloutEnabled = this.rolloutCodes.has(permissionCode);
    if (
      requireRolloutEnabled &&
      !permissionIsAlreadyEnforced &&
      !permissionRolloutEnabled
    ) {
      throw new ForbiddenException(
        'Customer permission rollout is not enabled.',
      );
    }
    if (requireCustomerRole && !profileId) {
      throw new UnauthorizedException('Missing authenticated user.');
    }
    if (!permissionIsAlreadyEnforced && !permissionRolloutEnabled) {
      if (accessMode === 'authenticated' && !profileId) {
        throw new UnauthorizedException('Missing authenticated user.');
      }
      return true;
    }

    if (
      !permissionIsAlreadyEnforced &&
      accessMode === 'public' &&
      !profileId
    ) {
      return true;
    }

    if (!profileId) {
      throw new UnauthorizedException('Missing authenticated user.');
    }

    if (!this.adminClient) {
      throw new ServiceUnavailableException(
        'Unable to verify Customer permissions.',
      );
    }

    const { data: roleRows, error: rolesError } = await this.adminClient
      .from('roles')
      .select('id,code')
      .in('code', [...SUPPORTED_ADMIN_ROLE_CODES]);
    if (rolesError) {
      throw new ServiceUnavailableException(
        'Unable to verify Customer role assignments.',
      );
    }

    const roles = (roleRows ?? []).filter(
      (role): role is { id: string; code: string } =>
        typeof role?.id === 'string' &&
        typeof role?.code === 'string' &&
        SUPPORTED_ROLE_CODE_SET.has(role.code),
    );
    const roleIds = roles.map((role) => role.id);
    if (roleIds.length === 0) {
      throw new ForbiddenException('Customer role is not available.');
    }

    const { data: assignments, error: assignmentsError } = await this.adminClient
      .from('user_roles')
      .select('role_id')
      .eq('profile_id', profileId)
      .in('role_id', roleIds);
    if (assignmentsError) {
      throw new ServiceUnavailableException(
        'Unable to verify Customer role assignments.',
      );
    }

    const assignedRoleIds = new Set(
      (assignments ?? [])
        .map((assignment) => assignment?.role_id)
        .filter((roleId): roleId is string => typeof roleId === 'string'),
    );
    const assignedRoles = roles.filter((role) =>
      assignedRoleIds.has(role.id),
    );
    const customerRole = assignedRoles.find((role) => role.code === 'customer');

    // Keep existing access for Admin, Home Chef, and Rider callers on shared
    // endpoints. Customer-role callers always require the Customer grant.
    if (!customerRole) {
      if (
        !requireCustomerRole &&
        assignedRoles.some((role) =>
          LEGACY_NON_CUSTOMER_ROLE_CODES.has(role.code),
        )
      ) {
        return true;
      }
      throw new ForbiddenException('Customer role assignment is required.');
    }

    const { data: deactivation, error: deactivationError } =
      await this.adminClient
        .from('customer_account_deactivations')
        .select('deactivated_at')
        .eq('profile_id', profileId)
        .maybeSingle();
    if (deactivationError) {
      throw new ServiceUnavailableException(
        'Unable to verify Customer account status.',
      );
    }
    if (deactivation?.deactivated_at) {
      const isReactivation =
        permissionCode === 'customer_profile_management.manage_account' &&
        request.method === 'PATCH' &&
        request.body?.action === 'reactivate';
      if (!isReactivation) {
        throw new ForbiddenException('Customer account is deactivated.');
      }
    }

    const { data: grant, error: grantsError } = await this.adminClient
      .from('admin_role_permissions')
      .select('permission_code')
      .eq('role_id', customerRole.id)
      .eq('permission_code', permissionCode)
      .maybeSingle();
    if (grantsError) {
      throw new ServiceUnavailableException(
        'Unable to verify Customer permissions.',
      );
    }
    if (grant?.permission_code !== permissionCode) {
      throw new ForbiddenException('Required Customer permission is missing.');
    }

    return true;
  }
}
