import {
  BadRequestException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_ADMIN_CLIENT } from '../supabase/supabase.constants';
import type {
  AdminSupportAdminSearchResponseDto,
  AdminSupportLocationSummaryDto,
  AdminSupportMessageDto,
  AdminSupportMetricsDto,
  AdminSupportOrderSummaryDto,
  AdminSupportProfileSummaryDto,
  AdminSupportRequesterRole,
  AdminSupportStatusEventDto,
  AdminSupportTicketCategory,
  AdminSupportTicketDetailDto,
  AdminSupportTicketListItemDto,
  AdminSupportTicketListResponseDto,
  AdminSupportTicketPriority,
  AdminSupportTicketStatus,
  AdminSupportUserSearchResponseDto,
} from './admin-support.types';
import type {
  AdminSupportSortField,
  AdminSupportSortOrder,
  ListAdminSupportAdminsQueryDto,
  ListAdminSupportLocationsQueryDto,
  ListAdminSupportTicketsQueryDto,
  ListAdminSupportUsersQueryDto,
} from './dto/list-admin-support.query.dto';
import type {
  CreateAdminSupportMessageDto,
  CreateAdminSupportTicketDto,
  UpdateAdminSupportTicketDto,
} from './dto/upsert-admin-support.dto';

type ProfileRow = {
  id: string;
  full_name: string | null;
  email: string | null;
  phone: string | null;
};

type TicketRow = {
  id: string;
  public_id: string;
  requester_profile_id: string | null;
  requester_role: string;
  order_id: string | null;
  category: string;
  subject: string;
  description: string | null;
  status: string;
  priority: string;
  channel: string;
  assigned_admin_profile_id: string | null;
  location_id: string | null;
  location_label: string | null;
  last_requester_message_at: string | null;
  last_admin_message_at: string | null;
  resolved_at: string | null;
  closed_at: string | null;
  created_by_profile_id: string | null;
  created_at: string;
  updated_at: string;
  requester?: ProfileRow | ProfileRow[] | null;
  assigned_admin?: ProfileRow | ProfileRow[] | null;
  created_by?: ProfileRow | ProfileRow[] | null;
  locations?:
    | {
        id: string;
        name: string;
        city: string | null;
        state: string;
        location_type: string;
      }
    | {
        id: string;
        name: string;
        city: string | null;
        state: string;
        location_type: string;
      }[]
    | null;
};

type MessageRow = {
  id: string;
  ticket_id: string;
  author_profile_id: string | null;
  author_kind: string;
  body: string;
  is_internal: boolean;
  created_at: string;
  author?: ProfileRow | ProfileRow[] | null;
};

type StatusEventRow = {
  id: string;
  ticket_id: string;
  from_status: string | null;
  to_status: string;
  changed_by: string | null;
  note: string | null;
  created_at: string;
  changer?: ProfileRow | ProfileRow[] | null;
};

type OrderRow = {
  id: string;
  order_number: string;
  status: string;
  payment_status: string;
  total: number | string;
  currency: string;
  pickup_stop_name: string | null;
  created_at: string;
};

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

const LIST_SELECT = `
  id,
  public_id,
  requester_profile_id,
  requester_role,
  order_id,
  category,
  subject,
  description,
  status,
  priority,
  channel,
  assigned_admin_profile_id,
  location_id,
  location_label,
  last_requester_message_at,
  last_admin_message_at,
  resolved_at,
  closed_at,
  created_by_profile_id,
  created_at,
  updated_at,
  requester:profiles!support_tickets_requester_profile_id_fkey (
    id, full_name, email, phone
  ),
  assigned_admin:profiles!support_tickets_assigned_admin_profile_id_fkey (
    id, full_name, email, phone
  )
`;

const DETAIL_SELECT = `
  ${LIST_SELECT},
  created_by:profiles!support_tickets_created_by_profile_id_fkey (
    id, full_name, email, phone
  ),
  locations (
    id, name, city, state, location_type
  )
`;

@Injectable()
export class AdminSupportService {
  private readonly logger = new Logger(AdminSupportService.name);

  constructor(
    @Inject(SUPABASE_ADMIN_CLIENT)
    private readonly adminClient: SupabaseClient | null,
  ) {}

