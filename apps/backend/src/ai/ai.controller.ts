import {
  BadRequestException,
  Body,
  Controller,
  Get,
  NotFoundException,
  Param,
  ParseIntPipe,
  Post,
  Query,
} from '@nestjs/common';
import { IsString, Length, Matches } from 'class-validator';
import { AuthUser, CurrentUser } from '../auth/decorators';
import { AiAssessmentService } from './assessment.service';

class AssessDto {
  @IsString()
  @Length(6, 17)
  @Matches(/^[A-Za-z0-9]+$/, { message: 'vin must be alphanumeric' })
  vin!: string;
}

@Controller('ai')
export class AiController {
  constructor(private readonly svc: AiAssessmentService) {}

  /** GET /api/ai/status — lets the UI hide the trigger when unconfigured. */
  @Get('status')
  status() {
    return { configured: this.svc.isConfigured() };
  }

  /** POST /api/ai/assess { vin } — returns immediately with a row to poll. */
  @Post('assess')
  async assess(@Body() body: AssessDto, @CurrentUser() user?: AuthUser) {
    if (!this.svc.isConfigured()) {
      throw new BadRequestException(
        'AI is not configured — set ANTHROPIC_API_KEY on the backend.',
      );
    }
    return this.svc.start(body.vin, user?.email);
  }

  /** GET /api/ai/assessments?vin= — history, newest first. */
  @Get('assessments')
  list(@Query('vin') vin?: string, @Query('limit') limit = '50') {
    return this.svc.history(vin, Number(limit) || 50);
  }

  /** GET /api/ai/assessments/:id — poll a run, or replay a stored one. */
  @Get('assessments/:id')
  async one(@Param('id', ParseIntPipe) id: number) {
    const row = await this.svc.get(id);
    if (!row) throw new NotFoundException(`No assessment #${id}`);
    return row;
  }

  /** GET /api/ai/latest/:vin — the newest completed assessment for a VIN. */
  @Get('latest/:vin')
  latest(@Param('vin') vin: string) {
    return this.svc.latestFor(vin);
  }
}
