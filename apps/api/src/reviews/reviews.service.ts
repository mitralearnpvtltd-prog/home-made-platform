import {
  BadRequestException,
  ConflictException,
  ForbiddenException,
  Inject,
  Injectable,
  InternalServerErrorException,
  NotFoundException,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import { SUPABASE_ADMIN_CLIENT } from '../supabase/supabase.constants';
import type {
  ListAdminReviewReportsQueryDto,
  ListAdminReviewsQueryDto,
  ModerateReviewDto,
  ReportReviewDto,
  SubmitReviewDto,
  UpdateReviewReportDto,
} from './dto/reviews.dto';
import type {
  ReviewAdminPage,
  ReviewAdminReportsPage,
  ReviewPublicItem,
} from './reviews.types';

type RpcError = { code?: string; message?: string } | null;
type ReviewCursor = { createdAt: string; id: string };

const REVIEW_CURSOR_VERSION = 1;
const REVIEW_CURSOR_UUID =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function isValidReviewCursorTimestamp(value: string): boolean {
  const match =
    /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2}):(\d{2})(?:\.\d{1,6})?(Z|([+-])(\d{2}):(\d{2}))$/.exec(
      value,
    );
  if (!match) return false;

  const year = Number(match[1]);
  const month = Number(match[2]);
  const day = Number(match[3]);
  const hour = Number(match[4]);
  const minute = Number(match[5]);
  const second = Number(match[6]);
  const offsetHour = match[9] ? Number(match[9]) : 0;
  const offsetMinute = match[10] ? Number(match[10]) : 0;
  const leapYear = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
  const daysInMonth = [
    31,
    leapYear ? 29 : 28,
    31,
    30,
    31,
    30,
    31,
    31,
    30,
    31,
    30,
    31,
  ];

  return (
    year >= 1 &&
    month >= 1 &&
    month <= 12 &&
    day >= 1 &&
    day <= daysInMonth[month - 1]! &&
    hour <= 23 &&
    minute <= 59 &&
    second <= 59 &&
    offsetHour <= 14 &&
    offsetMinute <= 59 &&
    (offsetHour < 14 || offsetMinute === 0)
  );
}

const ADMIN_REVIEW_SELECT = `
  id, review_type, target_type, order_id, assignment_id, kitchen_id,
  delivery_partner_id, author_profile_id, author_display_name, rating, body,
  reviewed_at, is_hidden, hidden_at, hidden_by, deleted_at, deleted_by,
  created_at
`;

@Injectable()
export class ReviewsService {
  constructor(
    @Inject(SUPABASE_ADMIN_CLIENT)
    private readonly supabase: SupabaseClient | null,
    private readonly configService: ConfigService,
  ) {}

  async listPublicReviews(
    type: 'food' | 'home_chef' | 'rider',
    targetId: string,
  ): Promise<ReviewPublicItem[]> {
    const client = this.requireClient();
    const targetColumn =
      type === 'food'
        ? 'order_id'
        : type === 'home_chef'
          ? 'kitchen_id'
          : 'delivery_partner_id';
    const { data, error } = await client
      .from('reviews')
      .select(
        'id, review_type, target_type, order_id, rating, body, author_display_name, reviewed_at',
      )
      .eq('review_type', type)
      .eq(targetColumn, targetId)
      .eq('is_hidden', false)
      .is('deleted_at', null)
      .order('reviewed_at', { ascending: false })
      .limit(50);

    if (error) {
      throw new InternalServerErrorException('Unable to load reviews.');
    }

    return (data ?? []).map((row) => ({
      id: row.id,
      type: row.review_type,
      targetType: row.target_type,
      orderId: row.order_id,
      rating: Number(row.rating),
      body: row.body,
      authorDisplayName: row.author_display_name,
      reviewedAt: row.reviewed_at,
    }));
  }

