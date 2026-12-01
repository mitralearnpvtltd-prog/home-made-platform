import {
  BadRequestException,
  ForbiddenException,
  Inject,
  Injectable,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import type { SupabaseClient } from '@supabase/supabase-js';
import {
  SUPABASE_ADMIN_CLIENT,
  SUPABASE_CLIENT,
} from '../supabase/supabase.constants';
import type { CreateOrderDto } from './dto/create-order.dto';
import type {
  OrderDeliveryLocationDto,
  OrderDeliveryPartnerSnippetDto,
  OrderDto,
  OrderItemDto,
  OrderItemRow,
  OrderListItemDto,
  OrderRow,
  OrderStatus,
  PaymentStatus,
} from './orders.types';

/** Customer map must not show GPS older than this (server clock). */
export const ORDER_DELIVERY_LOCATION_MAX_AGE_MS = 90_000;

const inactiveDeliveryLocation = (
  partner: OrderDeliveryPartnerSnippetDto | null = null,
): OrderDeliveryLocationDto => ({ active: false, partner });

@Injectable()
export class OrdersService {
  constructor(
    @Inject(SUPABASE_CLIENT) private readonly anon: SupabaseClient | null,
    @Inject(SUPABASE_ADMIN_CLIENT)
    private readonly admin: SupabaseClient | null,
  ) {}

  async createOrder(userId: string, dto: CreateOrderDto): Promise<OrderDto> {
    const client = this.requireAdmin();

    const journeyFrom = dto.journeyFrom?.trim() ?? '';
    const journeyTo = dto.journeyTo?.trim() ?? '';
    if (!journeyFrom || !journeyTo) {
      throw new BadRequestException(
        'journeyFrom and journeyTo are required so Track Your Order can show the saved journey.',
      );
    }

    const { data: orderId, error } = await client.rpc('order_create_from_cart', {
      p_user_id: userId,
      p_idempotency_key: dto.idempotencyKey.trim(),
      p_collector_name: dto.collectorName.trim(),
      p_collector_phone: dto.collectorPhone.trim(),
      p_collection_point: dto.collectionPoint?.trim() || null,
      p_kitchen_note: dto.kitchenNote?.trim() || null,
      p_pickup_note: dto.pickupNote?.trim() || null,
      p_pickup_stop_name: dto.pickupStopName.trim(),
      p_pickup_time: dto.pickupTime?.trim() || null,
      p_journey_from: journeyFrom,
      p_journey_to: journeyTo,
      p_journey_date: dto.journeyDate?.trim() || null,
      p_bus_number: dto.busNumber?.trim() || null,
      p_seat_number: dto.seatNumber?.trim() || null,
      p_payment_method: dto.paymentMethod ?? null,
    });

    if (error) {
      this.throwRpcError(error.message, 'Unable to create order');
    }
    if (!orderId || typeof orderId !== 'string') {
      throw new ServiceUnavailableException('Order create did not return an id');
    }

    return this.loadOrderForUser(client, userId, orderId);
  }

  async listOrders(userId: string): Promise<OrderListItemDto[]> {
    const client = this.requireAdmin();
    const { data, error } = await client
      .from('orders')
      .select(
        `
        id,
        order_number,
        kitchen_id,
        status,
        payment_status,
        payment_method,
        total,
        currency,
        journey_date,
        pickup_time,
        created_at,
        kitchens ( name ),
        order_items ( id, dish_id, dish_code, dish_name, unit_price, quantity, line_total )
      `,
      )
      .eq('user_id', userId)
      .order('created_at', { ascending: false });

    if (error) {
      this.throwReadError(error.message, 'Unable to load orders');
    }

    const rows = (data ?? []) as Array<
      OrderRow & {
        order_items?: OrderItemRow[] | null;
      }
    >;

    return rows.map((row) => this.toOrderListItem(row));
  }

  async listOrderHistory(userId: string): Promise<OrderListItemDto[]> {
    const client = this.requireAdmin();
    const { data, error } = await client
      .from('orders')
      .select(
        `
        id,
        order_number,
        kitchen_id,
        status,
        payment_status,
        payment_method,
        total,
        currency,
        journey_date,
        pickup_time,
        created_at,
        kitchens ( name ),
        order_items ( id, dish_id, dish_code, dish_name, unit_price, quantity, line_total )
      `,
      )
      .eq('user_id', userId)
      .in('status', ['completed', 'cancelled'])
      .order('created_at', { ascending: false });

    if (error) {
      this.throwReadError(error.message, 'Unable to load order history');
    }

    const rows = (data ?? []) as Array<
      OrderRow & {
        order_items?: OrderItemRow[] | null;
      }
    >;
    return rows.map((row) => this.toOrderListItem(row));
  }

  async reorder(
    userId: string,
    orderId: string,
  ): Promise<{ cartId: string; kitchenId: string; itemsAdded: number }> {
    const { data, error } = await this.requireAdmin().rpc(
      'customer_reorder_from_order',
      {
        p_customer_profile_id: userId,
        p_order_id: orderId,
      },
    );
    if (error) this.throwReorderError(error);
    if (
      !data ||
      typeof data !== 'object' ||
      typeof data.cartId !== 'string' ||
      typeof data.kitchenId !== 'string' ||
      typeof data.itemsAdded !== 'number'
    ) {
      throw new ServiceUnavailableException(
        'Reorder did not return a valid cart result.',
      );
    }
    return {
      cartId: data.cartId,
      kitchenId: data.kitchenId,
      itemsAdded: data.itemsAdded,
    };
  }

  async getOrder(userId: string, orderId: string): Promise<OrderDto> {
    const client = this.requireAdmin();
    return this.loadOrderForUser(client, userId, orderId);
  }

  /**
   * Returns live partner GPS for an order the customer owns, only while a
   * tracking session is active and the latest fix is fresh (≤ 90s).
   * Also returns assigned partner name/phone when an active assignment exists.
   */
  async getDeliveryLocation(
    userId: string,
    orderId: string,
    nowMs: number = Date.now(),
  ): Promise<OrderDeliveryLocationDto> {
    const client = this.requireAdmin();

    const { data: orderData, error: orderError } = await client
      .from('orders')
      .select('id, user_id, status')
      .eq('id', orderId)
      .maybeSingle();

    if (orderError) {
      this.throwReadError(orderError.message, 'Unable to load order');
    }
    if (!orderData) {
      throw new NotFoundException('Order not found');
    }

    const order = orderData as {
      id: string;
      user_id: string;
      status: string;
    };
    if (order.user_id !== userId) {
      throw new ForbiddenException('You do not have access to this order');
    }

    if (order.status === 'completed' || order.status === 'cancelled') {
      return inactiveDeliveryLocation(null);
    }

    const { data: assignmentData, error: assignmentError } = await client
      .from('order_delivery_assignments')
      .select(
        `
        id,
        status,
        delivery_partner_id,
        delivery_partners (
          display_name,
          profiles ( phone )
        )
      `,
      )
      .eq('order_id', orderId)
      .eq('status', 'active')
      .order('assigned_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (assignmentError) {
      throw new ServiceUnavailableException(
        'Unable to load delivery assignment.',
      );
    }
    if (!assignmentData) {
      return inactiveDeliveryLocation(null);
    }

    const assignment = assignmentData as {
      id: string;
      status: string;
      delivery_partner_id: string;
      delivery_partners:
        | {
            display_name: string | null;
            profiles:
              | { phone: string | null }
              | Array<{ phone: string | null }>
              | null;
          }
        | Array<{
            display_name: string | null;
            profiles:
              | { phone: string | null }
              | Array<{ phone: string | null }>
              | null;
          }>
        | null;
    };

    const partner = this.toDeliveryPartnerSnippet(assignment.delivery_partners);

    const { data: sessionData, error: sessionError } = await client
      .from('delivery_tracking_sessions')
      .select('id, status, assignment_id')
      .eq('order_id', orderId)
      .eq('assignment_id', assignment.id)
      .eq('status', 'active')
      .order('created_at', { ascending: false })
      .limit(1)
      .maybeSingle();

    if (sessionError) {
      throw new ServiceUnavailableException(
        'Unable to load tracking session.',
      );
    }
    if (!sessionData) {
      return inactiveDeliveryLocation(partner);
    }

    const session = sessionData as {
      id: string;
      status: string;
      assignment_id: string;
    };

    const { data: locationData, error: locationError } = await client
      .from('delivery_location_latest')
      .select(
        'tracking_session_id, latitude, longitude, recorded_at, heading_degrees',
      )
      .eq('tracking_session_id', session.id)
      .maybeSingle();

    if (locationError) {
      throw new ServiceUnavailableException(
        'Unable to load delivery location.',
      );
    }
    if (!locationData) {
      return inactiveDeliveryLocation(partner);
    }

    const location = locationData as {
      tracking_session_id: string;
      latitude: number | string;
      longitude: number | string;
      recorded_at: string;
      heading_degrees: number | string | null;
    };

    const recordedMs = Date.parse(location.recorded_at);
    if (
      Number.isNaN(recordedMs) ||
      recordedMs < nowMs - ORDER_DELIVERY_LOCATION_MAX_AGE_MS
    ) {
      return inactiveDeliveryLocation(partner);
    }

    const latitude = this.toNumber(location.latitude);
    const longitude = this.toNumber(location.longitude);
    if (
      !Number.isFinite(latitude) ||
      !Number.isFinite(longitude) ||
      latitude < -90 ||
      latitude > 90 ||
      longitude < -180 ||
      longitude > 180
    ) {
      return inactiveDeliveryLocation(partner);
    }

    const headingRaw = location.heading_degrees;
    let headingDegrees: number | null = null;
    if (headingRaw !== null && headingRaw !== undefined) {
      const heading = this.toNumber(headingRaw);
      if (Number.isFinite(heading) && heading >= 0 && heading < 360) {
        headingDegrees = heading;
      }
    }

    return {
      active: true,
      latitude,
      longitude,
      recordedAt: location.recorded_at,
      headingDegrees,
      partner,
    };
  }

  private toDeliveryPartnerSnippet(
    raw:
      | {
          display_name: string | null;
          profiles:
            | { phone: string | null }
            | Array<{ phone: string | null }>
            | null;
        }
      | Array<{
          display_name: string | null;
          profiles:
            | { phone: string | null }
            | Array<{ phone: string | null }>
            | null;
        }>
      | null
      | undefined,
  ): OrderDeliveryPartnerSnippetDto | null {
    const partnerRow = Array.isArray(raw) ? raw[0] : raw;
    if (!partnerRow) return null;
    const displayName =
      typeof partnerRow.display_name === 'string'
        ? partnerRow.display_name.trim()
        : '';
    if (!displayName) return null;
    const profile = Array.isArray(partnerRow.profiles)
      ? partnerRow.profiles[0]
      : partnerRow.profiles;
    const phoneRaw =
      profile && typeof profile.phone === 'string' ? profile.phone.trim() : '';
    return {
      displayName,
      phone: phoneRaw || null,
    };
  }

  async deleteOrder(
    userId: string,
    orderId: string,
  ): Promise<{ deleted: true; orderId: string }> {
    const client = this.requireAdmin();
    const { data, error } = await client.rpc('order_delete_for_user', {
      p_user_id: userId,
      p_order_id: orderId,
    });

    if (error) {
      this.throwDeleteError(error.message);
    }

    // RPC returns false when no owned row matched — treat as not found
    // so we never reveal whether another user's order exists.
    if (data !== true) {
      throw new NotFoundException('Order not found');
    }

    return { deleted: true, orderId };
  }

  private async loadOrderForUser(
    client: SupabaseClient,
    userId: string,
    orderId: string,
  ): Promise<OrderDto> {
    const { data, error } = await client
      .from('orders')
      .select(
        `
        *,
        kitchens ( name )
      `,
      )
      .eq('id', orderId)
      .maybeSingle();

    if (error) {
      this.throwReadError(error.message, 'Unable to load order');
    }
    if (!data) {
      throw new NotFoundException('Order not found');
    }

    const row = data as OrderRow;
    if (row.user_id !== userId) {
      throw new ForbiddenException('You do not have access to this order');
    }

    const { data: itemRows, error: itemsError } = await client
      .from('order_items')
      .select('*')
      .eq('order_id', orderId)
      .order('created_at', { ascending: true });

    if (itemsError) {
      this.throwReadError(itemsError.message, 'Unable to load order items');
    }

    return this.toOrderDto(row, (itemRows ?? []) as OrderItemRow[]);
  }

  private toOrderDto(row: OrderRow, items: OrderItemRow[]): OrderDto {
    const mappedItems: OrderItemDto[] = items.map((item) => ({
      id: item.id,
      dishId: item.dish_id,
      dishCode: item.dish_code,
      dishName: item.dish_name,
      unitPrice: this.toNumber(item.unit_price),
      quantity: item.quantity,
      lineTotal: this.toNumber(item.line_total),
    }));

    return {
      id: row.id,
      orderNumber: row.order_number,
      kitchenId: row.kitchen_id,
      kitchenName: this.kitchenName(row),
      status: row.status as OrderStatus,
      paymentStatus: row.payment_status as PaymentStatus,
      paymentMethod: (row.payment_method as OrderDto['paymentMethod']) ?? null,
      collectorName: row.collector_name,
      collectorPhone: row.collector_phone,
      collectionPoint: row.collection_point,
      kitchenNote: row.kitchen_note,
      pickupNote: row.pickup_note,
      pickupStopName: row.pickup_stop_name,
      pickupTime: row.pickup_time,
      journeyFrom: row.journey_from,
      journeyTo: row.journey_to,
      journeyDate: row.journey_date,
      busNumber: row.bus_number ?? null,
      seatNumber: row.seat_number ?? null,
      subtotal: this.toNumber(row.subtotal),
      pickupServiceFee: this.toNumber(row.pickup_service_fee),
      taxAmount: this.toNumber(row.tax_amount),
      total: this.toNumber(row.total),
      currency: row.currency,
      items: mappedItems,
      itemCount: mappedItems.reduce((sum, item) => sum + item.quantity, 0),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private toOrderListItem(
    row: OrderRow & { order_items?: OrderItemRow[] | null },
  ): OrderListItemDto {
    const mappedItems: OrderItemDto[] = (row.order_items ?? []).map((item) => ({
      id: item.id,
      dishId: item.dish_id,
      dishCode: item.dish_code,
      dishName: item.dish_name,
      unitPrice: this.toNumber(item.unit_price),
      quantity: item.quantity,
      lineTotal: this.toNumber(item.line_total),
    }));
    return {
      id: row.id,
      orderNumber: row.order_number,
      kitchenId: row.kitchen_id,
      kitchenName: this.kitchenName(row),
      status: row.status as OrderStatus,
      paymentStatus: row.payment_status as PaymentStatus,
      paymentMethod:
        (row.payment_method as OrderListItemDto['paymentMethod']) ?? null,
      total: this.toNumber(row.total),
      currency: row.currency,
      itemCount: mappedItems.reduce(
        (sum, item) => sum + Number(item.quantity),
        0,
      ),
      primaryItemName: mappedItems[0]?.dishName ?? null,
      items: mappedItems,
      journeyDate: row.journey_date,
      pickupTime: row.pickup_time,
      createdAt: row.created_at,
    };
  }

  private kitchenName(row: OrderRow): string | null {
    const raw = row.kitchens;
    if (!raw) return null;
    if (Array.isArray(raw)) return raw[0]?.name ?? null;
    return raw.name ?? null;
  }

  private toNumber(value: number | string): number {
    const n = typeof value === 'number' ? value : Number(value);
    return Number.isFinite(n) ? n : 0;
  }

  private requireAdmin(): SupabaseClient {
    if (!this.admin) {
      throw new ServiceUnavailableException(
        'Order persistence requires SUPABASE_SERVICE_ROLE_KEY on the API server only.',
      );
    }
    return this.admin;
  }

  private throwRpcError(message: string, fallback: string): never {
    const lower = message.toLowerCase();
    if (/cart is empty/i.test(message)) {
      throw new BadRequestException('Your Meal Bag is empty. Add food before placing an order.');
    }
    if (/kitchen is unavailable/i.test(message)) {
      throw new BadRequestException(
        'This kitchen is currently unavailable and cannot accept orders.',
      );
    }
    if (/unavailable/i.test(message)) {
      throw new BadRequestException(
        'One or more dishes in your Meal Bag are no longer available. Update your bag and try again.',
      );
    }
    if (/another kitchen/i.test(message)) {
      throw new BadRequestException(
        'Your Meal Bag can only contain dishes from one kitchen.',
      );
    }
    if (/collector_|pickup_stop|idempotency|required/i.test(message)) {
      throw new BadRequestException(message);
    }
    if (
      /does not exist|relation .*orders|Could not find the table .*orders|function .*order_create/i.test(
        message,
      )
    ) {
      throw new ServiceUnavailableException(
        'Order tables or RPCs are missing. Apply migration 20261122000000_orders.sql in Supabase, then retry.',
      );
    }
    if (/permission denied|row-level security/i.test(lower)) {
      throw new ServiceUnavailableException(
        'Order RPC permissions are not ready. Re-apply migration 20261122000000_orders.sql (service_role EXECUTE), then retry.',
      );
    }
    throw new BadRequestException(fallback);
  }

  private throwReadError(message: string, fallback: string): never {
    if (
      /does not exist|relation .*orders|Could not find the table .*orders/i.test(
        message,
      )
    ) {
      throw new ServiceUnavailableException(
        'Order tables are missing. Apply migration 20261122000000_orders.sql in Supabase, then retry.',
      );
    }
    throw new ServiceUnavailableException(fallback);
  }

  private throwDeleteError(message: string): never {
    if (
      /does not exist|function .*order_delete_for_user|Could not find the function/i.test(
        message,
      )
    ) {
      throw new ServiceUnavailableException(
        'Order delete RPC is missing. Apply migration 20261126000000_order_delete_for_user.sql in Supabase, then retry.',
      );
    }
    if (/permission denied|row-level security/i.test(message.toLowerCase())) {
      throw new ServiceUnavailableException(
        'Order delete permissions are not ready. Re-apply migration 20261126000000_order_delete_for_user.sql, then retry.',
      );
    }
    this.throwReadError(message, 'Unable to delete order');
  }

  private throwReorderError(error: { code?: string; message: string }): never {
    if (error.code === 'P0002') {
      throw new NotFoundException('Order not found.');
    }
    if (error.code === '22023') {
      throw new BadRequestException(
        'This order cannot be reordered. Check kitchen and dish availability or clear your cart first.',
      );
    }
    if (
      /does not exist|function .*customer_reorder_from_order/i.test(
        error.message,
      )
    ) {
      throw new ServiceUnavailableException(
        'Reorder support is not ready. Apply migration 20261174000000_customer_permissions_backend_support.sql.',
      );
    }
    throw new ServiceUnavailableException('Unable to reorder this order.');
  }
}