  async getMetrics(): Promise<AdminSupportMetricsDto> {
    const client = this.requireAdmin();

    const [total, open, inProgress, resolved] = await Promise.all([
      this.countTickets(client),
      this.countTickets(client, { status: 'open' }),
      this.countTickets(client, { status: 'in_progress' }),
      this.countTickets(client, { status: 'resolved' }),
    ]);

    return {
      totalTickets: total,
      openTickets: open,
      inProgressTickets: inProgress,
      resolvedTickets: resolved,
    };
  }

  async listTickets(
    raw: ListAdminSupportTicketsQueryDto,
  ): Promise<AdminSupportTicketListResponseDto> {
    const client = this.requireAdmin();
    const page = raw.page ?? 1;
    const pageSize = raw.pageSize ?? 20;
    const sort: AdminSupportSortField = raw.sort ?? 'created_at';
    const order: AdminSupportSortOrder = raw.order ?? 'desc';
    const rangeFrom = (page - 1) * pageSize;
    const rangeTo = rangeFrom + pageSize - 1;

    let builder = client
      .from('support_tickets')
      .select(LIST_SELECT, { count: 'exact' });

    if (raw.newOnly) {
      builder = builder.eq('status', 'open').is('last_admin_message_at', null);
    } else if (raw.status) {
      builder = builder.eq('status', raw.status);
    }

    if (raw.userType) {
      builder = builder.eq('requester_role', raw.userType);
    }

    if (raw.q) {
      const q = raw.q.trim();
      if (UUID_RE.test(q)) {
        builder = builder.or(`id.eq.${q},public_id.ilike.%${this.escapeIlike(q)}%`);
      } else {
        builder = builder.ilike('public_id', `%${this.escapeIlike(q)}%`);
      }
    }

    if (raw.location) {
      const loc = raw.location.trim();
      if (UUID_RE.test(loc)) {
        builder = builder.eq('location_id', loc);
      } else {
        builder = builder.ilike(
          'location_label',
          `%${this.escapeIlike(loc)}%`,
        );
      }
    }

    const { data, error, count } = await builder
      .order(sort, { ascending: order === 'asc', nullsFirst: order === 'asc' })
      .order('id', { ascending: true })
      .range(rangeFrom, rangeTo);

    if (error) {
      this.logger.error(`Admin support list failed: ${error.message}`);
      throw new ServiceUnavailableException('Unable to load support tickets.');
    }

    const total = count ?? 0;
    const items = ((data ?? []) as TicketRow[]).map((row) =>
      this.toListItem(row),
    );

    return {
      items,
      page,
      pageSize,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
    };
  }

  async getTicket(id: string): Promise<AdminSupportTicketDetailDto> {
    const client = this.requireAdmin();

    const { data, error } = await client
      .from('support_tickets')
      .select(DETAIL_SELECT)
      .eq('id', id)
      .maybeSingle();

    if (error) {
      this.logger.error(`Admin support detail failed: ${error.message}`);
      throw new ServiceUnavailableException('Unable to load support ticket.');
    }
    if (!data) {
      throw new NotFoundException('Support ticket not found.');
    }

    const ticket = data as TicketRow;

    const [messages, statusHistory, order] = await Promise.all([
      this.loadMessages(client, ticket.id),
      this.loadStatusEvents(client, ticket.id),
      ticket.order_id
        ? this.loadOrderSummary(client, ticket.order_id)
        : Promise.resolve(null),
    ]);

    return this.toDetail(ticket, messages, statusHistory, order);
  }

  async createTicket(
    adminProfileId: string,
    body: CreateAdminSupportTicketDto,
  ): Promise<AdminSupportTicketDetailDto> {
    const client = this.requireAdmin();

    await this.assertRequesterRole(
      client,
      body.requesterProfileId,
      body.userType,
    );

    if (body.assignedAdminProfileId) {
      await this.assertAdminProfile(client, body.assignedAdminProfileId);
    }

    let locationLabel = body.locationLabel?.trim() || null;
    if (body.locationId) {
      const location = await this.loadLocation(client, body.locationId);
      if (!location) {
        throw new BadRequestException('locationId does not match a location.');
      }
      if (!locationLabel) {
        locationLabel = [location.name, location.city, location.state]
          .filter(Boolean)
          .join(', ');
      }
    }

    if (body.orderId) {
      await this.assertOrderBelongsToRequester(
        client,
        body.orderId,
        body.requesterProfileId,
        body.userType,
      );
    }

    const { data, error } = await client.rpc('admin_support_create_ticket', {
      p_requester_profile_id: body.requesterProfileId,
      p_requester_role: body.userType,
      p_category: body.category,
      p_subject: body.subject.trim(),
      p_description: body.description.trim(),
      p_created_by_profile_id: adminProfileId,
      p_priority: body.priority ?? 'normal',
      p_order_id: body.orderId ?? null,
      p_assigned_admin_profile_id: body.assignedAdminProfileId ?? null,
      p_location_id: body.locationId ?? null,
      p_location_label: locationLabel,
    });

    if (error) {
      this.logger.error(`Admin support create failed: ${error.message}`);
      throw new ServiceUnavailableException('Unable to create support ticket.');
    }

    const created = data as { id?: string; public_id?: string } | null;
    if (!created?.id) {
      throw new ServiceUnavailableException(
        'Support ticket create did not return an id.',
      );
    }

    return this.getTicket(created.id);
  }

