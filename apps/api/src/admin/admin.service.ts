import {
  BadRequestException,
  ConflictException,
  Inject,
  Injectable,
  Logger,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_ADMIN_CLIENT } from '../supabase/supabase.constants';
import {
  normalizeIndianPhone,
  toE164India,
} from '../auth/auth.utils';
import {
  assertValidKitchenPhotoUpload,
  type KitchenPhotoUploadFile,
} from './admin-kitchen-photo-upload';
import {
  KITCHEN_PHOTOS_BUCKET,
  KITCHEN_PHOTO_UPLOAD_PREFIX,
} from './admin-kitchen-photos.constants';
import type { CreateAdminDeliveryPartnerDto } from './dto/create-admin-delivery-partner.dto';
import type { CreateAdminKitchenDto } from './dto/create-admin-kitchen.dto';
import type { ListAdminCustomersQueryDto } from './dto/list-admin-customers.query.dto';
import type { ListAdminDeliveryPartnersQueryDto } from './dto/list-admin-delivery-partners.query.dto';
import type { ListAdminKitchensQueryDto } from './dto/list-admin-kitchens.query.dto';
import type { ListAdminOrdersQueryDto } from './dto/list-admin-orders.query.dto';
import {
  compareByPriorityThenOldest,
  computeOrderPriority,
} from './admin-order-priority';
import type {
  AdminCustomerDetailDto,
  AdminCustomerListItemDto,
  AdminCustomerListQuery,
  AdminCustomerListResponseDto,
  AdminCustomerRecentOrderDto,
} from './admin-customers.types';
import type {
  AdminDeliveryPartnerCurrentDeliveryDto,
  AdminDeliveryPartnerListItemDto,
  AdminDeliveryPartnerListQuery,
  AdminDeliveryPartnerListResponseDto,
} from './admin-delivery-partners.types';
import type {
  AdminKitchenListItemDto,
  AdminKitchenListQuery,
  AdminKitchenListResponseDto,
  AdminKitchenPhotoUploadResultDto,
} from './admin-kitchens.types';
import type {
  AdminOrderCustomerDto,
  AdminOrderDetailDto,
  AdminOrderItemDto,
  AdminOrderListItemDto,
  AdminOrderListQuery,
  AdminOrderListResponseDto,
} from './admin-orders.types';

/** Max rows loaded for in-memory priority sort (computed waiting-time priority). */
const PRIORITY_SORT_FETCH_CAP = 10_000;

type OrderMetricRow = {
  id: string;
  order_number: string;
  status: string;
  payment_status: string;
  total: number | string;
  created_at: string;
  kitchen_id: string;
  collector_name: string;
  pickup_stop_name?: string | null;
  kitchens?: { name: string } | { name: string }[] | null;
};

type AdminProfileEmbed = {
  id: string;
  full_name: string | null;
  email: string | null;
  phone: string | null;
};

type AdminOrderItemRow = {
  id: string;
  dish_id: string | null;
  dish_code: string;
  dish_name: string;
  unit_price: number | string;
  quantity: number;
  line_total: number | string;
  created_at?: string;
};

type AdminOrderPaymentRefs = {
  cashfree_order_id?: string | null;
  cashfree_cf_order_id?: string | null;
  cashfree_payment_id?: string | null;
  payment_verified_at?: string | null;
};

type AdminOrderListRow = AdminOrderPaymentRefs & {
  id: string;
  order_number: string;
  status: string;
  payment_status: string;
  total: number | string;
  currency: string;
  collector_name: string;
  kitchen_id: string;
  pickup_stop_name: string;
  journey_from?: string | null;
  journey_to?: string | null;
  bus_number?: string | null;
  created_at: string;
  updated_at: string;
  kitchens?: { name: string } | { name: string }[] | null;
  profiles?: AdminProfileEmbed | AdminProfileEmbed[] | null;
};

type AdminOrderDetailRow = AdminOrderListRow & {
  user_id: string;
  collector_phone: string;
  collection_point: string | null;
  kitchen_note: string | null;
  pickup_note: string | null;
  pickup_time: string | null;
  journey_from: string | null;
  journey_to: string | null;
  journey_date: string | null;
  bus_number?: string | null;
  seat_number?: string | null;
  subtotal: number | string;
  pickup_service_fee: number | string;
  tax_amount: number | string;
  order_items?: AdminOrderItemRow[] | null;
};

export type OrderStatusCounts = {
  placed: number;
  confirmed: number;
  preparing: number;
  ready_for_pickup: number;
  completed: number;
  cancelled: number;
};

type ApplicationRow = {
  id: string;
  application_id: string;
  status: string;
  full_name: string;
  created_at: string;
};

type AdminKitchenCookJoin = {
  id: string;
  display_name: string;
  is_verified: boolean;
  is_vegetarian: boolean | null;
  rating: number | string | null;
  review_count: number | string;
  from_price: number | string | null;
  photo_url: string | null;
};

type AdminKitchenQueryRow = {
  id: string;
  name: string;
  created_at: string;
  cook: AdminKitchenCookJoin | AdminKitchenCookJoin[] | null;
};

type AdminDeliveryPartnerProfileJoin = {
  id: string;
  phone: string | null;
};

type AdminDeliveryPartnerQueryRow = {
  id: string;
  display_name: string;
  status: string;
  created_at: string;
  profiles?:
    | AdminDeliveryPartnerProfileJoin
    | AdminDeliveryPartnerProfileJoin[]
    | null;
};

type AdminActiveAssignmentRow = {
  id: string;
  delivery_partner_id: string;
  order_id: string;
  assigned_at: string;
  orders?:
    | { order_number: string | null }
    | { order_number: string | null }[]
    | null;
};

type AdminCustomerProfileRow = {
  id: string;
  full_name: string | null;
  phone: string | null;
  email: string | null;
  avatar_url: string | null;
  created_at: string;
};

/** user_roles row with embedded profile (FK: user_roles.profile_id → profiles.id). */
type AdminCustomerRoleJoinRow = {
  profile_id: string;
  profiles?: AdminCustomerProfileRow | AdminCustomerProfileRow[] | null;
};

type AdminCustomerOrderStatRow = {
  user_id: string;
  status: string;
  created_at: string;
};

type AdminCustomerOrderStats = {
  totalOrders: number;
  completedOrders: number;
  lastOrderAt: string | null;
};

type AdminCustomerRecentOrderRow = {
  id: string;
  order_number: string;
  status: string;
  payment_status: string;
  total: number | string;
  currency: string;
  pickup_stop_name: string | null;
  created_at: string;
  kitchens?: { name: string } | { name: string }[] | null;
};

export type AdminDashboardDto = {
  generatedAt: string;
  metrics: {
    totalOrders: number;
    todayOrders: number;
    pendingOrders: number;
    completedOrders: number;
    cancelledOrders: number;
    failedPayments: number;
    activeDeliveryPartners: number;
    totalRevenue: number;
    listedKitchens: number;
    registeredCustomers: number;
    pendingCookApplications: number;
    pendingDeliveryApplications: number;
    /**
     * Orders with no active row in order_delivery_assignments
     * (assignment status = active only).
     */
    unassignedOrders: number;
    orderStatusCounts: OrderStatusCounts;
  };
  notes: {
    kitchens: string;
    customers: string;
    revenue: string;
    /** Clarifies confirmed order status vs chef acceptance. */
    confirmedStatus: string;
    /** Clarifies active partners are not presence/online. */
    activeDeliveryPartners: string;
    /** Clarifies unassigned = no active delivery assignment. */
    unassignedOrders: string;
  };
  salesOverview: Array<{
    date: string;
    orderCount: number;
    revenue: number;
  }>;
  recentOrders: Array<{
    id: string;
    orderNumber: string;
    status: string;
    paymentStatus: string;
    total: number;
    collectorName: string;
    kitchenName: string | null;
    pickupStopName: string | null;
    createdAt: string;
  }>;
  recentApplications: Array<{
    id: string;
    applicationId: string;
    type: 'cook' | 'delivery_partner';
    fullName: string;
    status: string;
    createdAt: string;
  }>;
};

