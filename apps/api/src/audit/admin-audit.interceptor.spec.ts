import {
  BadRequestException,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import { firstValueFrom, of, throwError } from 'rxjs';
import { AdminAuditInterceptor } from './admin-audit.interceptor';

type TestRequest = {
  authUser: { id: string };
  adminRoleAssignments: Array<{ id: string; code: string }>;
  params: { orderId: string; roleCode?: string };
  body: { password: string };
  auditStartedEventId?: string;
  auditOutcomeRecorded?: boolean;
};

function createInterceptor(
  action: Record<string, unknown>,
  record = jest
    .fn()
    .mockResolvedValueOnce('started-event-id')
    .mockResolvedValue('outcome-event-id'),
) {
  const interceptor = new AdminAuditInterceptor(
    { get: jest.fn().mockReturnValue(action) } as never,
    { record } as never,
  );
  const request: TestRequest = {
    authUser: { id: 'admin-profile-id' },
    adminRoleAssignments: [{ id: 'role-id', code: 'admin' }],
    params: { orderId: 'order-id', roleCode: 'cook' },
    body: { password: 'must-not-be-recorded' },
  };
  const response = { setHeader: jest.fn() };
  const context = {
    getHandler: () => function handler() {},
    switchToHttp: () => ({
      getRequest: () => request,
      getResponse: () => response,
    }),
  };
  return { interceptor, context, record, request, response };
}

describe('AdminAuditInterceptor', () => {
  const action = {
    actionCode: 'order.completed',
    category: 'order_activities',
    moduleCode: 'order_management',
    summary: 'Order marked completed',
    targetType: 'order',
    targetParam: 'orderId',
  };

  it('persists a started event before the mutation and appends its success outcome', async () => {
    const calls: string[] = [];
    const record = jest
      .fn()
      .mockImplementationOnce(async () => {
        calls.push('started');
        return 'started-event-id';
      })
      .mockImplementationOnce(async () => {
        calls.push('success');
        return 'outcome-event-id';
      });

    const { interceptor, context, response } = createInterceptor(action, record);

    await expect(
      firstValueFrom(
        interceptor.intercept(context as never, {
          handle: () => {
            calls.push('mutation');
            return of({ ok: true });
          },
        } as never),
      ),
    ).resolves.toEqual({ ok: true });

    expect(record).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({
        actionCode: 'order.completed',
        status: 'started',
        targetId: 'order-id',
      }),
    );
    expect(record).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        actionCode: 'order.completed',
        status: 'success',
        startedEventId: 'started-event-id',
        targetId: 'order-id',
      }),
    );
    expect(calls).toEqual(['started', 'mutation', 'success']);
    expect(response.setHeader).not.toHaveBeenCalled();
    expect(JSON.stringify(record.mock.calls)).not.toContain(
      'must-not-be-recorded',
    );
  });

  it('uses the exact started ID for simultaneous mirrored permission updates without duplicating outcomes', async () => {
    const mirroredAction = {
      actionCode: 'role.permissions_updated',
      category: 'user_management',
      moduleCode: 'user_management',
      summary: 'Role permissions updated',
      targetType: 'role',
      targetParam: 'roleCode',
      successOutcomeMayBeMirrored: true,
    };
    const firstRecord = jest.fn().mockResolvedValue('started-event-a');
    const secondRecord = jest.fn().mockResolvedValue('started-event-b');
    const first = createInterceptor(mirroredAction, firstRecord);
    const second = createInterceptor(mirroredAction, secondRecord);

    await Promise.all([
      firstValueFrom(
        first.interceptor.intercept(first.context as never, {
          handle: () => {
            first.request.auditOutcomeRecorded = true;
            return of({ roleCode: 'cook', changedPermissions: 1 });
          },
        } as never),
      ),
      firstValueFrom(
        second.interceptor.intercept(second.context as never, {
          handle: () => {
            second.request.auditOutcomeRecorded = true;
            return of({ roleCode: 'cook', changedPermissions: 1 });
          },
        } as never),
      ),
    ]);

    expect(firstRecord).toHaveBeenCalledTimes(1);
    expect(secondRecord).toHaveBeenCalledTimes(1);
    expect(first.request.auditStartedEventId).toBe('started-event-a');
    expect(second.request.auditStartedEventId).toBe('started-event-b');
  });

  it('writes a linked success outcome when the database trigger did not confirm one', async () => {
    const mirroredAction = {
      actionCode: 'role.permissions_updated',
      category: 'user_management',
      moduleCode: 'user_management',
      summary: 'Role permissions updated',
      targetType: 'role',
      targetParam: 'roleCode',
      successOutcomeMayBeMirrored: true,
    };
    const record = jest
      .fn()
      .mockResolvedValueOnce('started-event-id')
      .mockResolvedValueOnce('fallback-outcome-id');
    const { interceptor, context, request } = createInterceptor(
      mirroredAction,
      record,
    );

    await firstValueFrom(
      interceptor.intercept(context as never, {
        handle: () => {
          request.auditOutcomeRecorded = false;
          return of({ roleCode: 'cook', changedPermissions: 1 });
        },
      } as never),
    );

    expect(record).toHaveBeenCalledTimes(2);
    expect(record).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        status: 'success',
        startedEventId: 'started-event-id',
      }),
    );
  });

  it('does not execute the mutation when the initial audit write fails', async () => {
    const record = jest
      .fn()
      .mockRejectedValue(new ServiceUnavailableException());
    const { interceptor, context } = createInterceptor(action, record);
    const handle = jest.fn(() => of({ ok: true }));

    await expect(
      firstValueFrom(
        interceptor.intercept(context as never, { handle } as never),
      ),
    ).rejects.toBeInstanceOf(ServiceUnavailableException);

    expect(record).toHaveBeenCalledTimes(1);
    expect(handle).not.toHaveBeenCalled();
  });

  it('appends a failure outcome and rethrows the original mutation error', async () => {
    const mirroredAction = {
      actionCode: 'role.permissions_updated',
      category: 'user_management',
      moduleCode: 'user_management',
      summary: 'Role permissions updated',
      targetType: 'role',
      targetParam: 'roleCode',
      successOutcomeMayBeMirrored: true,
    };
    const calls: string[] = [];
    const record = jest
      .fn()
      .mockImplementationOnce(async () => {
        calls.push('started');
        return 'started-event-id';
      })
      .mockImplementationOnce(async () => {
        calls.push('failed');
        return 'outcome-event-id';
      });
    const { interceptor, context } = createInterceptor(mirroredAction, record);
    const error = new BadRequestException('raw request detail');

    await expect(
      firstValueFrom(
        interceptor.intercept(context as never, {
          handle: () => {
            calls.push('mutation');
            return throwError(() => error);
          },
        } as never),
      ),
    ).rejects.toBe(error);

    expect(record).toHaveBeenNthCalledWith(
      1,
      expect.objectContaining({ status: 'started' }),
    );
    expect(record).toHaveBeenNthCalledWith(
      2,
      expect.objectContaining({
        actionCode: 'role.permissions_updated',
        status: 'failed',
        startedEventId: 'started-event-id',
        resultCode: 'http_4xx',
        httpStatus: 400,
      }),
    );
    expect(JSON.stringify(record.mock.calls)).not.toContain(
      'raw request detail',
    );
    expect(calls).toEqual(['started', 'mutation', 'failed']);
  });

  it('returns the business result but logs outcome persistence failures without sensitive details', async () => {
    const loggerError = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const record = jest
      .fn()
      .mockResolvedValueOnce('started-event-id')
      .mockRejectedValueOnce(new Error('contains password=secret-value'));
    const { interceptor, context } = createInterceptor(action, record);

    try {
      await expect(
        firstValueFrom(
          interceptor.intercept(context as never, {
            handle: () => of({ ok: true }),
          } as never),
        ),
      ).resolves.toEqual({ ok: true });

      expect(loggerError).toHaveBeenCalledWith(
        expect.stringContaining(
          'Audit outcome persistence failed action=order.completed startedEventId=started-event-id status=success',
        ),
      );
      expect(JSON.stringify(loggerError.mock.calls)).not.toContain(
        'secret-value',
      );
    } finally {
      loggerError.mockRestore();
    }
  });

  it('reports an Admin Settings audit outcome failure without changing the successful business response', async () => {
    const loggerError = jest
      .spyOn(Logger.prototype, 'error')
      .mockImplementation(() => undefined);
    const record = jest
      .fn()
      .mockResolvedValueOnce('started-event-id')
      .mockRejectedValueOnce(new Error('audit storage unavailable'));
    const { interceptor, context, response } = createInterceptor(
      { ...action, reportOutcomeStatus: true },
      record,
    );
    const result = { websiteName: 'Aahaa' };

    try {
      await expect(
        firstValueFrom(
          interceptor.intercept(context as never, {
            handle: () => of(result),
          } as never),
        ),
      ).resolves.toBe(result);
      expect(response.setHeader).toHaveBeenCalledWith(
        'X-Admin-Audit-Outcome',
        'not-persisted',
      );
      expect(loggerError).toHaveBeenCalledWith(
        expect.stringContaining('Audit outcome persistence failed'),
      );
    } finally {
      loggerError.mockRestore();
    }
  });

  it('reports persisted audit outcomes only for opted-in actions', async () => {
    const { interceptor, context, response } = createInterceptor(
      { ...action, reportOutcomeStatus: true },
    );

    await firstValueFrom(
      interceptor.intercept(context as never, {
        handle: () => of({ ok: true }),
      } as never),
    );

    expect(response.setHeader).toHaveBeenCalledWith(
      'X-Admin-Audit-Outcome',
      'persisted',
    );
  });
});