  async addMessage(
    adminProfileId: string,
    ticketId: string,
    body: CreateAdminSupportMessageDto,
  ): Promise<AdminSupportTicketDetailDto> {
    const client = this.requireAdmin();
    await this.loadTicketRow(client, ticketId);

    const { error } = await client.rpc('admin_support_add_message', {
      p_ticket_id: ticketId,
      p_admin_profile_id: adminProfileId,
      p_body: body.body.trim(),
      p_is_internal: Boolean(body.isInternal),
    });

    if (error) {
      if (this.isNotFoundRpc(error)) {
        throw new NotFoundException('Support ticket not found.');
      }
      this.logger.error(`Admin support add message failed: ${error.message}`);
      throw new ServiceUnavailableException('Unable to add support message.');
    }

    return this.getTicket(ticketId);
  }

  async updateTicket(
    adminProfileId: string,
    ticketId: string,
    body: UpdateAdminSupportTicketDto,
  ): Promise<AdminSupportTicketDetailDto> {
    const client = this.requireAdmin();
    await this.loadTicketRow(client, ticketId);

    if (
      body.status === undefined &&
      body.priority === undefined &&
      body.assignedAdminProfileId === undefined
    ) {
      throw new BadRequestException(
        'Provide at least one of status, priority, or assignedAdminProfileId.',
      );
    }

    let assigneeMode: 'unchanged' | 'set' | 'clear' = 'unchanged';
    let assignedAdminProfileId: string | null = null;

    if (body.assignedAdminProfileId === null) {
      assigneeMode = 'clear';
    } else if (body.assignedAdminProfileId !== undefined) {
      if (!UUID_RE.test(body.assignedAdminProfileId)) {
        throw new BadRequestException(
          'assignedAdminProfileId must be a UUID or null.',
        );
      }
      await this.assertAdminProfile(client, body.assignedAdminProfileId);
      assigneeMode = 'set';
      assignedAdminProfileId = body.assignedAdminProfileId;
    }

    const { error } = await client.rpc('admin_support_update_ticket', {
      p_ticket_id: ticketId,
      p_admin_profile_id: adminProfileId,
      p_status: body.status ?? null,
      p_priority: body.priority ?? null,
      p_assignee_mode: assigneeMode,
      p_assigned_admin_profile_id: assignedAdminProfileId,
    });

    if (error) {
      if (this.isNotFoundRpc(error)) {
        throw new NotFoundException('Support ticket not found.');
      }
      this.logger.error(`Admin support update failed: ${error.message}`);
      throw new ServiceUnavailableException('Unable to update support ticket.');
    }

    return this.getTicket(ticketId);
  }

  async searchUsers(
    raw: ListAdminSupportUsersQueryDto,
  ): Promise<AdminSupportUserSearchResponseDto> {
    const client = this.requireAdmin();
    const page = raw.page ?? 1;
    const pageSize = raw.pageSize ?? 20;
    const userType = raw.userType ?? 'customer';

    const { data, error } = await client.rpc('admin_support_search_users', {
      p_user_type: userType,
      p_q: raw.q?.trim() || null,
      p_page: page,
      p_page_size: pageSize,
    });

    if (error) {
      this.logger.error(`Admin support user search failed: ${error.message}`);
      throw new ServiceUnavailableException(
        'Unable to search users for support tickets.',
      );
    }

    return this.parseUserSearchResult(data, page, pageSize);
  }

