import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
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
  createKitchenPhotoUploadClaimId,
  generateKitchenPhotoUploadToken,
  hashKitchenPhotoUploadToken,
  normalizeKitchenPhotoUploadToken,
  type KitchenPhotoUploadFile,
} from './admin-kitchen-photo-upload';
import {
  KITCHEN_PHOTO_UPLOAD_CLAIM_LEASE_SECONDS,
  KITCHEN_PHOTO_UPLOAD_CLEANUP_BATCH_SIZE,
  KITCHEN_PHOTO_UPLOAD_TTL_MS,
  KITCHEN_PHOTOS_BUCKET,
  KITCHEN_PHOTO_UPLOAD_PREFIX,
} from './admin-kitchen-photos.constants';
import type { CreateAdminDeliveryPartnerDto } from './dto/create-admin-delivery-partner.dto';
import type { CreateAdminKitchenDto } from './dto/create-admin-kitchen.dto';
import type { UpdateAdminKitchenDto } from './dto/update-admin-kitchen.dto';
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
  AdminKitchenPhotoCleanupRetryResultDto,
  AdminKitchenPhotoUploadResultDto,
  DeleteAdminKitchenResultDto,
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
  payment_method?: string | null;
  cashfree_order_id?: string | null;
  cashfree_cf_order_id?: string | null;
  cashfree_payment_id?: string | null;
  payment_verified_at?: string | null;
  payment_collected_at?: string | null;
  payment_collected_by?: string | null;
  payment_collection_source?: 'rider' | 'admin' | string | null;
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
  admin_rating?: number | string | null;
  review_count: number | string;
  from_price: number | string | null;
  photo_url: string | null;
  blurb?: string | null;
};

