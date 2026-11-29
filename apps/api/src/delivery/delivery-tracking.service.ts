import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_ADMIN_CLIENT } from '../supabase/supabase.constants';
import {
  assertGpsAccuracyMeters,
  assertGpsRecordedAtFresh,
  isPostgresUniqueViolation,
} from './delivery-gps.validation';
import type { UpsertDeliveryLocationDto } from './dto/upsert-delivery-location.dto';

export type DeliveryPartnerRow = {
  id: string;
  profile_id: string;
  status: string;
  display_name: string;
};

export type DeliveryAssignmentRow = {
  id: string;
  order_id: string;
  delivery_partner_id: string;
  status: string;
};

export type DeliverySessionRow = {
  id: string;
  order_id: string;
  delivery_partner_id: string;
  assignment_id: string;
  status: string;
};

export type ActiveTrackingDto = {
  partnerId: string;
  partnerStatus: string;
  assignmentId: string | null;
  orderId: string | null;
  sessionId: string | null;
  sessionStatus: string | null;
  trackingEligible: boolean;
};

/** Partner-safe assigned-order summary — no customer PII. */
export type PartnerAssignedOrderDto = {
  assignmentId: string;
  assignmentStatus: string;
  orderId: string;
  orderNumber: string;
  orderStatus: string;
  paymentStatus: string;
  paymentMethod: string | null;
  paymentCollectedAt: string | null;
  pickupStopName: string | null;
  assignedAt: string;
};

type AssignedOrderEmbed = {
  id: string;
  order_number: string;
  status: string;
  payment_status: string;
  payment_method: string | null;
  payment_collected_at: string | null;
  pickup_stop_name: string | null;
};

type AssignmentOrderJoinRow = {
  id: string;
  status: string;
  assigned_at: string;
  order_id: string;
  /** Supabase may type many-to-one embeds as object or array. */
  orders: AssignedOrderEmbed | AssignedOrderEmbed[] | null;
};

@Injectable()
export class DeliveryTrackingService {
  constructor(
    @Inject(SUPABASE_ADMIN_CLIENT)
    private readonly admin: SupabaseClient | null,
  ) {}

  /**
   * Lists active assignments for the authenticated delivery partner only.
   * Partner identity comes from JWT → delivery_partners.profile_id — never
   * from a client-supplied partner id.
   */
  async listAssignedOrders(userId: string): Promise<PartnerAssignedOrderDto[]> {
    const client = this.requireAdmin();
    const partner = await this.requireActivePartnerForUser(client, userId);

    const { data, error } = await client
      .from('order_delivery_assignments')
      .select(
        `
        id,
        status,
        assigned_at,
        order_id,
        orders (
          id,
          order_number,
          status,
          payment_status,
          payment_method,
          payment_collected_at,
          pickup_stop_name
        )
      `,
      )
      .eq('delivery_partner_id', partner.id)
      .eq('status', 'active')
      .order('assigned_at', { ascending: false });

    if (error) {
      throw new ServiceUnavailableException(
        'Unable to load assigned delivery orders.',
      );
    }

    const rows = (data ?? []) as unknown as AssignmentOrderJoinRow[];
    return rows.flatMap((row) => {
      const embedded = row.orders;
      const order = Array.isArray(embedded) ? embedded[0] : embedded;
      if (!order) return [];
      const stop = order.pickup_stop_name?.trim() || null;
      return [
        {
          assignmentId: row.id,
          assignmentStatus: row.status,
          orderId: order.id,
          orderNumber: order.order_number,
          orderStatus: order.status,
          paymentStatus: order.payment_status,
          paymentMethod: order.payment_method ?? null,
          paymentCollectedAt: order.payment_collected_at ?? null,
          pickupStopName: stop,
          assignedAt: row.assigned_at,
        },
      ];
    });
  }

  async getActiveTracking(userId: string): Promise<ActiveTrackingDto> {
    const client = this.requireAdmin();
    const partner = await this.requirePartnerForUser(client, userId);

    const assignment = await this.findActiveAssignment(client, partner.id);
    if (!assignment) {
      return {
        partnerId: partner.id,
        partnerStatus: partner.status,
        assignmentId: null,
        orderId: null,
        sessionId: null,
        sessionStatus: null,
        trackingEligible: false,
      };
    }

    const session = await this.findOpenSessionForAssignment(
      client,
      assignment.id,
    );

    return {
      partnerId: partner.id,
      partnerStatus: partner.status,
      assignmentId: assignment.id,
      orderId: assignment.order_id,
      sessionId: session?.id ?? null,
      sessionStatus: session?.status ?? null,
      trackingEligible:
        partner.status === 'active' &&
        Boolean(session && session.status === 'active'),
    };
  }

