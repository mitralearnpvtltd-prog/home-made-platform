import {
  CallHandler,
  ExecutionContext,
  Injectable,
  Logger,
  NestInterceptor,
} from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { randomUUID } from 'node:crypto';
import { defer, from, Observable, of, throwError } from 'rxjs';
import { catchError, concatMap, map } from 'rxjs/operators';
import type { AuthedRequest } from '../auth/auth.guard';
import { AdminAuditService } from './admin-audit.service';
import {
  ADMIN_AUDIT_ACTION,
  type AdminAuditActionOptions,
} from './admin-audit-action.decorator';

type AuditRequest = AuthedRequest & {
  auditRequestId?: string;
  auditStartedEventId?: string;
  auditOutcomeRecorded?: boolean;
};

const AUDIT_OUTCOME_HEADER = 'X-Admin-Audit-Outcome';

function statusOf(error: unknown): number {
  if (
    typeof error === 'object' &&
    error !== null &&
    'getStatus' in error &&
    typeof error.getStatus === 'function'
  ) {
    return error.getStatus();
  }
  return 500;
}

@Injectable()
export class AdminAuditInterceptor implements NestInterceptor {
  private readonly logger = new Logger(AdminAuditInterceptor.name);

  constructor(
    private readonly reflector: Reflector,
    private readonly auditService: AdminAuditService,
  ) {}

  intercept(
    context: ExecutionContext,
    next: CallHandler,
  ): Observable<unknown> {
    const action = this.reflector.get<AdminAuditActionOptions>(
      ADMIN_AUDIT_ACTION,
      context.getHandler(),
    );
    if (!action) return next.handle();

    const request = context.switchToHttp().getRequest<AuditRequest>();
    const response = context.switchToHttp().getResponse<{
      setHeader?: (name: string, value: string) => void;
    }>();
    const setOutcomeHeader = (value: 'persisted' | 'not-persisted') => {
      if (action.reportOutcomeStatus) {
        response?.setHeader?.(AUDIT_OUTCOME_HEADER, value);
      }
    };
    const requestId = request.auditRequestId ?? randomUUID();
    request.auditRequestId = requestId;
    const actorProfileId = request.authUser?.id ?? null;
    const roleCodes = (request.adminRoleAssignments ?? []).map(
      (role) => role.code,
    );
    const actorRoleCode =
      roleCodes.includes('admin')
        ? 'admin'
        : roleCodes.includes('cook')
          ? 'cook'
          : roleCodes.includes('delivery_partner')
            ? 'delivery_partner'
            : null;
    const targetValue = action.targetParam
      ? request.params?.[action.targetParam]
      : undefined;
    const targetId =
      typeof targetValue === 'string' ? targetValue : undefined;

    const commonEvent = {
      actorProfileId,
      actorRoleCode,
      actionCode: action.actionCode,
      activityKind: action.activityKind ?? 'update',
      category: action.category,
      moduleCode: action.moduleCode,
      targetType: action.targetType,
      targetId,
      summary: action.summary,
      requestId,
    } as const;

    return defer(() =>
      from(
        this.auditService.record({
          ...commonEvent,
          status: 'started',
        }),
      ),
    ).pipe(
      concatMap((startedEventId) =>
        defer(() => {
          request.auditStartedEventId = startedEventId;
          return next.handle();
        }).pipe(
          map((result) => ({ kind: 'success' as const, result })),
          catchError((error: unknown) =>
            of({ kind: 'failure' as const, error }),
          ),
          concatMap((outcome) => {
            if (
              outcome.kind === 'success' &&
                  action.successOutcomeMayBeMirrored &&
                  request.auditOutcomeRecorded === true
            ) {
              return of(outcome.result);
            }

            const resultTarget =
              outcome.kind === 'success' &&
              action.targetResultKey &&
              typeof outcome.result === 'object' &&
              outcome.result !== null &&
              action.targetResultKey in outcome.result &&
              typeof (outcome.result as Record<string, unknown>)[
                action.targetResultKey
              ] === 'string'
                ? String(
                    (outcome.result as Record<string, unknown>)[
                      action.targetResultKey
                    ],
                  )
                : undefined;
            const failureStatus =
              outcome.kind === 'failure'
                ? statusOf(outcome.error)
                : undefined;
            const event =
              outcome.kind === 'success'
                ? {
                    ...commonEvent,
                    targetId: targetId ?? resultTarget,
                    startedEventId,
                    status: 'success' as const,
                  }
                : {
                    ...commonEvent,
                    startedEventId,
                    status: 'failed' as const,
                    resultCode: `http_${Math.floor(failureStatus! / 100)}xx`,
                    httpStatus: failureStatus,
                  };

            return from(this.auditService.record(event)).pipe(
              map((eventId) => {
                setOutcomeHeader('persisted');
                return eventId;
              }),
              catchError(() => {
                setOutcomeHeader('not-persisted');
                this.logger.error(
                  `Audit outcome persistence failed action=${action.actionCode} startedEventId=${startedEventId} status=${event.status}`,
                );
                return of(null);
              }),
              concatMap(() =>
                outcome.kind === 'success'
                  ? of(outcome.result)
                  : throwError(() => outcome.error),
              ),
            );
          }),
        ),
      ),
    );
  }
}
