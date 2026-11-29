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
import type {
  AdminPromotionDto,
  AdminPromotionListResponseDto,
  AdminPromotionMetricsDto,
  AdminPromotionStatus,
} from './admin-promotions.types';
import type {
  CreateAdminPromotionDto,
  ListAdminPromotionsQueryDto,
  UpdateAdminPromotionDto,
} from './dto/admin-promotions.dto';

type PromotionDatabaseRow = {
  id: string;
  name: string;
  description: string | null;
  promotion_type: string;
  discount_type: string;
  discount_value: number | string;
  maximum_discount_cap: number | string | null;
  target_audience: string;
  starts_at: string;
  ends_at: string;
  is_enabled: boolean;
  overall_usage_limit: number | null;
  per_customer_usage_limit: number | null;
  archived_at: string | null;
  created_at: string;
  updated_at: string;
};

type CouponCodeDatabaseRow = {
  canonical_code: string;
  created_at: string;
  retired_at: string | null;
};

type PromotionMutation = {
  name: string;
  description: string | null;
  promotionType: 'coupon' | 'automatic';
  couponCode: string | null;
  discountType: 'percentage' | 'fixed_amount';
  discountValue: number;
  maximumDiscountCap: number | null;
  targetAudience: 'all' | 'new' | 'existing';
  startsAt: string;
  endsAt: string;
  isEnabled: boolean;
  overallUsageLimit: number | null;
  perCustomerUsageLimit: number | null;
};

const PROMOTION_SELECT = [
  'id',
  'name',
  'description',
  'promotion_type',
  'discount_type',
  'discount_value',
  'maximum_discount_cap',
  'target_audience',
  'starts_at',
  'ends_at',
  'is_enabled',
  'overall_usage_limit',
  'per_customer_usage_limit',
  'archived_at',
  'created_at',
  'updated_at',
].join(', ');

const HAS_TIME_ZONE = /(?:Z|[+-]\d{2}:\d{2})$/i;

@Injectable()
export class AdminPromotionsService {
  constructor(
    @Inject(SUPABASE_ADMIN_CLIENT)
    private readonly adminClient: SupabaseClient | null,
  ) {}

  async listPromotions(
    actorProfileId: string,
    query: ListAdminPromotionsQueryDto,
  ): Promise<AdminPromotionListResponseDto> {
    const client = this.requireAdmin();
    const { data, error } = await client.rpc('admin_promotions_list', {
      p_actor_profile_id: actorProfileId,
      p_search: query.search?.trim() || null,
      p_status: query.status ?? null,
      p_promotion_type: query.promotionType ?? null,
      p_discount_type: query.discountType ?? null,
      p_target_audience: query.targetAudience ?? null,
      p_include_archived: query.includeArchived ?? false,
      p_page: query.page ?? 1,
      p_page_size: query.pageSize ?? 20,
    });

    if (error) this.throwDatabaseError(error, 'Unable to load promotions.');
    if (!data || typeof data !== 'object') {
      throw new ServiceUnavailableException(
        'Promotion list did not return a valid response.',
      );
    }
    return data as AdminPromotionListResponseDto;
  }

  async getPromotion(
    promotionId: string,
  ): Promise<AdminPromotionDto> {
    const client = this.requireAdmin();
    const { data, error } = await client
      .from('promotions')
      .select(PROMOTION_SELECT)
      .eq('id', promotionId)
      .maybeSingle();

    if (error) this.throwDatabaseError(error, 'Unable to load promotion.');
    if (!data) throw new NotFoundException('Promotion not found.');

    const row = data as unknown as PromotionDatabaseRow;
    const { data: codeRows, error: codeError } = await client
      .from('promotion_coupon_codes')
      .select('canonical_code, created_at, retired_at')
      .eq('promotion_id', promotionId)
      .order('created_at', { ascending: true })
      .order('id', { ascending: true });

    if (codeError) {
      this.throwDatabaseError(codeError, 'Unable to load coupon history.');
    }
    return this.mapPromotion(
      row,
      (codeRows ?? []) as unknown as CouponCodeDatabaseRow[],
    );
  }

  async getMetrics(): Promise<AdminPromotionMetricsDto> {
    const client = this.requireAdmin();
    const now = new Date().toISOString();
    const [total, active, scheduled, expired] = await Promise.all([
      this.countPromotions(client, 'total', now),
      this.countPromotions(client, 'active', now),
      this.countPromotions(client, 'scheduled', now),
      this.countPromotions(client, 'expired', now),
    ]);
    return { total, active, scheduled, expired };
  }