@Injectable()
export class AdminService {
  private readonly logger = new Logger(AdminService.name);

  constructor(
    @Inject(SUPABASE_ADMIN_CLIENT)
    private readonly adminClient: SupabaseClient | null,
  ) {}

  async getSession(userId: string, accessToken: string) {
    const client = this.requireAdmin();
    const { data: profile, error } = await client
      .from('profiles')
      .select('id, full_name, phone, email, avatar_url')
      .eq('id', userId)
      .maybeSingle();

    if (error || !profile) {
      throw new ServiceUnavailableException('Unable to load admin profile.');
    }

    // Token is already verified by AuthGuard; include it only as presence flag.
    void accessToken;

    return {
      role: 'admin' as const,
      profile: {
        id: profile.id as string,
        fullName: (profile.full_name as string | null) ?? null,
        phone: (profile.phone as string | null) ?? null,
        email: (profile.email as string | null) ?? null,
        avatarUrl: (profile.avatar_url as string | null) ?? null,
      },
    };
  }

  async getDashboard(): Promise<AdminDashboardDto> {
    const client = this.requireAdmin();
    const todayStart = this.startOfTodayIstIso();
    const overviewStart = this.daysAgoIstIso(13);

    const [
      totalOrders,
      todayOrders,
      pendingOrders,
      completedOrders,
      cancelledOrders,
      failedPayments,
      activeDeliveryPartners,
      statusPlaced,
      statusConfirmed,
      statusPreparing,
      statusReadyForPickup,
      listedKitchens,
      registeredCustomers,
      pendingCookApplications,
      pendingDeliveryApplications,
      activeAssignmentOrders,
      recentOrderRows,
      recentCookApps,
      recentDeliveryApps,
      overviewOrders,
      paidOrdersForRevenue,
    ] = await Promise.all([
      this.count(client, 'orders'),
      this.count(client, 'orders', (q) => q.gte('created_at', todayStart)),
      this.count(client, 'orders', (q) =>
        q.not('status', 'in', '(completed,cancelled)'),
      ),
      this.count(client, 'orders', (q) => q.eq('status', 'completed')),
      this.count(client, 'orders', (q) => q.eq('status', 'cancelled')),
      this.count(client, 'orders', (q) => q.eq('payment_status', 'failed')),
      this.count(client, 'delivery_partners', (q) => q.eq('status', 'active')),
      this.count(client, 'orders', (q) => q.eq('status', 'placed')),
      this.count(client, 'orders', (q) => q.eq('status', 'confirmed')),
      this.count(client, 'orders', (q) => q.eq('status', 'preparing')),
      this.count(client, 'orders', (q) =>
        q.eq('status', 'ready_for_pickup'),
      ),
      this.count(client, 'kitchens'),
      this.countCustomerProfiles(client),
      this.count(client, 'cook_applications', (q) => q.eq('status', 'pending')),
      this.count(client, 'delivery_partner_applications', (q) =>
        q.eq('status', 'pending'),
      ),
      this.count(client, 'order_delivery_assignments', (q) =>
        q.eq('status', 'active'),
      ),
      client
        .from('orders')
        .select(
          'id, order_number, status, payment_status, total, created_at, kitchen_id, collector_name, pickup_stop_name, kitchens ( name )',
        )
        .order('created_at', { ascending: false })
        .limit(8),
      client
        .from('cook_applications')
        .select('id, application_id, status, full_name, created_at')
        .order('created_at', { ascending: false })
        .limit(5),
      client
        .from('delivery_partner_applications')
        .select('id, application_id, status, full_name, created_at')
        .order('created_at', { ascending: false })
        .limit(5),
      client
        .from('orders')
        .select('created_at, total, payment_status')
        .gte('created_at', overviewStart),
      client.from('orders').select('total').eq('payment_status', 'paid'),
    ]);

    if (recentOrderRows.error) {
      throw new ServiceUnavailableException('Unable to load recent orders.');
    }
    if (recentCookApps.error || recentDeliveryApps.error) {
      throw new ServiceUnavailableException(
        'Unable to load recent applications.',
      );
    }
    if (overviewOrders.error || paidOrdersForRevenue.error) {
      throw new ServiceUnavailableException('Unable to load sales metrics.');
    }

    const totalRevenue = (paidOrdersForRevenue.data ?? []).reduce(
      (sum, row) => sum + Number(row.total ?? 0),
      0,
    );

    const recentApplications = [
      ...((recentCookApps.data ?? []) as ApplicationRow[]).map((row) => ({
        id: row.id,
        applicationId: row.application_id,
        type: 'cook' as const,
        fullName: row.full_name,
        status: row.status,
        createdAt: row.created_at,
      })),
      ...((recentDeliveryApps.data ?? []) as ApplicationRow[]).map((row) => ({
        id: row.id,
        applicationId: row.application_id,
        type: 'delivery_partner' as const,
        fullName: row.full_name,
        status: row.status,
        createdAt: row.created_at,
      })),
    ]
      .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
      .slice(0, 8);

    const orderStatusCounts: OrderStatusCounts = {
      placed: statusPlaced,
      confirmed: statusConfirmed,
      preparing: statusPreparing,
      ready_for_pickup: statusReadyForPickup,
      completed: completedOrders,
      cancelled: cancelledOrders,
    };

    const unassignedOrders = Math.max(0, totalOrders - activeAssignmentOrders);

    return {
      generatedAt: new Date().toISOString(),
      metrics: {
        totalOrders,
        todayOrders,
        pendingOrders,
        completedOrders,
        cancelledOrders,
        failedPayments,
        activeDeliveryPartners,
        totalRevenue: Number(totalRevenue.toFixed(2)),
        listedKitchens,
        registeredCustomers,
        pendingCookApplications,
        pendingDeliveryApplications,
        unassignedOrders,
        orderStatusCounts,
      },
      notes: {
        kitchens:
          'Schema has no kitchen active flag yet; count is all listed kitchens.',
        customers:
          'Count of profiles with the customer role. Admins and unassigned profiles are excluded.',
        revenue: 'Sum of order.total where payment_status is paid.',
        confirmedStatus:
          'orders.status = confirmed means payment confirmed — not that a chef accepted the order.',
        activeDeliveryPartners:
          'Count of delivery_partners with status = active (account status). Not online/available presence.',
        unassignedOrders:
          'Orders with no order_delivery_assignments row where status = active. Historical reassigned/cancelled/completed assignments do not count as assigned.',
      },
      salesOverview: this.buildSalesOverview(
        (overviewOrders.data ?? []) as Array<{
          created_at: string;
          total: number | string;
          payment_status: string;
        }>,
      ),
      recentOrders: ((recentOrderRows.data ?? []) as OrderMetricRow[]).map(
        (row) => ({
          id: row.id,
          orderNumber: row.order_number,
          status: row.status,
          paymentStatus: row.payment_status,
          total: Number(row.total ?? 0),
          collectorName: row.collector_name,
          kitchenName: this.kitchenNameFromJoin(row.kitchens),
          pickupStopName: row.pickup_stop_name?.trim() || null,
          createdAt: row.created_at,
        }),
      ),
      recentApplications,
    };
  }

  /**
   * Upload a cook photo to the existing public kitchen-photos bucket.
   * AuthGuard + AdminGuard required. Service-role only — never exposed to clients.
   */
  async uploadKitchenPhoto(
    file: KitchenPhotoUploadFile | undefined,
  ): Promise<AdminKitchenPhotoUploadResultDto> {
    const client = this.requireAdmin();
    const validated = assertValidKitchenPhotoUpload(file);
    const storagePath = `${KITCHEN_PHOTO_UPLOAD_PREFIX}/${randomUUID()}.${validated.ext}`;

    const { error: uploadError } = await client.storage
      .from(KITCHEN_PHOTOS_BUCKET)
      .upload(storagePath, validated.buffer, {
        contentType: validated.mime,
        upsert: false,
        cacheControl: '3600',
      });

    if (uploadError) {
      this.logger.error(
        `Admin kitchen photo upload failed: ${uploadError.message}`,
      );
      throw new ServiceUnavailableException(
        'Unable to upload kitchen photo. Check that the kitchen-photos bucket exists and the service role can write to Storage.',
      );
    }

    const { data: publicData } = client.storage
      .from(KITCHEN_PHOTOS_BUCKET)
      .getPublicUrl(storagePath);

    const photoUrl = publicData?.publicUrl?.trim() ?? '';
    if (!photoUrl.startsWith('https://') && !photoUrl.startsWith('http://localhost')) {
      await this.tryRemoveAdminUploadedKitchenPhotoByPath(client, storagePath);
      throw new ServiceUnavailableException(
        'Upload succeeded but a usable public photo URL could not be built.',
      );
    }

    return {
      photoUrl,
      storagePath,
      bucket: KITCHEN_PHOTOS_BUCKET,
    };
  }

