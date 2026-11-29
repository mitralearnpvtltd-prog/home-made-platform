import {
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { AdminPermissionGuard } from './admin-permission.guard';
import type { AuthedRequest } from './auth.guard';

function makeContext(
  controllerName: string,
  handlerName: string,
  permissionRoles: Array<{ id: string; code: string }>,
  userId: string | null = 'admin-profile-id',
  query: Record<string, unknown> = {},
): { context: ExecutionContext; request: AuthedRequest } {
  const controller = { [controllerName]: class {} }[controllerName];
  const handler = { [handlerName]: () => undefined }[handlerName];
  const request = {
    authUser: userId === null ? null : { id: userId },
    adminRoleAssignments: permissionRoles,
    query,
  } as unknown as AuthedRequest;
  return {
    request,
    context: {
      switchToHttp: () => ({ getRequest: () => request }),
      getClass: () => controller,
      getHandler: () => handler,
    } as unknown as ExecutionContext,
  };
}

function makeClient(
  grants: unknown,
  error: unknown = null,
): { client: SupabaseClient; roleQuery: { in: jest.Mock } } {
  const roleQuery = {
    select: jest.fn().mockReturnThis(),
    in: jest.fn().mockResolvedValue({ data: grants, error }),
  };
  const client = {
    from: jest.fn().mockReturnValue(roleQuery),
  } as unknown as SupabaseClient;
  return { client, roleQuery };
}

describe('AdminPermissionGuard', () => {
  it('checks a mapped permission against the authenticated user roles', async () => {
    const roleAssignments = [{ id: 'cook-role-id', code: 'cook' }];
    const { client, roleQuery } = makeClient([
      { permission_code: 'home_chef_management.all_home_chefs' },
      { permission_code: 'food_menu_management.all_items' },
    ]);
    const { context, request } = makeContext(
      'AdminController',
      'listKitchens',
      roleAssignments,
    );
    const guard = new AdminPermissionGuard(client);

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(roleQuery.in).toHaveBeenCalledWith('role_id', ['cook-role-id']);
    expect(request.adminPermissionCodes).toEqual([
      'home_chef_management.all_home_chefs',
      'food_menu_management.all_items',
    ]);
  });

  it('allows verification-only access to pending kitchens and no broader list', async () => {
    const verificationGrant = [
      { permission_code: 'home_chef_management.verification' },
    ];
    const roleAssignments = [{ id: 'verification-role-id', code: 'cook' }];
    const { client } = makeClient(verificationGrant);
    const guard = new AdminPermissionGuard(client);

    await expect(
      guard.canActivate(
        makeContext(
          'AdminController',
          'listKitchens',
          roleAssignments,
          'verification-user-id',
          { verified: 'false' },
        ).context,
      ),
    ).resolves.toBe(true);

    await expect(
      guard.canActivate(
        makeContext(
          'AdminController',
          'listKitchens',
          roleAssignments,
          'verification-user-id',
          { verified: '0' },
        ).context,
      ),
    ).resolves.toBe(true);

    await expect(
      guard.canActivate(
        makeContext(
          'AdminController',
          'listKitchens',
          roleAssignments,
          'verification-user-id',
        ).context,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);

    await expect(
      guard.canActivate(
        makeContext(
          'AdminController',
          'listKitchens',
          roleAssignments,
          'verification-user-id',
          { verified: 'true' },
        ).context,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('does not let operational roles use the dashboard without its explicit grant', async () => {
    const { client } = makeClient([
      { permission_code: 'home_chef_management.all_home_chefs' },
      { permission_code: 'food_menu_management.all_items' },
    ]);
    const guard = new AdminPermissionGuard(client);

    await expect(
      guard.canActivate(
        makeContext(
          'AdminController',
          'dashboard',
          [{ id: 'cook-role-id', code: 'cook' }],
        ).context,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('allows session bootstrap only when an assigned role has grants', async () => {
    const { client } = makeClient([
      { permission_code: 'rider_management.all_riders' },
    ]);
    const { context, request } = makeContext(
      'AdminController',
      'session',
      [{ id: 'rider-role-id', code: 'delivery_partner' }],
    );
    const guard = new AdminPermissionGuard(client);

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(request.adminPermissionCodes).toEqual([
      'rider_management.all_riders',
    ]);

    const noGrants = makeClient([]);
    const denied = new AdminPermissionGuard(noGrants.client);
    await expect(
      denied.canActivate(
        makeContext(
          'AdminController',
          'session',
          [{ id: 'customer-role-id', code: 'customer' }],
        ).context,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('fails closed for missing grants and unmapped handlers', async () => {
    const { client } = makeClient([]);
    const guard = new AdminPermissionGuard(client);

    await expect(
      guard.canActivate(
        makeContext(
          'AdminController',
          'listKitchens',
          [{ id: 'cook-role-id', code: 'cook' }],
        ).context,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
    await expect(
      guard.canActivate(
        makeContext(
          'NewAdminController',
          'unmapped',
          [{ id: 'admin-role-id', code: 'admin' }],
        ).context,
      ),
    ).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('reports unavailable permission storage and rejects missing authentication', async () => {
    const { client } = makeClient(null, { code: '42P01' });
    const guard = new AdminPermissionGuard(client);

    await expect(
      guard.canActivate(
        makeContext(
          'AdminController',
          'listKitchens',
          [{ id: 'admin-role-id', code: 'admin' }],
        ).context,
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);
    await expect(
      guard.canActivate(
        makeContext(
          'AdminController',
          'listKitchens',
          [{ id: 'admin-role-id', code: 'admin' }],
          null,
        ).context,
      ),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });
});