  async createPromotion(
    actorProfileId: string,
    dto: CreateAdminPromotionDto,
  ): Promise<AdminPromotionDto> {
    const input = this.validatePromotionInput(dto);
    if (input.isEnabled && Date.parse(input.endsAt) <= Date.now()) {
      throw new BadRequestException('An ended promotion cannot be enabled.');
    }
    const { data, error } = await this.requireAdmin().rpc(
      'admin_promotions_create',
      this.mutationRpcArgs(actorProfileId, input),
    );
    if (error) this.throwDatabaseError(error, 'Unable to create promotion.');
    return this.requireRpcPromotion(data);
  }

  async updatePromotion(
    actorProfileId: string,
    promotionId: string,
    dto: UpdateAdminPromotionDto,
  ): Promise<AdminPromotionDto> {
    if (!Object.values(dto).some((value) => value !== undefined)) {
      throw new BadRequestException('At least one promotion field is required.');
    }

    const current = await this.getPromotion(promotionId);
    if (current.archivedAt) {
      throw new ConflictException('Archived promotions cannot be edited.');
    }

    const merged = this.mergePromotionInput(current, dto);
    const input = this.validatePromotionInput(merged);
    const { data, error } = await this.requireAdmin().rpc(
      'admin_promotions_update',
      {
        p_actor_profile_id: actorProfileId,
        p_promotion_id: promotionId,
        p_expected_updated_at: current.updatedAt,
        ...this.mutationRpcArgs(actorProfileId, input),
      },
    );
    if (error) this.throwDatabaseError(error, 'Unable to update promotion.');
    return this.requireRpcPromotion(data);
  }

  async enablePromotion(
    actorProfileId: string,
    promotionId: string,
  ): Promise<AdminPromotionDto> {
    return this.runPromotionAction(
      'admin_promotions_enable',
      actorProfileId,
      promotionId,
      'Unable to enable promotion.',
    );
  }

  async disablePromotion(
    actorProfileId: string,
    promotionId: string,
  ): Promise<AdminPromotionDto> {
    return this.runPromotionAction(
      'admin_promotions_disable',
      actorProfileId,
      promotionId,
      'Unable to disable promotion.',
    );
  }

  async archivePromotion(
    actorProfileId: string,
    promotionId: string,
  ): Promise<AdminPromotionDto> {
    return this.runPromotionAction(
      'admin_promotions_archive',
      actorProfileId,
      promotionId,
      'Unable to archive promotion.',
    );
  }

  private async runPromotionAction(
    rpcName:
      | 'admin_promotions_enable'
      | 'admin_promotions_disable'
      | 'admin_promotions_archive',
    actorProfileId: string,
    promotionId: string,
    fallback: string,
  ): Promise<AdminPromotionDto> {
    const { data, error } = await this.requireAdmin().rpc(rpcName, {
      p_actor_profile_id: actorProfileId,
      p_promotion_id: promotionId,
    });
    if (error) this.throwDatabaseError(error, fallback);
    return this.requireRpcPromotion(data);
  }

  private async countPromotions(
    client: SupabaseClient,
    kind: 'total' | 'active' | 'scheduled' | 'expired',
    now: string,
  ): Promise<number> {
    let query = client
      .from('promotions')
      .select('id', { count: 'exact', head: true })
      .is('archived_at', null);

    if (kind === 'active') {
      query = query
        .eq('is_enabled', true)
        .lte('starts_at', now)
        .gt('ends_at', now);
    } else if (kind === 'scheduled') {
      query = query
        .eq('is_enabled', true)
        .gt('starts_at', now)
        .gt('ends_at', now);
    } else if (kind === 'expired') {
      query = query.lte('ends_at', now);
    }

    const { count, error } = await query;
    if (error) this.throwDatabaseError(error, 'Unable to load promotion metrics.');
    return count ?? 0;
  }

  private mergePromotionInput(
    current: AdminPromotionDto,
    dto: UpdateAdminPromotionDto,
  ): PromotionMutation {
    const promotionType = dto.promotionType ?? current.promotionType;
    const couponCode =
      dto.couponCode !== undefined
        ? dto.couponCode
        : promotionType === 'automatic'
          ? null
          : current.couponCode;

    return {
      name: dto.name ?? current.name,
      description:
        dto.description !== undefined ? dto.description : current.description,
      promotionType,
      couponCode,
      discountType: dto.discountType ?? current.discountType,
      discountValue: dto.discountValue ?? current.discountValue,
      maximumDiscountCap:
        dto.maximumDiscountCap !== undefined
          ? dto.maximumDiscountCap
          : current.maximumDiscountCap,
      targetAudience: dto.targetAudience ?? current.targetAudience,
      startsAt: dto.startsAt ?? current.startsAt,
      endsAt: dto.endsAt ?? current.endsAt,
      isEnabled: dto.isEnabled ?? current.isEnabled,
      overallUsageLimit:
        dto.overallUsageLimit !== undefined
          ? dto.overallUsageLimit
          : current.overallUsageLimit,
      perCustomerUsageLimit:
        dto.perCustomerUsageLimit !== undefined
          ? dto.perCustomerUsageLimit
          : current.perCustomerUsageLimit,
    };
  }