  /**
   * Opens a pending session if needed and activates it for the partner's
   * active assignment (Phase 2 RPCs). Idempotent when already active.
   * Concurrent starts reuse the existing open session on unique conflicts.
   */
  async startTracking(userId: string): Promise<ActiveTrackingDto> {
    const client = this.requireAdmin();
    const partner = await this.requirePartnerForUser(client, userId);
    if (partner.status !== 'active') {
      throw new ForbiddenException(
        'Delivery partner account is not active. Contact support.',
      );
    }

    const assignment = await this.findActiveAssignment(client, partner.id);
    if (!assignment) {
      throw new NotFoundException(
        'No active delivery assignment. GPS tracking cannot start.',
      );
    }

    let session = await this.findOpenSessionForAssignment(
      client,
      assignment.id,
    );

    if (!session) {
      session = await this.openOrReuseSession(client, assignment, partner.id);
    }

    if (session.status === 'pending') {
      session = await this.activateOrReuseSession(client, session);
    }

    if (session.status !== 'active') {
      throw new BadRequestException(
        `Tracking session is ${session.status} and cannot send GPS.`,
      );
    }

    return {
      partnerId: partner.id,
      partnerStatus: partner.status,
      assignmentId: assignment.id,
      orderId: assignment.order_id,
      sessionId: session.id,
      sessionStatus: 'active',
      trackingEligible: true,
    };
  }

  async stopTracking(userId: string): Promise<ActiveTrackingDto> {
    const client = this.requireAdmin();
    const partner = await this.requirePartnerForUser(client, userId);
    const assignment = await this.findActiveAssignment(client, partner.id);
    if (!assignment) {
      return this.getActiveTracking(userId);
    }

    const session = await this.findOpenSessionForAssignment(
      client,
      assignment.id,
    );
    if (session) {
      const { error } = await client.rpc('dt_close_tracking_session', {
        p_session_id: session.id,
        p_status: 'completed',
      });
      if (error) {
        this.throwRpcError(error.message, 'Unable to stop tracking session');
      }
    }

    return this.getActiveTracking(userId);
  }

  async upsertLocation(
    userId: string,
    dto: UpsertDeliveryLocationDto,
  ): Promise<{ ok: true }> {
    // Validate client payload before any DB work (server clock is authority).
    assertGpsRecordedAtFresh(dto.recordedAt);
    assertGpsAccuracyMeters(dto.accuracyMeters);

    const client = this.requireAdmin();
    const partner = await this.requirePartnerForUser(client, userId);
    if (partner.status !== 'active') {
      throw new ForbiddenException(
        'Delivery partner account is not active.',
      );
    }

    const session = await this.requireSessionOwnedByPartner(
      client,
      dto.sessionId,
      partner.id,
    );
    // Closed/inactive sessions reject GPS; DB RPC re-checks under locks.
    if (session.status !== 'active') {
      throw new BadRequestException(
        'GPS updates require an active tracking session. Start tracking first.',
      );
    }

    const { error } = await client.rpc('dt_upsert_delivery_location', {
      p_session_id: dto.sessionId,
      p_latitude: dto.latitude,
      p_longitude: dto.longitude,
      p_recorded_at: dto.recordedAt,
      p_accuracy_meters: dto.accuracyMeters ?? null,
      p_heading_degrees: dto.headingDegrees ?? null,
    });
    if (error) {
      this.throwRpcError(error.message, 'Unable to update delivery location');
    }

    return { ok: true };
  }

  /**
   * Opens a session, or on concurrent unique conflict re-fetches the winner.
   */
  private async openOrReuseSession(
    client: SupabaseClient,
    assignment: DeliveryAssignmentRow,
    partnerId: string,
  ): Promise<DeliverySessionRow> {
    const { data: sessionId, error } = await client.rpc(
      'dt_open_tracking_session',
      { p_assignment_id: assignment.id },
    );

    if (!error && typeof sessionId === 'string' && sessionId) {
      return {
        id: sessionId,
        order_id: assignment.order_id,
        delivery_partner_id: partnerId,
        assignment_id: assignment.id,
        status: 'pending',
      };
    }

    if (error && isPostgresUniqueViolation(error)) {
      const existing = await this.findOpenSessionForAssignment(
        client,
        assignment.id,
      );
      if (existing) {
        return existing;
      }
      throw new ServiceUnavailableException(
        'Unable to open tracking session after a concurrent start conflict.',
      );
    }

    if (error) {
      this.throwRpcError(error.message, 'Unable to open tracking session');
    }

    throw new ServiceUnavailableException(
      'Unable to open tracking session.',
    );
  }

  /**
   * Activates a pending session. If another request already activated it,
   * reuse the active session instead of failing.
   */
  private async activateOrReuseSession(
    client: SupabaseClient,
    session: DeliverySessionRow,
  ): Promise<DeliverySessionRow> {
    const { error } = await client.rpc('dt_activate_tracking_session', {
      p_session_id: session.id,
    });

    if (!error) {
      return { ...session, status: 'active' };
    }

    // Another concurrent start may have activated the same session.
    const refreshed = await this.findOpenSessionForAssignment(
      client,
      session.assignment_id,
    );
    if (refreshed?.status === 'active') {
      return refreshed;
    }

    this.throwRpcError(error.message, 'Unable to activate tracking session');
  }

