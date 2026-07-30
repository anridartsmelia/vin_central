import {
  BadGatewayException,
  HttpException,
  Injectable,
  InternalServerErrorException,
  Logger,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { HttpService } from '@nestjs/axios';
import { AxiosError } from 'axios';
import { firstValueFrom } from 'rxjs';
import { GetCarByVinDto } from './dto/get-car-by-vin.dto';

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
        'APIAUCTIONS_API_TOKEN is not set — requests to API Auctions will fail with 401.',
      );
    }
  }

  /**
   * Look up a vehicle and its trading history by VIN.
   * Mirrors: POST {base}/api/v1/get-car-vin?api_token=...&vin_number=...&only_with_color=...
   */
  async getCarByVin(dto: GetCarByVinDto): Promise<unknown> {
    if (!this.apiToken) {
      throw new InternalServerErrorException(
        'APIAUCTIONS_API_TOKEN is not configured on the server.',
      );
    }

    const url = `${this.baseUrl}/api/v1/get-car-vin`;
    const params = {
      api_token: this.apiToken,
      vin_number: dto.vin,
      only_with_color: dto.only_with_color ?? 0,
    };

    try {
      const response = await firstValueFrom(
        this.http.post(url, null, { params }),
      );
      return response.data;
    } catch (error) {
      throw this.toHttpException(error, dto.vin);
    }
  }

  /** Translate an upstream/axios failure into a clean HttpException. */
  private toHttpException(error: unknown, vin: string): HttpException {
    const axiosError = error as AxiosError;

    if (axiosError.response) {
      const status = axiosError.response.status;
      const data = axiosError.response.data;
      this.logger.warn(
        `API Auctions get-car-vin(${vin}) responded ${status}: ${JSON.stringify(data)?.slice(0, 300)}`,
      );
      // Propagate the upstream status so callers see 401/402/422 as-is.
      return new HttpException(
        {
          statusCode: status,
          source: 'apiauctions.io',
          message: this.messageForStatus(status),
          upstream: data,
        },
        status,
      );
    }

    // No response = network/timeout/DNS problem reaching the provider.
    this.logger.error(
      `API Auctions get-car-vin(${vin}) failed with no response: ${axiosError.message}`,
    );
    return new BadGatewayException('Could not reach the API Auctions service.');
  }

  private messageForStatus(status: number): string {
    switch (status) {
      case 401:
        return 'Unauthorized — the API Auctions token is missing or invalid.';
      case 402:
        return 'Payment required — no active paid plan on the API Auctions account.';
      case 422:
        return 'Unprocessable — check the vin/parameters sent to API Auctions.';
      default:
        return 'API Auctions returned an error.';
    }
  }
}
