import 'reflect-metadata';
import { Transform, Type } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

export const ADMIN_SUPPORT_REQUESTER_ROLES = [
  'customer',
  'cook',
  'delivery_partner',
] as const;
export type AdminSupportRequesterRoleQuery =
  (typeof ADMIN_SUPPORT_REQUESTER_ROLES)[number];

export const ADMIN_SUPPORT_STATUSES = [
  'open',
  'in_progress',
  'waiting_on_user',
  'resolved',
  'closed',
] as const;
export type AdminSupportStatusQuery =
  (typeof ADMIN_SUPPORT_STATUSES)[number];

export const ADMIN_SUPPORT_SORT_FIELDS = [
  'created_at',
  'updated_at',
  'status',
  'priority',
  'public_id',
] as const;
export type AdminSupportSortField =
  (typeof ADMIN_SUPPORT_SORT_FIELDS)[number];

export const ADMIN_SUPPORT_SORT_ORDERS = ['asc', 'desc'] as const;
export type AdminSupportSortOrder =
  (typeof ADMIN_SUPPORT_SORT_ORDERS)[number];

function trimOptionalString({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') return undefined;
  return typeof value === 'string' ? value.trim() : value;
}

function emptyToUndefined({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') return undefined;
  return value;
}

function toOptionalBoolean({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') return undefined;
  if (value === true || value === 'true' || value === '1') return true;
  if (value === false || value === 'false' || value === '0') return false;
  return value;
}

export class ListAdminSupportTicketsQueryDto {
  /** Ticket public_id or UUID search. */
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(80)
  q?: string;

  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(ADMIN_SUPPORT_REQUESTER_ROLES, {
    message: `userType must be one of: ${ADMIN_SUPPORT_REQUESTER_ROLES.join(', ')}`,
  })
  userType?: AdminSupportRequesterRoleQuery;

  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(ADMIN_SUPPORT_STATUSES, {
    message: `status must be one of: ${ADMIN_SUPPORT_STATUSES.join(', ')}`,
  })
  status?: AdminSupportStatusQuery;

  /**
   * New Tickets: status = open AND last_admin_message_at IS NULL.
   * When true, overrides status to open and applies the new filter.
   */
  @IsOptional()
  @Transform(toOptionalBoolean)
  @IsBoolean()
  newOnly?: boolean;

  /** Matches location_label (ilike) or exact location_id when UUID. */
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(200)
  location?: string;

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
  @IsIn(ADMIN_SUPPORT_SORT_FIELDS, {
    message: `sort must be one of: ${ADMIN_SUPPORT_SORT_FIELDS.join(', ')}`,
  })
  sort?: AdminSupportSortField;

  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(ADMIN_SUPPORT_SORT_ORDERS, {
    message: 'order must be asc or desc',
  })
  order?: AdminSupportSortOrder;
}

export class ListAdminSupportUsersQueryDto {
  @IsOptional()
  @Transform(trimOptionalString)
  @IsIn(ADMIN_SUPPORT_REQUESTER_ROLES, {
    message: `userType must be one of: ${ADMIN_SUPPORT_REQUESTER_ROLES.join(', ')}`,
  })
  userType?: AdminSupportRequesterRoleQuery;

  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(120)
  q?: string;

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
  @Max(50)
  pageSize?: number;
}

export class ListAdminSupportLocationsQueryDto {
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(120)
  q?: string;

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
  @Max(50)
  pageSize?: number;
}

export class ListAdminSupportAdminsQueryDto {
  @IsOptional()
  @Transform(trimOptionalString)
  @IsString()
  @MaxLength(120)
  q?: string;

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
  @Max(50)
  pageSize?: number;
}