type AdminKitchenQueryRow = {
  id: string;
  name: string;
  tagline?: string | null;
  created_at: string;
  food_categories?: string[] | null;
  availability_start?: string | null;
  availability_end?: string | null;
  is_active?: boolean | null;
  archived_at?: string | null;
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

/** user_roles row with embedded profile (FK: user_roles.profile_id â†’ profiles.id). */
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
          'orders.status = confirmed means payment confirmed â€” not that a chef accepted the order.',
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
   * AuthGuard + AdminGuard required. Service-role only â€” never exposed to clients.
   * Persists durable ownership state (token hash only) in the database.
   */
  async uploadKitchenPhoto(
    file: KitchenPhotoUploadFile | undefined,
    adminId: string,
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

    let cleanupRegisteredObjectOnFailure = true;
    try {
      const { data: publicData } = client.storage
        .from(KITCHEN_PHOTOS_BUCKET)
        .getPublicUrl(storagePath);

      const photoUrl = publicData?.publicUrl?.trim() ?? '';
      if (
        !photoUrl.startsWith('https://') &&
        !photoUrl.startsWith('http://localhost')
      ) {
        throw new ServiceUnavailableException(
          'Upload succeeded but a usable public photo URL could not be built.',
        );
      }

      const uploadToken = generateKitchenPhotoUploadToken();
      const tokenHash = hashKitchenPhotoUploadToken(uploadToken);
      const expiresAtMs = Date.now() + KITCHEN_PHOTO_UPLOAD_TTL_MS;
      const expiresAtIso = new Date(expiresAtMs).toISOString();

      const { error: registerError } = await client.rpc(
        'admin_register_kitchen_photo_upload',
        {
          p_token_hash: tokenHash,
          p_admin_id: adminId,
          p_bucket: KITCHEN_PHOTOS_BUCKET,
          p_storage_path: storagePath,
          p_photo_url: photoUrl,
          p_expires_at: expiresAtIso,
        },
      );

      if (registerError) {
        this.logger.error(
          `Admin kitchen photo upload registration failed: ${registerError.message}`,
        );
        throw new ServiceUnavailableException(
          'Unable to register kitchen photo upload. Please try again.',
        );
      }

      cleanupRegisteredObjectOnFailure = false;
      return {
        photoUrl,
        storagePath,
        bucket: KITCHEN_PHOTOS_BUCKET,
        uploadToken,
        expiresAt: expiresAtIso,
      };
    } finally {
      if (cleanupRegisteredObjectOnFailure) {
        await this.tryRemoveStorageObject(client, KITCHEN_PHOTOS_BUCKET, storagePath);
      }
    }
  }

  /**
   * Clean up a temporary admin upload. Only the owning admin session may delete it.
   * Records durable cleanup intent before deleting the Storage object.
   * Retries are idempotent; objects are marked cleaned only after confirmed deletion/absence.
   */
  async cleanupKitchenPhoto(
    uploadToken: unknown,
    adminId: string,
  ): Promise<{ cleaned: boolean; retryable?: boolean }> {
    const client = this.requireAdmin();
    const normalizedToken = normalizeKitchenPhotoUploadToken(uploadToken);
    const tokenHash = hashKitchenPhotoUploadToken(normalizedToken);

    const request = await this.requestKitchenPhotoUploadCleanupIntent(
      client,
      tokenHash,
      adminId,
    );

    if (request.alreadyCleaned) {
      return { cleaned: true };
    }

    const deletion = await this.deleteServerRecordedStorageObject(
      client,
      request.bucket,
      request.storagePath,
    );

    if (deletion.cleaned) {
      await this.markKitchenPhotoUploadCleanupResult(
        client,
        tokenHash,
        adminId,
        true,
      );
      return { cleaned: true };
    }

    await this.markKitchenPhotoUploadCleanupResult(
      client,
      tokenHash,
      adminId,
      false,
      deletion.retryableError,
    );
    return { cleaned: false, retryable: true };
  }

  /**
   * Create a catalogue home chef (cook + kitchen). Optionally consumes a
   * server-issued photo upload token through the atomic claim/create RPC.
   */
  async createKitchen(
    body: CreateAdminKitchenDto & { photoUrl?: unknown },
    adminId?: string,
  ): Promise<AdminKitchenListItemDto> {
    const client = this.requireAdmin();
    const kitchenName = body.kitchenName.trim();
    const chefName = body.chefName.trim();
    if (kitchenName.length < 2 || chefName.length < 2) {
      throw new BadRequestException('Kitchen name and chef name are required.');
    }

    if (
      body.photoUrl !== undefined &&
      body.photoUrl !== null &&
      String(body.photoUrl).trim() !== ''
    ) {
      throw new BadRequestException(
        'Client-supplied photo URLs are not allowed.',
      );
    }
    if (
      body.rating !== undefined &&
      body.rating !== null &&
      (!Number.isFinite(body.rating) ||
        body.rating < 0 ||
        body.rating > 5 ||
        Math.round(body.rating * 10) !== body.rating * 10)
    ) {
      throw new BadRequestException(
        'Rating must be between 0 and 5 with at most one decimal place.',
      );
    }
    if (
      body.reviewCount !== undefined &&
      body.reviewCount !== null &&
      (!Number.isInteger(body.reviewCount) ||
        body.reviewCount < 0 ||
        body.reviewCount > 2_147_483_647)
    ) {
      throw new BadRequestException(
        'Review count must be a non-negative whole number.',
      );
    }
    const hasReviewSummary =
      (body.rating !== undefined && body.rating !== null) ||
      (body.reviewCount !== undefined && body.reviewCount !== null);
    const reviewSummaryArgs = {
      p_rating: body.rating ?? null,
      p_review_count: body.reviewCount ?? 0,
    };

    const description =
      (typeof body.description === 'string' && body.description.trim()
        ? body.description.trim()
        : typeof body.blurb === 'string' && body.blurb.trim()
          ? body.blurb.trim()
          : null);
    const foodCategories = Array.isArray(body.foodCategories)
      ? body.foodCategories.map((c) => String(c).trim()).filter(Boolean)
      : [];
    const availabilityStart =
      typeof body.availabilityStart === 'string' && body.availabilityStart.trim()
        ? body.availabilityStart.trim()
        : null;
    const availabilityEnd =
      typeof body.availabilityEnd === 'string' && body.availabilityEnd.trim()
        ? body.availabilityEnd.trim()
        : null;
    if ((availabilityStart == null) !== (availabilityEnd == null)) {
      throw new BadRequestException(
        'Availability start and end time must both be provided.',
      );
    }

    const uploadToken =
      typeof body.photoUploadToken === 'string' ? body.photoUploadToken.trim() : '';
    const meals = Array.isArray(body.meals) ? body.meals : [];

    if (meals.length > 0 && !adminId) {
      throw new BadRequestException('Upload ownership cannot be verified.');
    }

    const mealPayloads = meals.map((meal, index) => {
      const mealName = String(meal?.name ?? '').trim();
      const mealDescription =
        typeof meal?.description === 'string' && meal.description.trim()
          ? meal.description.trim()
          : null;
      const price = Number(meal?.price);
      const categoryCode =
        typeof meal?.categoryCode === 'string'
          ? meal.categoryCode.trim().toLowerCase()
          : '';
      const isVegetarian = meal?.isVegetarian;
      const mealPhotoToken =
        typeof meal?.photoUploadToken === 'string'
          ? meal.photoUploadToken.trim()
          : '';

      if (!mealName) {
        throw new BadRequestException(`Meal ${index + 1}: name is required.`);
      }
      if (!Number.isFinite(price) || price <= 0) {
        throw new BadRequestException(
          `Meal ${index + 1}: price must be greater than zero.`,
        );
      }
      if (!['meals', 'breakfast', 'snacks'].includes(categoryCode)) {
        throw new BadRequestException(
          `Meal ${index + 1}: food category is required.`,
        );
      }
      if (typeof isVegetarian !== 'boolean') {
        throw new BadRequestException(
          `Meal ${index + 1}: vegetarian selection is required.`,
        );
      }
      if (
        meal?.photoUrl !== undefined &&
        meal?.photoUrl !== null &&
        String(meal.photoUrl).trim() !== ''
      ) {
        throw new BadRequestException(
          `Meal ${index + 1}: client-supplied photo URLs are not allowed.`,
        );
      }

      let photoTokenHash: string | null = null;
      let photoClaimId: string | null = null;
      if (mealPhotoToken) {
        const normalizedMealToken = normalizeKitchenPhotoUploadToken(mealPhotoToken);
        photoTokenHash = hashKitchenPhotoUploadToken(normalizedMealToken);
        photoClaimId = createKitchenPhotoUploadClaimId(photoTokenHash, adminId!);
      }

      return {
        name: mealName,
        description: mealDescription,
        price,
        categoryCode,
        isVegetarian,
        photoTokenHash,
        photoClaimId,
      };
    });

    if (!uploadToken) {
      if (mealPayloads.length === 0) {
        const rpcArgs = {
          p_kitchen_name: kitchenName,
          p_chef_name: chefName,
          p_tagline: body.tagline?.trim() || null,
          p_blurb: description,
          p_offer_label: body.offerLabel?.trim() || null,
          p_offer_type: body.offerType ?? null,
          p_from_price:
            body.fromPrice === undefined || body.fromPrice === null
              ? null
              : body.fromPrice,
          p_photo_url: null,
          p_is_vegetarian:
            body.isVegetarian === undefined ? null : body.isVegetarian,
          p_food_categories: foodCategories.length > 0 ? foodCategories : null,
          p_availability_start: availabilityStart,
          p_availability_end: availabilityEnd,
          ...(hasReviewSummary ? reviewSummaryArgs : {}),
        };
        let { data, error } = await client.rpc(
          hasReviewSummary
            ? 'admin_create_home_chef_with_review_summary'
            : 'admin_create_home_chef',
          rpcArgs,
        );
        if (
          !hasReviewSummary &&
          error &&
          this.isMissingKitchenWorkflowRpcArgError(error.message)
        ) {
          const legacy = await client.rpc('admin_create_home_chef', {
            p_kitchen_name: kitchenName,
            p_chef_name: chefName,
            p_tagline: body.tagline?.trim() || null,
            p_blurb: description,
            p_offer_label: body.offerLabel?.trim() || null,
            p_offer_type: body.offerType ?? null,
            p_from_price:
              body.fromPrice === undefined || body.fromPrice === null
                ? null
                : body.fromPrice,
            p_photo_url: null,
            p_is_vegetarian:
              body.isVegetarian === undefined ? null : body.isVegetarian,
          });
          data = legacy.data;
          error = legacy.error;
        }
        if (error) {
          if (hasReviewSummary) {
            this.mapCreateHomeChefReviewSummaryError(error.message);
          }
          this.mapCreateHomeChefError(error.message);
        }
        if (!data || typeof data !== 'object') {
          throw new ServiceUnavailableException('Unable to create home chef.');
        }
        return this.mapCreatedKitchenRow(
          data as Record<string, unknown>,
          kitchenName,
          chefName,
        );
      }

      const hasMealPhotoClaims = mealPayloads.some((m) => m.photoTokenHash);
      if (hasMealPhotoClaims) {
        let rpcResult: unknown;
        let rpcError: { message: string } | null = null;
        try {
          const { data, error } = await client.rpc(
            hasReviewSummary
              ? 'admin_create_home_chef_with_meal_photo_claims_review_summary'
              : 'admin_create_home_chef_with_meal_photo_claims',
            {
              p_admin_id: adminId,
              p_kitchen_name: kitchenName,
              p_chef_name: chefName,
              p_tagline: body.tagline?.trim() || null,
              p_blurb: description,
              p_offer_label: body.offerLabel?.trim() || null,
              p_offer_type: body.offerType ?? null,
              p_from_price:
                body.fromPrice === undefined || body.fromPrice === null
                  ? null
                  : body.fromPrice,
              p_is_vegetarian:
                body.isVegetarian === undefined ? null : body.isVegetarian,
              p_food_categories: foodCategories.length > 0 ? foodCategories : null,
              p_availability_start: availabilityStart,
              p_availability_end: availabilityEnd,
              p_meals: mealPayloads,
              ...(hasReviewSummary ? reviewSummaryArgs : {}),
            },
          );
          rpcResult = data;
          rpcError = error ? { message: error.message } : null;
        } catch (err) {
          await this.cleanupMealPhotoClaimsAfterFailure(client, mealPayloads, adminId!);
          throw err;
        }
        if (rpcError) {
          await this.cleanupMealPhotoClaimsAfterFailure(client, mealPayloads, adminId!);
          if (hasReviewSummary) {
            this.mapCreateHomeChefReviewSummaryError(rpcError.message);
          }
          this.mapAtomicCreateWithPhotoError(rpcError.message);
        }
        if (!rpcResult || typeof rpcResult !== 'object') {
          await this.cleanupMealPhotoClaimsAfterFailure(client, mealPayloads, adminId!);
          throw new ServiceUnavailableException('Unable to create home chef.');
        }
        return this.mapCreatedKitchenRow(
          rpcResult as Record<string, unknown>,
          kitchenName,
          chefName,
        );
      }

      const { data, error } = await client.rpc(
        hasReviewSummary
          ? 'admin_create_home_chef_with_meals_review_summary'
          : 'admin_create_home_chef_with_meals',
        {
          p_kitchen_name: kitchenName,
          p_chef_name: chefName,
          p_tagline: body.tagline?.trim() || null,
          p_blurb: description,
          p_offer_label: body.offerLabel?.trim() || null,
          p_offer_type: body.offerType ?? null,
          p_from_price:
            body.fromPrice === undefined || body.fromPrice === null
              ? null
              : body.fromPrice,
          p_photo_url: null,
          p_is_vegetarian:
            body.isVegetarian === undefined ? null : body.isVegetarian,
          p_food_categories: foodCategories.length > 0 ? foodCategories : null,
          p_availability_start: availabilityStart,
          p_availability_end: availabilityEnd,
          p_meals: mealPayloads,
          ...(hasReviewSummary ? reviewSummaryArgs : {}),
        },
      );
      if (error) {
        if (hasReviewSummary) {
          this.mapCreateHomeChefReviewSummaryError(error.message);
        }
        this.mapCreateHomeChefError(error.message);
      }
      if (!data || typeof data !== 'object') {
        throw new ServiceUnavailableException('Unable to create home chef.');
      }
      return this.mapCreatedKitchenRow(
        data as Record<string, unknown>,
        kitchenName,
        chefName,
      );
    }

    if (!adminId) {
      throw new BadRequestException('Upload ownership cannot be verified.');
    }

    const normalizedToken = normalizeKitchenPhotoUploadToken(uploadToken);
    const tokenHash = hashKitchenPhotoUploadToken(normalizedToken);
    const claimId = createKitchenPhotoUploadClaimId(tokenHash, adminId);

    let rpcResult: unknown;
    let rpcError: { message: string } | null = null;
    try {
      if (mealPayloads.length > 0) {
        const { data, error } = await client.rpc(
          hasReviewSummary
            ? 'admin_create_home_chef_with_photo_claim_with_meals_review_summa'
            : 'admin_create_home_chef_with_photo_claim_with_meals',
          {
            p_token_hash: tokenHash,
            p_admin_id: adminId,
            p_claim_id: claimId,
            p_kitchen_name: kitchenName,
            p_chef_name: chefName,
            p_tagline: body.tagline?.trim() || null,
            p_blurb: description,
            p_offer_label: body.offerLabel?.trim() || null,
            p_offer_type: body.offerType ?? null,
            p_from_price:
              body.fromPrice === undefined || body.fromPrice === null
                ? null
                : body.fromPrice,
            p_photo_url: null,
            p_is_vegetarian:
              body.isVegetarian === undefined ? null : body.isVegetarian,
            p_food_categories: foodCategories.length > 0 ? foodCategories : null,
            p_availability_start: availabilityStart,
            p_availability_end: availabilityEnd,
            p_meals: mealPayloads,
            ...(hasReviewSummary ? reviewSummaryArgs : {}),
          },
        );
        rpcResult = data;
        rpcError = error ? { message: error.message } : null;
      } else {
        const rpcArgs = {
          p_token_hash: tokenHash,
          p_admin_id: adminId,
          p_claim_id: claimId,
          p_kitchen_name: kitchenName,
          p_chef_name: chefName,
          p_tagline: body.tagline?.trim() || null,
          p_blurb: description,
          p_offer_label: body.offerLabel?.trim() || null,
          p_offer_type: body.offerType ?? null,
          p_from_price:
            body.fromPrice === undefined || body.fromPrice === null
              ? null
              : body.fromPrice,
          p_photo_url: null,
          p_is_vegetarian:
            body.isVegetarian === undefined ? null : body.isVegetarian,
          p_food_categories: foodCategories.length > 0 ? foodCategories : null,
          p_availability_start: availabilityStart,
          p_availability_end: availabilityEnd,
          ...(hasReviewSummary ? reviewSummaryArgs : {}),
        };
        let { data, error } = await client.rpc(
          hasReviewSummary
            ? 'admin_create_home_chef_with_photo_claim_review_summary'
            : 'admin_create_home_chef_with_photo_claim',
          rpcArgs,
        );
        if (
          !hasReviewSummary &&
          error &&
          this.isMissingKitchenWorkflowRpcArgError(error.message)
        ) {
          const legacy = await client.rpc(
            'admin_create_home_chef_with_photo_claim',
            {
              p_token_hash: tokenHash,
              p_admin_id: adminId,
              p_claim_id: claimId,
              p_kitchen_name: kitchenName,
              p_chef_name: chefName,
              p_tagline: body.tagline?.trim() || null,
              p_blurb: description,
              p_offer_label: body.offerLabel?.trim() || null,
              p_offer_type: body.offerType ?? null,
              p_from_price:
                body.fromPrice === undefined || body.fromPrice === null
                  ? null
                  : body.fromPrice,
              p_photo_url: null,
              p_is_vegetarian:
                body.isVegetarian === undefined ? null : body.isVegetarian,
            },
          );
          data = legacy.data;
          error = legacy.error;
        }
        rpcResult = data;
        rpcError = error ? { message: error.message } : null;
      }
    } catch (err) {
      await this.cleanupUploadAfterAtomicCreateFailure(client, tokenHash, adminId, claimId);
      await this.cleanupMealPhotoClaimsAfterFailure(client, mealPayloads, adminId);
      throw err;
    }

    if (rpcError) {
      await this.cleanupUploadAfterAtomicCreateFailure(client, tokenHash, adminId, claimId);
      await this.cleanupMealPhotoClaimsAfterFailure(client, mealPayloads, adminId);
      if (hasReviewSummary) {
        this.mapCreateHomeChefReviewSummaryError(rpcError.message);
      }
      this.mapAtomicCreateWithPhotoError(rpcError.message);
    }

    if (!rpcResult || typeof rpcResult !== 'object') {
      await this.cleanupUploadAfterAtomicCreateFailure(client, tokenHash, adminId, claimId);
      await this.cleanupMealPhotoClaimsAfterFailure(client, mealPayloads, adminId);
      throw new ServiceUnavailableException('Unable to create home chef.');
    }

    return this.mapCreatedKitchenRow(
      rpcResult as Record<string, unknown>,
      kitchenName,
      chefName,
    );
  }

  async updateKitchen(
    kitchenId: string,
    body: UpdateAdminKitchenDto & { photoUrl?: unknown },
    adminId: string,
  ): Promise<AdminKitchenListItemDto> {
    const client = this.requireAdmin();
    if (!adminId) {
      throw new BadRequestException('Admin identity is required.');
    }
    if (
      body.photoUrl !== undefined &&
      body.photoUrl !== null &&
      String(body.photoUrl).trim() !== ''
    ) {
      throw new BadRequestException('Client-supplied photo URLs are not allowed.');
    }
    if (
      body.adminRating !== null &&
      (!Number.isFinite(body.adminRating) ||
        body.adminRating < 0 ||
        body.adminRating > 5 ||
        Math.round(body.adminRating * 10) !== body.adminRating * 10)
    ) {
      throw new BadRequestException(
        'Admin rating must be between 0 and 5 with at most one decimal place.',
      );
    }

    let photoClaim: { tokenHash: string; claimId: string } | null = null;
    if (body.photoUploadToken) {
      const uploadToken = normalizeKitchenPhotoUploadToken(body.photoUploadToken);
      const tokenHash = hashKitchenPhotoUploadToken(uploadToken);
      photoClaim = {
        tokenHash,
        claimId: createKitchenPhotoUploadClaimId(tokenHash, adminId),
      };
    }

    let data: unknown;
    let error: { message: string; code?: string } | null = null;
    let rpcStatus: number | null = null;
    try {
      const result = await client.rpc(
        'admin_update_home_chef_photo_and_rating',
        {
          p_kitchen_id: kitchenId,
          p_admin_id: adminId,
          p_admin_rating: body.adminRating,
          p_token_hash: photoClaim?.tokenHash ?? null,
          p_claim_id: photoClaim?.claimId ?? null,
        },
      );
      rpcStatus = result.status;
      data = result.data;
      error = result.error;
    } catch (caught) {
      this.logger.error(
        `Admin kitchen update outcome is unknown: ${caught instanceof Error ? caught.message : String(caught)}`,
      );
      throw new ServiceUnavailableException(
        'Update outcome is unknown. Retry the save; the photo upload is retained.',
      );
    }

    if (error) {
      const message = error.message.toLowerCase();
      if (rpcStatus === 0) {
        this.logger.error(
          `Admin kitchen update RPC transport failed: ${error.message}`,
        );
        throw new ServiceUnavailableException(
          'Update outcome is unknown. Retry the save; the photo upload is retained.',
        );
      }
      const legacyConsumedClaim = message.includes(
        'legacy consumed photo claim cannot validate the original rating',
      );
      const retryPayloadMismatch = message.includes(
        'photo update retry payload mismatch',
      );
      if (photoClaim && !retryPayloadMismatch && !legacyConsumedClaim) {
        await this.cleanupUploadAfterAtomicCreateFailure(
          client,
          photoClaim.tokenHash,
          adminId,
          photoClaim.claimId,
        );
      }
      if (legacyConsumedClaim) {
        throw new ConflictException(
          'This photo upload was already consumed before retry protection was installed. Refresh kitchen details; if the rating needs changing, edit it separately.',
        );
      }
      if (retryPayloadMismatch) {
        throw new ConflictException(
          'Photo update retry does not match the original rating. Retry the original save before changing the rating.',
        );
      }
      if (message.includes('kitchen not found')) {
        throw new NotFoundException('Kitchen not found.');
      }
      if (error.code === 'P0002') {
        throw new BadRequestException(
          'Photo upload is no longer available. Please upload the photo again.',
        );
      }
      if (message.includes('admin_rating must') || message.includes('rating')) {
        throw new BadRequestException(
          'Admin rating must be between 0 and 5 with at most one decimal place.',
        );
      }
      if (/permission denied|42501|function .* does not exist/i.test(message)) {
        this.logger.error(`Admin kitchen update RPC unavailable: ${error.message}`);
        throw new ServiceUnavailableException(
          'Home chef editing is not ready. Apply migration 600, then retry.',
        );
      }
      this.logger.error(`Admin kitchen update failed: ${error.message}`);
      throw new ServiceUnavailableException('Unable to update home chef.');
    }

    if (!data || typeof data !== 'object') {
      this.logger.error('Admin kitchen update returned no result; outcome is unknown.');
      throw new ServiceUnavailableException(
        'Update outcome is unknown. Retry the save; the photo upload is retained.',
      );
    }

    return this.mapCreatedKitchenRow(
      data as Record<string, unknown>,
      '',
      '',
    );
  }

  async setKitchenActive(
    kitchenId: string,
    isActive: boolean,
    adminId: string,
  ): Promise<{ id: string; isActive: boolean; archivedAt: string | null }> {
    const client = this.requireAdmin();
    if (!adminId) {
      throw new BadRequestException('Admin identity is required.');
    }
    if (typeof isActive !== 'boolean') {
      throw new BadRequestException('Kitchen availability must be a boolean.');
    }

    let data: unknown;
    let error: { message: string; code?: string } | null = null;
    try {
      const result = await client.rpc('admin_set_kitchen_active', {
        p_kitchen_id: kitchenId,
        p_admin_id: adminId,
        p_is_active: isActive,
      });
      data = result.data;
      error = result.error;
    } catch (caught) {
      this.logger.error(
        `Kitchen availability update failed: ${caught instanceof Error ? caught.message : String(caught)}`,
      );
      throw new ServiceUnavailableException(
        'Unable to update kitchen availability.',
      );
    }

    if (error) {
      const message = error.message;
      if (/kitchen not found/i.test(message)) {
        throw new NotFoundException('Kitchen not found.');
      }
      if (/archived kitchen/i.test(message)) {
        throw new ConflictException(
          'Archived kitchens cannot be enabled or disabled.',
        );
      }
      if (/admin authorization required/i.test(message)) {
        throw new ForbiddenException('Admin authorization is required.');
      }
      if (/function .*admin_set_kitchen_active.*does not exist/i.test(message)) {
        throw new ServiceUnavailableException(
          'Kitchen availability controls are not ready. Apply migration 20261175000000_admin_kitchen_menu_availability_controls.sql, then retry.',
        );
      }
      this.logger.error(`Kitchen availability update failed: ${message}`);
      throw new ServiceUnavailableException(
        'Unable to update kitchen availability.',
      );
    }

    if (!data || typeof data !== 'object' || Array.isArray(data)) {
      throw new ServiceUnavailableException(
        'Kitchen availability update returned an invalid response.',
      );
    }
    const status = data as Record<string, unknown>;
    if (
      status.id !== kitchenId ||
      typeof status.isActive !== 'boolean' ||
      !(
        typeof status.archivedAt === 'string' ||
        status.archivedAt === null
      )
    ) {
      throw new ServiceUnavailableException(
        'Kitchen availability update returned an invalid response.',
      );
    }
    return {
      id: status.id,
      isActive: status.isActive,
      archivedAt: status.archivedAt,
    };
  }

  private async cleanupMealPhotoClaimsAfterFailure(
    client: SupabaseClient,
    meals: Array<{ photoTokenHash: string | null; photoClaimId: string | null }>,
    adminId: string,
  ): Promise<void> {
    for (const meal of meals) {
      if (!meal.photoTokenHash || !meal.photoClaimId) continue;
      try {
        await this.cleanupUploadAfterAtomicCreateFailure(
          client,
          meal.photoTokenHash,
          adminId,
          meal.photoClaimId,
        );
      } catch {
        // Best-effort cleanup; original create error is more important.
      }
    }
  }

  private mapCreatedKitchenRow(
    row: Record<string, unknown>,
    fallbackKitchenName: string,
    fallbackChefName: string,
  ): AdminKitchenListItemDto {
    return {
      id: String(row.id),
      kitchenName: String(row.kitchenName ?? fallbackKitchenName),
      cookId: String(row.cookId),
      chefName: String(row.chefName ?? fallbackChefName),
      isVerified: row.isVerified === undefined ? false : Boolean(row.isVerified),
      hasMenu: row.hasMenu === undefined ? false : Boolean(row.hasMenu),
      isVegetarian:
        row.isVegetarian === null || row.isVegetarian === undefined
          ? null
          : Boolean(row.isVegetarian),
      rating:
        row.rating === null || row.rating === undefined
          ? null
          : Number(row.rating),
      adminRating:
        row.adminRating === null || row.adminRating === undefined
          ? null
          : Number(row.adminRating),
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
      tagline:
        typeof row.tagline === 'string' && row.tagline.trim() ? row.tagline : null,
      description:
        typeof row.description === 'string' && row.description.trim()
          ? row.description
          : null,
      foodCategories: Array.isArray(row.foodCategories)
        ? row.foodCategories.filter((c): c is string => typeof c === 'string')
        : [],
      availabilityStart:
        typeof row.availabilityStart === 'string' && row.availabilityStart.trim()
          ? row.availabilityStart
          : null,
      availabilityEnd:
        typeof row.availabilityEnd === 'string' && row.availabilityEnd.trim()
          ? row.availabilityEnd
          : null,
      isActive: row.isActive === undefined ? true : Boolean(row.isActive),
      archivedAt:
        typeof row.archivedAt === 'string' && row.archivedAt.trim()
          ? row.archivedAt
          : null,
      ...(row.alreadyCreated ? { alreadyCreated: true } : {}),
    };
  }

  private mapAtomicCreateWithPhotoError(message: string): never {
    const lower = message.toLowerCase();
    if (
      lower.includes('upload already consumed') ||
      lower.includes('already consumed')
    ) {
      throw new ConflictException('Upload token has already been used.');
    }
    if (
      lower.includes('upload consume claim mismatch') ||
      lower.includes('upload claim mismatch') ||
      lower.includes('upload not owned by admin') ||
      lower.includes('upload cannot be consumed') ||
      lower.includes('upload token expired') ||
      lower.includes('upload claim expired') ||
      lower.includes('upload not found') ||
      lower.includes('consumed upload missing kitchen reference') ||
      lower.includes('consumed upload kitchen not found')
    ) {
      throw new BadRequestException(
        'Upload token is invalid, expired, not owned by this admin, or no longer available.',
      );
    }
    // Reuse existing kitchen-create mapping (duplicate name, photo_url validation, etc.).
    this.mapCreateHomeChefError(message);
  }

  private async cleanupUploadAfterAtomicCreateFailure(
    client: SupabaseClient,
    tokenHash: string,
    adminId: string,
    claimId: string,
  ): Promise<void> {
    try {
      // Preferred for claimed uploads: release matching claim to cleanup_pending.
      const released = await client.rpc(
        'admin_release_claimed_kitchen_photo_upload_for_cleanup',
        {
          p_token_hash: tokenHash,
          p_admin_id: adminId,
          p_claim_id: claimId,
        },
      );
      if (!released.error) {
        const row = this.firstRpcRow<Record<string, unknown>>(released.data);
        const bucket = String(row?.bucket ?? KITCHEN_PHOTOS_BUCKET);
        const storagePath = String(row?.storagePath ?? row?.storage_path ?? '');
        const status = String(row?.status ?? '');
        if (status !== 'cleaned' && storagePath) {
          await this.attemptDurableKitchenPhotoCleanup(
            client,
            tokenHash,
            adminId,
            bucket,
            storagePath,
          );
        }
        return;
      }

      const releaseMsg = released.error.message.toLowerCase();
      if (
        releaseMsg.includes('already consumed') ||
        releaseMsg.includes('not owned') ||
        releaseMsg.includes('consume claim mismatch')
      ) {
        return; // Never delete a consumed/referenced or non-owned upload.
      }

      // Active or expired-claim uploads can be moved to cleanup_pending by intent RPC.
      const requested = await this.requestKitchenPhotoUploadCleanupIntent(
        client,
        tokenHash,
        adminId,
      );
      if (requested.alreadyCleaned) return;
      await this.attemptDurableKitchenPhotoCleanup(
        client,
        tokenHash,
        adminId,
        requested.bucket,
        requested.storagePath,
      );
    } catch (error) {
      // Never convert a create failure into a destructive/unsafe cleanup action.
      this.logger.warn(
        `Post-failure kitchen photo cleanup was skipped/failed: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }

  /**
   * Protected/manual maintenance retry: recover expired/expired-claim uploads and
   * process a bounded batch of durable pending cleanup records. Admin-only;
   * scope is intentionally global for temporary kitchen photo upload maintenance
   * (no client-supplied paths/URLs) and every invocation is audit-logged.
   */
  async retryPendingKitchenPhotoCleanups(
    actorAdminId?: string,
  ): Promise<AdminKitchenPhotoCleanupRetryResultDto> {
    const client = this.requireAdmin();
    const actor =
      typeof actorAdminId === 'string' && actorAdminId.trim()
        ? `${actorAdminId.slice(0, 8)}â€¦`
        : 'unknown-admin';
    this.logger.warn(
      `Manual kitchen photo cleanup maintenance retry requested actor=${actor}`,
    );

    const recovered = await this.recoverKitchenPhotoUploads(client);
    const pending = await this.listPendingKitchenPhotoUploadCleanups(client);
    const items: AdminKitchenPhotoCleanupRetryResultDto['items'] = [];
    let cleaned = 0;
    let retryableFailures = 0;

    for (const record of pending) {
      const result = await this.attemptDurableKitchenPhotoCleanup(
        client,
        record.tokenHash,
        record.adminId,
        record.bucket,
        record.storagePath,
      );
      if (result.cleaned) {
        cleaned += 1;
        items.push({ storagePath: record.storagePath, status: 'cleaned' });
      } else {
        retryableFailures += 1;
        items.push({ storagePath: record.storagePath, status: 'retryable' });
      }
    }

    const summary = {
      recovered,
      processed: pending.length,
      cleaned,
      retryableFailures,
      items,
    };
    this.logger.warn(
      `Manual kitchen photo cleanup maintenance retry completed actor=${actor} recovered=${JSON.stringify(recovered)} processed=${pending.length} cleaned=${cleaned} retryableFailures=${retryableFailures}`,
    );
    return summary;
  }

  private isMissingKitchenWorkflowRpcArgError(message: string): boolean {
    const lower = message.toLowerCase();
    return (
      (lower.includes('function') && lower.includes('does not exist')) ||
      lower.includes('could not find the function') ||
      lower.includes('p_food_categories') ||
      lower.includes('p_availability_start') ||
      lower.includes('p_availability_end')
    ) && (lower.includes('admin_create_home_chef') || lower.includes('schema cache'));
  }

  private isMissingKitchenWorkflowColumnError(
    error: { code?: string; message?: string } | null | undefined,
  ): boolean {
    const message = String(error?.message ?? '').toLowerCase();
    const code = String(error?.code ?? '');
    return (
      (code === '42703' || code === 'PGRST204' || message.includes('does not exist') || message.includes('schema cache')) &&
      [
        'food_categories',
        'availability_start',
        'availability_end',
        'is_active',
        'archived_at',
        'tagline',
        'admin_rating',
      ].some((col) =>
        message.includes(col),
      )
    );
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
      /kitchen_name is required|chef_name is required|offer_type|from_price|photo_url|availability|food_categories|rating|review_count|22023/i.test(
        message,
      )
    ) {
      throw new BadRequestException(message);
    }
    if (/permission denied|42501|function .* does not exist/i.test(message)) {
      this.logger.error(`Admin create home chef RPC unavailable: ${message}`);
      throw new ServiceUnavailableException(
        'Home chef create is not ready. Apply the required admin kitchen migrations (510/520/530/540/560 as applicable), then retry.',
      );
    }
    this.logger.error(`Admin create home chef failed: ${message}`);
    throw new ServiceUnavailableException('Unable to create home chef.');
  }

  private mapCreateHomeChefReviewSummaryError(message: string): never {
    const lower = message.toLowerCase();
    if (
      (lower.includes('function') && lower.includes('does not exist')) ||
      lower.includes('could not find the function') ||
      lower.includes('schema cache')
    ) {
      this.logger.error(`Admin kitchen review summary RPC unavailable: ${message}`);
      throw new ServiceUnavailableException(
        'Kitchen rating and review count support is not ready. Apply migration 770, then retry.',
      );
    }
    this.mapCreateHomeChefError(message);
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

    const selectWithWorkflow = `
        id,
        name,
        tagline,
        food_categories,
        availability_start,
        availability_end,
        is_active,
        archived_at,
        created_at,
        cook:cooks!inner (
          id,
          display_name,
          blurb,
          is_verified,
          is_vegetarian,
          rating,
          admin_rating,
          review_count,
          from_price,
          photo_url
        )
      `;
    const selectLegacy = `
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
      `;

    const runQuery = async (select: string) => {
      let builder = client.from('kitchens').select(select, { count: 'exact' });

      if (query.q) {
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

      return builder
        .order(query.sort, { ascending: query.order === 'asc' })
        .order('id', { ascending: true })
        .range(rangeFrom, rangeTo);
    };

    let { data, error, count } = await runQuery(selectWithWorkflow);
    if (error && this.isMissingKitchenWorkflowColumnError(error)) {
      this.logger.warn(
        'Admin kitchens workflow columns missing; falling back to legacy select.',
      );
      ({ data, error, count } = await runQuery(selectLegacy));
    }

    if (error) {
      this.logger.error(`Admin kitchens listing failed: ${error.message}`);
      throw new ServiceUnavailableException('Unable to load admin kitchens.');
    }

    const rows = (data ?? []) as unknown as AdminKitchenQueryRow[];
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
   * Securely delete or archive a kitchen. Historical references => archive.
   * Storage photo is removed only when safe (hard-deleted kitchen, no other references).
   */
  async deleteKitchen(
    kitchenId: string,
    adminId: string,
  ): Promise<DeleteAdminKitchenResultDto> {
    const client = this.requireAdmin();
    const { data, error } = await client.rpc('admin_delete_or_archive_kitchen', {
      p_kitchen_id: kitchenId,
      p_admin_id: adminId,
    });

    if (error) {
      const message = error.message ?? '';
      if (/kitchen not found|P0002/i.test(message)) {
        throw new NotFoundException('Kitchen not found.');
      }
      if (/permission denied|42501|function .* does not exist/i.test(message)) {
        this.logger.error(`Admin delete kitchen RPC unavailable: ${message}`);
        throw new ServiceUnavailableException(
          'Kitchen delete/archive is not ready. Apply migration 20261156000000_admin_home_chef_workflow_completion.sql, then retry.',
        );
      }
      this.logger.error(`Admin delete kitchen failed: ${message}`);
      throw new ServiceUnavailableException('Unable to delete or archive kitchen.');
    }

    const row = (data ?? {}) as Record<string, unknown>;
    const action = row.action === 'deleted' ? 'deleted' : 'archived';
    const photoUrl = typeof row.photoUrl === 'string' ? row.photoUrl : null;

    if (action === 'deleted' && photoUrl) {
      await this.cleanupKitchenPhotoIfUnreferenced(client, photoUrl, kitchenId);
    }

    return {
      action,
      kitchenId: String(row.kitchenId ?? kitchenId),
      kitchenName: String(row.kitchenName ?? ''),
    };
  }

  private async cleanupKitchenPhotoIfUnreferenced(
    client: ReturnType<typeof this.requireAdmin>,
    photoUrl: string,
    deletedKitchenId: string,
  ): Promise<void> {
    try {
      const { data: refs, error: refError } = await client
        .from('cooks')
        .select('id, photo_url')
        .eq('photo_url', photoUrl)
        .limit(2);
      if (refError) {
        this.logger.warn(`Kitchen photo reference check failed: ${refError.message}`);
        return;
      }
      if ((refs ?? []).length > 0) {
        return; // Still referenced by another cook/kitchen.
      }

      // Only delete known kitchen-photos/admin-uploads objects.
      const marker = `/storage/v1/object/public/${KITCHEN_PHOTOS_BUCKET}/`;
      const idx = photoUrl.indexOf(marker);
      if (idx < 0) return;
      const storagePath = photoUrl.slice(idx + marker.length);
      if (!storagePath.startsWith(`${KITCHEN_PHOTO_UPLOAD_PREFIX}/`)) return;
      if (storagePath.includes('..') || storagePath.includes('\\')) return;

      const { error: removeError } = await client.storage
        .from(KITCHEN_PHOTOS_BUCKET)
        .remove([storagePath]);
      if (removeError) {
        this.logger.warn(
          `Kitchen photo storage cleanup failed for deleted kitchen ${deletedKitchenId}: ${removeError.message}`,
        );
      }
    } catch (error) {
      this.logger.warn(
        `Kitchen photo storage cleanup skipped for deleted kitchen ${deletedKitchenId}: ${
          error instanceof Error ? error.message : 'unknown error'
        }`,
      );
    }
  }

  /**
   * Paginated admin delivery partners list (read-only).
   * Account status â‰  online presence; currentlyDelivering = active assignment.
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
   * Does not create auth accounts â€” the rider must already be signed up.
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
   * Order counts / last order date come from a batched orders query â€” no N+1.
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
     * Do not start from profiles with a reverse embed filter â€” that path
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

    const orderListSelectWithCod = `
        id,
        order_number,
        status,
        payment_status,
        payment_method,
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
        payment_collected_at,
        payment_collected_by,
        payment_collection_source,
        kitchens ( name ),
        profiles:profiles!orders_user_id_profiles_restrict_fkey ( id, full_name, email, phone )
      `;
    const orderListSelectLegacy = `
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
        profiles:profiles!orders_user_id_profiles_restrict_fkey ( id, full_name, email, phone )
      `;
    const isMissingCodColumnError = (error: { message?: string; code?: string } | null | undefined): boolean => {
      const message = (error?.message ?? '').toLowerCase();
      const code = (error?.code ?? '').toLowerCase();
      return (
        message.includes('payment_method') ||
        message.includes('payment_collected_at') ||
        message.includes('payment_collected_by') ||
        message.includes('payment_collection_source')
      ) && (message.includes('does not exist') || code === '42703' || code === 'pgrst204');
    };

    const unassignedOrderIds = query.unassigned
      ? await this.loadActiveAssignedOrderIds(client)
      : [];

    const buildListBuilder = (select: string) => {
      let builder = client
        .from('orders')
        .select(select, { count: 'exact' });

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
      if (query.paymentMethod) {
        if (query.paymentMethod === 'unknown') {
          builder = builder.is('payment_method', null);
        } else {
          builder = builder.eq('payment_method', query.paymentMethod);
        }
      }
      if (query.from) {
        builder = builder.gte('created_at', this.toRangeStartIso(query.from));
      }
      if (query.to) {
        builder = builder.lte('created_at', this.toRangeEndIso(query.to));
      }
      if (query.unassigned && unassignedOrderIds.length > 0) {
        const inList = `(${unassignedOrderIds.map((id) => `"${id}"`).join(',')})`;
        builder = builder.not('id', 'in', inList);
      }

      return builder;
    };

    const runListQuery = (select: string) => {
      const builder = buildListBuilder(select);
      if (query.sort === 'priority' || query.sort === 'priority_medium') {
        return builder
          .order('created_at', { ascending: true })
          .range(0, PRIORITY_SORT_FETCH_CAP - 1);
      }
      return builder
        .order(query.sort, { ascending: query.order === 'asc' })
        .range(rangeFrom, rangeTo);
    };

    let { data, error, count } = await runListQuery(orderListSelectWithCod);
    if (error && isMissingCodColumnError(error)) {
      if (query.paymentMethod) {
        throw new ServiceUnavailableException(
          'Payment method filtering requires migration 20261155000000_cod_orders_payment_method.sql to be applied.',
        );
      }
      ({ data, error, count } = await runListQuery(orderListSelectLegacy));
    }

    if (error) {
      throw new ServiceUnavailableException('Unable to load admin orders.');
    }

    // Priority is computed from created_at vs now â€” sort in memory so High/Low
    // bands and oldest-within-band stay correct across pages (no stored column).
    if (query.sort === 'priority' || query.sort === 'priority_medium') {
      const total = count ?? 0;
      const mapped = ((data ?? []) as unknown as AdminOrderListRow[]).map((row) =>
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

    const total = count ?? 0;
    const items = ((data ?? []) as unknown as AdminOrderListRow[]).map((row) =>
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

    const orderDetailSelectWithCod = `
        id,
        order_number,
        user_id,
        status,
        payment_status,
        payment_method,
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
        payment_collected_at,
        payment_collected_by,
        payment_collection_source,
        kitchens ( name ),
        profiles:profiles!orders_user_id_profiles_restrict_fkey ( id, full_name, email, phone ),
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
      `;
    const orderDetailSelectLegacy = `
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
        profiles:profiles!orders_user_id_profiles_restrict_fkey ( id, full_name, email, phone ),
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
      `;
    const isMissingCodColumnError = (err: { message?: string; code?: string } | null | undefined): boolean => {
      const message = (err?.message ?? '').toLowerCase();
      const code = (err?.code ?? '').toLowerCase();
      return (
        message.includes('payment_method') ||
        message.includes('payment_collected_at') ||
        message.includes('payment_collected_by') ||
        message.includes('payment_collection_source')
      ) && (message.includes('does not exist') || code === '42703' || code === 'pgrst204');
    };

    let { data, error } = await client
      .from('orders')
      .select(orderDetailSelectWithCod)
      .eq('id', orderId)
      .maybeSingle();

    if (error && isMissingCodColumnError(error)) {
      ({ data, error } = await client
        .from('orders')
        .select(orderDetailSelectLegacy)
        .eq('id', orderId)
        .maybeSingle());
    }

    if (error) {
      throw new ServiceUnavailableException('Unable to load order detail.');
    }
    if (!data) {
      throw new NotFoundException('Order not found');
    }

    return this.toDetail(data as AdminOrderDetailRow, Date.now());
  }

  async confirmCodCollection(
    orderId: string,
    actorUserId: string,
    source: 'admin' | 'rider' = 'admin',
  ): Promise<{
    applied: boolean;
    orderId: string;
    paymentStatus: string;
    alreadyCollected: boolean;
    paymentCollectedAt: string | null;
    paymentCollectedBy: string | null;
    paymentCollectionSource: string | null;
  }> {
    const client = this.requireAdmin();
    const { data, error } = await client.rpc('order_confirm_cod_collection', {
      p_order_id: orderId,
      p_actor_user_id: actorUserId,
      p_source: source,
    });

    if (error) {
      this.throwCodCollectionError(error.message);
    }

    const row = Array.isArray(data) ? data[0] : data;
    if (!row?.order_id) {
      throw new ServiceUnavailableException(
        'COD collection confirmation did not return a result.',
      );
    }

    return {
      applied: Boolean(row.applied),
      orderId: row.order_id as string,
      paymentStatus: String(row.payment_status ?? 'pending'),
      alreadyCollected: Boolean(row.already_collected),
      paymentCollectedAt: (row.payment_collected_at as string | null) ?? null,
      paymentCollectedBy: (row.payment_collected_by as string | null) ?? null,
      paymentCollectionSource:
        (row.payment_collection_source as string | null) ?? null,
    };
  }

  private throwCodCollectionError(message: string): never {
    const lower = message.toLowerCase();
    if (lower.includes('order not found')) {
      throw new NotFoundException('Order not found');
    }
    if (
      lower.includes('authorization required') ||
      lower.includes('assigned rider authorization')
    ) {
      throw new ForbiddenException(
        'You are not authorized to confirm cash collection for this order.',
      );
    }
    if (lower.includes('not cash_on_delivery')) {
      throw new ConflictException('This order is not a Cash on Delivery order.');
    }
    if (lower.includes('cancelled cod order')) {
      throw new ConflictException(
        'Cancelled Cash on Delivery orders cannot be collected.',
      );
    }
    if (
      lower.includes('already paid without collection audit') ||
      lower.includes('not eligible for cash collection')
    ) {
      throw new ConflictException('This COD order is not eligible for collection.');
    }
    if (lower.includes('order_confirm_cod_collection') || lower.includes('does not exist')) {
      throw new ServiceUnavailableException(
        'COD collection RPC is missing. Apply migration 20261155000000_cod_orders_payment_method.sql, then retry.',
      );
    }
    throw new ServiceUnavailableException('Unable to confirm COD cash collection.');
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
      paymentMethod: raw.paymentMethod,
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
   * One dishes query for the current page â€” not N+1, not cooks.has_menu.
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
      adminRating:
        cook.admin_rating === null || cook.admin_rating === undefined
          ? null
          : Number(cook.admin_rating),
      reviewCount: Number(cook.review_count ?? 0),
      fromPrice:
        cook.from_price === null || cook.from_price === undefined
          ? null
          : Number(cook.from_price),
      photoUrl: cook.photo_url,
      createdAt: row.created_at,
      tagline: row.tagline ?? null,
      description: cook.blurb ?? null,
      foodCategories: Array.isArray(row.food_categories) ? row.food_categories : [],
      availabilityStart: row.availability_start ?? null,
      availabilityEnd: row.availability_end ?? null,
      isActive: row.is_active === undefined || row.is_active === null ? true : Boolean(row.is_active),
      archivedAt: row.archived_at ?? null,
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

  private async requestKitchenPhotoUploadCleanupIntent(
    client: SupabaseClient,
    tokenHash: string,
    adminId: string,
  ): Promise<{
    bucket: string;
    storagePath: string;
    alreadyCleaned: boolean;
  }> {
    const { data, error } = await client.rpc(
      'admin_request_kitchen_photo_upload_cleanup',
      { p_token_hash: tokenHash, p_admin_id: adminId },
    );
    if (error) {
      this.throwKitchenPhotoUploadRpcError(error.message, 'cleanup');
    }
    const row = this.firstRpcRow<Record<string, unknown>>(data);
    if (!row) {
      throw new BadRequestException(
        'Upload token is invalid, expired, not owned by this admin, or no longer available.',
      );
    }
    const bucket = String(row.bucket ?? KITCHEN_PHOTOS_BUCKET);
    const storagePath = String(row.storagePath ?? row.storage_path ?? '');
    const status = String(row.status ?? '');
    if (
      bucket !== KITCHEN_PHOTOS_BUCKET ||
      !storagePath.startsWith(`${KITCHEN_PHOTO_UPLOAD_PREFIX}/`) ||
      storagePath.includes('..') ||
      storagePath.includes('\\')
    ) {
      throw new ServiceUnavailableException(
        'Stored upload record is invalid and cannot be cleaned safely.',
      );
    }
    return { bucket, storagePath, alreadyCleaned: status === 'cleaned' };
  }

  private async deleteServerRecordedStorageObject(
    client: SupabaseClient,
    bucket: string,
    storagePath: string,
  ): Promise<{ cleaned: boolean; retryableError?: string }> {
    if (
      bucket !== KITCHEN_PHOTOS_BUCKET ||
      !storagePath.startsWith(`${KITCHEN_PHOTO_UPLOAD_PREFIX}/`) ||
      storagePath.includes('..') ||
      storagePath.includes('\\')
    ) {
      return {
        cleaned: false,
        retryableError:
          'Refusing to delete outside the allowed temporary upload prefix.',
      };
    }

    const { data, error } = await client.storage.from(bucket).remove([storagePath]);
    if (error) {
      const message = error.message ?? 'Storage delete failed';
      if (this.isStorageObjectAlreadyAbsentMessage(message)) {
        return { cleaned: true };
      }
      this.logger.warn(
        `Temporary kitchen photo cleanup failed for ${storagePath}: ${message}`,
      );
      return { cleaned: false, retryableError: message };
    }

    if (Array.isArray(data) && data.length === 0) {
      return { cleaned: true };
    }

    return { cleaned: true };
  }

  private isStorageObjectAlreadyAbsentMessage(message: string): boolean {
    const lower = message.toLowerCase();
    return (
      lower.includes('not found') ||
      lower.includes('no such') ||
      lower.includes('does not exist') ||
      lower.includes('object not found') ||
      lower.includes('404')
    );
  }

  private async markKitchenPhotoUploadCleanupResult(
    client: SupabaseClient,
    tokenHash: string,
    adminId: string,
    cleaned: boolean,
    errorMessage?: string,
  ): Promise<void> {
    const { error } = await client.rpc(
      'admin_mark_kitchen_photo_upload_cleanup_result',
      {
        p_token_hash: tokenHash,
        p_admin_id: adminId,
        p_cleaned: cleaned,
        p_error: errorMessage?.slice(0, 500) ?? null,
      },
    );
    if (error) {
      this.logger.warn(
        `Unable to record kitchen photo cleanup result: ${error.message}`,
      );
    }
  }

  private async attemptDurableKitchenPhotoCleanup(
    client: SupabaseClient,
    tokenHash: string,
    adminId: string,
    bucket: string,
    storagePath: string,
  ): Promise<{ cleaned: boolean }> {
    const deletion = await this.deleteServerRecordedStorageObject(
      client,
      bucket,
      storagePath,
    );
    await this.markKitchenPhotoUploadCleanupResult(
      client,
      tokenHash,
      adminId,
      deletion.cleaned,
      deletion.retryableError,
    );
    return { cleaned: deletion.cleaned };
  }

  private async claimKitchenPhotoUploadForCreate(
    client: SupabaseClient,
    uploadToken: string,
    adminId: string,
  ): Promise<{
    tokenHash: string;
    adminId: string;
    claimId: string;
    bucket: string;
    storagePath: string;
    photoUrl: string;
  }> {
    const normalizedToken = normalizeKitchenPhotoUploadToken(uploadToken);
    const tokenHash = hashKitchenPhotoUploadToken(normalizedToken);
    const claimId = createKitchenPhotoUploadClaimId(tokenHash, adminId);
    const { data, error } = await client.rpc('admin_claim_kitchen_photo_upload', {
      p_token_hash: tokenHash,
      p_admin_id: adminId,
      p_claim_id: claimId,
      p_claim_lease_seconds: KITCHEN_PHOTO_UPLOAD_CLAIM_LEASE_SECONDS,
    });
    if (error) {
      this.throwKitchenPhotoUploadRpcError(error.message, 'claim');
    }
    const row = this.firstRpcRow<Record<string, unknown>>(data);
    if (!row) {
      throw new BadRequestException(
        'Upload token is invalid, expired, not owned by this admin, or no longer available.',
      );
    }
    const bucket = String(row.bucket ?? '');
    const storagePath = String(row.storagePath ?? row.storage_path ?? '');
    const photoUrl = String(row.photoUrl ?? row.photo_url ?? '');
    const resolvedClaimId = String(row.claimId ?? row.claim_id ?? claimId);
    if (
      bucket !== KITCHEN_PHOTOS_BUCKET ||
      !storagePath.startsWith(`${KITCHEN_PHOTO_UPLOAD_PREFIX}/`) ||
      storagePath.includes('..') ||
      storagePath.includes('\\') ||
      !photoUrl
    ) {
      throw new ServiceUnavailableException(
        'Stored upload record is invalid and cannot be used safely.',
      );
    }
    return { tokenHash, adminId, claimId: resolvedClaimId, bucket, storagePath, photoUrl };
  }

  private async consumeClaimedKitchenPhotoUpload(
    client: SupabaseClient,
    tokenHash: string,
    adminId: string,
    claimId: string,
    kitchenId: string | null,
  ): Promise<void> {
    const { data, error } = await client.rpc(
      'admin_consume_kitchen_photo_upload',
      {
        p_token_hash: tokenHash,
        p_admin_id: adminId,
        p_claim_id: claimId,
        p_kitchen_id: kitchenId,
      },
    );
    if (error) {
      this.logger.error(
        `Failed to consume claimed kitchen photo upload: ${error.message}`,
      );
      throw new ServiceUnavailableException(
        'Kitchen was created but photo ownership could not be finalized. Please contact support.',
      );
    }
    if (!this.firstRpcRow(data)) {
      this.logger.error(
        'Failed to consume claimed kitchen photo upload: no row returned',
      );
      throw new ServiceUnavailableException(
        'Kitchen was created but photo ownership could not be finalized. Please contact support.',
      );
    }
  }

  private async releaseClaimedKitchenPhotoUploadForCleanup(
    client: SupabaseClient,
    claim: { tokenHash: string; adminId: string; claimId: string },
  ): Promise<void> {
    const { error } = await client.rpc(
      'admin_release_claimed_kitchen_photo_upload_for_cleanup',
      {
        p_token_hash: claim.tokenHash,
        p_admin_id: claim.adminId,
        p_claim_id: claim.claimId,
      },
    );
    if (error) {
      this.logger.warn(
        `Failed to release claimed kitchen photo upload for cleanup: ${error.message}`,
      );
    }
  }

  private async recoverKitchenPhotoUploads(
    client: SupabaseClient,
  ): Promise<{
    expiredActiveMovedToCleanupPending: number;
    expiredClaimsMovedToCleanupPending: number;
  }> {
    const { data, error } = await client.rpc(
      'admin_recover_kitchen_photo_uploads',
      { p_limit: KITCHEN_PHOTO_UPLOAD_CLEANUP_BATCH_SIZE },
    );
    if (error) {
      this.logger.warn(`Kitchen photo upload recovery failed: ${error.message}`);
      return {
        expiredActiveMovedToCleanupPending: 0,
        expiredClaimsMovedToCleanupPending: 0,
      };
    }
    const row = this.firstRpcRow<Record<string, unknown>>(data) ?? {};
    return {
      expiredActiveMovedToCleanupPending: Number(
        row.expiredActiveMovedToCleanupPending ?? 0,
      ),
      expiredClaimsMovedToCleanupPending: Number(
        row.expiredClaimsMovedToCleanupPending ?? 0,
      ),
    };
  }

  private async listPendingKitchenPhotoUploadCleanups(
    client: SupabaseClient,
  ): Promise<
    Array<{
      tokenHash: string;
      adminId: string;
      bucket: string;
      storagePath: string;
    }>
  > {
    const { data, error } = await client.rpc(
      'admin_list_pending_kitchen_photo_upload_cleanups',
      { p_limit: KITCHEN_PHOTO_UPLOAD_CLEANUP_BATCH_SIZE },
    );
    if (error) {
      this.logger.error(
        `Failed to list pending kitchen photo upload cleanups: ${error.message}`,
      );
      throw new ServiceUnavailableException(
        'Unable to process pending photo cleanup requests.',
      );
    }
    const rows = Array.isArray(data)
      ? (data as Record<string, unknown>[])
      : data && typeof data === 'object' && Array.isArray((data as any).items)
        ? ((data as any).items as Record<string, unknown>[])
        : [];
    return rows
      .map((row) => ({
        tokenHash: String(row.tokenHash ?? row.token_hash ?? ''),
        adminId: String(row.adminId ?? row.admin_id ?? ''),
        bucket: String(row.bucket ?? ''),
        storagePath: String(row.storagePath ?? row.storage_path ?? ''),
      }))
      .filter(
        (row) =>
          row.tokenHash &&
          row.adminId &&
          row.bucket === KITCHEN_PHOTOS_BUCKET &&
          row.storagePath.startsWith(`${KITCHEN_PHOTO_UPLOAD_PREFIX}/`),
      );
  }

  private async tryRemoveStorageObject(
    client: SupabaseClient,
    bucket: string,
    storagePath: string,
  ): Promise<void> {
    try {
      await this.deleteServerRecordedStorageObject(client, bucket, storagePath);
    } catch (err) {
      this.logger.warn(
        `Best-effort storage removal failed for ${storagePath}: ${err instanceof Error ? err.message : String(err)}`,
      );
    }
  }

  private firstRpcRow<T>(data: unknown): T | null {
    if (Array.isArray(data)) {
      return (data[0] as T | undefined) ?? null;
    }
    if (data && typeof data === 'object') {
      return data as T;
    }
    return null;
  }

  private throwKitchenPhotoUploadRpcError(
    message: string,
    operation: string,
  ): never {
    const lower = message.toLowerCase();
    if (
      lower.includes('admin_id_mismatch') ||
      lower.includes('token_hash_required') ||
      lower.includes('admin_id_required') ||
      lower.includes('claim_id_required') ||
      lower.includes('bucket_required') ||
      lower.includes('storage_path_required') ||
      lower.includes('photo_url_required') ||
      lower.includes('expires_at_required') ||
      lower.includes('not owned')
    ) {
      throw new BadRequestException('Upload request is invalid.');
    }
    if (lower.includes('consumed')) {
      throw new ConflictException('Upload token has already been used.');
    }
    this.logger.warn(
      `Kitchen photo upload ${operation} RPC failed: ${message}`,
    );
    throw new BadRequestException(
      'Upload token is invalid, expired, not owned by this admin, or no longer available.',
    );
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
      paymentMethod: this.paymentMethod(row),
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
      paymentMethod: this.paymentMethod(row),
      paymentCollectedAt: row.payment_collected_at ?? null,
      paymentCollectedBy: row.payment_collected_by ?? null,
      paymentCollectionSource: (row.payment_collection_source as 'rider' | 'admin' | null) ?? null,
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

  private paymentMethod(row: AdminOrderPaymentRefs): string | null {
    const normalized = row.payment_method?.trim().toLowerCase();
    return normalized ? normalized : null;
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
