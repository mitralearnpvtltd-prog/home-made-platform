import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  ADMIN_NOTIFICATION_CATEGORIES,
  type AdminNotificationCategory,
  type NotificationCategory,
  type NotificationPriority,
} from '../notifications/notifications.constants';
import { SUPABASE_ADMIN_CLIENT } from '../supabase/supabase.constants';
import type { ListAdminNotificationsQueryDto } from './dto/list-admin-notifications.query.dto';

const ADMIN_NOTIFICATION_SELECT =
  'id,user_id,category,admin_category,priority,title,body,icon_type,action_url,metadata,is_read,read_at,created_at,archived_at';
const MAX_RANGE_DAYS = 366;
const ROLE_CODES = ['admin', 'cook', 'delivery_partner', 'customer'] as const;

type AdminNotificationRow = {
  id: string;
  user_id: string;
  category: NotificationCategory;
  admin_category: AdminNotificationCategory | null;
  priority: NotificationPriority;
  title: string;
  body: string;
  icon_type: string | null;
  action_url: string | null;
  metadata: Record<string, unknown>;
  is_read: boolean;
  read_at: string | null;
  created_at: string;
  archived_at: string | null;
};

type AdminNotificationRecipient = {
  id: string;
  name: string | null;
  roleCodes: string[];
};

type AdminNotificationItem = {
  id: string;
  title: string;
  description: string;
  category: AdminNotificationCategory | null;
  sourceCategory: NotificationCategory;
  priority: NotificationPriority;
  iconType: string | null;
  actionUrl: string | null;
  metadata: Record<string, unknown>;
  isRead: boolean;
  readAt: string | null;
  createdAt: string;
  archivedAt: string | null;
  recipient: AdminNotificationRecipient;
};

export type AdminNotificationKpis = {
  total: number;
  unread: number;
  read: number;
  important: number;
};

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function isNotificationRow(value: unknown): value is AdminNotificationRow {
  if (!isRecord(value)) return false;
  return (
    typeof value.id === 'string' &&
    typeof value.user_id === 'string' &&
    typeof value.category === 'string' &&
    (value.admin_category === null ||
      ADMIN_NOTIFICATION_CATEGORIES.includes(
        value.admin_category as AdminNotificationCategory,
      )) &&
    (value.priority === 'normal' || value.priority === 'important') &&
    typeof value.title === 'string' &&
    typeof value.body === 'string' &&
    (typeof value.icon_type === 'string' || value.icon_type === null) &&
    (typeof value.action_url === 'string' || value.action_url === null) &&
    isRecord(value.metadata) &&
    typeof value.is_read === 'boolean' &&
    (typeof value.read_at === 'string' || value.read_at === null) &&
    typeof value.created_at === 'string' &&
    (typeof value.archived_at === 'string' || value.archived_at === null)
  );
}

function escapeLike(value: string): string {
  return value.replace(/[\\%_]/g, '\\$&');
}

@Injectable()
export class AdminNotificationsService {
  private readonly logger = new Logger(AdminNotificationsService.name);

  constructor(
    @Inject(SUPABASE_ADMIN_CLIENT)
    private readonly adminClient: SupabaseClient | null,
  ) {}

  async list(query: ListAdminNotificationsQueryDto) {
    this.validateDateRange(query.from, query.to);
    const client = this.requireAdminClient();
    const offset = (query.page - 1) * query.pageSize;
    const [pageResult, kpis] = await Promise.all([
      this.filteredQuery(client, query)
        .order('created_at', { ascending: false })
        .order('id', { ascending: false })
        .range(offset, offset + query.pageSize - 1),
      this.getKpisWithClient(client),
    ]);

    if (pageResult.error) {
      this.throwReadError('list notifications', pageResult.error);
    }

    const rows = this.parseRows(pageResult.data);
    const recipients = await this.loadRecipients(client, rows);
    return {
      items: rows.map((row) =>
        this.toItem(row, recipients.get(row.user_id)),
      ),
      page: query.page,
      pageSize: query.pageSize,
      total: pageResult.count ?? 0,
      kpis,
    };
  }

  async getKpis(): Promise<AdminNotificationKpis> {
    return this.getKpisWithClient(this.requireAdminClient());
  }

  async get(notificationId: string): Promise<AdminNotificationItem> {
    const client = this.requireAdminClient();
    const row = await this.loadRow(client, notificationId);
    const recipients = await this.loadRecipients(client, [row]);
    return this.toItem(row, recipients.get(row.user_id));
  }

