import { Body, Controller, Delete, Get, HttpCode, Logger, Param, Patch, Post, Req, Res } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { IsIn, IsOptional, IsString, IsUUID, Length } from 'class-validator';
import type { Request, Response } from 'express';
import { CurrentUser, Roles, type AuthUser } from '../auth/decorators';
import { extractSessionJwt, readSessionConfig } from '../auth/session';
import { apiError } from '../common/api-error';
import { getRequestId, type RidRequest } from '../common/request-id';
import { AssistantError } from './assistant.orchestrator';
import { AssistantService } from './assistant.service';

export class ActionDto {
  @IsOptional()
  @IsUUID()
  conversation_id?: string;
}

/** The platform's closed error codes for a confirm or cancel that cannot happen; params.reason says exactly why. */
function actionError(out: { status: number; body: Record<string, unknown> }) {
  const code = String(out.body.code ?? '');
  const message = String(out.body.message ?? 'This cannot be done.');
  if (code === 'expired' || code === 'used') return apiError(409, 'already_finished', message, { params: { reason: `action_${code}` } });
  if (code === 'report_not_started') return apiError(502, 'upstream_error', message, { params: { reason: 'report_not_started', status: Number(out.body.status ?? 0) } });
  if (code === 'not_available') return apiError(503, 'ai_not_configured', message, { params: { reason: 'actions_unavailable' } });
  return apiError(404, 'not_found', message, { params: { reason: 'action_not_found' } });
}

/** A new name for one of the caller's conversations. */
export class RenameDto {
  @IsString()
  @Length(1, 200)
  title!: string;
}

export class ChatDto {
  @IsString()
  @Length(1, 4000)
  message!: string;

  @IsOptional()
  @IsUUID()
  conversation_id?: string;

  @IsOptional()
  @IsIn(['en', 'ka'])
  lang?: 'en' | 'ka';
}

/**
 * The assistant's HTTP surface, native routes of docs/contracts/route-policy.json (assistant.*):
 *
 *   GET  /api/assistant/status                 every role   configured or why not, the role's tools, the user's daily limit
 *   GET  /api/assistant/conversations          every role   the user's own conversations
 *   GET  /api/assistant/conversations/:id      every role   one of the user's own (404 for anyone else's)
 *   POST /api/assistant/chat                   every role   one question, answered as server-sent events (text/event-stream)
 *   GET  /api/assistant/usage                  admin_up     today's assistant spend per user and against the caps
 *   DELETE /api/assistant/conversations/:id    superadmin   delete one of their own conversations (audit stays)
 *   PATCH  /api/assistant/conversations/:id    every role   rename one of their own conversations (audited)
 *   POST /api/assistant/actions/:id/confirm    every role   the person's click that runs a proposed paid fetch
 *   POST /api/assistant/actions/:id/cancel     every role   the person declines it
 *
 * POST /chat needs X-VC-Csrf with the session cookie, like every state-changing route. Refusals before the stream opens use
 * the platform's error body: 503 ai_not_configured (params.reason), 429 concurrency_limited (one question per user at a time),
 * 503 busy. Everything after (caps reached, the engine declining) arrives as events inside a 200 stream.
 */
@Controller('assistant')
@Roles('superadmin', 'admin', 'expert')
export class AssistantController {
  private readonly logger = new Logger('Assistant');
  private readonly cookieName: string;

  constructor(private readonly svc: AssistantService, config: ConfigService) {
    this.cookieName = readSessionConfig(config).cookieName;
  }

  @Get('status')
  status(@CurrentUser() user: AuthUser) {
    return this.svc.status(user);
  }

  @Get('conversations')
  conversations(@CurrentUser() user: AuthUser) {
    return this.svc.conversations(user);
  }

  @Get('conversations/:id')
  async conversation(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    const c = await this.svc.conversation(user, id);
    if (!c) throw apiError(404, 'not_found', 'No such conversation.');
    return c;
  }

  @Get('usage')
  @Roles('superadmin', 'admin')
  usage() {
    return this.svc.usage();
  }

  /**
   * A superadmin deletes one of their own conversations (404 for an unknown id and for somebody else's). Like every
   * DELETE on the platform it is superadmin only (RolesGuard); other roles keep their conversations.
   */
  @Delete('conversations/:id')
  @Roles('superadmin')
  @HttpCode(204)
  async deleteConversation(@Param('id') id: string, @CurrentUser() user: AuthUser): Promise<void> {
    if (!(await this.svc.deleteConversation(user, id))) throw apiError(404, 'not_found', 'No such conversation.');
  }

