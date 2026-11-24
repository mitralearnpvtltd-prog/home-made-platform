import 'reflect-metadata';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const ADMIN_DELIVERY_PARTNER_STATUSES = [
  'active',
  'inactive',
  'suspended',
] as const;

export type AdminDeliveryPartnerStatus =
  (typeof ADMIN_DELIVERY_PARTNER_STATUSES)[number];

export const ADMIN_DELIVERY_PARTNER_SORT_FIELDS = [
  'created_at',
  'display_name',
  'status',
] as const;

export type AdminDeliveryPartnerSortField =
  (typeof ADMIN_DELIVERY_PARTNER_SORT_FIELDS)[number];

export const ADMIN_DELIVERY_PARTNER_SORT_ORDERS = ['asc', 'desc'] as const;

export type AdminDeliveryPartnerSortOrder =
  (typeof ADMIN_DELIVERY_PARTNER_SORT_ORDERS)[number];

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

export class ListAdminDeliveryPartnersQueryDto {
  /** Partial match on delivery_partners.display_name. */
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(120)
  q?: string;

  /** Account status (not online presence, not KYC). */
  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(ADMIN_DELIVERY_PARTNER_STATUSES, {
    message: `status must be one of: ${ADMIN_DELIVERY_PARTNER_STATUSES.join(', ')}`,
  })
  status?: AdminDeliveryPartnerStatus;

  /**
   * When true, only partners with at least one order_delivery_assignments
   * row where status = 'active' (active assignment — not GPS presence).
   */
  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  currentlyDelivering?: boolean;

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
  @IsIn(ADMIN_DELIVERY_PARTNER_SORT_FIELDS, {
    message: `sort must be one of: ${ADMIN_DELIVERY_PARTNER_SORT_FIELDS.join(', ')}`,
  })
  sort?: AdminDeliveryPartnerSortField;

  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(ADMIN_DELIVERY_PARTNER_SORT_ORDERS, {
    message: 'order must be asc or desc',
  })
  order?: AdminDeliveryPartnerSortOrder;
}