  async markRead(notificationId: string): Promise<AdminNotificationItem> {
    const client = this.requireAdminClient();
    const { data, error } = await client
      .from('notifications')
      .update({ is_read: true, read_at: new Date().toISOString() })
      .eq('id', notificationId)
      .eq('is_read', false)
      .is('archived_at', null)
      .select(ADMIN_NOTIFICATION_SELECT)
      .maybeSingle();

    if (error) {
      this.throwWriteError('mark notification as read', error);
    }
    if (data) {
      const row = this.parseRow(data);
      const recipients = await this.loadRecipients(client, [row]);
      return this.toItem(row, recipients.get(row.user_id));
    }

    const existing = await this.loadRow(client, notificationId);
    if (existing.archived_at !== null) {
      throw new NotFoundException('Notification not found');
    }
    if (!existing.is_read) {
      throw new ServiceUnavailableException(
        'Unable to confirm notification read status.',
      );
    }
    const recipients = await this.loadRecipients(client, [existing]);
    return this.toItem(existing, recipients.get(existing.user_id));
  }

  async archive(
    notificationId: string,
    actorProfileId: string,
  ): Promise<{ id: string; archived: true; archivedAt: string }> {
    const client = this.requireAdminClient();
    const archivedAt = new Date().toISOString();
    const { data, error } = await client
      .from('notifications')
      .update({ archived_at: archivedAt, archived_by: actorProfileId })
      .eq('id', notificationId)
      .is('archived_at', null)
      .select('id,archived_at')
      .maybeSingle();

    if (error) {
      this.throwWriteError('archive notification', error);
    }
    if (data && typeof data.id === 'string' && typeof data.archived_at === 'string') {
      return { id: data.id, archived: true, archivedAt: data.archived_at };
    }

    const existing = await this.loadRow(client, notificationId);
    if (existing.archived_at === null) {
      throw new ServiceUnavailableException(
        'Unable to confirm notification archive status.',
      );
    }
    return {
      id: existing.id,
      archived: true,
      archivedAt: existing.archived_at,
    };
  }

  private async getKpisWithClient(
    client: SupabaseClient,
  ): Promise<AdminNotificationKpis> {
    const count = (filter?: (query: ReturnType<typeof this.baseCountQuery>) => unknown) => {
      let query = this.baseCountQuery(client);
      if (filter) query = filter(query) as typeof query;
      return query;
    };

    const [total, unread, read, important] = await Promise.all([
      count(),
      count((query) => query.eq('is_read', false)),
      count((query) => query.eq('is_read', true)),
      count((query) => query.eq('priority', 'important')),
    ]);
    const results = [
      ['total', total],
      ['unread', unread],
      ['read', read],
      ['important', important],
    ] as const;
    for (const [label, result] of results) {
      if (result.error) {
        this.throwReadError(`count ${label} notifications`, result.error);
      }
    }
    return {
      total: total.count ?? 0,
      unread: unread.count ?? 0,
      read: read.count ?? 0,
      important: important.count ?? 0,
    };
  }

  private baseCountQuery(client: SupabaseClient) {
    return client
      .from('notifications')
      .select('id', { count: 'exact', head: true })
      .is('archived_at', null);
  }

  private filteredQuery(
    client: SupabaseClient,
    query: ListAdminNotificationsQueryDto,
  ) {
    let builder = client
      .from('notifications')
      .select(ADMIN_NOTIFICATION_SELECT, { count: 'exact' })
      .is('archived_at', null);

    if (query.category && query.category !== 'all') {
      builder = builder.eq('admin_category', query.category);
    }
    if (query.readStatus) {
      builder = builder.eq('is_read', query.readStatus === 'read');
    }
    if (query.priority) builder = builder.eq('priority', query.priority);
    if (query.from) {
      builder = builder.gte('created_at', this.toIso(query.from));
    }
    if (query.to) {
      const end = this.toExclusiveIso(query.to);
      builder = end
        ? builder.lt('created_at', end)
        : builder.lte('created_at', this.toIso(query.to));
    }
    if (query.search) {
      const search = escapeLike(query.search);
      builder = builder.or(
        `title.ilike.%${search}%,body.ilike.%${search}%`,
      );
    }
    return builder;
  }

  private async loadRow(
    client: SupabaseClient,
    notificationId: string,
  ): Promise<AdminNotificationRow> {
    const { data, error } = await client
      .from('notifications')
      .select(ADMIN_NOTIFICATION_SELECT)
      .eq('id', notificationId)
      .maybeSingle();
    if (error) this.throwReadError('load notification details', error);
    if (!data) throw new NotFoundException('Notification not found');
    return this.parseRow(data);
  }

