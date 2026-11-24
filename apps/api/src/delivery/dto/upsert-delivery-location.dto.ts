import {
  IsNumber,
  IsOptional,
  IsISO8601,
  IsUUID,
  Max,
  Min,
} from 'class-validator';
import { GPS_MAX_ACCURACY_METERS } from '../delivery-gps.validation';

export class UpsertDeliveryLocationDto {
  @IsUUID()
  sessionId!: string;

  @IsNumber()
  @Min(-90)
  @Max(90)
  latitude!: number;

  @IsNumber()
  @Min(-180)
  @Max(180)
  longitude!: number;

  /** Client GPS timestamp (ISO-8601). Freshness is enforced in the service. */
  @IsISO8601()
  recordedAt!: string;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(GPS_MAX_ACCURACY_METERS)
  accuracyMeters?: number;

  @IsOptional()
  @IsNumber()
  @Min(0)
  @Max(359.999)
  headingDegrees?: number;
}