  async searchAdmins(
    raw: ListAdminSupportAdminsQueryDto,
  ): Promise<AdminSupportAdminSearchResponseDto> {
    const client = this.requireAdmin();
    const page = raw.page ?? 1;
    const pageSize = raw.pageSize ?? 20;

    const { data, error } = await client.rpc('admin_support_search_admins', {
      p_q: raw.q?.trim() || null,
      p_page: page,
      p_page_size: pageSize,
    });

    if (error) {
      this.logger.error(`Admin support admin search failed: ${error.message}`);
      throw new ServiceUnavailableException(
        'Unable to search administrators for assignment.',
      );
    }

    const payload = (data ?? {}) as {
      items?: Array<{
        profileId?: string;
        displayName?: string | null;
        email?: string | null;
        phone?: string | null;
      }>;
      page?: number;
      pageSize?: number;
      total?: number;
      totalPages?: number;
    };

    const items = (payload.items ?? [])
      .filter((item) => typeof item.profileId === 'string')
      .map((item) => ({
        profileId: item.profileId as string,
        displayName: item.displayName ?? null,
        email: item.email ?? null,
        phone: item.phone ?? null,
      }));

    const total = Number(payload.total ?? items.length);
    return {
      items,
      page: Number(payload.page ?? page),
      pageSize: Number(payload.pageSize ?? pageSize),
      total,
      totalPages:
        payload.totalPages != null
          ? Number(payload.totalPages)
          : total === 0
            ? 0
            : Math.ceil(total / pageSize),
    };
  }

  async searchLocations(raw: ListAdminSupportLocationsQueryDto): Promise<{
    items: AdminSupportLocationSummaryDto[];
    page: number;
    pageSize: number;
    total: number;
    totalPages: number;
  }> {
    const client = this.requireAdmin();
    const page = raw.page ?? 1;
    const pageSize = raw.pageSize ?? 20;
    const rangeFrom = (page - 1) * pageSize;
    const rangeTo = rangeFrom + pageSize - 1;

    let builder = client
      .from('locations')
      .select('id, name, city, state, location_type', { count: 'exact' })
      .eq('is_active', true);

    if (raw.q?.trim()) {
      const q = this.escapeIlike(raw.q.trim());
      builder = builder.or(
        `name.ilike.%${q}%,city.ilike.%${q}%,state.ilike.%${q}%`,
      );
    }

    const { data, error, count } = await builder
      .order('name', { ascending: true })
      .range(rangeFrom, rangeTo);

    if (error) {
      this.logger.error(`Admin support locations failed: ${error.message}`);
      throw new ServiceUnavailableException('Unable to search locations.');
    }

    const total = count ?? 0;
    const items = ((data ?? []) as Array<{
      id: string;
      name: string;
      city: string | null;
      state: string;
      location_type: string;
    }>).map((row) => ({
      id: row.id,
      name: row.name,
      city: row.city,
      state: row.state,
      locationType: row.location_type,
    }));

    return {
      items,
      page,
      pageSize,
      total,
      totalPages: total === 0 ? 0 : Math.ceil(total / pageSize),
    };
  }

  private parseUserSearchResult(
    data: unknown,
    page: number,
    pageSize: number,
  ): AdminSupportUserSearchResponseDto {
    const payload = (data ?? {}) as {
      items?: Array<{
        profileId?: string;
        displayName?: string | null;
        email?: string | null;
        phone?: string | null;
        userType?: AdminSupportRequesterRole;
      }>;
      page?: number;
      pageSize?: number;
      total?: number;
      totalPages?: number;
    };

    const items = (payload.items ?? [])
      .filter(
        (item) =>
          typeof item.profileId === 'string' &&
          (item.userType === 'customer' ||
            item.userType === 'cook' ||
            item.userType === 'delivery_partner'),
      )
      .map((item) => ({
        profileId: item.profileId as string,
        displayName: item.displayName ?? null,
        email: item.email ?? null,
        phone: item.phone ?? null,
        userType: item.userType as AdminSupportRequesterRole,
      }));

    const total = Number(payload.total ?? items.length);
    return {
      items,
      page: Number(payload.page ?? page),
      pageSize: Number(payload.pageSize ?? pageSize),
      total,
      totalPages:
        payload.totalPages != null
          ? Number(payload.totalPages)
          : total === 0
            ? 0
            : Math.ceil(total / pageSize),
    };
  }

  private isNotFoundRpc(error: { message?: string; code?: string }): boolean {
    const message = (error.message ?? '').toLowerCase();
    return (
      error.code === 'P0002' ||
      message.includes('support ticket not found') ||
      message.includes('p0002')
    );
  }