  private async requirePartnerForUser(
    client: SupabaseClient,
    userId: string,
  ): Promise<DeliveryPartnerRow> {
    const { data, error } = await client
      .from('delivery_partners')
      .select('id, profile_id, status, display_name')
      .eq('profile_id', userId)
      .maybeSingle();

    if (error) {
      throw new ServiceUnavailableException(
        'Unable to load delivery partner profile.',
      );
    }
    if (!data) {
      throw new ForbiddenException(
        'This account is not registered as a delivery partner.',
      );
    }
    return data as DeliveryPartnerRow;
  }

  /** Registered partner whose account is allowed to operate deliveries. */
  private async requireActivePartnerForUser(
    client: SupabaseClient,
    userId: string,
  ): Promise<DeliveryPartnerRow> {
    const partner = await this.requirePartnerForUser(client, userId);
    if (partner.status !== 'active') {
      throw new ForbiddenException(
        'Delivery partner account is not active. Contact support.',
      );
    }
    return partner;
  }

  private async findActiveAssignment(
    client: SupabaseClient,
    partnerId: string,
  ): Promise<DeliveryAssignmentRow | null> {
    const { data, error } = await client
      .from('order_delivery_assignments')
      .select('id, order_id, delivery_partner_id, status')
      .eq('delivery_partner_id', partnerId)
      .eq('status', 'active')
      .order('assigned_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      throw new ServiceUnavailableException(
        'Unable to load delivery assignment.',
      );
    }
    return (data as DeliveryAssignmentRow | null) ?? null;
  }

  private async findOpenSessionForAssignment(
    client: SupabaseClient,
    assignmentId: string,
  ): Promise<DeliverySessionRow | null> {
    const { data, error } = await client
      .from('delivery_tracking_sessions')
      .select(
        'id, order_id, delivery_partner_id, assignment_id, status',
      )
      .eq('assignment_id', assignmentId)
      .in('status', ['pending', 'active'])
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (error) {
      throw new ServiceUnavailableException(
        'Unable to load tracking session.',
      );
    }
    return (data as DeliverySessionRow | null) ?? null;
  }

  private async requireSessionOwnedByPartner(
    client: SupabaseClient,
    sessionId: string,
    partnerId: string,
  ): Promise<DeliverySessionRow> {
    const { data, error } = await client
      .from('delivery_tracking_sessions')
      .select(
        'id, order_id, delivery_partner_id, assignment_id, status',
      )
      .eq('id', sessionId)
      .maybeSingle();

    if (error) {
      throw new ServiceUnavailableException(
        'Unable to load tracking session.',
      );
    }
    if (!data) {
      throw new NotFoundException('Tracking session not found.');
    }
    const session = data as DeliverySessionRow;
    if (session.delivery_partner_id !== partnerId) {
      throw new ForbiddenException(
        'You cannot update another partner’s tracking session.',
      );
    }
    return session;
  }

  async confirmCodCollection(
    userId: string,
    orderId: string,
  ): Promise<Record<string, unknown>> {
    const supabase = this.requireAdmin();
    await this.requireActivePartnerForUser(supabase, userId);
    const { data, error } = await supabase.rpc('order_confirm_cod_collection', {
      p_order_id: orderId,
      p_actor_user_id: userId,
      p_source: 'rider',
    });

    if (error) {
      this.throwCodCollectionError(error.message || 'Unable to confirm COD collection.');
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row || typeof row !== 'object') {
      throw new ServiceUnavailableException('Unable to confirm COD collection.');
    }
    return row as Record<string, unknown>;
  }

  private throwCodCollectionError(message: string): never {
    const lower = message.toLowerCase();
    if (lower.includes('not found')) {
      throw new NotFoundException('Order not found.');
    }
    if (
      lower.includes('forbidden') ||
      lower.includes('not assigned') ||
      lower.includes('active rider assignment')
    ) {
      throw new ForbiddenException(message);
    }
    if (
      lower.includes('cancelled') ||
      lower.includes('only cash') ||
      lower.includes('eligible') ||
      lower.includes('already paid') ||
      lower.includes('conflicting')
    ) {
      throw new ConflictException(message);
    }
    if (lower.includes('invalid')) {
      throw new BadRequestException(message);
    }
    throw new ServiceUnavailableException(message || 'Unable to confirm COD collection.');
  }

  private requireAdmin(): SupabaseClient {
    if (!this.admin) {
      throw new ServiceUnavailableException(
        'Delivery tracking requires SUPABASE_SERVICE_ROLE_KEY on the API server only.',
      );
    }
    return this.admin;
  }

  private throwRpcError(message: string, fallback: string): never {
    const lower = message.toLowerCase();
    if (
      lower.includes('require') ||
      lower.includes('not active') ||
      lower.includes('must be') ||
      lower.includes('cannot')
    ) {
      throw new BadRequestException(message || fallback);
    }
    throw new ServiceUnavailableException(fallback);
  }
}
