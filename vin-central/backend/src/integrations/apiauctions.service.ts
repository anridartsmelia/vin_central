import { BadGatewayException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { AxiosError } from 'axios';
import { firstValueFrom } from 'rxjs';

export interface ApiAuctionsResult {
  result: any[];
  apiRequestLeft: number | null;
}

@Injectable()
export class ApiAuctionsService {
  private readonly logger = new Logger(ApiAuctionsService.name);
  private readonly baseUrl: string;
  private readonly apiToken: string;

  constructor(
    private readonly http: HttpService,
    private readonly config: ConfigService,
  ) {
    this.baseUrl = this.config
      .get<string>('APIAUCTIONS_BASE_URL', 'https://apiauctions.io')
      .replace(/\/+$/, '');
    this.apiToken = this.config.get<string>('APIAUCTIONS_API_TOKEN', '');

    if (!this.apiToken) {
      this.logger.warn(
        'APIAUCTIONS_API_TOKEN is not set — paid lookups will fail until it is configured.',
      );
    }
  }

  /** POST {base}/api/v1/get-car-vin?api_token=..&vin_number=..&only_with_color=0 */
  async getCarByVin(vin: string): Promise<ApiAuctionsResult> {
    if (!this.apiToken) {
      throw new BadGatewayException('APIAUCTIONS_API_TOKEN is not configured.');
    }
    const url = `${this.baseUrl}/api/v1/get-car-vin`;
    const params = { api_token: this.apiToken, vin_number: vin, only_with_color: 0 };
    try {
      const res = await firstValueFrom(this.http.post(url, null, { params }));
      const data = res.data ?? {};
      return {
        result: Array.isArray(data.result) ? data.result : [],
        apiRequestLeft:
          typeof data.api_request_left === 'number' ? data.api_request_left : null,
      };
    } catch (error) {
      const e = error as AxiosError;
      const status = e.response?.status;
      this.logger.warn(`apiauctions get-car-vin(${vin}) failed: ${status ?? e.message}`);
      throw new BadGatewayException(
        `API Auctions error${status ? ` (${status})` : ''} for VIN ${vin}.`,
      );
    }
  }
}