  /**
   * Create a catalogue home chef via atomic RPC admin_create_home_chef.
   * Forces is_verified=false and account_id=null. No inventing ratings/dishes.
   */
  async createKitchen(
    body: CreateAdminKitchenDto,
  ): Promise<AdminKitchenListItemDto> {
    const client = this.requireAdmin();
    const kitchenName = body.kitchenName.trim();
    const chefName = body.chefName.trim();
    if (kitchenName.length < 2 || chefName.length < 2) {
      throw new BadRequestException('Kitchen name and chef name are required.');
    }

    const photoUrl = body.photoUrl?.trim() || null;

    const { data, error } = await client.rpc('admin_create_home_chef', {
      p_kitchen_name: kitchenName,
      p_chef_name: chefName,
      p_tagline: body.tagline?.trim() || null,
      p_blurb: body.blurb?.trim() || null,
      p_offer_label: body.offerLabel?.trim() || null,
      p_offer_type: body.offerType ?? null,
      p_from_price:
        body.fromPrice === undefined || body.fromPrice === null
          ? null
          : body.fromPrice,
      p_photo_url: photoUrl,
      p_is_vegetarian:
        body.isVegetarian === undefined ? null : body.isVegetarian,
    });

    if (error) {
      await this.tryRemoveAdminUploadedKitchenPhoto(client, photoUrl);
      this.mapCreateHomeChefError(error.message);
    }
    if (!data || typeof data !== 'object') {
      await this.tryRemoveAdminUploadedKitchenPhoto(client, photoUrl);
      throw new ServiceUnavailableException('Unable to create home chef.');
    }

    const row = data as Record<string, unknown>;
    return {
      id: String(row.id),
      kitchenName: String(row.kitchenName ?? kitchenName),
      cookId: String(row.cookId),
      chefName: String(row.chefName ?? chefName),
      isVerified: false,
      hasMenu: false,
      isVegetarian:
        row.isVegetarian === null || row.isVegetarian === undefined
          ? null
          : Boolean(row.isVegetarian),
      rating:
        row.rating === null || row.rating === undefined
          ? null
          : Number(row.rating),
      reviewCount: Number(row.reviewCount ?? 0),
      fromPrice:
        row.fromPrice === null || row.fromPrice === undefined
          ? null
          : Number(row.fromPrice),
      photoUrl:
        typeof row.photoUrl === 'string' && row.photoUrl.trim()
          ? row.photoUrl
          : null,
      createdAt: String(row.createdAt ?? new Date().toISOString()),
    };
  }

  private mapCreateHomeChefError(message: string): never {
    const lower = message.toLowerCase();
    if (
      /already exists|duplicate|23505/i.test(message) ||
      lower.includes('kitchen with this name')
    ) {
      throw new ConflictException(
        'A kitchen with this name already exists. Choose a different kitchen name.',
      );
    }
    if (
      /kitchen_name is required|chef_name is required|offer_type|from_price|photo_url|22023/i.test(
        message,
      )
    ) {
      throw new BadRequestException(message);
    }
    if (/permission denied|42501|function .* does not exist/i.test(message)) {
      this.logger.error(`Admin create home chef RPC unavailable: ${message}`);
      throw new ServiceUnavailableException(
        'Home chef create is not ready. Apply migrations 20261151000000_admin_create_home_chef_rpc.sql and 20261152000000_admin_create_home_chef_lock_and_photo.sql, then retry.',
      );
    }
    this.logger.error(`Admin create home chef failed: ${message}`);
    throw new ServiceUnavailableException('Unable to create home chef.');
  }

