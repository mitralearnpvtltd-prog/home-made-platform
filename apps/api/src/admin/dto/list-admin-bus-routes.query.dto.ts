import 'reflect-metadata';
import { Transform, Type } from 'class-transformer';
import {
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const ADMIN_BUS_ROUTE_STATUSES = ['active', 'inactive'] as const;
export type AdminBusRouteStatus = (typeof ADMIN_BUS_ROUTE_STATUSES)[number];

export const ADMIN_BUS_ROUTE_SORT_FIELDS = [
  'created_at',
  'name',
  'bus_number',
  'status',
] as const;
export type AdminBusRouteSortField =
  (typeof ADMIN_BUS_ROUTE_SORT_FIELDS)[number];

export const ADMIN_BUS_ROUTE_SORT_ORDERS = ['asc', 'desc'] as const;
export type AdminBusRouteSortOrder =
  (typeof ADMIN_BUS_ROUTE_SORT_ORDERS)[number];

function trimOptionalString({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') return undefined;
  return typeof value === 'string' ? value.trim() : value;
}

function emptyToUndefined({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') return undefined;
  return value;
}

export class ListAdminBusRoutesQueryDto {
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(120)
  name?: string;

  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(40)
  busNumber?: string;

  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(ADMIN_BUS_ROUTE_STATUSES, {
    message: `status must be one of: ${ADMIN_BUS_ROUTE_STATUSES.join(', ')}`,
  })
  status?: AdminBusRouteStatus;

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
  @IsIn(ADMIN_BUS_ROUTE_SORT_FIELDS, {
    message: `sort must be one of: ${ADMIN_BUS_ROUTE_SORT_FIELDS.join(', ')}`,
  })
  sort?: AdminBusRouteSortField;

  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(ADMIN_BUS_ROUTE_SORT_ORDERS, {
    message: 'order must be asc or desc',
  })
  order?: AdminBusRouteSortOrder;
}
