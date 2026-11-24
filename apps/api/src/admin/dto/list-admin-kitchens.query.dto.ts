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

export const ADMIN_KITCHEN_SORT_FIELDS = [
  'created_at',
  'name',
] as const;

export type AdminKitchenSortField = (typeof ADMIN_KITCHEN_SORT_FIELDS)[number];

export const ADMIN_KITCHEN_SORT_ORDERS = ['asc', 'desc'] as const;

export type AdminKitchenSortOrder = (typeof ADMIN_KITCHEN_SORT_ORDERS)[number];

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

export class ListAdminKitchensQueryDto {
  /** Partial match on kitchen name or cook display name. */
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(120)
  q?: string;

  /** Filter by cooks.is_verified. */
  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  verified?: boolean;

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
  @IsIn(ADMIN_KITCHEN_SORT_FIELDS, {
    message: `sort must be one of: ${ADMIN_KITCHEN_SORT_FIELDS.join(', ')}`,
  })
  sort?: AdminKitchenSortField;

  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(ADMIN_KITCHEN_SORT_ORDERS, {
    message: 'order must be asc or desc',
  })
  order?: AdminKitchenSortOrder;
}