  /**
   * The owner renames one of their conversations ({ title }, 1-200 characters, tidied to one line). 404 for an unknown
   * id and for somebody else's, 422 validation_failed for a name that is empty once tidied. Every role may rename its own; the
   * rename is audited in ops.assistant_audit (conversation_renamed). Needs X-VC-Csrf with the session cookie (global rule).
   */
  @Patch('conversations/:id')
  @HttpCode(200)
  async renameConversation(@Param('id') id: string, @Body() body: RenameDto, @CurrentUser() user: AuthUser, @Req() req: Request) {
    const out = await this.svc.renameConversation(user, getRequestId(req as unknown as RidRequest), id, body.title);
    if (out === 'invalid') throw apiError(422, 'validation_failed', 'Give the conversation a name.', { details: [{ field: 'title', issue: 'empty', message: 'Give the conversation a name.' }] });
    if (!out) throw apiError(404, 'not_found', 'No such conversation.');
    return out;
  }

  /**
   * The person pressed Confirm on a paid-fetch card. Session cookie + X-VC-Csrf (the global CSRF rule), the same user
   * and conversation the action was proposed in, once, before it expires. The engine has no way to call this.
   */
  @Post('actions/:id/confirm')
  @HttpCode(200)
  async confirmAction(@Param('id') id: string, @Body() body: ActionDto, @CurrentUser() user: AuthUser, @Req() req: Request) {
    const token = extractSessionJwt(this.cookieName)(req);
    if (!token) throw apiError(401, 'auth_required', 'Sign in to continue.');
    const out = await this.svc.confirmAction(user, token, getRequestId(req as unknown as RidRequest), id, body?.conversation_id ?? null);
    if (out.status !== 200) throw actionError(out);
    return out.body;
  }

  @Post('actions/:id/cancel')
  @HttpCode(200)
  cancelAction(@Param('id') id: string, @CurrentUser() user: AuthUser) {
    const out = this.svc.cancelAction(user, id);
    if (out.status !== 200) throw actionError(out);
    return out.body;
  }

  @Post('chat')
  async chat(@Body() body: ChatDto, @CurrentUser() user: AuthUser, @Req() req: Request, @Res() res: Response): Promise<void> {
    const token = extractSessionJwt(this.cookieName)(req);
    if (!token) throw apiError(401, 'auth_required', 'Sign in to continue.');
    let release: () => void;
    await this.svc.refresh();
    try {
      release = this.svc.begin(user.id);
    } catch (e) {
      if (e instanceof AssistantError) {
        if (e.code === 'not_configured') throw apiError(503, 'ai_not_configured', 'The assistant is not configured on this instance.', { params: { reason: e.reason ?? null } });
        if (e.code === 'busy_user') throw apiError(429, 'concurrency_limited', 'Your previous question is still being answered.', { retryAfterS: 5 });
        throw apiError(503, 'busy', 'The assistant is busy. Try again shortly.', { retryAfterS: 10 });
      }
      throw e;
    }

    const rid = getRequestId(req as RidRequest, res);
    const ctrl = new AbortController();
    res.status(200);
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Accel-Buffering', 'no');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders();
    const emit = (event: string, data: Record<string, unknown>) => {
      if (res.writableEnded || res.destroyed) return;
      res.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`);
    };
    // The reader closed the page or pressed Stop: stop the engine (the call made so far is booked).
    res.on('close', () => {
      if (!res.writableEnded) ctrl.abort();
    });
    const beat = setInterval(() => {
      if (!res.writableEnded && !res.destroyed) res.write(': ping\n\n');
    }, 15_000);
    try {
      await this.svc.ask({
        user: { id: user.id, email: user.email, role: user.role },
        rid,
        message: body.message,
        conversationId: body.conversation_id ?? null,
        lang: body.lang === 'ka' ? 'ka' : 'en',
        platform: this.svc.platformFor(token, rid, ctrl.signal),
        signal: ctrl.signal,
        emit,
      });
    } catch (err) {
      this.logger.error(`assistant question failed: ${(err as Error)?.constructor?.name ?? 'Error'}: ${String((err as Error)?.message ?? '').slice(0, 200)}`);
      emit('error', { code: 'internal_error', message: 'The assistant failed. Try again.' });
    } finally {
      clearInterval(beat);
      release();
      if (!res.writableEnded) res.end();
    }
  }
}
