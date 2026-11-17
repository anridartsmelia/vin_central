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
import {
  IsBoolean,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  Length,
  Matches,
  MaxLength,
} from 'class-validator';
import { AuthUser, CurrentUser, Roles } from '../auth/decorators';
import {
  FEEDBACK_DEFECTS,
  FEEDBACK_VERDICTS,
  type FeedbackDefect,
  type FeedbackVerdict,
} from '../entities/assessment-feedback.entity';
import { VERDICTS } from './schemas';
import { AiAssessmentService } from './assessment.service';
import { AiFeedbackService } from './feedback.service';
import { AiTranslationService, DEFAULT_LANG } from './translation.service';
import { AiReadinessService } from './readiness.service';

class AssessDto {
  @IsString()
  @Length(6, 17)
  @Matches(/^[A-Za-z0-9]+$/, { message: 'vin must be alphanumeric' })
  vin!: string;
}

class MarkDto {
  /** RFC 6901 pointer into the assessment, e.g. /damage/findings/3. */
  @IsString()
  @MaxLength(200)
  @Matches(/^\/[A-Za-z0-9_\-/~]*$/, { message: 'targetPath must be a JSON pointer' })
  targetPath!: string;

  @IsIn(FEEDBACK_VERDICTS as unknown as string[])
  verdict!: FeedbackVerdict;

  @IsOptional()
  @IsIn(FEEDBACK_DEFECTS as unknown as string[])
  defect?: FeedbackDefect;

  @IsOptional()
  @IsString()
  @MaxLength(4000)
  comment?: string;

  @IsOptional()
  @IsIn(['en', 'ka'])
  lang?: string;
}

class ReviewDto {
  @IsOptional()
  @IsString()
  @MaxLength(4000)
  note?: string;

  @IsOptional()
  @IsIn(VERDICTS as unknown as string[])
  correctedVerdict?: string;

  @IsOptional()
  @IsBoolean()
  submit?: boolean;
}

class ExportQueryDto {
  @IsOptional()
  @IsString()
  since?: string;

  @IsOptional()
  @IsInt()
  limit?: number;
}

/**
 * A VIN in a path segment. Nothing downstream is harmed by a bad one, but
 * answering a confident "everything is missing" for `%20` is worse than
 * refusing it, and echoing a 300-character path back in an error is noise.
 */
const VIN_PARAM = /^[A-Za-z0-9]{6,17}$/;
function assertVin(vin: string): string {
  const v = (vin ?? '').trim();
  if (!VIN_PARAM.test(v)) {
    throw new BadRequestException('vin must be 6-17 alphanumeric characters.');
  }
  return v.toUpperCase();
}

@Controller('ai')
export class AiController {
  constructor(
    private readonly svc: AiAssessmentService,
    private readonly translations: AiTranslationService,
    private readonly feedback: AiFeedbackService,
    private readonly readiness: AiReadinessService,
  ) {}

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

  // --- feedback -------------------------------------------------------------
  // Declared before ':id' so 'feedback' is never parsed as an assessment id.

  /** GET /api/ai/feedback/sections — the addressing vocabulary for the UI. */
  @Get('feedback/sections')
  sections() {
    return this.feedback.sections();
  }

  /** GET /api/ai/feedback/stats — collection progress, for the admin panel. */
  @Get('feedback/stats')
  @Roles('superadmin', 'admin')
  stats() {
    return this.feedback.stats();
  }

  /**
   * GET /api/ai/feedback/export — flat rows for the improvement step.
   * Comments come out verbatim, Georgian included: the reviewer's own words are
   * the evidence, and a paraphrase would be the thing we then acted on.
   */
  @Get('feedback/export')
  @Roles('superadmin', 'admin')
  exportRows(@Query() q: ExportQueryDto) {
    const since = q.since ? new Date(q.since) : undefined;
    if (since && Number.isNaN(since.getTime())) {
      throw new BadRequestException('since must be an ISO date');
    }
    return this.feedback.exportRows({ since, limit: Number(q.limit) || undefined });
  }

  /** GET /api/ai/assessments/:id — poll a run, or replay a stored one. */
  @Get('assessments/:id')
  async one(@Param('id', ParseIntPipe) id: number) {
    const row = await this.svc.get(id);
    if (!row) throw new NotFoundException(`No assessment #${id}`);
    return row;
  }

  /** GET /api/ai/assessments/:id/translation?lang=ka */
  @Get('assessments/:id/translation')
  translation(@Param('id', ParseIntPipe) id: number, @Query('lang') lang?: string) {
    return this.translations.forAssessment(id, lang || DEFAULT_LANG);
  }

  /**
   * POST /api/ai/assessments/:id/translation — produce it, or re-do it.
   *
   * Re-running is deliberately allowed where re-assessing is not: this rewrites
   * a rendering, not a decision, and it costs cents rather than dollars.
   */
  @Post('assessments/:id/translation')
  retranslate(
    @Param('id', ParseIntPipe) id: number,
    @Query('lang') lang?: string,
    @Query('force') force?: string,
    @CurrentUser() user?: AuthUser,
  ) {
    return this.translations.ensure(id, lang || DEFAULT_LANG, force === 'true', user?.email);
  }

  /** GET /api/ai/assessments/:id/feedback — every mark, plus my own review. */
  @Get('assessments/:id/feedback')
  getFeedback(@Param('id', ParseIntPipe) id: number, @CurrentUser() user: AuthUser) {
    return this.feedback.forAssessment(id, user);
  }

  /** POST /api/ai/assessments/:id/feedback — record one mark. */
  @Post('assessments/:id/feedback')
  mark(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: MarkDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.feedback.record(id, body, user);
  }

  /** POST /api/ai/assessments/:id/review — note, corrected verdict, sign-off. */
  @Post('assessments/:id/review')
  review(
    @Param('id', ParseIntPipe) id: number,
    @Body() body: ReviewDto,
    @CurrentUser() user: AuthUser,
  ) {
    return this.feedback.saveReview(id, body, user);
  }

  /**
   * GET /api/ai/readiness/:vin — can this VIN be assessed yet, and if not, what
   * has not been run. The panel uses it to disable the trigger and say why.
   */
  @Get('readiness/:vin')
  readinessFor(@Param('vin') vin: string) {
    return this.readiness.forVin(assertVin(vin));
  }

  /** GET /api/ai/latest/:vin — the newest completed assessment for a VIN. */
  @Get('latest/:vin')
  latest(@Param('vin') vin: string) {
    return this.svc.latestFor(assertVin(vin));
  }
}
