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
  ADMIN_NOTIFICATION_CATEGORIES,
  NOTIFICATION_PRIORITIES,
} from '../../notifications/notifications.constants';

const ADMIN_NOTIFICATION_FILTER_CATEGORIES = [
  'all',
  ...ADMIN_NOTIFICATION_CATEGORIES,
] as const;
const READ_FILTERS = ['read', 'unread'] as const;

function trimString({ value }: { value: unknown }): unknown {
  return typeof value === 'string' ? value.trim() : value;
}

export class ListAdminNotificationsQueryDto {
  @IsOptional()
  @Transform(trimString)
  @IsIn(ADMIN_NOTIFICATION_FILTER_CATEGORIES)
  category?: (typeof ADMIN_NOTIFICATION_FILTER_CATEGORIES)[number];

  @IsOptional()
  @Transform(trimString)
  @IsIn(READ_FILTERS)
  readStatus?: (typeof READ_FILTERS)[number];

  @IsOptional()
  @Transform(trimString)
  @IsIn(NOTIFICATION_PRIORITIES)
  priority?: (typeof NOTIFICATION_PRIORITIES)[number];

  @IsOptional()
  @Transform(trimString)
  @IsString()
  @MaxLength(100)
  @Matches(/^[^,()\\"]*$/, {
    message: 'search must not contain filter syntax characters',
  })
  search?: string;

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
  @Max(1_000_000)
  @IsInt()
  page = 1;

  @Type(() => Number)
  @Min(1)
  @Max(100)
  @IsInt()
  pageSize = 50;
}