  private async assertRequesterRole(
    client: SupabaseClient,
    profileId: string,
    userType: AdminSupportRequesterRole,
  ): Promise<void> {
    const { data: profile, error: profileError } = await client
      .from('profiles')
      .select('id')
      .eq('id', profileId)
      .maybeSingle();

    if (profileError) {
      throw new ServiceUnavailableException(
        'Unable to validate requester profile.',
      );
    }
    if (!profile) {
      throw new BadRequestException('Requester profile was not found.');
    }

    if (userType === 'customer') {
      const { data: role, error: roleError } = await client
        .from('roles')
        .select('id')
        .eq('code', 'customer')
        .maybeSingle();
      if (roleError || !role?.id) {
        throw new ServiceUnavailableException(
          'Unable to validate customer role.',
        );
      }
      const { data: assignment, error } = await client
        .from('user_roles')
        .select('profile_id')
        .eq('profile_id', profileId)
        .eq('role_id', role.id)
        .maybeSingle();
      if (error) {
        throw new ServiceUnavailableException(
          'Unable to validate customer role assignment.',
        );
      }
      if (!assignment) {
        throw new BadRequestException(
          'Selected profile is not a customer.',
        );
      }
      return;
    }

    if (userType === 'cook') {
      const { data: cook, error } = await client
        .from('cooks')
        .select('id')
        .eq('account_id', profileId)
        .maybeSingle();
      if (error) {
        throw new ServiceUnavailableException(
          'Unable to validate home chef profile.',
        );
      }
      if (!cook) {
        throw new BadRequestException(
          'Selected profile is not a registered home chef.',
        );
      }
      return;
    }

    const { data: partner, error } = await client
      .from('delivery_partners')
      .select('id')
      .eq('profile_id', profileId)
      .maybeSingle();
    if (error) {
      throw new ServiceUnavailableException(
        'Unable to validate rider profile.',
      );
    }
    if (!partner) {
      throw new BadRequestException(
        'Selected profile is not a registered rider.',
      );
    }
  }

  private async assertAdminProfile(
    client: SupabaseClient,
    profileId: string,
  ): Promise<void> {
    const { data: role, error: roleError } = await client
      .from('roles')
      .select('id')
      .eq('code', 'admin')
      .maybeSingle();
    if (roleError || !role?.id) {
      throw new ServiceUnavailableException(
        'Unable to validate administrator role.',
      );
    }
    const { data: assignment, error } = await client
      .from('user_roles')
      .select('profile_id')
      .eq('profile_id', profileId)
      .eq('role_id', role.id)
      .maybeSingle();
    if (error) {
      throw new ServiceUnavailableException(
        'Unable to validate administrator assignment.',
      );
    }
    if (!assignment) {
      throw new BadRequestException(
        'assignedAdminProfileId must belong to an administrator.',
      );
    }
  }

  private async assertOrderBelongsToRequester(
    client: SupabaseClient,
    orderId: string,
    requesterProfileId: string,
    userType: AdminSupportRequesterRole,
  ): Promise<void> {
    const { data: order, error } = await client
      .from('orders')
      .select('id, user_id, kitchen_id')
      .eq('id', orderId)
      .maybeSingle();

    if (error) {
      throw new ServiceUnavailableException('Unable to validate linked order.');
    }
    if (!order) {
      throw new BadRequestException('Linked order was not found.');
    }

    const row = order as {
      id: string;
      user_id: string;
      kitchen_id: string;
    };

    if (userType === 'customer') {
      if (row.user_id !== requesterProfileId) {
        throw new BadRequestException(
          'Linked order does not belong to the selected customer.',
        );
      }
      return;
    }

    if (userType === 'cook') {
      const { data: kitchen, error: kitchenError } = await client
        .from('kitchens')
        .select('id, cook_id, cooks!inner ( account_id )')
        .eq('id', row.kitchen_id)
        .maybeSingle();

      if (kitchenError) {
        throw new ServiceUnavailableException(
          'Unable to validate linked order kitchen.',
        );
      }

      const cooks = (kitchen as { cooks?: { account_id: string } | { account_id: string }[] } | null)
        ?.cooks;
      const cook = Array.isArray(cooks) ? cooks[0] : cooks;
      if (!cook || cook.account_id !== requesterProfileId) {
        throw new BadRequestException(
          'Linked order does not belong to the selected home chef.',
        );
      }
      return;
    }

    const { data: partner, error: partnerError } = await client
      .from('delivery_partners')
      .select('id')
      .eq('profile_id', requesterProfileId)
      .maybeSingle();

    if (partnerError) {
      throw new ServiceUnavailableException(
        'Unable to validate rider for linked order.',
      );
    }
    if (!partner?.id) {
      throw new BadRequestException(
        'Selected profile is not a registered rider.',
      );
    }

    const { data: assignment, error: assignmentError } = await client
      .from('order_delivery_assignments')
      .select('id')
      .eq('order_id', orderId)
      .eq('delivery_partner_id', partner.id)
      .limit(1)
      .maybeSingle();

    if (assignmentError) {
      throw new ServiceUnavailableException(
        'Unable to validate rider order assignment.',
      );
    }
    if (!assignment) {
      throw new BadRequestException(
        'Linked order is not assigned to the selected rider.',
      );
    }
  }

