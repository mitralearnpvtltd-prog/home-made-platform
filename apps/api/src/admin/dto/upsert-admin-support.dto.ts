import 'reflect-metadata';
import { Transform } from 'class-transformer';
import {
  IsBoolean,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
  MinLength,
  ValidateIf,
} from 'class-validator';
import {
  ADMIN_SUPPORT_REQUESTER_ROLES,
  ADMIN_SUPPORT_STATUSES,
} from './list-admin-support.query.dto';

export const ADMIN_SUPPORT_CATEGORIES = [
  'order',
  'payment',
  'pickup',
  'cook',
  'account',
  'app',
  'other',
] as const;

export const ADMIN_SUPPORT_PRIORITIES = [
  'low',
  'normal',
  'high',
  'urgent',
] as const;

function trimString({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null) return value;
  return typeof value === 'string' ? value.trim() : value;
}

function emptyToUndefined({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') return undefined;
  return typeof value === 'string' ? value.trim() : value;
}

export class CreateAdminSupportTicketDto {
  @Transform(trimString)
  @IsIn(ADMIN_SUPPORT_REQUESTER_ROLES, {
    message: `userType must be one of: ${ADMIN_SUPPORT_REQUESTER_ROLES.join(', ')}`,
  })
  userType!: (typeof ADMIN_SUPPORT_REQUESTER_ROLES)[number];

  @IsUUID()
  requesterProfileId!: string;

  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(200)
  subject!: string;

  @Transform(trimString)
  @IsIn(ADMIN_SUPPORT_CATEGORIES, {
    message: `category must be one of: ${ADMIN_SUPPORT_CATEGORIES.join(', ')}`,
  })
  category!: (typeof ADMIN_SUPPORT_CATEGORIES)[number];

  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(4000)
  description!: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsIn(ADMIN_SUPPORT_PRIORITIES, {
    message: `priority must be one of: ${ADMIN_SUPPORT_PRIORITIES.join(', ')}`,
  })
  priority?: (typeof ADMIN_SUPPORT_PRIORITIES)[number];

  @IsOptional()
  @IsUUID()
  orderId?: string;

  @IsOptional()
  @IsUUID()
  locationId?: string;

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsString()
  @MaxLength(200)
  locationLabel?: string;

  @IsOptional()
  @IsUUID()
  assignedAdminProfileId?: string;
}

export class CreateAdminSupportMessageDto {
  @Transform(trimString)
  @IsString()
  @MinLength(1)
  @MaxLength(8000)
  body!: string;

  @IsOptional()
  @IsBoolean()
  isInternal?: boolean;
}

export class UpdateAdminSupportTicketDto {
  @IsOptional()
  @Transform(emptyToUndefined)
  @IsIn(ADMIN_SUPPORT_STATUSES, {
    message: `status must be one of: ${ADMIN_SUPPORT_STATUSES.join(', ')}`,
  })
  status?: (typeof ADMIN_SUPPORT_STATUSES)[number];

  @IsOptional()
  @Transform(emptyToUndefined)
  @IsIn(ADMIN_SUPPORT_PRIORITIES, {
    message: `priority must be one of: ${ADMIN_SUPPORT_PRIORITIES.join(', ')}`,
  })
  priority?: (typeof ADMIN_SUPPORT_PRIORITIES)[number];

  /**
   * Pass a UUID to assign, or null/empty to unassign.
   * Omit the field entirely to leave assignment unchanged.
   */
  @IsOptional()
  @Transform(({ value }) => {
    if (value === null || value === '') return null;
    return value;
  })
  @ValidateIf((_, value) => value !== null && value !== undefined)
  @IsUUID()
  assignedAdminProfileId?: string | null;
}