  private async loadRecipients(
    client: SupabaseClient,
    rows: AdminNotificationRow[],
  ): Promise<Map<string, AdminNotificationRecipient>> {
    const profileIds = Array.from(new Set(rows.map((row) => row.user_id)));
    if (profileIds.length === 0) return new Map();

    const [profilesResult, assignmentsResult] = await Promise.all([
      client
        .from('profiles')
        .select('id,full_name')
        .in('id', profileIds),
      client
        .from('user_roles')
        .select('profile_id,role_id')
        .in('profile_id', profileIds),
    ]);
    if (profilesResult.error) {
      this.throwReadError('load notification recipients', profilesResult.error);
    }
    if (assignmentsResult.error) {
      this.throwReadError('load notification recipient roles', assignmentsResult.error);
    }

    const assignments = Array.isArray(assignmentsResult.data)
      ? assignmentsResult.data
      : [];
    const roleIds = Array.from(
      new Set(
        assignments
          .map((assignment: unknown) =>
            isRecord(assignment) && typeof assignment.role_id === 'string'
              ? assignment.role_id
              : null,
          )
          .filter((roleId): roleId is string => roleId !== null),
      ),
    );
    const rolesResult =
      roleIds.length > 0
        ? await client.from('roles').select('id,code').in('id', roleIds)
        : { data: [], error: null };
    if (rolesResult.error) {
      this.throwReadError('load notification recipient role names', rolesResult.error);
    }

    const roleCodeById = new Map<string, string>();
    for (const role of (rolesResult.data ?? []) as unknown[]) {
      if (
        isRecord(role) &&
        typeof role.id === 'string' &&
        typeof role.code === 'string' &&
        ROLE_CODES.includes(role.code as (typeof ROLE_CODES)[number])
      ) {
        roleCodeById.set(role.id, role.code);
      }
    }

    const rolesByProfile = new Map<string, Set<string>>();
    for (const assignment of assignments as unknown[]) {
      if (
        !isRecord(assignment) ||
        typeof assignment.profile_id !== 'string' ||
        typeof assignment.role_id !== 'string'
      ) {
        continue;
      }
      const roleCode = roleCodeById.get(assignment.role_id);
      if (!roleCode) continue;
      const profileRoles = rolesByProfile.get(assignment.profile_id) ?? new Set<string>();
      profileRoles.add(roleCode);
      rolesByProfile.set(assignment.profile_id, profileRoles);
    }

    const recipients = new Map<string, AdminNotificationRecipient>();
    for (const profile of (profilesResult.data ?? []) as unknown[]) {
      if (!isRecord(profile) || typeof profile.id !== 'string') continue;
      recipients.set(profile.id, {
        id: profile.id,
        name: typeof profile.full_name === 'string' ? profile.full_name : null,
        roleCodes: Array.from(rolesByProfile.get(profile.id) ?? []).sort(),
      });
    }
    return recipients;
  }

  private parseRows(value: unknown): AdminNotificationRow[] {
    if (value !== null && !Array.isArray(value)) {
      throw new ServiceUnavailableException(
        'Notification query returned invalid data.',
      );
    }
    return ((value ?? []) as unknown[]).map((row) => this.parseRow(row));
  }

  private parseRow(value: unknown): AdminNotificationRow {
    if (!isNotificationRow(value)) {
      throw new ServiceUnavailableException(
        'Notification query returned invalid data.',
      );
    }
    return value;
  }

  private toItem(
    row: AdminNotificationRow,
    recipient?: AdminNotificationRecipient,
  ): AdminNotificationItem {
    if (!recipient) {
      throw new ServiceUnavailableException(
        'Notification recipient details are unavailable.',
      );
    }
    return {
      id: row.id,
      title: row.title,
      description: row.body,
      category: row.admin_category,
      sourceCategory: row.category,
      priority: row.priority,
      iconType: row.icon_type,
      actionUrl: row.action_url,
      metadata: row.metadata,
      isRead: row.is_read,
      readAt: row.read_at,
      createdAt: row.created_at,
      archivedAt: row.archived_at,
      recipient,
    };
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
      throw new BadRequestException('Notification date range is invalid.');
    }
    if (
      start !== undefined &&
      end !== undefined &&
      end - start > MAX_RANGE_DAYS * 24 * 60 * 60 * 1000
    ) {
      throw new BadRequestException(
        `Notification date ranges cannot exceed ${MAX_RANGE_DAYS} days.`,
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

  private throwReadError(operation: string, error: { code?: string }): never {
    this.logger.error(
      `Could not ${operation}: code=${error.code ?? 'unknown'}`,
    );
    throw new ServiceUnavailableException(
      'Unable to load Admin notifications.',
    );
  }

  private throwWriteError(operation: string, error: { code?: string }): never {
    this.logger.error(
      `Could not ${operation}: code=${error.code ?? 'unknown'}`,
    );
    throw new ServiceUnavailableException(
      'Unable to update Admin notifications.',
    );
  }

  private requireAdminClient(): SupabaseClient {
    if (!this.adminClient) {
      throw new ServiceUnavailableException(
        'Admin notifications are unavailable.',
      );
    }
    return this.adminClient;
  }
}
