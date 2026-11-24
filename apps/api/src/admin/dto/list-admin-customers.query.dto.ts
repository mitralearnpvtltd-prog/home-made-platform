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

export const ADMIN_CUSTOMER_SORT_FIELDS = [
  'created_at',
  'full_name',
] as const;

export type AdminCustomerSortField =
  (typeof ADMIN_CUSTOMER_SORT_FIELDS)[number];

export const ADMIN_CUSTOMER_SORT_ORDERS = ['asc', 'desc'] as const;

export type AdminCustomerSortOrder =
  (typeof ADMIN_CUSTOMER_SORT_ORDERS)[number];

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

export class ListAdminCustomersQueryDto {
  /** Partial match on profiles.full_name. */
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(120)
  name?: string;

  /** Partial match on profiles.phone. */
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(40)
  phone?: string;

  /** Registration date lower bound (profiles.created_at). */
  @IsOptional()
  @Transform(trimOptionalString)
  @Matches(DATE_OR_DATETIME, {
    message: 'registeredFrom must be YYYY-MM-DD or an ISO-8601 datetime',
  })
  registeredFrom?: string;

  /** Registration date upper bound (profiles.created_at). */
  @IsOptional()
  @Transform(trimOptionalString)
  @Matches(DATE_OR_DATETIME, {
    message: 'registeredTo must be YYYY-MM-DD or an ISO-8601 datetime',
  })
  registeredTo?: string;

  /** Last order date lower bound (max orders.created_at). */
  @IsOptional()
  @Transform(trimOptionalString)
  @Matches(DATE_OR_DATETIME, {
    message: 'lastOrderFrom must be YYYY-MM-DD or an ISO-8601 datetime',
  })
  lastOrderFrom?: string;

  /** Last order date upper bound (max orders.created_at). */
  @IsOptional()
  @Transform(trimOptionalString)
  @Matches(DATE_OR_DATETIME, {
    message: 'lastOrderTo must be YYYY-MM-DD or an ISO-8601 datetime',
  })
  lastOrderTo?: string;

  /**
   * When set, only customers with at least this many completed orders
   * (orders.status = 'completed').
   */
  @IsOptional()
  @Transform(emptyToUndefined)
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(10_000)
  minCompletedOrders?: number;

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
  @IsIn(ADMIN_CUSTOMER_SORT_FIELDS, {
    message: `sort must be one of: ${ADMIN_CUSTOMER_SORT_FIELDS.join(', ')}`,
  })
  sort?: AdminCustomerSortField;

  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(ADMIN_CUSTOMER_SORT_ORDERS, {
    message: 'order must be asc or desc',
  })
  order?: AdminCustomerSortOrder;
}
