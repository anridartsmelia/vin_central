import {
  BadRequestException,
  ForbiddenException,
  Injectable,
  Logger,
  NotFoundException,
  OnApplicationBootstrap,
  ServiceUnavailableException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type Anthropic from '@anthropic-ai/sdk';
import type { AuthUser } from '../auth/decorators';
import { ClaudeService } from '../ai/claude.service';
import { AiMediaService } from '../ai/media.service';
import { AiProfileService, type VehicleProfile } from '../ai/profile.service';
import {
  CARFAX_ABSENT,
  CARFAX_HEADER,
  CARFAX_HEADER_BARE,
  CARFAX_UNREADABLE,
  PROFILE_HEADER,
} from '../ai/prompts';
import { CollectionService } from '../collection/collection.service';
import { JobQueueService } from '../gathering/job-queue.service';
import { LeaderService } from '../common/leader.service';
import { SettingsService } from '../settings/settings.service';
import { VehiclesService } from '../vehicles/vehicles.service';
import { fakeFirst, fakePhotos } from './expertise.fake';
import {
  EXPERTISE_PROMPT_SHA,
  FIRST_SYSTEM,
  FIRST_TAIL,
  FIRST_TASK,
  PHOTO_SYSTEM,
  PHOTO_TAIL,
} from './expertise.prompts';
import { FirstAnswerSchema, PhotoAnswerSchema, type FirstAnswer, type PhotoAnswer } from './expertise.schemas';
import {
  classifyAll,
  newData,
  SOURCE_KEYS,
  toAskAgain,
  verdict,
  type FailReason,
  type SourceKey,
  type SourceOutcome,
} from './expertise.sources';
import { ExpertiseStore, type CheckRow, type RunRow, type WrongItem } from './expertise.store';
import {
  answerView,
  damageView,
  factGroups,
  feedbackKeys,
  nothingFound,
  sourceViews,
  timelineView,
  type AnswerView,
  type Attributes,
  type CheckStatus,
  type DamageView,
  type FactGroup,
  type SourceView,
  type TimelineView,
} from './expertise.view';

/** What the app shows for one check. Georgian text comes from the model; everything else is codes the app renders. */
export interface CheckView {
  id: number;
  vin: string;
  status: CheckStatus;
  vehicle: {
    title: string | null;
    body: string | null;
    displacement: string | null;
    transmission: string | null;
  };
  sources: SourceView[];
  answer: AnswerView | null;
  photos: { urls: string[]; state: 'waiting' | 'checking' | 'done' | 'none'; note: string | null };
  damage: DamageView | null;
  feedback: { allowed: boolean; sent: boolean; wrong: WrongItem[] };
  error: string | null;
  createdAt: Date;
  firstAnswerAt: Date | null;
  finishedAt: Date | null;
  // ---- read by the redesigned app (apps/expert-web); the first app ignores them
  /** Why the check stopped (not_found, collect_failed, ...), null while it runs or when it finished. */
  errorCode: string | null;
  /** The facts table: each fact with its agreement across sources. */
  facts: FactGroup[];
  /** The CarFax history the first answer read. */
  timeline: TimelineView | null;
  /** The car's picture for lists and the report head: the first analysed photo, else the first auction photo. */
  thumb: string | null;
  /** Sources that could not be asked although the answer is there (a partial answer). */
  missingSources: string[];
  /** A finished or stopped check can be done again: some source failed or did not have the car, or there is no answer. */
  canRecheck: boolean;
  /** The check this one re-did, or null. */
  previousId: number | null;
  /** This check brought no new data and shows the answer of that earlier check (nothing was paid for it), or null. */
  answerFrom: number | null;
  /** Every check of this car, newest first: when, who, each source's answers, and whether the AI answer changed. */
  runs: RunView[];
}

/** One check of a car in its run history. */
export interface RunView {
  id: number;
  at: Date;
  by: string;
  status: CheckStatus;
  errorCode: string | null;
  /** Each source's two answers; empty for a check made before the answers were kept. */
  sources: { key: SourceKey; check: 'ok' | 'failed'; car: 'found' | 'not_found' | null; reason: FailReason | null; asked: boolean }[];
  /** new: the AI answered on this check; same: no new data, the earlier answer stands; none: no answer. */
  answer: 'new' | 'same' | 'none';
}

export interface HistoryItem {
  id: number;
  vin: string;
  vehicle: string | null;
  thumb: string | null;
  status: CheckStatus;
  /** Why it stopped (not_found: the car is in no source), null unless status is error. */
  errorCode: string | null;
  guarantee: 'yes' | 'no' | null;
  kukla: 'no' | 'suspect' | null;
  feedbackSent: boolean;
  lastAt: Date;
}

/** The sentences the app shows when a check stops. Georgian, like everything a user of this app reads. */
const MSG = {
  collectFailed: (names: string) => `მონაცემები ვერ შეგროვდა: ${names}. სცადეთ თავიდან.`,
  collectTimeout: 'მონაცემების შეგროვებას ძალიან დიდი დრო დასჭირდა. სცადეთ თავიდან.',
  noData: 'ამ VIN კოდზე მონაცემები ვერ მოიძებნა.',
  notFound:
    'ამ VIN კოდით მანქანა ვერ მოიძებნა: API Auctions, CarFax და AutoHelperBot შემოწმდა და არცერთს არ აქვს ჩანაწერი. ახალი მანქანის მონაცემები შეიძლება მოგვიანებით გამოჩნდეს — მაშინ შეამოწმეთ თავიდან.',
  sourcesFailed:
    'შემოწმება ვერ დასრულდა: ზოგი წყარო ვერ შემოწმდა, დანარჩენებში მანქანა ვერ მოიძებნა. სცადეთ თავიდან.',
  aiOff: 'AI ამ სერვერზე ჩართული არ არის.',
  cap: 'ხარჯის ლიმიტი ამოიწურა. ადმინისტრატორს შეუძლია მისი გაზრდა.',
  aiFailed: 'AI-მ პასუხი ვერ დააბრუნა. სცადეთ თავიდან.',
  interrupted: 'შემოწმება შეწყდა. სცადეთ თავიდან.',
  photosFailed: 'ფოტოების შემოწმება ვერ მოხერხდა. პასუხი ისტორიის მიხედვით არის.',
  photosInterrupted: 'ფოტოების შემოწმება შეწყდა. პასუხი ისტორიის მიხედვით არის.',
  noPhotos: 'ფოტოები ვერ მოიძებნა. პასუხი ისტორიის მიხედვით არის.',
};

const POLL_MS = 4_000;
const COLLECT_LIMIT_MS = 20 * 60_000;
const VIN = /^[A-Z0-9]{6,17}$/;

class Stop extends Error {
  constructor(readonly userMessage: string, detail?: string) {
    super(detail ?? userMessage);
  }
}

/**
 * The expertise app's one flow: a VIN goes in, every source is collected without asking anyone, the first answer
 * (guarantee yes/no, doll yes/no) comes from the history as soon as the sources are in, and the photo answer follows.
 *
 * It composes the platform's own services (collection, readiness, the vehicle profile, photo fetching, the Claude client,
 * the spend caps) and changes none of them. Its own state is ops.expertise_*; the AI module's assessments and translations
 * are not written: the model answers in Georgian directly, so there is no English report and no translation pass.
 *
 * A VIN is bought once: a search for a VIN that already has a check opens that check. Only a check that ended without an
 * answer ('error') can be started again.
 */
@Injectable()
export class ExpertiseService implements OnApplicationBootstrap {
  private readonly logger = new Logger(ExpertiseService.name);
  private readonly driving = new Set<number>();
  private readonly fake: boolean;
  private readonly recover: boolean;
  private readonly model: string;

  constructor(
    config: ConfigService,
    private readonly store: ExpertiseStore,
    private readonly collection: CollectionService,
    private readonly queue: JobQueueService,
    private readonly profiles: AiProfileService,
    private readonly vehicles: VehiclesService,
    private readonly media: AiMediaService,
    private readonly claude: ClaudeService,
    private readonly settings: SettingsService,
    private readonly leader: LeaderService,
  ) {
    this.fake = config.get<string>('EXPERTISE_AI_FAKE', 'false') === 'true';
    this.recover = config.get<string>('EXPERTISE_RECOVER', 'false') === 'true';
    this.model = this.fake ? 'fake' : config.get<string>('EXPERTISE_AI_MODEL') || this.claude.model;
  }

  status() {
    return { configured: this.fake || this.claude.isConfigured(), fake: this.fake };
  }

  /**
   * After a restart: a check that was collecting is driven again (the collection is re-submitted; sources already held
   * are skipped by the collection itself). A check that was in a model call is not re-bought: without an answer it ends
   * in 'error' (a new search starts again), with the first answer it is finished without the photo answer.
   */
  async onApplicationBootstrap(): Promise<void> {
    // The scheduling instance recovers; EXPERTISE_RECOVER=true makes a single instance without the scheduler do it too.
    if (!this.leader.isScheduler && !this.recover) return;
    if (!(await this.store.ready())) {
      this.logger.warn('ops.expertise_* is not migrated yet (contract "expertise" missing); the expertise routes will fail.');
      return;
    }
    for (const c of await this.store.open()) {
      if (c.status === 'collecting') {
        this.drive(c.id);
      } else if (c.status === 'assessing') {
        await this.store.update(c.id, { status: 'error', error: MSG.interrupted, errorCode: 'interrupted', finishedAt: new Date() });
      } else {
        await this.store.update(c.id, { status: 'done', photosNote: MSG.photosInterrupted, finishedAt: new Date() });
      }
    }
  }

  // ---------------------------------------------------------------------------------------------- the routes

  async start(vinRaw: string, user: AuthUser): Promise<CheckView> {
    const vin = (vinRaw ?? '').trim().toUpperCase();
    if (!VIN.test(vin)) throw new BadRequestException('VIN must be 6-17 letters and digits.');

    let check = await this.store.current(vin);
    let created = false;
    if (!check) {
      check = await this.store.create({
        vin,
        userId: user.id,
        email: user.email,
        model: this.model,
        promptSha: EXPERTISE_PROMPT_SHA,
      });
      created = !!check;
      // null: a request arriving at the same moment created the VIN's check; this one opens it.
      check ??= await this.store.current(vin);
      if (!check) throw new ServiceUnavailableException('The check could not be created. Try again.');
    }
    await this.store.touchView(user.id, check.id);
    if (created) {
      await this.submitCollection(check, user);
      this.drive(check.id);
    }
    return this.view(check.id, user);
  }

  async view(id: number, user: AuthUser): Promise<CheckView> {
    const c = await this.store.get(id);
    if (!c) throw new NotFoundException(`No check #${id}.`);
    const first = c.guarantee as FirstAnswer | null;
    const photo = c.damage as PhotoAnswer | null;
    const [outcomes, unified, mine, runs] = await Promise.all([
      this.outcomesOf(c),
      this.vehicles.getByVin(c.vin),
      this.store.feedback(c.id, user.id),
      this.runs(c.vin),
    ]);
    const nhtsa = (unified?.nhtsa?.raw ?? null) as Record<string, unknown> | null;
    const rows = {
      apiAuctionsRaw: unified?.apiAuctions?.raw ?? null,
      nhtsaRaw: nhtsa,
      carfax: unified?.carfax ? { status: unified.carfax.status, message: unified.carfax.message } : null,
      autohelperbotRaw: unified?.autohelperbot?.raw ?? null,
      fetchedAt: {
        apiauctions: unified?.apiAuctions?.fetchedAt ?? null,
        nhtsa: unified?.nhtsa?.fetchedAt ?? null,
        carfax: unified?.carfax?.fetchedAt ?? null,
        autohelperbot: unified?.autohelperbot?.fetchedAt ?? null,
      },
    };
    const sources = sourceViews(outcomes, rows, first);
    const apiPhotos = (Array.isArray(rows.apiAuctionsRaw) ? rows.apiAuctionsRaw : [])
      .flatMap((r) => ((r as { car_photo?: { photo?: unknown } })?.car_photo?.photo as unknown[]) ?? [])
      .filter((u): u is string => typeof u === 'string');
    const v = unified?.vehicle;
    const title = c.vehicle ?? ([v?.year, v?.make, v?.model].filter(Boolean).join(' ') || null);
    const disp = Number(nhtsa?.DisplacementL);
    const photosPending = c.status === 'assessing' || c.status === 'photos';
    return {
      id: c.id,
      vin: c.vin,
      status: c.status,
      vehicle: {
        title,
        body: (nhtsa?.BodyClass as string) ?? null,
        displacement: Number.isFinite(disp) && disp > 0 ? disp.toFixed(1) : null,
        transmission: (nhtsa?.TransmissionStyle as string) ?? null,
      },
      sources,
      answer: answerView(first, photo, photosPending),
      photos: {
        urls: c.photoUrls,
        state:
          c.status === 'photos'
            ? 'checking'
            : c.status === 'done'
              ? photo
                ? 'done'
                : 'none'
              : c.status === 'error'
                ? 'none'
                : 'waiting',
        note: c.photosNote,
      },
      damage: damageView(photo, c.photoUrls.length),
      feedback: { allowed: c.status === 'done' && !!first, sent: mine !== null, wrong: mine ?? [] },
      error: c.status === 'error' ? c.error ?? MSG.aiFailed : null,
      createdAt: c.createdAt,
      firstAnswerAt: c.firstAnswerAt,
      finishedAt: c.finishedAt,
      errorCode: c.status === 'error' ? c.errorCode ?? 'ai_failed' : null,
      facts: factGroups((unified?.attributes ?? {}) as Attributes, rows, first),
      timeline: timelineView(first),
      thumb: c.photoUrls[0] ?? apiPhotos[0] ?? null,
      missingSources: first && c.status !== 'collecting' ? sources.filter((s) => s.state === 'failed').map((s) => s.key) : [],
      canRecheck: (c.status === 'done' || c.status === 'error') && (!first || outcomes.some((o) => o.car !== 'found')),
      previousId: c.previousId,
      answerFrom: c.answerFrom,
      runs,
    };
  }

  /**
   * A check's source answers: as saved when its collection finished, else (still collecting, or a check from before they
   * were saved) read now from what the platform holds.
   */
  private async outcomesOf(c: CheckRow): Promise<SourceOutcome[]> {
    if (c.status !== 'collecting') {
      const saved = (await this.store.sourceRuns([c.id])).get(c.id);
      if (saved?.length === SOURCE_KEYS.length) return saved;
    }
    return classifyAll(await this.store.evidence(c.vin), c.status === 'collecting', c.createdAt);
  }

  /** The car's run history: every check of the VIN, newest first, with each source's answers. */
  private async runs(vin: string): Promise<RunView[]> {
    const rows: RunRow[] = await this.store.runsForVin(vin);
    const saved = await this.store.sourceRuns(rows.map((r) => r.id));
    return rows.map((r) => ({
      id: r.id,
      at: r.createdAt,
      by: r.requestedEmail,
      status: r.status,
      errorCode: r.status === 'error' ? r.errorCode : null,
      sources: SOURCE_KEYS.flatMap((key) => {
        const o = saved.get(r.id)?.find((x) => x.source === key);
        return o && o.check !== 'waiting' ? [{ key, check: o.check, car: o.car, reason: o.reason, asked: o.asked }] : [];
      }),
      answer: r.answerFrom != null ? 'same' : r.hasAnswer ? 'new' : 'none',
    }));
  }

  async history(user: AuthUser, limit: number, q?: string, offset = 0): Promise<HistoryItem[]> {
    const rows = await this.store.history(
      user.id,
      Math.min(Math.max(limit, 1), 200),
      q?.trim() || undefined,
      Math.max(0, Math.floor(offset) || 0),
    );
    return rows.map((r) => {
      const a = answerView(r.guarantee as FirstAnswer | null, r.damage as PhotoAnswer | null, r.status !== 'done');
      return {
        id: r.id,
        vin: r.vin,
        vehicle: r.vehicle,
        thumb: r.thumb,
        status: r.status,
        errorCode: r.status === 'error' ? r.errorCode : null,
        guarantee: a?.guarantee ?? null,
        kukla: a?.kukla ?? null,
        feedbackSent: r.feedbackSent,
        lastAt: r.lastAt,
      };
    });
  }

  /**
   * "Check again": a new check of the same VIN. Sources that have the car are kept; those that failed or did not have it
   * are asked again (a new car may have appeared since). The AI answers again, which is paid, only when that brought new
   * data or there is no answer yet; otherwise the earlier answer stands and the check records "no new data". A check of
   * that VIN that is running is opened instead, so two clicks still make one. The earlier check stays as it was.
   */
  async recheck(id: number, user: AuthUser): Promise<CheckView> {
    const old = await this.store.get(id);
    if (!old) throw new NotFoundException(`No check #${id}.`);
    if (old.status !== 'done' && old.status !== 'error') {
      return this.view(old.id, user);
    }
    let check = await this.store.running(old.vin);
    let created = false;
    if (!check) {
      check = await this.store.create({
        vin: old.vin,
        userId: user.id,
        email: user.email,
        model: this.model,
        promptSha: EXPERTISE_PROMPT_SHA,
        previousId: old.id,
      });
      created = !!check;
      check ??= await this.store.running(old.vin);
      if (!check) throw new ServiceUnavailableException('The check could not be created. Try again.');
    }
    await this.store.touchView(user.id, check.id);
    if (created) {
      await this.submitCollection(check, user, toAskAgain(await this.outcomesOf(old)));
      this.drive(check.id);
    }
    return this.view(check.id, user);
  }

  /**
   * One answer per user per check, replaced when sent again. Only what the user marked wrong is stored: an item left
   * unchecked counts as correct, so "nothing marked" is a valid answer (all correct).
   */
  async saveFeedback(id: number, wrong: { key: string; comment?: string | null }[], user: AuthUser): Promise<CheckView> {
    const c = await this.store.get(id);
    if (!c) throw new NotFoundException(`No check #${id}.`);
    if (c.status !== 'done' || !c.guarantee) throw new BadRequestException('Feedback is taken once the check is finished.');
    const allowed = new Set(feedbackKeys(c.damage as PhotoAnswer | null));
    const seen = new Set<string>();
    const items: WrongItem[] = [];
    for (const w of wrong) {
      if (!allowed.has(w.key)) throw new BadRequestException(`Unknown item: ${w.key}`);
      if (seen.has(w.key)) continue;
      seen.add(w.key);
      items.push({ key: w.key, comment: w.comment?.trim() ? w.comment.trim().slice(0, 4000) : null });
    }
    await this.store.saveFeedback(id, user.id, user.email, items);
    return this.view(id, user);
  }

  // ---------------------------------------------------------------------------------------------- the flow

  /**
   * Every source, no approval step. The collection skips what is already held, except the sources named in `again` (a
   * check again asks those once more), and refuses a reached spend cap.
   */
  private async submitCollection(c: CheckRow, user: { id: number; email: string }, again: SourceKey[] = []): Promise<void> {
    try {
      await this.collection.submitVin(c.vin, false, user.id, user.email, again);
    } catch (e) {
      const cap = e instanceof ForbiddenException;
      await this.fail(c.id, cap ? MSG.cap : MSG.collectFailed('ყველა წყარო'), e, cap ? 'cap' : 'collect_failed');
    }
  }

  /** Detached: the request that started the check has already been answered. */
  private drive(id: number): void {
    if (this.driving.has(id)) return;
    this.driving.add(id);
    void this.run(id)
      .catch((e) => this.logger.error(`check #${id} crashed: ${e instanceof Error ? e.message : e}`))
      .finally(() => this.driving.delete(id));
  }

  private async run(id: number): Promise<void> {
    let c = await this.store.get(id);
    if (!c || c.status !== 'collecting') return;
    const outcomes = await this.waitForSources(c);
    if (!outcomes) return;
    c = (await this.store.get(id)) ?? c;
    if (c.status !== 'collecting') return;
    await this.store.saveSourceRuns(c.id, outcomes);

    // The three endings of a collection: the car is somewhere (answer), nowhere although every source answered (say so,
    // no AI), or nowhere among the sources that answered while others could not be checked (say that, try again).
    const v = verdict(outcomes);
    if (v === 'not_found') return this.fail(c.id, MSG.notFound, 'every history source answered; none has this VIN', 'not_found');
    if (v === 'sources_failed') {
      const failed = outcomes.filter((o) => o.check === 'failed').map((o) => `${o.source}: ${o.reason}`).join(', ');
      return this.fail(c.id, MSG.sourcesFailed, `no source has the car; could not check ${failed}`, 'sources_failed');
    }
    if (c.previousId && (await this.reuseAnswer(c, outcomes))) return;
    await this.assess(c);
  }

  /**
   * A check again that brought no new data keeps the earlier answer instead of buying the same one again: the newest
   * answered check of the VIN is copied when every source that has the car now had it then too.
   */
  private async reuseAnswer(c: CheckRow, outcomes: SourceOutcome[]): Promise<boolean> {
    const prior = (await this.store.runsForVin(c.vin)).find((r) => r.id < c.id && r.status === 'done' && r.hasAnswer);
    if (!prior) return false;
    const then = (await this.store.sourceRuns([prior.id])).get(prior.id);
    const foundThen = new Set((then ?? []).filter((o) => o.car === 'found').map((o) => o.source));
    const same = then?.length
      ? outcomes.filter((o) => o.car === 'found').every((o) => foundThen.has(o.source))
      : !newData(outcomes);
    if (!same) return false;
    const p = await this.store.get(prior.id);
    if (!p?.guarantee) return false;
    await this.store.update(c.id, {
      status: 'done',
      vehicle: p.vehicle,
      guarantee: p.guarantee,
      damage: p.damage,
      photoUrls: p.photoUrls,
      photosNote: p.photosNote,
      answerFrom: p.answerFrom ?? p.id,
      firstAnswerAt: new Date(),
      finishedAt: new Date(),
    });
    this.logger.log(`check #${c.id} (${c.vin}): no new data, the answer of check #${p.answerFrom ?? p.id} stands (nothing paid)`);
    return true;
  }

  /**
   * Wait until the collection is over, then read each source's two answers. Over means the VIN is no longer in the
   * collection queue; after a restart (the in-memory queue is empty and the collection's rows are left half-way) it is
   * asked once more. A collection that never ends stops the check after the time limit.
   */
  private async waitForSources(c: CheckRow): Promise<SourceOutcome[] | null> {
    const started = Date.now();
    let resubmitted = false;
    for (;;) {
      const now = await this.store.get(c.id);
      if (!now || now.status !== 'collecting') return null;
      if (!this.queue.isInFlight(c.vin)) {
        const ev = await this.store.evidence(c.vin);
        const halfWay = SOURCE_KEYS.some((s) => ['pending', 'running'].includes(ev.gathering[s]?.status ?? ''));
        if (!halfWay || resubmitted) return classifyAll(ev, false, c.createdAt);
        resubmitted = true;
        await this.submitCollection(now, { id: now.requestedBy, email: now.requestedEmail }, await this.askAgainFor(now));
      }
      if (Date.now() - started > COLLECT_LIMIT_MS) {
        await this.fail(c.id, MSG.collectTimeout, 'collection time limit', 'collect_timeout');
        return null;
      }
      await new Promise((res) => setTimeout(res, POLL_MS));
    }
  }

  /** The sources a check again asks once more: those of the check it re-does that failed or did not have the car. */
  private async askAgainFor(c: CheckRow): Promise<SourceKey[]> {
    if (!c.previousId) return [];
    const prev = await this.store.get(c.previousId);
    return prev ? toAskAgain(await this.outcomesOf(prev)) : [];
  }

  private async assess(c: CheckRow): Promise<void> {
    if (!this.status().configured) return this.fail(c.id, MSG.aiOff, 'ANTHROPIC_API_KEY is not set', 'ai_off');
    await this.store.update(c.id, { status: 'assessing' });

    let profile: VehicleProfile;
    try {
      profile = await this.profiles.gather(c.vin);
    } catch (e) {
      return this.fail(c.id, MSG.aiFailed, e, 'ai_failed');
    }
    if (!profile.hasAnySource) return this.fail(c.id, MSG.noData, 'no source holds this VIN', 'no_data');
    // Nothing in any source: say so, and do not pay the AI to read an empty profile.
    const held = await this.vehicles.getByVin(c.vin);
    if (
      nothingFound({
        apiAuctionsRaw: held?.apiAuctions?.raw ?? null,
        nhtsaRaw: held?.nhtsa?.raw ?? null,
        carfax: held?.carfax ? { status: held.carfax.status, message: held.carfax.message } : null,
        autohelperbotRaw: held?.autohelperbot?.raw ?? null,
      })
    ) {
      return this.fail(c.id, MSG.notFound, 'no source has a record of this VIN', 'not_found');
    }
    await this.store.update(c.id, { vehicle: profile.name });

    let tokensIn = 0;
    let tokensOut = 0;
    let cents = 0;

    // --- the first answer: guarantee and doll from the history, before any photo is fetched.
    let first: FirstAnswer;
    try {
      if (this.fake) {
        first = fakeFirst();
      } else {
        await this.settings.assertWithinCap('ai_assessment', c.requestedEmail);
        const g = await this.claude.parse('expertise-first', FIRST_SYSTEM, this.firstContent(profile), FirstAnswerSchema, {
          model: this.model,
          maxTokens: 24000,
        });
        first = g.data;
        tokensIn += g.usage.inputTokens;
        tokensOut += g.usage.outputTokens;
        cents += g.usage.costCents;
        await this.settings.recordSpend('ai_assessment', c.vin, g.usage.costCents, c.requestedEmail);
      }
    } catch (e) {
      return this.fail(c.id, e instanceof ForbiddenException ? MSG.cap : MSG.aiFailed, e, e instanceof ForbiddenException ? 'cap' : 'ai_failed');
    }
    await this.store.update(c.id, {
      status: 'photos',
      guarantee: first as unknown as Record<string, unknown>,
      firstAnswerAt: new Date(),
      inputTokens: tokensIn,
      outputTokens: tokensOut,
      costCents: cents,
    });

    // --- the photo answer. Whatever happens here, the first answer stands and the check finishes.
    let photosNote: string | null = null;
    let photo: PhotoAnswer | null = null;
    try {
      const photos = await this.media.fetchPhotos(profile.photoUrls);
      await this.store.update(c.id, { photoUrls: photos.used });
      if (!photos.blocks.length) {
        photosNote = MSG.noPhotos;
      } else if (this.fake) {
        photo = fakePhotos(photos.used.length);
      } else {
        await this.settings.assertWithinCap('ai_assessment', c.requestedEmail);
        const d = await this.claude.parse(
          'expertise-photos',
          PHOTO_SYSTEM,
          this.photoContent(profile, first, photos.blocks),
          PhotoAnswerSchema,
          // As the platform's damage pass: being wrong here costs more than thinking does. 16k truncated mid-object there.
          { model: this.model, effort: 'max', maxTokens: 32000 },
        );
        photo = d.data;
        tokensIn += d.usage.inputTokens;
        tokensOut += d.usage.outputTokens;
        cents += d.usage.costCents;
        await this.settings.recordSpend('ai_assessment', c.vin, d.usage.costCents, c.requestedEmail);
      }
    } catch (e) {
      photosNote = e instanceof ForbiddenException ? MSG.cap : MSG.photosFailed;
      this.logger.error(`check #${c.id} (${c.vin}) photo answer failed: ${e instanceof Error ? e.message : e}`);
    }
    await this.store.update(c.id, {
      status: 'done',
      damage: photo as unknown as Record<string, unknown> | null,
      photosNote,
      inputTokens: tokensIn,
      outputTokens: tokensOut,
      costCents: cents,
      finishedAt: new Date(),
    });
    this.logger.log(`check #${c.id} (${c.vin}) done, ${cents}¢`);
  }

  private async fail(id: number, userMessage: string, cause: unknown, code: string): Promise<void> {
    const detail = cause instanceof Error ? cause.message : cause ? String(cause) : userMessage;
    this.logger.warn(`check #${id} stopped (${code}): ${detail}`);
    await this.store.update(id, { status: 'error', error: userMessage, errorCode: code, finishedAt: new Date() });
  }

  // ---------------------------------------------------------------------------------------------- model input

  private firstContent(p: VehicleProfile): Anthropic.ContentBlockParam[] {
    return [
      { type: 'text', text: `${FIRST_TASK}\n\n${PROFILE_HEADER}\n${this.profiles.forModel(p)}` },
      {
        type: 'text',
        text: p.carfaxText
          ? `${CARFAX_HEADER}\n${p.carfaxText}`
          : `${CARFAX_HEADER_BARE}\n${p.carfaxRef ? CARFAX_UNREADABLE : CARFAX_ABSENT}`,
      },
      { type: 'text', text: FIRST_TAIL },
    ];
  }

  private photoContent(
    p: VehicleProfile,
    first: FirstAnswer,
    images: Anthropic.ImageBlockParam[],
  ): Anthropic.ContentBlockParam[] {
    const firstAnswer = {
      verdict: first.verdict,
      reason_codes: first.reason_codes,
      doll_signals: first.doll_signals.map((s) => ({ criterion_key: s.criterion_key, triggered: s.triggered })),
      policy_checks: first.policy_checks.map((s) => ({ check: s.check, result: s.result })),
    };
    return [
      {
        type: 'text',
        text:
          `Vehicle: ${p.name} (VIN ${p.vin}).\n` +
          `Auction records list the damage as: ${p.damageRaw.join(', ') || 'not stated'}.\n` +
          `Odometer: ${p.odometerRaw ?? 'unknown'}.\n` +
          `The first answer, from the history:\n${JSON.stringify(firstAnswer, null, 2)}\n\n` +
          `${images.length} photographs follow, in order (index 0 first).`,
      },
      ...images,
      { type: 'text', text: PHOTO_TAIL },
    ];
  }
}
