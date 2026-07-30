import { IsInt, IsOptional, IsString, Length, Matches, Max, Min } from 'class-validator';

/**
 * Query params for the NHTSA vPIC VIN decoder
 * (`GET /vehicles/DecodeVinValues/{vin}?format=json`).
 */
export class DecodeVinDto {
  /** Vehicle VIN. Full VINs are 17 chars; partial VINs (with `*`) are allowed by vPIC. */
  @IsString()
  @Length(5, 17)
  @Matches(/^[A-Za-z0-9*]+$/, { message: 'vin must be alphanumeric (asterisks allowed for partial VINs)' })
  vin!: string;

  /**
   * Optional model year. NHTSA recommends supplying it to improve decode
   * accuracy for VINs whose year is ambiguous.
   */
  @IsOptional()
  @IsInt()
  @Min(1950)
  @Max(2100)
  modelyear?: number;
}