  private validatePromotionInput(
    input: CreateAdminPromotionDto | PromotionMutation,
  ): PromotionMutation {
    const name = input.name?.trim();
    const description = input.description?.trim() || null;
    const couponCode = input.couponCode?.trim().toUpperCase() || null;

    if (!name || name.length > 120) {
      throw new BadRequestException('Name must contain 1 to 120 characters.');
    }
    if (description && description.length > 1000) {
      throw new BadRequestException('Description cannot exceed 1000 characters.');
    }
    if (
      input.promotionType !== 'coupon' &&
      input.promotionType !== 'automatic'
    ) {
      throw new BadRequestException('Promotion type is invalid.');
    }
    if (
      input.discountType !== 'percentage' &&
      input.discountType !== 'fixed_amount'
    ) {
      throw new BadRequestException('Discount type is invalid.');
    }
    if (
      input.targetAudience !== 'all' &&
      input.targetAudience !== 'new' &&
      input.targetAudience !== 'existing'
    ) {
      throw new BadRequestException('Target audience is invalid.');
    }
    if (
      !Number.isFinite(input.discountValue) ||
      input.discountValue <= 0 ||
      (input.discountType === 'percentage' && input.discountValue > 100) ||
      !this.hasAtMostTwoDecimals(input.discountValue)
    ) {
      throw new BadRequestException('Discount value is invalid.');
    }
    if (
      input.maximumDiscountCap !== null &&
      input.maximumDiscountCap !== undefined &&
      (!Number.isFinite(input.maximumDiscountCap) ||
        input.maximumDiscountCap <= 0 ||
        !this.hasAtMostTwoDecimals(input.maximumDiscountCap) ||
        input.discountType !== 'percentage')
    ) {
      throw new BadRequestException(
        'Maximum discount cap must be a positive amount and is only valid for percentage discounts.',
      );
    }
    if (
      input.overallUsageLimit !== null &&
      input.overallUsageLimit !== undefined &&
      (!Number.isInteger(input.overallUsageLimit) ||
        input.overallUsageLimit <= 0)
    ) {
      throw new BadRequestException(
        'Overall usage limit must be a positive whole number or unlimited.',
      );
    }
    if (
      input.perCustomerUsageLimit !== null &&
      input.perCustomerUsageLimit !== undefined &&
      (!Number.isInteger(input.perCustomerUsageLimit) ||
        input.perCustomerUsageLimit <= 0)
    ) {
      throw new BadRequestException(
        'Per-customer usage limit must be a positive whole number or unlimited.',
      );
    }
    if (input.promotionType === 'coupon') {
      if (!couponCode || !/^[A-Z0-9-]{1,40}$/.test(couponCode)) {
        throw new BadRequestException(
          'Coupon promotions require a code using letters, numbers, and hyphens.',
        );
      }
    } else if (couponCode) {
      throw new BadRequestException(
        'Automatic promotions cannot have a coupon code.',
      );
    }
    if (
      !HAS_TIME_ZONE.test(input.startsAt) ||
      !HAS_TIME_ZONE.test(input.endsAt) ||
      !Number.isFinite(Date.parse(input.startsAt)) ||
      !Number.isFinite(Date.parse(input.endsAt)) ||
      Date.parse(input.startsAt) >= Date.parse(input.endsAt)
    ) {
      throw new BadRequestException(
        'Start and end dates must include a timezone, and the end must be after the start.',
      );
    }
    if (typeof input.isEnabled !== 'boolean') {
      throw new BadRequestException('Enabled state is required.');
    }

    return {
      name,
      description,
      promotionType: input.promotionType,
      couponCode,
      discountType: input.discountType,
      discountValue: input.discountValue,
      maximumDiscountCap: input.maximumDiscountCap ?? null,
      targetAudience: input.targetAudience,
      startsAt: new Date(input.startsAt).toISOString(),
      endsAt: new Date(input.endsAt).toISOString(),
      isEnabled: input.isEnabled,
      overallUsageLimit: input.overallUsageLimit ?? null,
      perCustomerUsageLimit: input.perCustomerUsageLimit ?? null,
    };
  }

