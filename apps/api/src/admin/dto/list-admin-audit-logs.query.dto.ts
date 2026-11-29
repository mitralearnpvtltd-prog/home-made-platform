import 'reflect-metadata';
import { Transform, Type } from 'class-transformer';
import {
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Matches,
  Max,
  MaxLength,
  Min,
} from 'class-validator';
import {
  ADMIN_PERMISSION_CATALOG,
  ROLE_PERMISSION_CATALOG,
} from '../admin-permissions.catalog';

const AUDIT_CATEGORIES = [
  'all',
  'login_security',
  'user_management',
  'order_activities',
  'other',
] as const;
const AUDIT_STATUSES = ['success', 'failed'] as const;
const AUDIT_MODULE_CODES = [
  ...new Set(
    ROLE_PERMISSION_CATALOG.map((module) => module.code),
  ),
  ...new Set(ADMIN_PERMISSION_CATALOG.map((module) => module.code)),
];

function trimString({ value }: { value: unknown }): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class ListAdminAuditLogsQueryDto {
  @IsOptional()
  @Transform(trimString)
  @IsIn(AUDIT_CATEGORIES)
  category?: (typeof AUDIT_CATEGORIES)[number];

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(80)
  @Matches(/^[^,()]*$/, {
    message: 'adminName must not contain filter syntax characters',
  })
  adminName?: string;

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(80)
  @Matches(/^[^,()]*$/, {
    message: 'activity must not contain filter syntax characters',
  })
  activity?: string;

  @IsOptional()
  @Transform(trimString)
  @IsIn(AUDIT_MODULE_CODES)
  module?: string;

  @IsOptional()
  @Transform(trimString)
  @IsIn(AUDIT_STATUSES)
  status?: (typeof AUDIT_STATUSES)[number];

  @IsOptional()
  @Transform(trimString)
  @IsDateString({ strict: true })
  from?: string;

  @IsOptional()
  @Transform(trimString)
  @IsDateString({ strict: true })
  to?: string;

  @Type(() => Number)
  @Min(1)
  @Max(10_000)
  @IsInt()
  page = 1;

  @Type(() => Number)
  @Min(1)
  @Max(100)
  @IsInt()
  pageSize = 50;
}
