import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  InternalServerErrorException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_ADMIN_CLIENT } from '../supabase/supabase.constants';
import {
  ALL_ROLE_PERMISSION_CODES,
  ADMIN_LEAF_PERMISSION_CODES,
  ADMIN_PERMISSION_CATALOG,
  CUSTOMER_LEAF_PERMISSION_CODES,
  CUSTOMER_PERMISSION_CATALOG,
  ROLE_PERMISSION_CATALOG,
  SUPPORTED_ADMIN_ROLE_CODES,
  type SupportedAdminRoleCode,
} from './admin-permissions.catalog';
import {
  ASSIGNABLE_ADMIN_ROLE_CODES,
  type AssignableAdminRoleCode,
  type CreateAdminUserDto,
  type ListAdminUsersQueryDto,
} from './dto/admin-users.dto';

const ROLE_LABELS: Record<SupportedAdminRoleCode, string> = {
  admin: 'Admin',
  cook: 'Home Chef',
  delivery_partner: 'Rider',
  customer: 'Customer',
};

type PermissionCatalogRow = {
  permission_code: string;
  label: string;
  parent_code: string | null;
  is_module: boolean;
  sort_order: number;
};

type PermissionRoleRow = {
  id: string;
  code: string;
  name: string;
};

type UserProfileRow = {
  id: string;
  full_name: string | null;
  email: string | null;
  phone: string | null;
  created_at: string;
  user_roles: Array<{
    role:
      | { code: string; name: string }[]
      | { code: string; name: string }
      | null;
  }> | null;
};

@Injectable()
export class AdminUsersService {
  private readonly logger = new Logger(AdminUsersService.name);

  constructor(
    @Inject(SUPABASE_ADMIN_CLIENT)
    private readonly adminClient: SupabaseClient | null,
  ) {}

  async listUsers(query: ListAdminUsersQueryDto) {
    const client = this.requireAdminClient();
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 25;
    const from = (page - 1) * pageSize;
    const to = from + pageSize - 1;

    const { data, count, error } = await client
      .from('profiles')
      .select(
        'id,full_name,email,phone,created_at,user_roles(role:roles(code,name))',
        { count: 'exact' },
      )
      .order('created_at', { ascending: false })
      .range(from, to);

    if (error) {
      this.logDatabaseError('list users', error);
      throw new ServiceUnavailableException('Unable to load users.');
    }

    const rows = (data ?? []) as UserProfileRow[];
    return {
      items: rows.map((row) => ({
        id: row.id,
        fullName: row.full_name,
        email: row.email,
        phone: row.phone,
        createdAt: row.created_at,
        roles: (row.user_roles ?? [])
          .flatMap((assignment) =>
            Array.isArray(assignment.role)
              ? assignment.role
              : assignment.role
                ? [assignment.role]
                : [],
          )
          .filter(
            (role) =>
              SUPPORTED_ADMIN_ROLE_CODES.includes(
                role.code as SupportedAdminRoleCode,
              ),
          )
          .map((role) => ({
            code: role.code,
            label: ROLE_LABELS[role.code as SupportedAdminRoleCode],
          })),
      })),
      page,
      pageSize,
      total: count ?? 0,
    };
  }

