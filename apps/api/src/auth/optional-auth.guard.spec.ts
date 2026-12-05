import {
  ExecutionContext,
  UnauthorizedException,
} from '@nestjs/common';
import { AuthService } from './auth.service';
import { OptionalAuthGuard } from './optional-auth.guard';

function context(authorization?: string) {
  const headers: Record<string, string> = {};
  if (authorization) headers.authorization = authorization;
  const request: {
    headers: Record<string, string>;
    authUser?: unknown;
  } = {
    headers,
  };
  const executionContext = {
    switchToHttp: () => ({ getRequest: () => request }),
  } as unknown as ExecutionContext;
  return { executionContext, request };
}

describe('OptionalAuthGuard', () => {
  it('keeps guest requests anonymous', async () => {
    const auth = { requireUserFromToken: jest.fn() };
    const guard = new OptionalAuthGuard(auth as unknown as AuthService);
    const request = context();

    await expect(guard.canActivate(request.executionContext)).resolves.toBe(
      true,
    );
    expect(auth.requireUserFromToken).not.toHaveBeenCalled();
    expect(request.request.authUser).toBeUndefined();
  });

  it('attaches verified identity when a valid token is supplied', async () => {
    const auth = {
      requireUserFromToken: jest.fn().mockResolvedValue({
        id: 'customer-a',
        email: 'customer@example.com',
      }),
    };
    const guard = new OptionalAuthGuard(auth as unknown as AuthService);
    const request = context('Bearer access-token');

    await expect(guard.canActivate(request.executionContext)).resolves.toBe(
      true,
    );
    expect(request.request.authUser).toEqual({
      id: 'customer-a',
      email: 'customer@example.com',
      accessToken: 'access-token',
    });
  });

  it('treats an invalid token as a guest on public browsing routes', async () => {
    const auth = {
      requireUserFromToken: jest
        .fn()
        .mockRejectedValue(new UnauthorizedException()),
    };
    const guard = new OptionalAuthGuard(auth as unknown as AuthService);
    const request = context('Bearer invalid');

    await expect(guard.canActivate(request.executionContext)).resolves.toBe(
      true,
    );
    expect(request.request.authUser).toBeUndefined();
  });

});
