import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_ADMIN_CLIENT } from '../supabase/supabase.constants';
import type {
  AdminAuditKpis,
  AdminAuditLogItem,
  AdminAuditLogsResponse,
} from '../audit/admin-audit.types';
import type { ListAdminAuditLogsQueryDto } from './dto/list-admin-audit-logs.query.dto';

const PAGE_SELECT =
  'id,actor_profile_id,admin_name,action_code,module_code,summary,occurred_at,status';
const MAX_RANGE_DAYS = 366;

type AuditRow = {
  id: string;
  actor_profile_id: string | null;
  admin_name: string | null;
  action_code: string;
  module_code: string;
  summary: string;
  occurred_at: string;
  status: 'success' | 'failed';
};

function isAuditRow(value: unknown): value is AuditRow {
  if (typeof value !== 'object' || value === null) return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.id === 'string' &&
    (typeof row.actor_profile_id === 'string' ||
      row.actor_profile_id === null) &&
    (typeof row.admin_name === 'string' || row.admin_name === null) &&
    typeof row.action_code === 'string' &&
    typeof row.module_code === 'string' &&
    typeof row.summary === 'string' &&
    typeof row.occurred_at === 'string' &&
    (row.status === 'success' || row.status === 'failed')
  );
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

@Injectable()
export class AdminAuditLogsService {
  private readonly logger = new Logger(AdminAuditLogsService.name);

  constructor(
    @Inject(SUPABASE_ADMIN_CLIENT)
    private readonly adminClient: SupabaseClient | null,
  ) {}

  async list(
    query: ListAdminAuditLogsQueryDto,
  ): Promise<AdminAuditLogsResponse> {
    this.validateDateRange(query.from, query.to);
    const client = this.requireAdminClient();
    const offset = (query.page - 1) * query.pageSize;

    const pageQuery = this.filteredQuery(client, query, true, false)
      .order('occurred_at', { ascending: false })
      .order('id', { ascending: false })
      .range(offset, offset + query.pageSize - 1);

    const kpiQuery = this.filteredQuery(client, query, false, true);
    const [pageResult, totalResult, loginResult, updateResult, failedResult] =
      await Promise.all([
        pageQuery,
        kpiQuery,
        this.filteredQuery(client, query, false, true).eq(
          'activity_kind',
          'login',
        ),
        this.filteredQuery(client, query, false, true)
          .eq('activity_kind', 'update')
          .eq('status', 'success'),
        this.filteredQuery(client, query, false, true).eq('status', 'failed'),
      ]);

    const results = [
      ['load audit events', pageResult],
      ['count audit events', totalResult],
      ['count login activities', loginResult],
      ['count update activities', updateResult],
      ['count failed actions', failedResult],
    ] as const;
    for (const [operation, result] of results) {
      if (result.error) {
        this.logger.error(
          `Could not ${operation}: code=${result.error.code ?? 'unknown'}`,
        );
        throw new ServiceUnavailableException(
          'Unable to load Admin audit logs.',
        );
      }
    }

    const pageData: unknown = pageResult.data;
    if (pageData !== null && !Array.isArray(pageData)) {
      throw new ServiceUnavailableException(
        'Audit log query returned invalid data.',
      );
    }
    const rows: AuditRow[] = [];
    for (const row of (pageData ?? []) as unknown[]) {
      if (!isAuditRow(row)) {
        throw new ServiceUnavailableException(
          'Audit log query returned invalid data.',
        );
      }
      rows.push(row);
    }
    const kpis: AdminAuditKpis = {
      totalActivities: totalResult.count ?? 0,
      loginActivities: loginResult.count ?? 0,
      updateActivities: updateResult.count ?? 0,
      failedActions: failedResult.count ?? 0,
    };

    const items: AdminAuditLogItem[] = rows.map((row) => ({
      id: row.id,
      actorProfileId: row.actor_profile_id,
      adminName: row.admin_name,
      action: row.action_code,
      module: row.module_code,
      description: row.summary,
      occurredAt: row.occurred_at,
      status: row.status,
    }));

    return {
      items,
      page: query.page,
      pageSize: query.pageSize,
      total: pageResult.count ?? 0,
      kpis,
    };
  }

  private filteredQuery(
    client: SupabaseClient,
    query: ListAdminAuditLogsQueryDto,
    includeStatus: boolean,
    head: boolean,
  ) {
    let builder = client
      .from('admin_audit_events_read')
      .select(head ? 'id,admin_name' : PAGE_SELECT, {
        count: 'exact',
        head,
      });

    if (query.category && query.category !== 'all') {
      builder = builder.eq('category', query.category);
    }
    if (query.module) builder = builder.eq('module_code', query.module);
    if (includeStatus && query.status) {
      builder = builder.eq('status', query.status);
    }
    if (query.from) {
      builder = builder.gte('occurred_at', this.toIso(query.from));
    }
    if (query.to) {
      const end = this.toExclusiveIso(query.to);
      builder = end
        ? builder.lt('occurred_at', end)
        : builder.lte('occurred_at', this.toIso(query.to));
    }
    if (query.adminName) {
      builder = builder.ilike(
        'admin_name',
        `%${escapeLike(query.adminName)}%`,
      );
    }
    if (query.activity) {
      builder = builder.textSearch('activity_search', query.activity, {
        config: 'simple',
        type: 'plain',
      });
    }
    return builder;
  }

  private validateDateRange(from?: string, to?: string): void {
    if (!from && !to) return;
    const start = from ? Date.parse(from) : undefined;
    const end = to ? Date.parse(to) : undefined;
    if (
      (start !== undefined && !Number.isFinite(start)) ||
      (end !== undefined && !Number.isFinite(end)) ||
      (start !== undefined && end !== undefined && start > end)
    ) {
      throw new BadRequestException('Audit log date range is invalid.');
    }
    if (
      start !== undefined &&
      end !== undefined &&
      end - start > MAX_RANGE_DAYS * 24 * 60 * 60 * 1000
    ) {
      throw new BadRequestException(
        `Audit log date ranges cannot exceed ${MAX_RANGE_DAYS} days.`,
      );
    }
  }

  private toIso(value: string): string {
    return /^\d{4}-\d{2}-\d{2}$/.test(value)
      ? `${value}T00:00:00.000Z`
      : new Date(value).toISOString();
  }

  private toExclusiveIso(value: string): string | null {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(value)) return null;
    const start = Date.parse(`${value}T00:00:00.000Z`);
    return new Date(start + 24 * 60 * 60 * 1000).toISOString();
  }

  private requireAdminClient(): SupabaseClient {
    if (!this.adminClient) {
      throw new ServiceUnavailableException(
        'Admin audit logs are unavailable.',
      );
    }
    return this.adminClient;
  }
}