  async createUser(actorProfileId: string, dto: CreateAdminUserDto) {
    const client = this.requireAdminClient();
    this.assertAssignableRole(dto.roleCode);

    const email = dto.email.trim().toLowerCase();
    const phone = `+91${dto.phone.trim()}`;
    const { data, error } = await client.auth.admin.createUser({
      email,
      password: dto.password,
      phone,
      email_confirm: false,
      user_metadata: { phone },
    });

    if (error || !data.user) {
      const message = error?.message ?? 'Supabase Auth did not return a user.';
      if (/already registered|already exists|duplicate/i.test(message)) {
        throw new ConflictException(
          'An account with this email or mobile number already exists.',
        );
      }
      if (/password/i.test(message)) {
        throw new BadRequestException('The password does not meet requirements.');
      }
      this.logger.error('Auth user creation failed.');
      throw new ServiceUnavailableException('Unable to create user account.');
    }

    const userId = data.user.id;

    try {
      const { error: profileError } = await client.from('profiles').upsert(
        {
          id: userId,
          email,
          phone,
        },
        { onConflict: 'id' },
      );

      if (profileError) {
        this.logDatabaseError('save new user profile', profileError);
        throw new ServiceUnavailableException(
          'Unable to save the new user profile.',
        );
      }

      await this.assignRole(actorProfileId, userId, dto.roleCode);
    } catch (setupError) {
      try {
        const { error: cleanupError } =
          await client.auth.admin.deleteUser(userId);
        if (cleanupError) {
          this.logger.error(
            `Failed to roll back Auth user ${userId.slice(0, 8)} after setup failure.`,
          );
          throw new InternalServerErrorException(
            'Account setup failed and automatic cleanup was unsuccessful. An administrator must review the account.',
          );
        }
      } catch (cleanupFailure) {
        if (cleanupFailure instanceof InternalServerErrorException) {
          throw cleanupFailure;
        }
        this.logger.error(
          `Failed to roll back Auth user ${userId.slice(0, 8)} after setup failure.`,
        );
        throw new InternalServerErrorException(
          'Account setup failed and automatic cleanup was unsuccessful. An administrator must review the account.',
        );
      }
      throw setupError;
    }

    return {
      id: userId,
      email,
      phone,
      role: {
        code: dto.roleCode,
        label: ROLE_LABELS[dto.roleCode],
      },
    };
  }

  async assignRole(
    actorProfileId: string,
    targetProfileId: string,
    roleCode: string,
    startedEventId?: string,
  ) {
    this.assertAssignableRole(roleCode);
    const client = this.requireAdminClient();
    const args = {
      p_actor_profile_id: actorProfileId,
      p_target_profile_id: targetProfileId,
      p_role_code: roleCode,
    };
    const { data, error } = await client.rpc(
      'admin_assign_supported_role',
      startedEventId
        ? { ...args, p_audit_started_event_id: startedEventId }
        : args,
    );

    if (error) {
      this.throwRpcError('assign role', error);
    }

    if (startedEventId) {
      if (
        typeof data !== 'object' ||
        data === null ||
        typeof data.assigned !== 'boolean' ||
        typeof data.auditOutcomeRecorded !== 'boolean'
      ) {
        throw new ServiceUnavailableException(
          'Role assignment returned an invalid response.',
        );
      }
      return {
        assigned: data.assigned,
        roleCode,
        auditOutcomeRecorded: data.auditOutcomeRecorded,
      };
    }

    if (typeof data !== 'boolean') {
      throw new ServiceUnavailableException(
        'Role assignment returned an invalid response.',
      );
    }

    return { assigned: data, roleCode };
  }

  async listRolePermissions() {
    const client = this.requireAdminClient();
    const [
      { data: roleRows, error: rolesError },
      { data: catalogRows, error: catalogError },
    ] = await Promise.all([
      client
        .from('roles')
        .select('id,code,name')
        .in('code', [...SUPPORTED_ADMIN_ROLE_CODES]),
      client
        .from('admin_permission_catalog')
        .select('permission_code,label,parent_code,is_module,sort_order')
        .order('sort_order', { ascending: true })
        .order('permission_code', { ascending: true }),
    ]);

    if (rolesError) {
      this.logDatabaseError('load supported roles', rolesError);
      throw new ServiceUnavailableException(
        'Unable to load the supported role catalogue.',
      );
    }
    if (catalogError) {
      this.logDatabaseError('load permission catalogue', catalogError);
      throw new ServiceUnavailableException(
        'Unable to load role permissions.',
      );
    }

    const roles = (roleRows ?? []) as PermissionRoleRow[];
    const catalog = (catalogRows ?? []) as PermissionCatalogRow[];
    this.assertSupportedRoles(roles);
    const customerPermissionsAvailable = this.assertValidCatalog(catalog);

    const orderedRoles = SUPPORTED_ADMIN_ROLE_CODES.map(
      (code) => roles.find((role) => role.code === code)!,
    );
    const roleIds = orderedRoles.map((role) => role.id);
    const { data: assignmentRows, error: assignmentsError } = await client
      .from('admin_role_permissions')
      .select('role_id,permission_code')
      .in('role_id', roleIds);

    if (assignmentsError) {
      this.logDatabaseError('load role permission assignments', assignmentsError);
      throw new ServiceUnavailableException(
        'Unable to load role permission assignments.',
      );
    }

    const assignments = (assignmentRows ?? []) as Array<{
      role_id: string;
      permission_code: string;
    }>;
    const roleCodeById = new Map(
      orderedRoles.map((role) => [role.id, role.code]),
    );
    for (const assignment of assignments) {
      const roleCode = roleCodeById.get(assignment.role_id);
      const allowedCodes =
        roleCode === 'customer'
          ? CUSTOMER_LEAF_PERMISSION_CODES
          : ADMIN_LEAF_PERMISSION_CODES;
      if (
        !roleCode ||
        !ALL_ROLE_PERMISSION_CODES.has(assignment.permission_code) ||
        !catalog.some(
          (catalogRow) =>
            catalogRow.permission_code === assignment.permission_code,
        ) ||
        !allowedCodes.has(assignment.permission_code)
      ) {
        throw new ServiceUnavailableException(
          'Role permission data is invalid; access is unavailable.',
        );
      }
    }

    const permissionsByRole = new Map<string, string[]>();
    for (const assignment of assignments) {
      const roleCode = roleCodeById.get(assignment.role_id)!;
      const permissionCodes = permissionsByRole.get(roleCode) ?? [];
      permissionCodes.push(assignment.permission_code);
      permissionsByRole.set(roleCode, permissionCodes);
    }

    return {
      modules: catalog
        .filter((row) => row.is_module)
        .map((module) => ({
          code: module.permission_code,
          label: module.label,
          submodules: catalog
            .filter((submodule) => submodule.parent_code === module.permission_code)
            .map((submodule) => ({
              code: submodule.permission_code,
              label: submodule.label,
            })),
        })),
      customerPermissionsAvailable,
      roles: orderedRoles.map((role) => ({
        code: role.code,
        label: ROLE_LABELS[role.code as SupportedAdminRoleCode],
        protected: role.code === 'admin',
        permissionCodes: permissionsByRole.get(role.code) ?? [],
      })),
    };
  }

