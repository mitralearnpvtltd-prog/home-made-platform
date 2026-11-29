import {
  ForbiddenException,
  ServiceUnavailableException,
  UnauthorizedException,
} from '@nestjs/common';
import type { ExecutionContext } from '@nestjs/common';
import { AdminGuard } from './admin.guard';
import type { AuthedRequest } from './auth.guard';

function mockContext(userId: string | undefined): ExecutionContext {
  const request = {
    authUser: userId
      ? { id: userId, email: null, accessToken: 'test-token' }
      : undefined,
  } as AuthedRequest;

  return {
    switchToHttp: () => ({
      getRequest: () => request,
    }),
  } as ExecutionContext;
}

type QueryResult = {
  data: unknown;
  error: { code?: string; message?: string } | null;
};

function mockAdminClient(handlers: {
  roles: QueryResult;
  userRoles: QueryResult;
}) {
  return {
    from(table: string) {
      const result = table === 'roles' ? handlers.roles : handlers.userRoles;
      const builder: Record<string, unknown> = {};
      const chain = () => builder;
      builder.select = chain;
      builder.eq = chain;
      builder.in = chain;
      builder.then = (
        resolve: (value: QueryResult) => unknown,
        reject?: (reason: unknown) => unknown,
      ) => Promise.resolve(result).then(resolve, reject);
      return builder;
    },
  };
}

describe('AdminGuard', () => {
  const adminUserId = '11111111-1111-1111-1111-111111111111';
  const customerUserId = '22222222-2222-2222-2222-222222222222';
  const adminRoleId = 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa';
  const cookRoleId = 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb';
  const riderRoleId = 'cccccccc-cccc-cccc-cccc-cccccccccccc';

  it('rejects unauthenticated requests', async () => {
    const guard = new AdminGuard(mockAdminClient({
      roles: { data: [], error: null },
      userRoles: { data: [], error: null },
    }) as never);

    await expect(guard.canActivate(mockContext(undefined))).rejects.toBeInstanceOf(
      UnauthorizedException,
    );
  });

  it('allows an authenticated user with the admin role assignment', async () => {
    const context = mockContext(adminUserId);
    const guard = new AdminGuard(
      mockAdminClient({
        roles: {
          data: [{ id: adminRoleId, code: 'admin' }],
          error: null,
        },
        userRoles: { data: [{ role_id: adminRoleId }], error: null },
      }) as never,
    );

    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(context.switchToHttp().getRequest<AuthedRequest>().adminRoleAssignments).toEqual([
      { id: adminRoleId, code: 'admin' },
    ]);
  });

  it.each([
    ['cook', cookRoleId],
    ['delivery_partner', riderRoleId],
  ])('allows an assigned %s role to reach permission checks', async (code, roleId) => {
    const guard = new AdminGuard(
      mockAdminClient({
        roles: {
          data: [
            { id: adminRoleId, code: 'admin' },
            { id: cookRoleId, code: 'cook' },
            { id: riderRoleId, code: 'delivery_partner' },
          ],
          error: null,
        },
        userRoles: { data: [{ role_id: roleId }], error: null },
      }) as never,
    );

    const context = mockContext(customerUserId);
    await expect(guard.canActivate(context)).resolves.toBe(true);
    expect(context.switchToHttp().getRequest<AuthedRequest>().adminRoleAssignments).toEqual([
      { id: roleId, code },
    ]);
  });

  it('forbids a customer role because it has no Admin-console eligibility', async () => {
    const guard = new AdminGuard(
      mockAdminClient({
        roles: {
          data: [
            { id: adminRoleId, code: 'admin' },
            { id: cookRoleId, code: 'cook' },
            { id: riderRoleId, code: 'delivery_partner' },
          ],
          error: null,
        },
        userRoles: { data: [], error: null },
      }) as never,
    );

    await expect(guard.canActivate(mockContext(customerUserId))).rejects.toBeInstanceOf(ForbiddenException);
  });

  it('fails closed with ServiceUnavailable when roles table is unreadable', async () => {
    const guard = new AdminGuard(
      mockAdminClient({
        roles: {
          data: [],
          error: { code: '42501', message: 'permission denied for table roles' },
        },
        userRoles: { data: [], error: null },
      }) as never,
    );

    await expect(guard.canActivate(mockContext(adminUserId))).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });

  it('fails closed with ServiceUnavailable when user_roles is unreadable', async () => {
    const guard = new AdminGuard(
      mockAdminClient({
        roles: { data: [{ id: adminRoleId, code: 'admin' }], error: null },
        userRoles: {
          data: [],
          error: { code: '42501', message: 'permission denied for table user_roles' },
        },
      }) as never,
    );

    await expect(guard.canActivate(mockContext(adminUserId))).rejects.toBeInstanceOf(
      ServiceUnavailableException,
    );
  });
});
