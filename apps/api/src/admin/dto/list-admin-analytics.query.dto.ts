import 'reflect-metadata';
import { Transform } from 'class-transformer';
import { IsOptional, Matches } from 'class-validator';

/** Inclusive IST calendar day YYYY-MM-DD. */
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

function trimOptionalString({ value }: { value: unknown }): unknown {
  if (value === undefined || value === null || value === '') return undefined;
  return typeof value === 'string' ? value.trim() : value;
}

/**
 * Chart-scoped Analytics window. Frontend always resolves presets to from+to.
 * Both required together.
 */
export class AdminAnalyticsRangeQueryDto {
  @IsOptional()
  @Transform(trimOptionalString)
  @Matches(DATE_ONLY, { message: 'from must be YYYY-MM-DD' })
  from?: string;

  @IsOptional()
  @Transform(trimOptionalString)
  @Matches(DATE_ONLY, { message: 'to must be YYYY-MM-DD' })
  to?: string;
}
