import 'reflect-metadata';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const ADMIN_FINANCE_PAYMENT_STATUSES = [
  'pending',
  'paid',
  'failed',
  'refunded',
] as const;
export type AdminFinancePaymentStatus =
  (typeof ADMIN_FINANCE_PAYMENT_STATUSES)[number];

export const ADMIN_FINANCE_SORT_FIELDS = [
  'payment_date',
  'created_at',
  'total',
  'order_number',
  'payment_status',
] as const;
export type AdminFinanceSortField =
  (typeof ADMIN_FINANCE_SORT_FIELDS)[number];

export const ADMIN_FINANCE_SORT_ORDERS = ['asc', 'desc'] as const;
export type AdminFinanceSortOrder =
  (typeof ADMIN_FINANCE_SORT_ORDERS)[number];

/** YYYY-MM reporting month (Asia/Kolkata calendar). */
const YEAR_MONTH = /^\d{4}-(0[1-9]|1[0-2])$/;
/** YYYY-MM-DD inclusive day (Asia/Kolkata calendar). */
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function trimOptionalString({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') return undefined;
  return typeof value === 'string' ? value.trim() : value;
}

function emptyToUndefined({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') return undefined;
  return value;
}

export class AdminFinanceMonthQueryDto {
  @IsOptional()
  @Transform(trimOptionalString)
  @Matches(YEAR_MONTH, {
    message: 'month must be YYYY-MM (Asia/Kolkata calendar month)',
  })
  month?: string;

  /** Inclusive IST start day (YYYY-MM-DD). When set with to, overrides month. */
  @IsOptional()
  @Transform(trimOptionalString)
  @Matches(DATE_ONLY, { message: 'from must be YYYY-MM-DD' })
  from?: string;

  /** Inclusive IST end day (YYYY-MM-DD). When set with from, overrides month. */
  @IsOptional()
  @Transform(trimOptionalString)
  @Matches(DATE_ONLY, { message: 'to must be YYYY-MM-DD' })
  to?: string;
}

export class ListAdminFinanceTransactionsQueryDto extends AdminFinanceMonthQueryDto {
  /** Order number, order UUID, Cashfree order id, or Cashfree payment id. */
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(120)
  q?: string;

  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(ADMIN_FINANCE_PAYMENT_STATUSES, {
    message: `paymentStatus must be one of: ${ADMIN_FINANCE_PAYMENT_STATUSES.join(', ')}`,
  })
  paymentStatus?: AdminFinancePaymentStatus;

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
  @IsIn(ADMIN_FINANCE_SORT_FIELDS, {
    message: `sort must be one of: ${ADMIN_FINANCE_SORT_FIELDS.join(', ')}`,
  })
  sort?: AdminFinanceSortField;

  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(ADMIN_FINANCE_SORT_ORDERS, {
    message: 'order must be asc or desc',
  })
  order?: AdminFinanceSortOrder;
}