  async listOwnReviews(customerProfileId: string): Promise<
    Array<{
      id: string;
      type: string;
      targetType: string;
      orderId: string;
      rating: number;
      body: string | null;
      reviewedAt: string;
      isHidden: boolean;
    }>
  > {
    const { data, error } = await this.requireClient()
      .from('reviews')
      .select(
        'id, review_type, target_type, order_id, rating, body, reviewed_at, is_hidden',
      )
      .eq('author_profile_id', customerProfileId)
      .is('deleted_at', null)
      .order('reviewed_at', { ascending: false });
    if (error) {
      throw new ServiceUnavailableException('Unable to load your reviews.');
    }
    return (data ?? []).map((row) => ({
      id: row.id,
      type: row.review_type,
      targetType: row.target_type,
      orderId: row.order_id,
      rating: Number(row.rating),
      body: row.body,
      reviewedAt: row.reviewed_at,
      isHidden: Boolean(row.is_hidden),
    }));
  }

  async submitReview(
    customerProfileId: string,
    dto: SubmitReviewDto,
  ): Promise<unknown> {
    const { data, error } = await this.requireClient().rpc(
      'customer_submit_review',
      {
        p_customer_profile_id: customerProfileId,
        p_order_id: dto.orderId,
        p_review_type: dto.type,
        p_rating: dto.rating,
        p_body: dto.body?.trim() || null,
        p_assignment_id: dto.assignmentId ?? null,
      },
    );
    this.throwRpcError(error, 'Unable to submit review.');
    if (!data) {
      throw new InternalServerErrorException(
        'Review submission returned no result.',
      );
    }
    return data;
  }

  async softDeleteReview(
    customerProfileId: string,
    reviewId: string,
  ): Promise<unknown> {
    const { data, error } = await this.requireClient().rpc(
      'customer_soft_delete_review',
      {
        p_customer_profile_id: customerProfileId,
        p_review_id: reviewId,
      },
    );
    this.throwRpcError(error, 'Unable to delete review.');
    return data;
  }

  async reportReview(
    reporterProfileId: string,
    reviewId: string,
    dto: ReportReviewDto,
  ): Promise<unknown> {
    const { data, error } = await this.requireClient().rpc(
      'customer_report_review',
      {
        p_reporter_profile_id: reporterProfileId,
        p_review_id: reviewId,
        p_reason: dto.reason.trim(),
      },
    );
    this.throwRpcError(error, 'Unable to report review.');
    return data;
  }

