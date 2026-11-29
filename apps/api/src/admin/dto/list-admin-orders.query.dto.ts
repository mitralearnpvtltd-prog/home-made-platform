import 'reflect-metadata';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const ADMIN_ORDER_STATUSES = [
  'placed',
  'confirmed',
  'preparing',
  'ready_for_pickup',
  'completed',
  'cancelled',
] as const;

export type AdminOrderStatus = (typeof ADMIN_ORDER_STATUSES)[number];

export const ADMIN_PAYMENT_STATUSES = [
  'pending',
  'paid',
  'failed',
  'refunded',
] as const;

export type AdminPaymentStatus = (typeof ADMIN_PAYMENT_STATUSES)[number];

export const ADMIN_PAYMENT_METHODS = [
  'cash_on_delivery',
  'phonepe',
  'google_pay',
  'paytm',
  'upi',
  'net_banking',
  'card',
  'unknown',
] as const;

export type AdminPaymentMethodFilter = (typeof ADMIN_PAYMENT_METHODS)[number];

export const ADMIN_ORDER_SORT_FIELDS = [
  'created_at',
  'updated_at',
  'total',
  'order_number',
  'status',
  'payment_status',
  /** Waiting-time priority (computed); order=desc → High→Low, asc → Low→High. */
  'priority',
  /** Waiting-time priority with Medium band first, then High, then Low. */
  'priority_medium',
] as const;

export type AdminOrderSortField = (typeof ADMIN_ORDER_SORT_FIELDS)[number];

export const ADMIN_ORDER_SORT_ORDERS = ['asc', 'desc'] as const;

export type AdminOrderSortOrder = (typeof ADMIN_ORDER_SORT_ORDERS)[number];

/** YYYY-MM-DD or full ISO-8601 datetime. */
const DATE_OR_DATETIME =
  /^(\d{4}-\d{2}-\d{2})([Tt ]\d{2}:\d{2}(:\d{2}(\.\d{1,6})?)?([Zz]|[+-]\d{2}:?\d{2})?)?$/;

function trimOptionalString({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  return typeof value === 'string' ? value.trim() : value;
}

function emptyToUndefined({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  return value;
}

function toOptionalBoolean({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') {
    return undefined;
  }
  if (value === true || value === 'true' || value === '1') return true;
  if (value === false || value === 'false' || value === '0') return false;
  return value;
}

export class ListAdminOrdersQueryDto {
  /** Exact or partial order number search. */
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(80)
  q?: string;

  /**
   * Partial match on journey_from / journey_to snapshots (Passenger Orders).
   * Does not alter stored order data.
   */
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(120)
  journey?: string;

  /** Partial match on orders.bus_number snapshot (Passenger Orders). */
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(40)
  busNumber?: string;

  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(ADMIN_ORDER_STATUSES, {
    message: `status must be one of: ${ADMIN_ORDER_STATUSES.join(', ')}`,
  })
  status?: AdminOrderStatus;

  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(ADMIN_PAYMENT_STATUSES, {
    message: `paymentStatus must be one of: ${ADMIN_PAYMENT_STATUSES.join(', ')}`,
  })
  paymentStatus?: AdminPaymentStatus;

  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(ADMIN_PAYMENT_METHODS, {
    message: `paymentMethod must be one of: ${ADMIN_PAYMENT_METHODS.join(', ')}`,
  })
  paymentMethod?: AdminPaymentMethodFilter;

  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @Matches(DATE_OR_DATETIME, {
    message: 'from must be YYYY-MM-DD or an ISO-8601 datetime',
  })
  from?: string;

  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @Matches(DATE_OR_DATETIME, {
    message: 'to must be YYYY-MM-DD or an ISO-8601 datetime',
  })
  to?: string;

  /**
   * When true, only orders with no active row in order_delivery_assignments.
   * Active = status 'active' only (not reassigned/cancelled/completed history).
   */
  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  unassigned?: boolean;

  @IsOptional()
  @Transform(emptyToUndefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  page?: number;

  @IsOptional()
  @Transform(emptyToUndefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize?: number;

  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(ADMIN_ORDER_SORT_FIELDS, {
    message: `sort must be one of: ${ADMIN_ORDER_SORT_FIELDS.join(', ')}`,
  })
  sort?: AdminOrderSortField;

  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(ADMIN_ORDER_SORT_ORDERS, {
    message: 'order must be asc or desc',
  })
  order?: AdminOrderSortOrder;
}
