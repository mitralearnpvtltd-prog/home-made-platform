import 'reflect-metadata';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const ADMIN_TRIP_STATUSES = [
  'scheduled',
  'active',
  'cancelled',
  'completed',
] as const;
export type AdminTripStatus = (typeof ADMIN_TRIP_STATUSES)[number];

export const ADMIN_TRIP_SORT_FIELDS = [
  'service_date',
  'created_at',
  'status',
] as const;
export type AdminTripSortField = (typeof ADMIN_TRIP_SORT_FIELDS)[number];

export const ADMIN_TRIP_SORT_ORDERS = ['asc', 'desc'] as const;
export type AdminTripSortOrder = (typeof ADMIN_TRIP_SORT_ORDERS)[number];

const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function trimOptionalString({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') return undefined;
  return typeof value === 'string' ? value.trim() : value;
}

function emptyToUndefined({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') return undefined;
  return value;
}

export class ListAdminTripsQueryDto {
  @IsOptional()
  @Transform(trimOptionalString)
  @IsUUID('4')
  busRouteId?: string;

  /** Filter by related route name (ilike). */
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(120)
  routeName?: string;

  /** Filter by related route bus number (ilike). */
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(40)
  busNumber?: string;

  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(ADMIN_TRIP_STATUSES, {
    message: `status must be one of: ${ADMIN_TRIP_STATUSES.join(', ')}`,
  })
  status?: AdminTripStatus;

  @IsOptional()
  @Transform(trimOptionalString)
  @Matches(DATE_ONLY, { message: 'serviceDateFrom must be YYYY-MM-DD' })
  serviceDateFrom?: string;

  @IsOptional()
  @Transform(trimOptionalString)
  @Matches(DATE_ONLY, { message: 'serviceDateTo must be YYYY-MM-DD' })
  serviceDateTo?: string;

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
  @IsIn(ADMIN_TRIP_SORT_FIELDS, {
    message: `sort must be one of: ${ADMIN_TRIP_SORT_FIELDS.join(', ')}`,
  })
  sort?: AdminTripSortField;

  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(ADMIN_TRIP_SORT_ORDERS, {
    message: 'order must be asc or desc',
  })
  order?: AdminTripSortOrder;
}