  async listAdminReviews(
    query: ListAdminReviewsQueryDto,
  ): Promise<ReviewAdminPage> {
    const client = this.requireClient();
    const cursorSecret = this.requireReviewCursorSecret();
    const pageSize = query.pageSize ?? 50;
    const cursor = query.cursor
      ? this.decodeReviewCursor(query.cursor, cursorSecret)
      : null;
    let request = client
      .from('reviews')
      .select(ADMIN_REVIEW_SELECT)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false });
    if (cursor) {
      request = request.or(
        `created_at.lt.${cursor.createdAt},and(created_at.eq.${cursor.createdAt},id.lt.${cursor.id})`,
      );
    }
    const { data, error } = await request.range(0, pageSize);

    if (error) {
      throw new InternalServerErrorException('Unable to load review records.');
    }
    const rows = (data ?? []) as Record<string, unknown>[];
    const hasMore = rows.length > pageSize;
    const items = rows.slice(0, pageSize);
    const lastItem = items[items.length - 1];
    const nextCursor =
      hasMore && lastItem
        ? this.encodeReviewCursor(
            {
              createdAt: String(lastItem.created_at),
              id: String(lastItem.id),
            },
            cursorSecret,
          )
        : null;
    return {
      items,
      pageSize,
      nextCursor,
      hasMore,
    };
  }

  private encodeReviewCursor(cursor: ReviewCursor, secret: Buffer): string {
    const payload = JSON.stringify({
      version: REVIEW_CURSOR_VERSION,
      createdAt: cursor.createdAt,
      id: cursor.id,
    });
    const encodedPayload = Buffer.from(payload, 'utf8').toString('base64url');
    const signature = createHmac('sha256', secret)
      .update(encodedPayload)
      .digest('base64url');
    return `${encodedPayload}.${signature}`;
  }

  private decodeReviewCursor(encoded: string, secret: Buffer): ReviewCursor {
    try {
      const parts = encoded.split('.');
      if (
        parts.length !== 2 ||
        !/^[A-Za-z0-9_-]+$/.test(parts[0]!) ||
        !/^[A-Za-z0-9_-]+$/.test(parts[1]!)
      ) {
        throw new Error();
      }
      const [encodedPayload, encodedSignature] = parts as [string, string];
      const receivedSignature = Buffer.from(encodedSignature, 'base64url');
      if (
        receivedSignature.toString('base64url') !== encodedSignature ||
        receivedSignature.length !== 32
      ) {
        throw new Error();
      }
      const expectedSignature = createHmac('sha256', secret)
        .update(encodedPayload)
        .digest();
      if (!timingSafeEqual(receivedSignature, expectedSignature)) {
        throw new Error();
      }
      const decoded = Buffer.from(encodedPayload, 'base64url').toString('utf8');
      if (
        Buffer.from(decoded, 'utf8').toString('base64url') !== encodedPayload
      ) {
        throw new Error();
      }
      const payload: unknown = JSON.parse(decoded);
      if (
        typeof payload !== 'object' ||
        payload === null ||
        !('version' in payload) ||
        !('createdAt' in payload) ||
        !('id' in payload)
      ) {
        throw new Error();
      }
      const candidate = payload as Record<string, unknown>;
      if (
        candidate.version !== REVIEW_CURSOR_VERSION ||
        typeof candidate.createdAt !== 'string' ||
        !isValidReviewCursorTimestamp(candidate.createdAt) ||
        typeof candidate.id !== 'string' ||
        !REVIEW_CURSOR_UUID.test(candidate.id)
      ) {
        throw new Error();
      }
      return {
        createdAt: candidate.createdAt,
        id: candidate.id,
      };
    } catch {
      throw new BadRequestException('Invalid review pagination cursor.');
    }
  }

  private requireReviewCursorSecret(): Buffer {
    const pepper = this.configService.get<string>('otpHashPepper');
    if (
      typeof pepper !== 'string' ||
      Buffer.byteLength(pepper, 'utf8') < 32 ||
      pepper.trim() !== pepper
    ) {
      throw new InternalServerErrorException(
        'Review pagination requires OTP_HASH_PEPPER with at least 32 bytes.',
      );
    }
    return createHmac('sha256', pepper)
      .update('aahaa:admin-reviews:cursor-signing:v1')
      .digest();
  }

  async listAdminReports(
    query: ListAdminReviewReportsQueryDto,
  ): Promise<ReviewAdminReportsPage> {
    const page = query.page ?? 1;
    const pageSize = query.pageSize ?? 50;
    const from = (page - 1) * pageSize;
    let request = this.requireClient()
      .from('review_reports')
      .select(
        'id, review_id, reporter_profile_id, reason, status, created_at, updated_at',
        { count: 'exact' },
      )
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .range(from, from + pageSize - 1);
    if (query.status) {
      request = request.eq('status', query.status);
    }
    const { data, error, count } = await request;
    if (error || count === null) {
      throw new InternalServerErrorException(
        'Unable to load review reports.',
      );
    }
    return {
      items: (data ?? []) as Record<string, unknown>[],
      page,
      pageSize,
      total: count ?? 0,
    };
  }

  async listAdminReviewHistory(
    reviewId: string,
  ): Promise<Record<string, unknown>[]> {
    const { data, error } = await this.requireClient()
      .from('review_moderation_events')
      .select(
        'id, review_id, report_id, actor_profile_id, actor_kind, action, note, created_at',
      )
      .eq('review_id', reviewId)
      .order('created_at', { ascending: false })
      .order('id', { ascending: false })
      .limit(500);
    if (error) {
      throw new InternalServerErrorException(
        'Unable to load review moderation history.',
      );
    }
    return (data ?? []) as Record<string, unknown>[];
  }

  async getAdminCustomerReviewContext(customerId: string) {
    const client = this.requireClient();
    const { data: role, error: roleError } = await client
      .from('roles')
      .select('id')
      .eq('code', 'customer')
      .maybeSingle();
    if (roleError) {
      throw new ServiceUnavailableException(
        'Unable to load customer review context.',
      );
    }
    if (!role?.id) throw new NotFoundException('Customer not found.');

    const { data: assignment, error: assignmentError } = await client
      .from('user_roles')
      .select('profile_id')
      .eq('profile_id', customerId)
      .eq('role_id', role.id)
      .maybeSingle();
    if (assignmentError) {
      throw new ServiceUnavailableException(
        'Unable to load customer review context.',
      );
    }
    if (!assignment?.profile_id) throw new NotFoundException('Customer not found.');

    const { data: profile, error: profileError } = await client
      .from('profiles')
      .select('id, full_name, created_at')
      .eq('id', customerId)
      .maybeSingle();
    if (profileError) {
      throw new ServiceUnavailableException(
        'Unable to load customer review context.',
      );
    }
    if (!profile) throw new NotFoundException('Customer not found.');

    const [totalOrders, completedOrders] = await Promise.all([
      client
        .from('orders')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', customerId),
      client
        .from('orders')
        .select('id', { count: 'exact', head: true })
        .eq('user_id', customerId)
        .eq('status', 'completed'),
    ]);
    if (totalOrders.error || completedOrders.error) {
      throw new ServiceUnavailableException(
        'Unable to load customer review context.',
      );
    }

    return {
      id: profile.id,
      fullName: profile.full_name?.trim() || null,
      createdAt: profile.created_at,
      orderSummary: {
        totalOrders: totalOrders.count ?? 0,
        completedOrders: completedOrders.count ?? 0,
      },
    };
  }

  async getAdminOrderReviewContext(orderId: string) {
    const client = this.requireClient();
    const { data: order, error } = await client
      .from('orders')
      .select('id, order_number, status, created_at')
      .eq('id', orderId)
      .maybeSingle();
    if (error) {
      throw new ServiceUnavailableException(
        'Unable to load order review context.',
      );
    }
    if (!order) throw new NotFoundException('Order not found.');

    const { count, error: itemsError } = await client
      .from('order_items')
      .select('id', { count: 'exact', head: true })
      .eq('order_id', orderId);
    if (itemsError) {
      throw new ServiceUnavailableException(
        'Unable to load order review context.',
      );
    }
    return {
      orderNumber: order.order_number,
      status: order.status,
      createdAt: order.created_at,
      itemCount: count ?? 0,
    };
  }

  async moderateReview(
    adminProfileId: string,
    reviewId: string,
    dto: ModerateReviewDto,
  ): Promise<unknown> {
    const { data, error } = await this.requireClient().rpc(
      'admin_moderate_review',
      {
        p_admin_profile_id: adminProfileId,
        p_review_id: reviewId,
        p_action: dto.action,
        p_note: dto.note?.trim() || null,
      },
    );
    this.throwRpcError(error, 'Unable to moderate review.');
    return data;
  }

  async updateReport(
    adminProfileId: string,
    reportId: string,
    dto: UpdateReviewReportDto,
  ): Promise<unknown> {
    const { data, error } = await this.requireClient().rpc(
      'admin_update_review_report',
      {
        p_admin_profile_id: adminProfileId,
        p_report_id: reportId,
        p_status: dto.status,
        p_note: dto.note?.trim() || null,
      },
    );
    this.throwRpcError(error, 'Unable to update review report.');
    return data;
  }

  private requireClient(): SupabaseClient {
    if (!this.supabase) {
      throw new ServiceUnavailableException(
        'Reviews are unavailable because the API database client is not configured.',
      );
    }
    return this.supabase;
  }

  private throwRpcError(error: RpcError, fallback: string): void {
    if (!error) return;
    switch (error.code) {
      case '22023':
      case '23514':
        throw new BadRequestException(error.message ?? fallback);
      case '23505':
        throw new ConflictException(
          'A review or report already exists for this record.',
        );
      case '23503':
        throw new NotFoundException(
          error.message ?? 'Related record not found.',
        );
      case '42501':
        throw new ForbiddenException(error.message ?? 'Not authorized.');
      case 'P0002':
        throw new NotFoundException(error.message ?? 'Record not found.');
      default:
        throw new InternalServerErrorException(fallback);
    }
  }
}