  /**
   * Paginated admin kitchens/chefs list (read-only). Uses service-role client only.
   * Mocked unit tests cover filters; no live DB in Jest.
   */
  async listKitchens(
    rawQuery: ListAdminKitchensQueryDto,
  ): Promise<AdminKitchenListResponseDto> {
    const client = this.requireAdmin();
    const query = this.normalizeKitchenListQuery(rawQuery);
    const rangeFrom = (query.page - 1) * query.pageSize;
    const rangeTo = rangeFrom + query.pageSize - 1;

    let builder = client
      .from('kitchens')
      .select(
        `
        id,
        name,
        created_at,
        cook:cooks!inner (
          id,
          display_name,
          is_verified,
          is_vegetarian,
          rating,
          review_count,
          from_price,
          photo_url
        )
      `,
        { count: 'exact' },
      );

    if (query.q) {
      // PostgREST `.or()` cannot reliably filter embedded `cooks.display_name`
      // on the kitchens resource (live searches return 500 / empty errors).
      // Resolve matching cook ids first, then OR kitchen name + cook_id.
      const pattern = `%${this.escapeIlikePattern(query.q)}%`;
      const { data: matchingCooks, error: cookSearchError } = await client
        .from('cooks')
        .select('id')
        .ilike('display_name', pattern)
        .limit(500);

      if (cookSearchError) {
        this.logger.error(
          `Admin kitchens chef-name search failed: ${cookSearchError.message}`,
        );
        throw new ServiceUnavailableException('Unable to load admin kitchens.');
      }

      const cookIds = (matchingCooks ?? [])
        .map((row) =>
          row && typeof row === 'object' && 'id' in row
            ? String((row as { id: unknown }).id)
            : '',
        )
        .filter((id) => id.length > 0);

      if (cookIds.length > 0) {
        const quoted = this.quotePostgrestFilterValue(pattern);
        builder = builder.or(
          `name.ilike.${quoted},cook_id.in.(${cookIds.join(',')})`,
        );
      } else {
        builder = builder.ilike('name', pattern);
      }
    }
    if (query.verified !== undefined) {
      builder = builder.eq('cooks.is_verified', query.verified);
    }

    const { data, error, count } = await builder
      .order(query.sort, { ascending: query.order === 'asc' })
      .order('id', { ascending: true })
      .range(rangeFrom, rangeTo);

    if (error) {
      this.logger.error(
        `Admin kitchens listing failed: ${error.message}`,
      );
      throw new ServiceUnavailableException('Unable to load admin kitchens.');
    }

    const rows = (data ?? []) as AdminKitchenQueryRow[];
    const kitchenIdsWithMenu = await this.loadKitchenIdsWithAvailableDishes(
      client,
      rows.map((row) => row.id),
    );

    const total = count ?? 0;
    const items = rows.map((row) =>
      this.toKitchenListItem(row, kitchenIdsWithMenu.has(row.id)),
    );

    return {
      items,
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.pageSize),
      sort: query.sort,
      order: query.order,
    };
  }

  /**
   * Paginated admin delivery partners list (read-only).
   * Account status ≠ online presence; currentlyDelivering = active assignment.
   */
  async listDeliveryPartners(
    rawQuery: ListAdminDeliveryPartnersQueryDto,
  ): Promise<AdminDeliveryPartnerListResponseDto> {
    const client = this.requireAdmin();
    const query = this.normalizeDeliveryPartnerListQuery(rawQuery);
    const rangeFrom = (query.page - 1) * query.pageSize;
    const rangeTo = rangeFrom + query.pageSize - 1;

    let deliveringPartnerIds: string[] | null = null;
    if (query.currentlyDelivering) {
      deliveringPartnerIds = await this.loadPartnerIdsWithActiveAssignments(
        client,
      );
      if (deliveringPartnerIds.length === 0) {
        return {
          items: [],
          total: 0,
          page: query.page,
          pageSize: query.pageSize,
          totalPages: 0,
          sort: query.sort,
          order: query.order,
        };
      }
    }

    let builder = client
      .from('delivery_partners')
      .select(
        `
        id,
        display_name,
        status,
        created_at,
        profiles ( id, phone )
      `,
        { count: 'exact' },
      );

    if (query.q) {
      builder = builder.ilike(
        'display_name',
        `%${this.escapeIlikePattern(query.q)}%`,
      );
    }
    if (query.status) {
      builder = builder.eq('status', query.status);
    }
    if (deliveringPartnerIds) {
      builder = builder.in('id', deliveringPartnerIds);
    }

    const { data, error, count } = await builder
      .order(query.sort, { ascending: query.order === 'asc' })
      .order('id', { ascending: true })
      .range(rangeFrom, rangeTo);

    if (error) {
      this.logger.error(
        `Admin delivery partners listing failed: ${error.message}`,
      );
      throw new ServiceUnavailableException(
        'Unable to load admin delivery partners.',
      );
    }

    const rows = (data ?? []) as AdminDeliveryPartnerQueryRow[];
    const currentByPartner = await this.loadCurrentDeliveriesByPartnerId(
      client,
      rows.map((row) => row.id),
    );

    const total = count ?? 0;
    const items = rows.map((row) =>
      this.toDeliveryPartnerListItem(
        row,
        currentByPartner.get(row.id) ?? null,
      ),
    );

    return {
      items,
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.pageSize),
      sort: query.sort,
      order: query.order,
    };
  }

  /**
   * Register a delivery partner for an existing profile (looked up by phone).
   * Uses dt_upsert_delivery_partner + optional dt_set_delivery_partner_status.
   * Does not create auth accounts — the rider must already be signed up.
   */
  async createDeliveryPartner(
    body: CreateAdminDeliveryPartnerDto,
  ): Promise<AdminDeliveryPartnerListItemDto> {
    const client = this.requireAdmin();
    const displayName = body.displayName.trim();
    if (displayName.length < 2) {
      throw new BadRequestException('Rider name is required.');
    }

    const phone10 = normalizeIndianPhone(body.phone);
    if (phone10.length !== 10) {
      throw new BadRequestException(
        'phone must be a 10-digit Indian mobile number',
      );
    }
    const phoneE164 = toE164India(phone10);

    const { data: profile, error: profileError } = await client
      .from('profiles')
      .select('id, phone')
      .eq('phone', phoneE164)
      .maybeSingle();

    if (profileError) {
      this.logger.error(
        `Admin create rider profile lookup failed: ${profileError.message}`,
      );
      throw new ServiceUnavailableException('Unable to create rider.');
    }
    if (!profile?.id) {
      throw new BadRequestException(
        'No registered user found for this phone. Ask the rider to sign up first.',
      );
    }

    const { data: existing, error: existingError } = await client
      .from('delivery_partners')
      .select('id')
      .eq('profile_id', profile.id)
      .maybeSingle();

    if (existingError) {
      this.logger.error(
        `Admin create rider duplicate check failed: ${existingError.message}`,
      );
      throw new ServiceUnavailableException('Unable to create rider.');
    }
    if (existing?.id) {
      throw new ConflictException(
        'A rider is already registered for this phone.',
      );
    }

    const { data: partnerIdRaw, error: upsertError } = await client.rpc(
      'dt_upsert_delivery_partner',
      {
        p_profile_id: profile.id,
        p_display_name: displayName,
        p_source_application_id: null,
      },
    );

    if (upsertError) {
      this.logger.error(
        `Admin create rider upsert failed: ${upsertError.message}`,
      );
      if (/unique|duplicate|already/i.test(upsertError.message)) {
        throw new ConflictException(
          'A rider is already registered for this phone.',
        );
      }
      throw new ServiceUnavailableException('Unable to create rider.');
    }

    const partnerId = String(partnerIdRaw ?? '');
    if (!partnerId) {
      throw new ServiceUnavailableException('Unable to create rider.');
    }

    const status = body.status ?? 'active';
    if (status !== 'inactive') {
      const { error: statusError } = await client.rpc(
        'dt_set_delivery_partner_status',
        {
          p_partner_id: partnerId,
          p_status: status,
        },
      );
      if (statusError) {
        this.logger.error(
          `Admin create rider status set failed: ${statusError.message}`,
        );
        throw new ServiceUnavailableException(
          'Rider was created but status could not be updated. Refresh and try again.',
        );
      }
    }

    const { data: row, error: reloadError } = await client
      .from('delivery_partners')
      .select(
        `
        id,
        display_name,
        status,
        created_at,
        profiles ( id, phone )
      `,
      )
      .eq('id', partnerId)
      .maybeSingle();

    if (reloadError || !row) {
      this.logger.error(
        `Admin create rider reload failed: ${reloadError?.message ?? 'missing row'}`,
      );
      throw new ServiceUnavailableException('Unable to load created rider.');
    }

    return this.toDeliveryPartnerListItem(
      row as AdminDeliveryPartnerQueryRow,
      null,
    );
  }

  /**
   * Paginated admin customer list (profiles with roles.code = 'customer').
   * Order counts / last order date come from a batched orders query — no N+1.
   */
  async listCustomers(
    rawQuery: ListAdminCustomersQueryDto,
  ): Promise<AdminCustomerListResponseDto> {
    const client = this.requireAdmin();
    const query = this.normalizeCustomerListQuery(rawQuery);
    this.assertDateRange(query.registeredFrom, query.registeredTo);
    this.assertDateRange(query.lastOrderFrom, query.lastOrderTo);

    const roleId = await this.resolveCustomerRoleId(client);
    if (!roleId) {
      return {
        items: [],
        total: 0,
        page: query.page,
        pageSize: query.pageSize,
        totalPages: 0,
        sort: query.sort,
        order: query.order,
      };
    }

    const needsOrderPrefilter =
      query.minCompletedOrders != null ||
      Boolean(query.lastOrderFrom) ||
      Boolean(query.lastOrderTo);

    let qualifyingUserIds: string[] | null = null;
    if (needsOrderPrefilter) {
      const allStats = await this.loadOrderStatsByUserId(client);
      qualifyingUserIds = [];
      for (const [userId, stats] of allStats) {
        if (
          query.minCompletedOrders != null &&
          stats.completedOrders < query.minCompletedOrders
        ) {
          continue;
        }
        if (
          query.lastOrderFrom &&
          (!stats.lastOrderAt ||
            stats.lastOrderAt <
              this.toIstRangeStartIso(query.lastOrderFrom))
        ) {
          continue;
        }
        if (
          query.lastOrderTo &&
          (!stats.lastOrderAt ||
            stats.lastOrderAt > this.toIstRangeEndIso(query.lastOrderTo))
        ) {
          continue;
        }
        qualifyingUserIds.push(userId);
      }
      if (qualifyingUserIds.length === 0) {
        return {
          items: [],
          total: 0,
          page: query.page,
          pageSize: query.pageSize,
          totalPages: 0,
          sort: query.sort,
          order: query.order,
        };
      }
    }

    const rangeFrom = (query.page - 1) * query.pageSize;
    const rangeTo = rangeFrom + query.pageSize - 1;

    /**
     * Same identity set as dashboard registeredCustomers:
     * user_roles where role_id = customer, join profiles via profile_id.
     * Do not start from profiles with a reverse embed filter — that path
     * returned empty totals while the dashboard count stayed correct.
     */
    let builder = client
      .from('user_roles')
      .select(
        `
        profile_id,
        profiles!inner (
          id,
          full_name,
          phone,
          email,
          avatar_url,
          created_at
        )
      `,
        { count: 'exact' },
      )
      .eq('role_id', roleId);

    if (query.name) {
      builder = builder.ilike(
        'profiles.full_name',
        `%${this.escapeIlikePattern(query.name)}%`,
      );
    }
    if (query.phone) {
      builder = builder.ilike(
        'profiles.phone',
        `%${this.escapeIlikePattern(query.phone)}%`,
      );
    }
    if (query.registeredFrom) {
      builder = builder.gte(
        'profiles.created_at',
        this.toIstRangeStartIso(query.registeredFrom),
      );
    }
    if (query.registeredTo) {
      builder = builder.lte(
        'profiles.created_at',
        this.toIstRangeEndIso(query.registeredTo),
      );
    }
    if (qualifyingUserIds) {
      builder = builder.in('profile_id', qualifyingUserIds);
    }

    const { data, error, count } = await builder
      .order(query.sort, {
        ascending: query.order === 'asc',
        foreignTable: 'profiles',
      })
      .order('profile_id', { ascending: true })
      .range(rangeFrom, rangeTo);

    if (error) {
      this.logger.error(`Admin customers listing failed: ${error.message}`);
      throw new ServiceUnavailableException(
        'Unable to load admin customers.',
      );
    }

    const joinRows = (data ?? []) as AdminCustomerRoleJoinRow[];
    const profiles = joinRows
      .map((row) => this.profileFromCustomerRoleJoin(row))
      .filter((row): row is AdminCustomerProfileRow => row !== null);

    const pageStats = await this.loadOrderStatsByUserId(
      client,
      profiles.map((row) => row.id),
    );

    const total = count ?? 0;
    const items = profiles.map((row) =>
      this.toCustomerListItem(row, pageStats.get(row.id) ?? null),
    );

    return {
      items,
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.pageSize),
      sort: query.sort,
      order: query.order,
    };
  }

  /**
   * Admin customer detail: safe profile fields, order summary, recent orders.
   * Never returns auth secrets, OTPs, or payment credentials.
   */
  async getCustomer(customerId: string): Promise<AdminCustomerDetailDto> {
    const client = this.requireAdmin();
    const roleId = await this.resolveCustomerRoleId(client);
    if (!roleId) {
      throw new NotFoundException('Customer not found');
    }

    // Match AdminGuard / dashboard: confirm customer role via user_roles.profile_id.
    const { data: assignment, error: assignError } = await client
      .from('user_roles')
      .select('profile_id')
      .eq('profile_id', customerId)
      .eq('role_id', roleId)
      .maybeSingle();

    if (assignError) {
      this.logger.error(
        `Admin customer role check failed: ${assignError.message}`,
      );
      throw new ServiceUnavailableException(
        'Unable to load admin customer detail.',
      );
    }
    if (!assignment?.profile_id) {
      throw new NotFoundException('Customer not found');
    }

    const { data, error } = await client
      .from('profiles')
      .select(
        `
        id,
        full_name,
        phone,
        email,
        avatar_url,
        created_at
      `,
      )
      .eq('id', customerId)
      .maybeSingle();

    if (error) {
      this.logger.error(`Admin customer detail failed: ${error.message}`);
      throw new ServiceUnavailableException(
        'Unable to load admin customer detail.',
      );
    }
    if (!data) {
      throw new NotFoundException('Customer not found');
    }

    const profile = data as AdminCustomerProfileRow;
    const statsMap = await this.loadOrderStatsByUserId(client, [profile.id]);
    const stats = statsMap.get(profile.id) ?? {
      totalOrders: 0,
      completedOrders: 0,
      lastOrderAt: null,
    };
    const recentOrders = await this.loadRecentOrdersForCustomer(
      client,
      profile.id,
    );

    return {
      id: profile.id,
      fullName: profile.full_name?.trim() || null,
      phone: profile.phone?.trim() || null,
      email: profile.email?.trim() || null,
      avatarUrl: profile.avatar_url?.trim() || null,
      createdAt: profile.created_at,
      orderSummary: {
        totalOrders: stats.totalOrders,
        completedOrders: stats.completedOrders,
        lastOrderAt: stats.lastOrderAt,
      },
      recentOrders,
    };
  }

  /**
   * Paginated admin order list (read-only). Uses service-role client only.
   * Mocked unit tests cover filters; no live DB in Jest.
   */
  async listOrders(
    rawQuery: ListAdminOrdersQueryDto,
  ): Promise<AdminOrderListResponseDto> {
    const client = this.requireAdmin();
    const query = this.normalizeListQuery(rawQuery);
    this.assertDateRange(query.from, query.to);

    const rangeFrom = (query.page - 1) * query.pageSize;
    const rangeTo = rangeFrom + query.pageSize - 1;
    const nowMs = Date.now();

    let builder = client
      .from('orders')
      .select(
        `
        id,
        order_number,
        status,
        payment_status,
        total,
        currency,
        collector_name,
        kitchen_id,
        pickup_stop_name,
        journey_from,
        journey_to,
        bus_number,
        created_at,
        updated_at,
        cashfree_order_id,
        cashfree_cf_order_id,
        cashfree_payment_id,
        payment_verified_at,
        kitchens ( name ),
        profiles ( id, full_name, email, phone )
      `,
        { count: 'exact' },
      );

    if (query.q) {
      builder = builder.ilike(
        'order_number',
        `%${this.escapeIlikePattern(query.q)}%`,
      );
    }
    if (query.journey) {
      const pattern = `%${this.escapeIlikePattern(query.journey)}%`;
      builder = builder.or(
        `journey_from.ilike.${pattern},journey_to.ilike.${pattern}`,
      );
    }
    if (query.busNumber) {
      builder = builder.ilike(
        'bus_number',
        `%${this.escapeIlikePattern(query.busNumber)}%`,
      );
    }
    if (query.status) {
      builder = builder.eq('status', query.status);
    }
    if (query.paymentStatus) {
      builder = builder.eq('payment_status', query.paymentStatus);
    }
    if (query.from) {
      builder = builder.gte('created_at', this.toRangeStartIso(query.from));
    }
    if (query.to) {
      builder = builder.lte('created_at', this.toRangeEndIso(query.to));
    }
    if (query.unassigned) {
      const assignedIds = await this.loadActiveAssignedOrderIds(client);
      if (assignedIds.length > 0) {
        const inList = `(${assignedIds.map((id) => `"${id}"`).join(',')})`;
        builder = builder.not('id', 'in', inList);
      }
    }

    // Priority is computed from created_at vs now — sort in memory so High/Low
    // bands and oldest-within-band stay correct across pages (no stored column).
    if (query.sort === 'priority' || query.sort === 'priority_medium') {
      const { data, error, count } = await builder
        .order('created_at', { ascending: true })
        .range(0, PRIORITY_SORT_FETCH_CAP - 1);
      if (error) {
        throw new ServiceUnavailableException('Unable to load admin orders.');
      }

      const total = count ?? 0;
      const mapped = ((data ?? []) as AdminOrderListRow[]).map((row) =>
        this.toListItem(row, nowMs),
      );
      const priorityMode =
        query.sort === 'priority_medium'
          ? ('medium_first' as const)
          : query.order;
      mapped.sort((a, b) =>
        compareByPriorityThenOldest(
          { priority: a.priority, createdAt: a.createdAt },
          { priority: b.priority, createdAt: b.createdAt },
          priorityMode,
        ),
      );
      const items = mapped.slice(rangeFrom, rangeFrom + query.pageSize);

      return {
        items,
        total,
        page: query.page,
        pageSize: query.pageSize,
        totalPages: total === 0 ? 0 : Math.ceil(total / query.pageSize),
        sort: query.sort,
        order: query.order,
      };
    }

    const { data, error, count } = await builder
      .order(query.sort, { ascending: query.order === 'asc' })
      .range(rangeFrom, rangeTo);
    if (error) {
      throw new ServiceUnavailableException('Unable to load admin orders.');
    }

    const total = count ?? 0;
    const items = ((data ?? []) as AdminOrderListRow[]).map((row) =>
      this.toListItem(row, nowMs),
    );

    return {
      items,
      total,
      page: query.page,
      pageSize: query.pageSize,
      totalPages: total === 0 ? 0 : Math.ceil(total / query.pageSize),
      sort: query.sort,
      order: query.order,
    };
  }

  /**
   * Full admin order detail with items and safe customer profile fields.
   * Never returns Cashfree session IDs or service credentials.
   */
  async getOrder(orderId: string): Promise<AdminOrderDetailDto> {
    const client = this.requireAdmin();

    const { data, error } = await client
      .from('orders')
      .select(
        `
        id,
        order_number,
        user_id,
        status,
        payment_status,
        collector_name,
        collector_phone,
        collection_point,
        kitchen_note,
        pickup_note,
        kitchen_id,
        pickup_stop_name,
        pickup_time,
        journey_from,
        journey_to,
        journey_date,
        bus_number,
        seat_number,
        subtotal,
        pickup_service_fee,
        tax_amount,
        total,
        currency,
        created_at,
        updated_at,
        cashfree_order_id,
        cashfree_cf_order_id,
        cashfree_payment_id,
        payment_verified_at,
        kitchens ( name ),
        profiles ( id, full_name, email, phone ),
        order_items (
          id,
          dish_id,
          dish_code,
          dish_name,
          unit_price,
          quantity,
          line_total,
          created_at
        )
      `,
      )
      .eq('id', orderId)
      .maybeSingle();

    if (error) {
      throw new ServiceUnavailableException('Unable to load order detail.');
    }
    if (!data) {
      throw new NotFoundException('Order not found');
    }

    return this.toDetail(data as AdminOrderDetailRow, Date.now());
  }

  private normalizeListQuery(
    raw: ListAdminOrdersQueryDto,
  ): AdminOrderListQuery {
    return {
      q: raw.q?.trim() || undefined,
      journey: raw.journey?.trim() || undefined,
      busNumber: raw.busNumber?.trim() || undefined,
      status: raw.status,
      paymentStatus: raw.paymentStatus,
      from: raw.from,
      to: raw.to,
      unassigned: raw.unassigned === true ? true : undefined,
      page: raw.page ?? 1,
      pageSize: raw.pageSize ?? 20,
      sort: raw.sort ?? 'created_at',
      order: raw.order ?? 'desc',
    };
  }

  /**
   * Active = order_delivery_assignments.status = 'active' only.
   * Historical reassigned/cancelled/completed rows are ignored.
   */
  private async loadActiveAssignedOrderIds(
    client: SupabaseClient,
  ): Promise<string[]> {
    const { data, error } = await client
      .from('order_delivery_assignments')
      .select('order_id')
      .eq('status', 'active');

    if (error) {
      throw new ServiceUnavailableException(
        'Unable to load delivery assignments for unassigned filter.',
      );
    }

    return [
      ...new Set(
        ((data ?? []) as Array<{ order_id: string }>)
          .map((row) => row.order_id)
          .filter(Boolean),
      ),
    ];
  }

  private assertDateRange(from?: string, to?: string): void {
    if (!from || !to) return;
    const fromMs = Date.parse(this.toRangeStartIso(from));
    const toMs = Date.parse(this.toRangeEndIso(to));
    if (Number.isNaN(fromMs) || Number.isNaN(toMs)) {
      throw new BadRequestException('from/to must be valid dates');
    }
    if (fromMs > toMs) {
      throw new BadRequestException('from must be before or equal to to');
    }
  }

  private normalizeKitchenListQuery(
    raw: ListAdminKitchensQueryDto,
  ): AdminKitchenListQuery {
    return {
      q: raw.q?.trim() || undefined,
      verified: raw.verified,
      page: raw.page ?? 1,
      pageSize: raw.pageSize ?? 20,
      sort: raw.sort ?? 'created_at',
      order: raw.order ?? 'desc',
    };
  }

  private normalizeDeliveryPartnerListQuery(
    raw: ListAdminDeliveryPartnersQueryDto,
  ): AdminDeliveryPartnerListQuery {
    return {
      q: raw.q?.trim() || undefined,
      status: raw.status,
      currentlyDelivering: raw.currentlyDelivering === true,
      page: raw.page ?? 1,
      pageSize: raw.pageSize ?? 20,
      sort: raw.sort ?? 'created_at',
      order: raw.order ?? 'desc',
    };
  }

  private normalizeCustomerListQuery(
    raw: ListAdminCustomersQueryDto,
  ): AdminCustomerListQuery {
    return {
      name: raw.name?.trim() || undefined,
      phone: raw.phone?.trim() || undefined,
      registeredFrom: raw.registeredFrom,
      registeredTo: raw.registeredTo,
      lastOrderFrom: raw.lastOrderFrom,
      lastOrderTo: raw.lastOrderTo,
      minCompletedOrders: raw.minCompletedOrders,
      page: raw.page ?? 1,
      pageSize: raw.pageSize ?? 20,
      sort: raw.sort ?? 'created_at',
      order: raw.order ?? 'desc',
    };
  }

  private async resolveCustomerRoleId(
    client: SupabaseClient,
  ): Promise<string | null> {
    const { data: role, error } = await client
      .from('roles')
      .select('id')
      .eq('code', 'customer')
      .maybeSingle();
    if (error) {
      this.logger.error(
        `Admin customer role lookup failed: ${error.message}`,
      );
      throw new ServiceUnavailableException(
        'Unable to load admin customers.',
      );
    }
    return role?.id ?? null;
  }

  /**
   * Aggregate order counts / last order date per user_id in one query.
   * When userIds is provided, only those customers are scanned (page batch).
   */
  private async loadOrderStatsByUserId(
    client: SupabaseClient,
    userIds?: string[],
  ): Promise<Map<string, AdminCustomerOrderStats>> {
    const map = new Map<string, AdminCustomerOrderStats>();
    if (userIds && userIds.length === 0) {
      return map;
    }

    let builder = client
      .from('orders')
      .select('user_id, status, created_at');
    if (userIds) {
      builder = builder.in('user_id', userIds);
    }

    const { data, error } = await builder;
    if (error) {
      this.logger.error(
        `Admin customer order stats failed: ${error.message}`,
      );
      throw new ServiceUnavailableException(
        'Unable to load admin customers.',
      );
    }

    for (const row of (data ?? []) as AdminCustomerOrderStatRow[]) {
      if (!row.user_id) continue;
      const existing = map.get(row.user_id) ?? {
        totalOrders: 0,
        completedOrders: 0,
        lastOrderAt: null as string | null,
      };
      existing.totalOrders += 1;
      if (row.status === 'completed') {
        existing.completedOrders += 1;
      }
      if (
        !existing.lastOrderAt ||
        row.created_at > existing.lastOrderAt
      ) {
        existing.lastOrderAt = row.created_at;
      }
      map.set(row.user_id, existing);
    }
    return map;
  }

  private async loadRecentOrdersForCustomer(
    client: SupabaseClient,
    userId: string,
    limit = 20,
  ): Promise<AdminCustomerRecentOrderDto[]> {
    const { data, error } = await client
      .from('orders')
      .select(
        `
        id,
        order_number,
        status,
        payment_status,
        total,
        currency,
        pickup_stop_name,
        created_at,
        kitchens ( name )
      `,
      )
      .eq('user_id', userId)
      .order('created_at', { ascending: false })
      .limit(limit);

    if (error) {
      this.logger.error(
        `Admin customer recent orders failed: ${error.message}`,
      );
      throw new ServiceUnavailableException(
        'Unable to load admin customer detail.',
      );
    }

    return ((data ?? []) as AdminCustomerRecentOrderRow[]).map((row) => ({
      id: row.id,
      orderNumber: row.order_number,
      status: row.status,
      paymentStatus: row.payment_status,
      total: this.toNumber(row.total),
      currency: row.currency,
      pickupStopName: row.pickup_stop_name?.trim() || null,
      kitchenName: this.kitchenNameFromJoin(row.kitchens),
      createdAt: row.created_at,
    }));
  }

  private toCustomerListItem(
    row: AdminCustomerProfileRow,
    stats: AdminCustomerOrderStats | null,
  ): AdminCustomerListItemDto {
    return {
      id: row.id,
      fullName: row.full_name?.trim() || null,
      phone: row.phone?.trim() || null,
      email: row.email?.trim() || null,
      avatarUrl: row.avatar_url?.trim() || null,
      createdAt: row.created_at,
      totalOrders: stats?.totalOrders ?? 0,
      completedOrders: stats?.completedOrders ?? 0,
      lastOrderAt: stats?.lastOrderAt ?? null,
    };
  }

  private profileFromCustomerRoleJoin(
    row: AdminCustomerRoleJoinRow,
  ): AdminCustomerProfileRow | null {
    const raw = row.profiles;
    const profile = Array.isArray(raw) ? raw[0] : raw;
    if (!profile?.id) return null;
    return profile;
  }

  /** Calendar-day start in Asia/Kolkata for YYYY-MM-DD filters. */
  private toIstRangeStartIso(value: string): string {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return `${value}T00:00:00+05:30`;
    }
    return this.toRangeStartIso(value);
  }

  /** Calendar-day end in Asia/Kolkata for YYYY-MM-DD filters. */
  private toIstRangeEndIso(value: string): string {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return `${value}T23:59:59.999+05:30`;
    }
    return this.toRangeEndIso(value);
  }

  /** Distinct partner IDs with an active delivery assignment (not GPS presence). */
  private async loadPartnerIdsWithActiveAssignments(
    client: SupabaseClient,
  ): Promise<string[]> {
    const { data, error } = await client
      .from('order_delivery_assignments')
      .select('delivery_partner_id')
      .eq('status', 'active');

    if (error) {
      this.logger.error(
        `Admin active delivery assignment lookup failed: ${error.message}`,
      );
      throw new ServiceUnavailableException(
        'Unable to load admin delivery partners.',
      );
    }

    return [
      ...new Set(
        ((data ?? []) as Array<{ delivery_partner_id: string | null }>)
          .map((row) => row.delivery_partner_id)
          .filter((id): id is string => Boolean(id)),
      ),
    ];
  }

  /**
   * Latest active assignment per partner on the current page (one batch query).
   */
  private async loadCurrentDeliveriesByPartnerId(
    client: SupabaseClient,
    partnerIds: string[],
  ): Promise<Map<string, AdminDeliveryPartnerCurrentDeliveryDto>> {
    const ids = [...new Set(partnerIds.filter(Boolean))];
    const map = new Map<string, AdminDeliveryPartnerCurrentDeliveryDto>();
    if (ids.length === 0) return map;

    const { data, error } = await client
      .from('order_delivery_assignments')
      .select(
        `
        id,
        delivery_partner_id,
        order_id,
        assigned_at,
        orders ( order_number )
      `,
      )
      .eq('status', 'active')
      .in('delivery_partner_id', ids)
      .order('assigned_at', { ascending: false });

    if (error) {
      this.logger.error(
        `Admin current delivery lookup failed: ${error.message}`,
      );
      throw new ServiceUnavailableException(
        'Unable to load admin delivery partners.',
      );
    }

    for (const row of (data ?? []) as AdminActiveAssignmentRow[]) {
      if (map.has(row.delivery_partner_id)) continue;
      const orders = Array.isArray(row.orders) ? row.orders[0] : row.orders;
      map.set(row.delivery_partner_id, {
        assignmentId: row.id,
        orderId: row.order_id,
        orderNumber: orders?.order_number?.trim() || null,
      });
    }
    return map;
  }

  private toDeliveryPartnerListItem(
    row: AdminDeliveryPartnerQueryRow,
    currentDelivery: AdminDeliveryPartnerCurrentDeliveryDto | null,
  ): AdminDeliveryPartnerListItemDto {
    const profile = Array.isArray(row.profiles) ? row.profiles[0] : row.profiles;
    const status = row.status as AdminDeliveryPartnerListItemDto['status'];
    return {
      id: row.id,
      displayName: row.display_name,
      status,
      phone: profile?.phone?.trim() || null,
      createdAt: row.created_at,
      currentDelivery,
    };
  }

  /**
   * Batch-load which kitchen IDs have at least one available dish.
   * One dishes query for the current page — not N+1, not cooks.has_menu.
   */
  private async loadKitchenIdsWithAvailableDishes(
    client: SupabaseClient,
    kitchenIds: string[],
  ): Promise<Set<string>> {
    const ids = [...new Set(kitchenIds.filter(Boolean))];
    if (ids.length === 0) return new Set();

    const { data, error } = await client
      .from('dishes')
      .select('kitchen_id')
      .eq('is_available', true)
      .in('kitchen_id', ids);

    if (error) {
      this.logger.error(
        `Admin kitchens available-dish lookup failed: ${error.message}`,
      );
      throw new ServiceUnavailableException('Unable to load admin kitchens.');
    }

    return new Set(
      ((data ?? []) as Array<{ kitchen_id: string | null }>)
        .map((row) => row.kitchen_id)
        .filter((id): id is string => Boolean(id)),
    );
  }

  private toKitchenListItem(
    row: AdminKitchenQueryRow,
    hasMenu: boolean,
  ): AdminKitchenListItemDto {
    const cook = Array.isArray(row.cook) ? row.cook[0] : row.cook;
    if (!cook) {
      throw new ServiceUnavailableException(
        'Admin kitchen listing returned a kitchen without a cook.',
      );
    }
    return {
      id: row.id,
      kitchenName: row.name,
      cookId: cook.id,
      chefName: cook.display_name,
      isVerified: Boolean(cook.is_verified),
      hasMenu,
      isVegetarian:
        cook.is_vegetarian === null || cook.is_vegetarian === undefined
          ? null
          : Boolean(cook.is_vegetarian),
      rating:
        cook.rating === null || cook.rating === undefined
          ? null
          : Number(cook.rating),
      reviewCount: Number(cook.review_count ?? 0),
      fromPrice:
        cook.from_price === null || cook.from_price === undefined
          ? null
          : Number(cook.from_price),
      photoUrl: cook.photo_url,
      createdAt: row.created_at,
    };
  }

  /** Escape ILIKE wildcards so user input cannot broaden the search. */
  private escapeIlikePattern(value: string): string {
    return value.replace(/\\/g, '\\\\').replace(/%/g, '\\%').replace(/_/g, '\\_');
  }

  /** Quote a PostgREST `.or()` filter value (reserved: , . : ( )). */
  private quotePostgrestFilterValue(value: string): string {
    return `"${value.replace(/"/g, '\\"')}"`;
  }

  /**
   * Narrow cleanup after a failed create: only admin-uploads/* in kitchen-photos.
   * Storage API only — does not touch DB table DELETE grants.
   */
  private async tryRemoveAdminUploadedKitchenPhoto(
    client: SupabaseClient,
    photoUrl: string | null,
  ): Promise<void> {
    const storagePath = this.extractAdminUploadStoragePath(photoUrl);
    if (!storagePath) return;
    await this.tryRemoveAdminUploadedKitchenPhotoByPath(client, storagePath);
  }

  private extractAdminUploadStoragePath(photoUrl: string | null): string | null {
    if (!photoUrl?.trim()) return null;
    try {
      const url = new URL(photoUrl.trim());
      const marker = `/storage/v1/object/public/${KITCHEN_PHOTOS_BUCKET}/`;
      const idx = url.pathname.indexOf(marker);
      if (idx < 0) return null;
      const objectPath = decodeURIComponent(
        url.pathname.slice(idx + marker.length),
      );
      if (
        !objectPath.startsWith(`${KITCHEN_PHOTO_UPLOAD_PREFIX}/`) ||
        objectPath.includes('..') ||
        objectPath.includes('\\')
      ) {
        return null;
      }
      return objectPath;
    } catch {
      return null;
    }
  }

  private async tryRemoveAdminUploadedKitchenPhotoByPath(
    client: SupabaseClient,
    storagePath: string,
  ): Promise<void> {
    if (
      !storagePath.startsWith(`${KITCHEN_PHOTO_UPLOAD_PREFIX}/`) ||
      storagePath.includes('..')
    ) {
      return;
    }
    const { error } = await client.storage
      .from(KITCHEN_PHOTOS_BUCKET)
      .remove([storagePath]);
    if (error) {
      this.logger.warn(
        `Admin kitchen photo cleanup skipped: ${error.message} path=${storagePath}`,
      );
    }
  }

  private toRangeStartIso(value: string): string {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return `${value}T00:00:00.000Z`;
    }
    const ms = Date.parse(value);
    if (Number.isNaN(ms)) {
      throw new BadRequestException('from must be a valid date');
    }
    return new Date(ms).toISOString();
  }

  private toRangeEndIso(value: string): string {
    if (/^\d{4}-\d{2}-\d{2}$/.test(value)) {
      return `${value}T23:59:59.999Z`;
    }
    const ms = Date.parse(value);
    if (Number.isNaN(ms)) {
      throw new BadRequestException('to must be a valid date');
    }
    return new Date(ms).toISOString();
  }

  private toListItem(
    row: AdminOrderListRow,
    nowMs: number,
  ): AdminOrderListItemDto {
    return {
      id: row.id,
      orderNumber: row.order_number,
      status: row.status as AdminOrderListItemDto['status'],
      paymentStatus: row.payment_status as AdminOrderListItemDto['paymentStatus'],
      priority: computeOrderPriority(row.created_at, row.status, nowMs),
      paymentProvider: this.paymentProvider(row),
      total: this.toNumber(row.total),
      currency: row.currency,
      collectorName: row.collector_name,
      kitchenId: row.kitchen_id,
      kitchenName: this.kitchenNameFromJoin(row.kitchens),
      pickupStopName: row.pickup_stop_name,
      journeyFrom: row.journey_from?.trim() || null,
      journeyTo: row.journey_to?.trim() || null,
      busNumber: row.bus_number?.trim() || null,
      customer: this.toCustomer(row.profiles),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private toDetail(
    row: AdminOrderDetailRow,
    nowMs: number,
  ): AdminOrderDetailDto {
    const items = this.mapItems(row.order_items);
    return {
      id: row.id,
      orderNumber: row.order_number,
      status: row.status as AdminOrderDetailDto['status'],
      paymentStatus: row.payment_status as AdminOrderDetailDto['paymentStatus'],
      priority: computeOrderPriority(row.created_at, row.status, nowMs),
      paymentProvider: this.paymentProvider(row),
      collectorName: row.collector_name,
      collectorPhone: row.collector_phone,
      collectionPoint: row.collection_point,
      kitchenNote: row.kitchen_note,
      pickupNote: row.pickup_note,
      kitchenId: row.kitchen_id,
      kitchenName: this.kitchenNameFromJoin(row.kitchens),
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
      items,
      itemCount: items.reduce((sum, item) => sum + item.quantity, 0),
      customer: this.toCustomer(row.profiles),
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private mapItems(
    raw: AdminOrderItemRow[] | null | undefined,
  ): AdminOrderItemDto[] {
    const rows = [...(raw ?? [])].sort((a, b) =>
      String(a.created_at ?? '').localeCompare(String(b.created_at ?? '')),
    );
    return rows.map((item) => ({
      id: item.id,
      dishId: item.dish_id,
      dishCode: item.dish_code,
      dishName: item.dish_name,
      unitPrice: this.toNumber(item.unit_price),
      quantity: item.quantity,
      lineTotal: this.toNumber(item.line_total),
    }));
  }

  private toCustomer(
    raw:
      | AdminProfileEmbed
      | AdminProfileEmbed[]
      | null
      | undefined,
  ): AdminOrderCustomerDto | null {
    const profile = Array.isArray(raw) ? raw[0] : raw;
    if (!profile?.id) return null;
    return {
      id: profile.id,
      fullName: profile.full_name?.trim() || null,
      email: profile.email?.trim() || null,
      phone: profile.phone?.trim() || null,
    };
  }

  private paymentProvider(row: {
    cashfree_order_id?: string | null;
    cashfree_cf_order_id?: string | null;
    cashfree_payment_id?: string | null;
    payment_verified_at?: string | null;
  }): 'cashfree' | null {
    if (
      row.cashfree_order_id ||
      row.cashfree_cf_order_id ||
      row.cashfree_payment_id ||
      row.payment_verified_at
    ) {
      return 'cashfree';
    }
    return null;
  }

  private toNumber(value: number | string | null | undefined): number {
    const n = Number(value ?? 0);
    return Number.isFinite(n) ? n : 0;
  }

  private kitchenNameFromJoin(
    raw: OrderMetricRow['kitchens'],
  ): string | null {
    if (!raw) return null;
    if (Array.isArray(raw)) return raw[0]?.name?.trim() || null;
    return raw.name?.trim() || null;
  }

  private async countCustomerProfiles(client: SupabaseClient): Promise<number> {
    const { data: role, error: roleError } = await client
      .from('roles')
      .select('id')
      .eq('code', 'customer')
      .maybeSingle();
    if (roleError || !role?.id) {
      return 0;
    }
    const { count, error } = await client
      .from('user_roles')
      .select('id', { count: 'exact', head: true })
      .eq('role_id', role.id);
    if (error) {
      throw new ServiceUnavailableException(
        'Unable to count registered customers.',
      );
    }
    return count ?? 0;
  }

  private async count(
    client: SupabaseClient,
    table: string,
    apply?: (query: {
      eq: (col: string, val: string) => unknown;
      gte: (col: string, val: string) => unknown;
      not: (col: string, op: string, val: string) => unknown;
    }) => unknown,
  ): Promise<number> {
    let query = client.from(table).select('id', { count: 'exact', head: true });
    if (apply) {
      query = apply(query as never) as typeof query;
    }
    const { count, error } = await query;
    if (error) {
      throw new ServiceUnavailableException(
        `Unable to load metric for ${table}.`,
      );
    }
    return count ?? 0;
  }

  private buildSalesOverview(
    rows: Array<{
      created_at: string;
      total: number | string;
      payment_status: string;
    }>,
  ): Array<{ date: string; orderCount: number; revenue: number }> {
    const days: Array<{ date: string; orderCount: number; revenue: number }> =
      [];
    for (let i = 13; i >= 0; i -= 1) {
      const date = this.istDateOffset(-i);
      days.push({ date, orderCount: 0, revenue: 0 });
    }
    const byDate = new Map(days.map((d) => [d.date, d]));
    for (const row of rows) {
      const date = this.toIstDate(row.created_at);
      const bucket = byDate.get(date);
      if (!bucket) continue;
      bucket.orderCount += 1;
      if (row.payment_status === 'paid') {
        bucket.revenue += Number(row.total ?? 0);
      }
    }
    return days.map((d) => ({
      date: d.date,
      orderCount: d.orderCount,
      revenue: Number(d.revenue.toFixed(2)),
    }));
  }

  private startOfTodayIstIso(): string {
    return `${this.istDateOffset(0)}T00:00:00+05:30`;
  }

  private daysAgoIstIso(days: number): string {
    return `${this.istDateOffset(-days)}T00:00:00+05:30`;
  }

  private istDateOffset(dayOffset: number): string {
    const now = new Date();
    const istNow = new Date(
      now.toLocaleString('en-US', { timeZone: 'Asia/Kolkata' }),
    );
    istNow.setDate(istNow.getDate() + dayOffset);
    const y = istNow.getFullYear();
    const m = String(istNow.getMonth() + 1).padStart(2, '0');
    const d = String(istNow.getDate()).padStart(2, '0');
    return `${y}-${m}-${d}`;
  }

  private toIstDate(iso: string): string {
    const date = new Date(iso);
    const parts = new Intl.DateTimeFormat('en-CA', {
      timeZone: 'Asia/Kolkata',
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
    }).formatToParts(date);
    const y = parts.find((p) => p.type === 'year')?.value ?? '1970';
    const m = parts.find((p) => p.type === 'month')?.value ?? '01';
    const d = parts.find((p) => p.type === 'day')?.value ?? '01';
    return `${y}-${m}-${d}`;
  }

  private requireAdmin(): SupabaseClient {
    if (!this.adminClient) {
      throw new ServiceUnavailableException(
        'Admin service is unavailable (Supabase service role not configured).',
      );
    }
    return this.adminClient;
  }
}