  async saveRolePermissions(
    actorProfileId: string,
    roleCode: string,
    permissionCodes: string[],
    startedEventId: string,
  ) {
    this.assertAssignableRole(roleCode);
    const allowedPermissionCodes =
      roleCode === 'customer'
        ? CUSTOMER_LEAF_PERMISSION_CODES
        : ADMIN_LEAF_PERMISSION_CODES;
    for (const permissionCode of permissionCodes) {
      if (!ALL_ROLE_PERMISSION_CODES.has(permissionCode)) {
        throw new BadRequestException(
          `Unknown or non-assignable permission code: ${permissionCode}`,
        );
      }
      if (!allowedPermissionCodes.has(permissionCode)) {
        throw new BadRequestException(
          roleCode === 'customer'
            ? 'Customer role may only receive Customer permissions.'
            : 'Customer permissions may only be assigned to the Customer role.',
        );
      }
    }

    const client = this.requireAdminClient();
    if (roleCode === 'customer') {
      const { data: catalogRows, error: catalogError } = await client
        .from('admin_permission_catalog')
        .select('permission_code,label,parent_code,is_module,sort_order')
        .order('sort_order', { ascending: true })
        .order('permission_code', { ascending: true });

      if (catalogError) {
        this.logDatabaseError('validate Customer permission catalogue', catalogError);
        throw new ServiceUnavailableException(
          'Unable to verify Customer permissions.',
        );
      }
      if (
        !this.assertValidCatalog(
          (catalogRows ?? []) as PermissionCatalogRow[],
        )
      ) {
        throw new ServiceUnavailableException(
          'Customer permissions are unavailable until the Customer catalogue migration is applied.',
        );
      }
    }

    const { data, error } = await client.rpc(
      'admin_save_role_permissions',
      {
        p_actor_profile_id: actorProfileId,
        p_role_code: roleCode,
        p_permission_codes: permissionCodes,
        p_audit_started_event_id: startedEventId,
      },
    );
    if (error) {
      this.throwRpcError('save role permissions', error);
    }

    if (
      typeof data !== 'object' ||
      data === null ||
      typeof data.changedPermissions !== 'number' ||
      !Number.isInteger(data.changedPermissions) ||
      typeof data.auditOutcomeRecorded !== 'boolean'
    ) {
      throw new ServiceUnavailableException(
        'Saving role permissions returned an invalid response.',
      );
    }

    return {
      roleCode,
      changedPermissions: data.changedPermissions,
      auditOutcomeRecorded: data.auditOutcomeRecorded,
    };
  }

