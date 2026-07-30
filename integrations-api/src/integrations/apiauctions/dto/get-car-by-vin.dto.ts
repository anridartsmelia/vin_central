import { IsIn, IsOptional, IsString, Length, Matches } from 'class-validator';

/**
 * Query parameters for looking up a vehicle + trading history by VIN via the
 * API Auctions `POST /api/v1/get-car-vin` endpoint.
 */
export class GetCarByVinDto {
  /** Vehicle VIN. Standard VINs are 17 chars; older/partial ones can be shorter. */
  @IsString()
  @Length(6, 17)
  @Matches(/^[A-Za-z0-9]+$/, { message: 'vin must be alphanumeric' })
  vin!: string;

  /**
   * Upstream `only_with_color` flag (0 or 1). When 1, only returns records that
   * have a color value. Defaults to 0.
   */
  @IsOptional()
  @IsIn([0, 1])
  only_with_color?: number = 0;
}
