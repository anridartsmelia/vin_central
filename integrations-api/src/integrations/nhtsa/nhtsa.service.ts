import {
  BadGatewayException,
  Injectable,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { AxiosError } from 'axios';
import { firstValueFrom } from 'rxjs';
import { DecodeVinDto } from './dto/decode-vin.dto';

@Injectable()
export class NhtsaService {
  private readonly logger = new Logger(NhtsaService.name);
  private readonly baseUrl: string;

  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService,
  ) {
    this.baseUrl = this.config
      .get<string>('NHTSA_BASE_URL', 'https://vpic.nhtsa.dot.gov/api/vehicles')
      .replace(/\/+$/, '');
  }

  /**
   * Decode a VIN via NHTSA vPIC (free, no API key).
   * GET {base}/DecodeVinValues/{vin}?format=json[&modelyear=YYYY]
   *
   * vPIC returns HTTP 200 even for undecodable VINs — the real status lives in
   * the `ErrorCode` field ("0" = clean decode), which we surface at top level.
   */
  async decodeVin(dto: DecodeVinDto): Promise<{
    vin: string;
    errorCode: string | null;
    errorText: string | null;
    count: number;
    message: string;
    result: Record<string, unknown> | null;
  }> {
    const url = `${this.baseUrl}/DecodeVinValues/${encodeURIComponent(dto.vin)}`;
    const params: Record<string, string | number> = { format: 'json' };
    if (dto.modelyear) params.modelyear = dto.modelyear;

    try {
      const response = await firstValueFrom(this.http.get(url, { params }));
      const data = response.data ?? {};
      const result = Array.isArray(data.Results) ? (data.Results[0] ?? null) : null;
      return {
        vin: dto.vin,
        errorCode: (result?.ErrorCode as string) ?? null,
        errorText: (result?.ErrorText as string) ?? null,
        count: data.Count ?? 0,
        message: data.Message ?? '',
        result,
      };
    } catch (error) {
      const axiosError = error as AxiosError;
      this.logger.error(
        `NHTSA decodeVin(${dto.vin}) failed: ${axiosError.message}`,
      );
      throw new BadGatewayException('Could not reach the NHTSA vPIC service.');
    }
  }
}