  private mutationRpcArgs(
    actorProfileId: string,
    input: PromotionMutation,
  ): Record<string, unknown> {
    return {
      p_actor_profile_id: actorProfileId,
      p_name: input.name,
      p_description: input.description,
      p_promotion_type: input.promotionType,
      p_coupon_code: input.couponCode,
      p_discount_type: input.discountType,
      p_discount_value: input.discountValue,
      p_maximum_discount_cap: input.maximumDiscountCap,
      p_target_audience: input.targetAudience,
      p_starts_at: input.startsAt,
      p_ends_at: input.endsAt,
      p_is_enabled: input.isEnabled,
      p_overall_usage_limit: input.overallUsageLimit,
      p_per_customer_usage_limit: input.perCustomerUsageLimit,
    };
  }

  private mapPromotion(
    row: PromotionDatabaseRow,
    codes: CouponCodeDatabaseRow[],
  ): AdminPromotionDto {
    const currentCode = codes.find((code) => code.retired_at === null)?.canonical_code ?? null;
    const now = Date.now();
    let status: AdminPromotionStatus;
    if (row.archived_at) status = 'archived';
    else if (Date.parse(row.ends_at) <= now) status = 'expired';
    else if (!row.is_enabled) status = 'draft';
    else if (Date.parse(row.starts_at) > now) status = 'scheduled';
    else status = 'active';

    return {
      id: row.id,
      name: row.name,
      description: row.description,
      promotionType: row.promotion_type as AdminPromotionDto['promotionType'],
      couponCode: currentCode,
      couponCodeHistory: codes.map((code) => ({
        code: code.canonical_code,
        createdAt: code.created_at,
        retiredAt: code.retired_at,
      })),
      discountType: row.discount_type as AdminPromotionDto['discountType'],
      discountValue: this.toNumber(row.discount_value),
      maximumDiscountCap:
        row.maximum_discount_cap === null
          ? null
          : this.toNumber(row.maximum_discount_cap),
      targetAudience: row.target_audience as AdminPromotionDto['targetAudience'],
      startsAt: row.starts_at,
      endsAt: row.ends_at,
      isEnabled: row.is_enabled,
      overallUsageLimit: row.overall_usage_limit,
      perCustomerUsageLimit: row.per_customer_usage_limit,
      archivedAt: row.archived_at,
      status,
      createdAt: row.created_at,
      updatedAt: row.updated_at,
    };
  }

  private requireRpcPromotion(data: unknown): AdminPromotionDto {
    if (!data || typeof data !== 'object' || !('id' in data)) {
      throw new ServiceUnavailableException(
        'Promotion operation did not return a valid record.',
      );
    }
    return data as AdminPromotionDto;
  }

  private hasAtMostTwoDecimals(value: number): boolean {
    return Math.abs(value * 100 - Math.round(value * 100)) < 1e-8;
  }

  private toNumber(value: number | string): number {
    const number = typeof value === 'number' ? value : Number(value);
    if (!Number.isFinite(number)) {
      throw new ServiceUnavailableException(
        'Promotion database returned an invalid numeric value.',
      );
    }
    return number;
  }

  private requireAdmin(): SupabaseClient {
    if (!this.adminClient) {
      throw new ServiceUnavailableException(
        'Promotions require SUPABASE_SERVICE_ROLE_KEY on the API server only.',
      );
    }
    return this.adminClient;
  }

  private throwDatabaseError(
    error: { code?: string; message: string },
    fallback: string,
  ): never {
    const message = error.message.toLowerCase();
    if (error.code === 'P0002' || message.includes('promotion not found')) {
      throw new NotFoundException('Promotion not found.');
    }
    if (error.code === '42501' || message.includes('authorization required')) {
      throw new ForbiddenException('Administrator access required.');
    }
    if (error.code === '23505' || message.includes('duplicate key')) {
      throw new ConflictException(
        'This coupon code has already been used and cannot be reused.',
      );
    }
    if (
      error.code === '55000' ||
      error.code === '40001' ||
      message.includes('archived') ||
      message.includes('after a redeemed usage') ||
      message.includes('changed since it was loaded')
    ) {
      throw new ConflictException(
        error.message.includes('changed since it was loaded')
          ? 'Promotion changed since it was loaded. Refresh and retry.'
          : error.message,
      );
    }
    if (
      error.code === '22023' ||
      error.code === '23514' ||
      error.code === '22P02'
    ) {
      throw new BadRequestException(error.message);
    }
    throw new ServiceUnavailableException(fallback);
  }
}