  async listPermissionHistory(roleCode: string) {
    this.assertSupportedRole(roleCode);
    const { data, error } = await this.requireAdminClient()
      .from('admin_access_change_history')
      .select(
        'id,change_type,actor_profile_id,target_profile_id,role_code,permission_code,previous_granted,new_granted,created_at',
      )
      .eq('role_code', roleCode)
      .order('created_at', { ascending: false })
      .limit(100);

    if (error) {
      this.logDatabaseError('load permission history', error);
      throw new ServiceUnavailableException(
        'Unable to load permission history.',
      );
    }

    return data ?? [];
  }

  private requireAdminClient(): SupabaseClient {
    if (!this.adminClient) {
      throw new ServiceUnavailableException(
        'Admin user management is unavailable.',
      );
    }
    return this.adminClient;
  }

  private assertSupportedRole(roleCode: string): asserts roleCode is SupportedAdminRoleCode {
    if (
      !SUPPORTED_ADMIN_ROLE_CODES.includes(
        roleCode as SupportedAdminRoleCode,
      )
    ) {
      throw new BadRequestException('Unsupported role code.');
    }
  }

  private assertAssignableRole(
    roleCode: string,
  ): asserts roleCode is AssignableAdminRoleCode {
    if (
      !ASSIGNABLE_ADMIN_ROLE_CODES.includes(
        roleCode as AssignableAdminRoleCode,
      )
    ) {
      throw new ForbiddenException(
        'This role is protected or cannot be assigned through Admin Users.',
      );
    }
  }

  private assertSupportedRoles(roles: PermissionRoleRow[]): void {
    const codes = new Set(roles.map((role) => role.code));
    if (
      codes.size !== SUPPORTED_ADMIN_ROLE_CODES.length ||
      SUPPORTED_ADMIN_ROLE_CODES.some((code) => !codes.has(code))
    ) {
      throw new ServiceUnavailableException(
        'The supported role catalogue is incomplete; access is unavailable.',
      );
    }
  }

  private assertValidCatalog(rows: PermissionCatalogRow[]): boolean {
    const expectedCore = this.permissionCatalogParents(ADMIN_PERMISSION_CATALOG);
    const expectedWithCustomer = this.permissionCatalogParents(
      ROLE_PERMISSION_CATALOG,
    );
    const customerCodes = new Set(
      [...CUSTOMER_PERMISSION_CATALOG].flatMap((module) => [
        module.code,
        ...module.submodules.map((submodule) => submodule.code),
      ]),
    );
    const hasCustomerRows = rows.some((row) =>
      customerCodes.has(row.permission_code),
    );
    const expected = hasCustomerRows ? expectedWithCustomer : expectedCore;

    if (
      rows.length !== expected.size ||
      new Set(rows.map((row) => row.permission_code)).size !== rows.length
    ) {
      throw new ServiceUnavailableException(
        'The permission catalogue is incomplete; access is unavailable.',
      );
    }

    for (const row of rows) {
      const parentCode = expected.get(row.permission_code);
      if (
        parentCode === undefined ||
        parentCode !== row.parent_code ||
        row.is_module !== (parentCode === null)
      ) {
        throw new ServiceUnavailableException(
          'The permission catalogue is invalid; access is unavailable.',
        );
      }
    }

    return hasCustomerRows;
  }

  private permissionCatalogParents(
    modules: typeof ROLE_PERMISSION_CATALOG,
  ): Map<string, string | null> {
    const expected = new Map<string, string | null>();
    for (const module of modules) {
      expected.set(module.code, null);
      for (const submodule of module.submodules) {
        expected.set(submodule.code, module.code);
      }
    }
    return expected;
  }

  private throwRpcError(operation: string, error: { code?: string; message: string }): never {
    if (
      /protected|not assignable|administrator assignment|required admin permission|cannot assign roles to themselves/i.test(
        error.message,
      )
    ) {
      throw new ForbiddenException(
        'The requested role or permission change is not allowed.',
      );
    }
    if (/unknown|unsupported/i.test(error.message)) {
      throw new BadRequestException('The requested role or permission is invalid.');
    }
    this.logDatabaseError(operation, error);
    throw new ServiceUnavailableException(`Unable to ${operation}.`);
  }

  private logDatabaseError(
    operation: string,
    error: { code?: string; message: string },
  ): void {
    this.logger.error(`Could not ${operation}: code=${error.code ?? 'unknown'}`);
  }
}
