import {
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { randomUUID } from 'node:crypto';
import { SUPABASE_ADMIN_CLIENT } from '../supabase/supabase.constants';
import type { AdminAuditEventInput } from './admin-audit.types';

const SAFE_METADATA_KEY = /^[a-z][a-z0-9_]{0,63}$/;
const MAX_METADATA_BYTES = 2048;
const SAFE_METADATA_KEYS = new Set([
  'role_code',
  'permission_code',
  'previous_granted',
  'new_granted',
  'result',
  'changed_fields',
  'failure_category',
]);
const SAFE_RESULT_VALUES = new Set([
  'changed',
  'unchanged',
  'partial',
  'accepted',
  'rejected',
  'cleanup_complete',
  'cleanup_pending',
  'otp_rejected',
]);

function sanitizeMetadata(
  input: Record<string, unknown> | undefined,
): Record<string, unknown> {
  const metadata = input ?? {};
  for (const [key, value] of Object.entries(metadata)) {
    if (!SAFE_METADATA_KEY.test(key) || !SAFE_METADATA_KEYS.has(key)) {
      throw new TypeError('Audit metadata contains a prohibited field.');
    }
    if (key === 'role_code') {
      if (
        typeof value !== 'string' ||
        !/^(admin|cook|delivery_partner|customer)$/.test(value)
      ) {
        throw new TypeError('Audit role metadata is invalid.');
      }
    } else if (key === 'permission_code') {
      if (
        typeof value !== 'string' ||
        !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)?$/.test(value)
      ) {
        throw new TypeError('Audit permission metadata is invalid.');
      }
    } else if (key === 'previous_granted' || key === 'new_granted') {
      if (typeof value !== 'boolean') {
        throw new TypeError('Audit grant metadata is invalid.');
      }
    } else if (key === 'result') {
      if (
        typeof value !== 'string' ||
        !SAFE_RESULT_VALUES.has(value)
      ) {
        throw new TypeError('Audit result metadata is invalid.');
      }
    } else if (key === 'failure_category') {
      if (value !== 'otp_rejected') {
        throw new TypeError('Audit failure category is invalid.');
      }
    } else if (
      !Array.isArray(value) ||
      value.length > 20 ||
      value.some(
        (field) =>
          typeof field !== 'string' ||
          field.length > 64 ||
          !/^[a-z][a-z0-9_]*$/.test(field) ||
          /(password|otp|token|secret|email|phone|address|message|note)/i.test(
            field,
          ),
      )
    ) {
      throw new TypeError('Audit changed-field metadata is invalid.');
    }
  }
  if (Buffer.byteLength(JSON.stringify(metadata), 'utf8') > MAX_METADATA_BYTES) {
    throw new TypeError('Audit metadata exceeds the maximum allowed size.');
  }
  return metadata;
}

@Injectable()
export class AdminAuditService {
  private readonly logger = new Logger(AdminAuditService.name);

  constructor(
    @Inject(SUPABASE_ADMIN_CLIENT)
    private readonly adminClient: SupabaseClient | null,
  ) {}

  async record(input: AdminAuditEventInput): Promise<string> {
    const metadata = sanitizeMetadata(input.metadata);
    if (
      !/^[a-z][a-z0-9_]*(\.[a-z][a-z0-9_]*)+$/.test(input.actionCode) ||
      !/^[a-z][a-z0-9_]*$/.test(input.moduleCode) ||
      input.summary.trim().length === 0 ||
      input.summary.length > 200 ||
      (input.status === 'started' && input.startedEventId != null)
    ) {
      throw new TypeError('Audit event fields are invalid.');
    }

    if (!this.adminClient) {
      this.logger.error(
        `Audit event could not be stored action=${input.actionCode} reason=database_unavailable`,
      );
      throw new ServiceUnavailableException(
        'Audit event storage is unavailable.',
      );
    }

    const { data, error } = await this.adminClient
      .from('admin_audit_events')
      .insert({
        actor_profile_id: input.actorProfileId ?? null,
        actor_role_code: input.actorRoleCode ?? null,
        action_code: input.actionCode,
        activity_kind: input.activityKind,
        category: input.category,
        module_code: input.moduleCode,
        target_type: input.targetType ?? null,
        target_id: input.targetId ?? null,
        status: input.status,
        started_event_id: input.startedEventId ?? null,
        summary: input.summary.trim(),
        metadata,
        result_code: input.resultCode ?? null,
        http_status: input.httpStatus ?? null,
        request_id: input.requestId ?? randomUUID(),
      })
      .select('id')
      .single();

    if (error) {
      this.logger.error(
        `Audit event could not be stored action=${input.actionCode} code=${error.code ?? 'unknown'}`,
      );
      throw new ServiceUnavailableException(
        'Audit event could not be stored.',
      );
    }
    if (!data || typeof data.id !== 'string') {
      this.logger.error(
        `Audit event could not be stored action=${input.actionCode} reason=missing_event_id`,
      );
      throw new ServiceUnavailableException(
        'Audit event could not be stored.',
      );
    }
    return data.id;
  }
}
