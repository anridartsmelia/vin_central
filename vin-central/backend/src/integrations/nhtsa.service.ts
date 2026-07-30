import { BadGatewayException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { firstValueFrom } from 'rxjs';

export interface NhtsaResult {
  errorCode: string | null;
  errorText: string | null;
  result: Record<string, any> | null;
}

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

  /** GET {base}/DecodeVinValues/{vin}?format=json[&modelyear=] */
  async decodeVin(vin: string, modelyear?: number): Promise<NhtsaResult> {
    const url = `${this.baseUrl}/DecodeVinValues/${encodeURIComponent(vin)}`;
    const params: Record<string, string | number> = { format: 'json' };
    if (modelyear) params.modelyear = modelyear;
    try {
      const res = await firstValueFrom(this.http.get(url, { params }));
      const data = res.data ?? {};
      const result = Array.isArray(data.Results) ? (data.Results[0] ?? null) : null;
      return {
        errorCode: (result?.ErrorCode as string) ?? null,
        errorText: (result?.ErrorText as string) ?? null,
        result,
      };
    } catch (error: any) {
      this.logger.error(`nhtsa decodeVin(${vin}) failed: ${error.message}`);
      throw new BadGatewayException('Could not reach the NHTSA vPIC service.');
    }
  }
}