  private async loadTicketRow(
    client: SupabaseClient,
    ticketId: string,
  ): Promise<TicketRow> {
    const { data, error } = await client
      .from('support_tickets')
      .select(
        'id, status, priority, resolved_at, closed_at, last_admin_message_at',
      )
      .eq('id', ticketId)
      .maybeSingle();

    if (error) {
      throw new ServiceUnavailableException('Unable to load support ticket.');
    }
    if (!data) {
      throw new NotFoundException('Support ticket not found.');
    }
    return data as TicketRow;
  }

  private async loadMessages(
    client: SupabaseClient,
    ticketId: string,
  ): Promise<MessageRow[]> {
    const { data, error } = await client
      .from('support_ticket_messages')
      .select(
        `
        id,
        ticket_id,
        author_profile_id,
        author_kind,
        body,
        is_internal,
        created_at,
        author:profiles!support_ticket_messages_author_profile_id_fkey (
          id, full_name, email, phone
        )
      `,
      )
      .eq('ticket_id', ticketId)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true });

    if (error) {
      this.logger.error(`Admin support messages failed: ${error.message}`);
      throw new ServiceUnavailableException(
        'Unable to load ticket conversation.',
      );
    }
    return (data ?? []) as MessageRow[];
  }

  private async loadStatusEvents(
    client: SupabaseClient,
    ticketId: string,
  ): Promise<StatusEventRow[]> {
    const { data, error } = await client
      .from('support_ticket_status_events')
      .select(
        `
        id,
        ticket_id,
        from_status,
        to_status,
        changed_by,
        note,
        created_at,
        changer:profiles!support_ticket_status_events_changed_by_fkey (
          id, full_name, email, phone
        )
      `,
      )
      .eq('ticket_id', ticketId)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true });

    if (error) {
      this.logger.error(`Admin support status history failed: ${error.message}`);
      throw new ServiceUnavailableException(
        'Unable to load ticket status history.',
      );
    }
    return (data ?? []) as StatusEventRow[];
  }

  private async loadOrderSummary(
    client: SupabaseClient,
    orderId: string,
  ): Promise<AdminSupportOrderSummaryDto | null> {
    const { data, error } = await client
      .from('orders')
      .select(
        'id, order_number, status, payment_status, total, currency, pickup_stop_name, created_at',
      )
      .eq('id', orderId)
      .maybeSingle();

    if (error) {
      this.logger.warn(`Support order summary failed: ${error.message}`);
      return null;
    }
    if (!data) return null;
    const row = data as OrderRow;
    return {
      id: row.id,
      orderNumber: row.order_number,
      status: row.status,
      paymentStatus: row.payment_status,
      total: this.toNumber(row.total),
      currency: row.currency || 'INR',
      pickupStopName: row.pickup_stop_name,
      createdAt: row.created_at,
    };
  }

  private async loadLocation(
    client: SupabaseClient,
    locationId: string,
  ): Promise<AdminSupportLocationSummaryDto | null> {
    const { data, error } = await client
      .from('locations')
      .select('id, name, city, state, location_type')
      .eq('id', locationId)
      .maybeSingle();
    if (error || !data) return null;
    const row = data as {
      id: string;
      name: string;
      city: string | null;
      state: string;
      location_type: string;
    };
    return {
      id: row.id,
      name: row.name,
      city: row.city,
      state: row.state,
      locationType: row.location_type,
    };
  }

  private async countTickets(
    client: SupabaseClient,
    filter?: { status?: string },
  ): Promise<number> {
    let builder = client
      .from('support_tickets')
      .select('id', { count: 'exact', head: true });
    if (filter?.status) {
      builder = builder.eq('status', filter.status);
    }
    const { count, error } = await builder;
    if (error) {
      this.logger.error(`Admin support metrics failed: ${error.message}`);
      throw new ServiceUnavailableException(
        'Unable to load support ticket metrics.',
      );
    }
    return count ?? 0;
  }

  private toListItem(row: TicketRow): AdminSupportTicketListItemDto {
    return {
      id: row.id,
      publicId: row.public_id,
      subject: row.subject,
      category: row.category as AdminSupportTicketCategory,
      status: row.status as AdminSupportTicketStatus,
      priority: row.priority as AdminSupportTicketPriority,
      requesterRole: row.requester_role as AdminSupportRequesterRole,
      requester: this.toProfile(this.unwrap(row.requester)),
      locationLabel: row.location_label,
      assignedAdmin: this.toProfile(this.unwrap(row.assigned_admin)),
      lastAdminMessageAt: row.last_admin_message_at,
      lastRequesterMessageAt: row.last_requester_message_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private toDetail(
    row: TicketRow,
    messages: MessageRow[],
    statusHistory: StatusEventRow[],
    order: AdminSupportOrderSummaryDto | null,
  ): AdminSupportTicketDetailDto {
    const locationEmbed = this.unwrap(row.locations);
    return {
      id: row.id,
      publicId: row.public_id,
      subject: row.subject,
      description: row.description,
      category: row.category as AdminSupportTicketCategory,
      status: row.status as AdminSupportTicketStatus,
      priority: row.priority as AdminSupportTicketPriority,
      channel: row.channel,
      requesterRole: row.requester_role as AdminSupportRequesterRole,
      requester: this.toProfile(this.unwrap(row.requester)),
      assignedAdmin: this.toProfile(this.unwrap(row.assigned_admin)),
      createdBy: this.toProfile(this.unwrap(row.created_by)),
      order,
      location: locationEmbed
        ? {
            id: locationEmbed.id,
            name: locationEmbed.name,
            city: locationEmbed.city,
            state: locationEmbed.state,
            locationType: locationEmbed.location_type,
          }
        : null,
      locationLabel: row.location_label,
      lastAdminMessageAt: row.last_admin_message_at,
      lastRequesterMessageAt: row.last_requester_message_at,
      resolvedAt: row.resolved_at,
      closedAt: row.closed_at,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
      messages: messages.map((message) => this.toMessage(message)),
      statusHistory: statusHistory.map((event) => this.toStatusEvent(event)),
    };
  }

  private toMessage(row: MessageRow): AdminSupportMessageDto {
    return {
      id: row.id,
      authorKind: row.author_kind as 'requester' | 'admin' | 'system',
      author: this.toProfile(this.unwrap(row.author)),
      body: row.body,
      isInternal: row.is_internal,
      createdAt: row.created_at,
    };
  }

  private toStatusEvent(row: StatusEventRow): AdminSupportStatusEventDto {
    return {
      id: row.id,
      fromStatus: (row.from_status as AdminSupportTicketStatus | null) ?? null,
      toStatus: row.to_status as AdminSupportTicketStatus,
      changedBy: this.toProfile(this.unwrap(row.changer)),
      note: row.note,
      createdAt: row.created_at,
    };
  }

  private toProfile(
    row: ProfileRow | null | undefined,
  ): AdminSupportProfileSummaryDto | null {
    if (!row) return null;
    return {
      id: row.id,
      fullName: row.full_name,
      email: row.email,
      phone: row.phone,
    };
  }

  private unwrap<T>(value: T | T[] | null | undefined): T | null {
    if (!value) return null;
    return Array.isArray(value) ? (value[0] ?? null) : value;
  }

  private escapeIlike(value: string): string {
    return value.replace(/[%_\\]/g, '\\$&');
  }

  private toNumber(value: number | string | null | undefined): number {
    if (typeof value === 'number') return value;
    if (typeof value === 'string') {
      const n = Number(value);
      return Number.isFinite(n) ? n : 0;
    }
    return 0;
  }

  private requireAdmin(): SupabaseClient {
    if (!this.adminClient) {
      throw new ServiceUnavailableException(
        'Admin database client is unavailable.',
      );
    }
    return this.adminClient;
  }
}
