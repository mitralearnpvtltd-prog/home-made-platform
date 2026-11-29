import { Transform } from 'class-transformer';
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

export const REVIEW_TYPES = ['food', 'home_chef', 'rider'] as const;
export type ReviewType = (typeof REVIEW_TYPES)[number];

export class SubmitReviewDto {
  @IsUUID('4')
  orderId!: string;

  @IsIn(REVIEW_TYPES)
  type!: ReviewType;

  @IsInt()
  @Min(1)
  @Max(5)
  rating!: number;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  body?: string;

  @IsOptional()
  @IsUUID('4')
  assignmentId?: string;
}

export class ReportReviewDto {
  @IsString()
  @MaxLength(1000)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  reason!: string;
}

export class ListPublicReviewsQueryDto {
  @IsIn(REVIEW_TYPES)
  type!: ReviewType;

  @IsUUID('4')
  targetId!: string;
}

export class ListAdminReviewsQueryDto {
  @IsOptional()
  @Transform(({ value }) => (value === undefined ? value : Number(value)))
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 50;

  @IsOptional()
  @IsString()
  @MaxLength(512)
  @Matches(/^[A-Za-z0-9_-]+\.[A-Za-z0-9_-]+$/)
  cursor?: string;
}

export class ListAdminReviewReportsQueryDto {
  @IsOptional()
  @IsIn(['open', 'resolved', 'dismissed'])
  status?: 'open' | 'resolved' | 'dismissed';

  @IsOptional()
  @Transform(({ value }) => (value === undefined ? value : Number(value)))
  @IsInt()
  @Min(1)
  page = 1;

  @IsOptional()
  @Transform(({ value }) => (value === undefined ? value : Number(value)))
  @IsInt()
  @Min(1)
  @Max(100)
  pageSize = 50;
}

export class ModerateReviewDto {
  @IsIn(['hide', 'unhide', 'delete'])
  action!: 'hide' | 'unhide' | 'delete';

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  note?: string;
}

export class UpdateReviewReportDto {
  @IsIn(['resolved', 'dismissed'])
  status!: 'resolved' | 'dismissed';

  @IsOptional()
  @IsString()
  @MaxLength(1000)
  @Transform(({ value }) => (typeof value === 'string' ? value.trim() : value))
  note?: string;
}
