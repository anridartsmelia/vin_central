import type { Role } from '../../entities/user.entity';
import { MODULE_IDS, MODULES, PAID_MODULE, PAID_SOURCES } from '../../reports/report-catalog';
import type { PendingAction, PendingActionView, ReportActionRequest } from '../actions';
import type { PlatformClient, PlatformResponse } from './platform-client';
import type { ObjectSchema } from './validate';

/**
 * The assistant's tools and the role matrix (extended). Every tool calls the platform's own API as the
 * signed-in user (tools/platform-client.ts). They can also start a VIN report (POST /api/reports, as Run on the car page
 * does). A report that PAYS a source (a fresh CarFax, APIAuctions or AI-assessment fetch) is never started by a tool: the tool
 * proposes it (actions.ts), the chat shows a card, and only the person's Confirm click posts it (assistant.controller.ts).
 * ASSISTANT_PAID_CONFIRM_ROLES can drop that click for a role; it is required for every role by default. Nothing else changes
 * anything (no accounts, roles, settings or deletions).
 *
 * Default matrix (conservative; the user has not decided it, docs in the release notes):
 *   expert      car facts, the full VIN answer, resale price, time to sell, market, listings, dealer matches, glossary
 *   admin       expert + users overview, jobs overview, spend overview
 *   superadmin  admin + service health
 * The route policy enforces the same again (a tool that called a route the role may not open would get 403), and the executor
 * refuses any tool that is not in the role's list before anything is called, whatever the engine asks for.
 */

export type ToolRole = Role;

export interface ToolContext {
  api: PlatformClient;
  lang: 'en' | 'ka';
  /** ASSISTANT_DEALER_NAMES: send dealer names to the engine (default false: ids, scores, cities only). */
  dealerNames: boolean;
  /** Who asks and where, for actions that need the person's confirmation. Absent in the eval and old callers. */
  user?: { id: number; role: ToolRole };
  conversationId?: string;
  /** Store a paid action for the person to confirm (actions.ts). Absent: a paid fetch is refused. */
  propose?: (a: Omit<PendingAction, 'id' | 'createdAt' | 'expiresAt' | 'state' | 'userId' | 'conversationId'>) => PendingActionView;
  /** ASSISTANT_PAID_CONFIRM_ROLES: must this role confirm a paid fetch in the chat (default: every role)? */
  confirmPaid?: boolean;
}

export interface ToolOutcome {
  /** The HTTP status that decided the outcome (the first failing call, else 200). */
  status: number;
  ok: boolean;
  /** What the engine reads (before shaping and redaction). */
  result: Record<string, unknown>;
  /** Route ids of docs/contracts/route-policy.json that were called. */
  routes: string[];
  /** Fields the shaper drops for this tool in addition to the global list. */
  dropAlso?: string[];
  /** An action proposed for the person to confirm; the chat shows it as a card. */
  action?: PendingActionView;
}

export interface ToolSpec {
  name: string;
  /** English label for the chat page ("Read: Car facts"); Georgian in the frontend dictionary. */
  label: string;
  roles: readonly ToolRole[];
  description: string;
  input_schema: ObjectSchema;
  /** False keeps the statistical key names (the tools that explain the math); default: everyday names (tools/shape.ts). */
  plainKeys?: boolean;
  run(ctx: ToolContext, input: Record<string, unknown>): Promise<ToolOutcome>;
}

const ALL: readonly ToolRole[] = ['expert', 'admin', 'superadmin'];
const ADMIN_UP: readonly ToolRole[] = ['admin', 'superadmin'];
const SUPER: readonly ToolRole[] = ['superadmin'];

const VIN = { type: 'string' as const, description: 'The car\'s VIN: 17 letters and digits (older records may hold 6 to 16).', pattern: '^[A-Za-z0-9]{6,17}$', minLength: 6, maxLength: 17 };
const REPAIR = { type: 'number' as const, description: 'Estimated repair cost in USD, when the user gave one. Without it the bid limit says a repair estimate is needed.', minimum: 0, maximum: 200000 };
const MILEAGE = { type: 'number' as const, description: 'Odometer in kilometres, when known.', minimum: 0, maximum: 1000000 };
const UNIT = { type: 'string' as const, description: 'A model unit key exactly as the platform writes it, e.g. "Camry [XV50]" (market_catalog lists them; car_facts gives a car\'s).', minLength: 2, maxLength: 80 };
const SEGMENT = { type: 'string' as const, description: 'A segment name exactly as market_catalog lists it.', minLength: 2, maxLength: 60 };

/** Plain words for the engine; never the raw status, never a server message (it could carry anything). */
export function failure(status: number, pending?: boolean): Record<string, unknown> {
  if (pending || status === 202) return { error: 'still_computing', message: 'The platform is still computing this answer. Ask again in a minute.' };
  if (status === 401) return { error: 'session_expired', message: 'The user\'s session has ended; they need to sign in again.' };
  if (status === 403) return { error: 'not_allowed_for_this_role', message: 'This data is not available to the user\'s role.' };
  if (status === 404) return { error: 'not_found', message: 'The platform has no record for this.' };
  if (status === 400 || status === 422) return { error: 'invalid_input', message: 'The platform did not accept these inputs.' };
  if (status === 429) return { error: 'busy', message: 'The platform asked to slow down. Try again shortly.' };
  if (status === 503 || status === 502 || status === 504) return { error: 'unavailable', message: 'This part of the platform is not available right now.' };
  return { error: 'failed', message: 'The platform could not answer this.' };
}

function outcome(routes: string[], parts: Array<[string, PlatformResponse]>, extra: Record<string, unknown> = {}, dropAlso?: string[]): ToolOutcome {
  const result: Record<string, unknown> = { ...extra };
  let status = 200;
  let anyOk = false;
  for (const [key, r] of parts) {
    if (r.status >= 200 && r.status < 300 && !r.pending) {
      result[key] = r.body;
      anyOk = true;
    } else {
      result[key] = failure(r.status, r.pending);
      if (status === 200) status = r.pending ? 202 : r.status;
    }
  }
  return { status: anyOk ? 200 : status, ok: anyOk, result, routes, dropAlso };
}

const enc = encodeURIComponent;
const up = (v: unknown) => String(v).toUpperCase();

function refusedOutcome(status: number, error: string, message: string): ToolOutcome {
  return { status, ok: false, result: { error, message }, routes: [] };
}

const REPORT_ID = /^[0-9a-f-]{36}$/;
const REPORT_FINAL = new Set(['done', 'partial', 'failed', 'cancelled']);

/** The id POST /api/reports answered with (202 new, 200 reused), or null. */
export function reportId(r: PlatformResponse): string | null {
  if (r.status !== 200 && r.status !== 202) return null;
  const id = (r.body as { id?: unknown } | null)?.id;
  return typeof id === 'string' && REPORT_ID.test(id) ? id : null;
}

/** The platform's answer for a VIN it does not hold: 404, or a price answer that says the VIN is not in VIN Central. */
export function notKnown(r: PlatformResponse): boolean {
  if (r.status === 404) return true;
  if (r.status !== 200 || !r.body || typeof r.body !== 'object') return false;
  const b = r.body as { ok?: unknown };
  return b.ok === false && /not in VIN Central/i.test(JSON.stringify(r.body).slice(0, 1000));
}

/** The free modules that make a new VIN known: the vehicle record and the NHTSA decode (make, model, year). */
export const FREE_FACTS = ['facts.vehicle', 'facts.nhtsa'] as const;

/**
 * Make a VIN the platform has never seen known, for free: a facts-only VIN report (the vehicle record and the NHTSA
 * decode, the same run as Run on the car page with only those two ticked), as the user. Returns the report id, or null when
 * the platform refused (an invalid VIN) or the run did not finish in time.
 */
export async function registerVin(api: PlatformClient, vin: string, lang: 'en' | 'ka'): Promise<string | null> {
  if (!api.post) return null;
  const r = await api.post('/reports', { vin, modules: [...FREE_FACTS], lang, confirm_spend: false });
  const id = reportId(r);
  if (!id) return null;
  const done = await waitReport(api, id, 25_000);
  const st = String((done.body as { status?: unknown } | null)?.status ?? '');
  return st === 'done' || st === 'partial' ? id : null;
}

/** The note the engine gets when a VIN was new: what was done for free and what the paid fetch would add. */
const NEW_VIN_NOTE =
  'This VIN was new to VIN Central. It was identified for free from the NHTSA decode (make, model, year) and priced from that. It has no auction history, condition or damage yet, so there is no bid limit: offer a fresh APIAuctions fetch (start_report with fresh_apiauctions), which is paid and needs the person\'s confirmation.';

/** GET a per-VIN route; if the platform does not know the VIN, register it for free and ask once more. */
async function getKnown(ctx: ToolContext, vin: string, path: string, query?: Record<string, string | number | boolean | undefined | null>): Promise<{ r: PlatformResponse; registered: string | null }> {
  const first = await ctx.api.get(path, query);
  if (!notKnown(first)) return { r: first, registered: null };
  const id = await registerVin(ctx.api, vin, ctx.lang);
  if (!id) return { r: first, registered: null };
  return { r: await ctx.api.get(path, query), registered: id };
}

/** Read the report until it is finished or `waitMs` has passed; the last read is returned either way. */
export async function waitReport(api: PlatformClient, id: string, waitMs: number, stepMs = 2000): Promise<PlatformResponse> {
  const t0 = Date.now();
  let last = await api.get(`/reports/${enc(id)}`);
  while (last.status === 200 && !REPORT_FINAL.has(String((last.body as { status?: unknown } | null)?.status ?? '')) && Date.now() - t0 + stepMs < waitMs) {
    await new Promise((res) => setTimeout(res, stepMs));
    last = await api.get(`/reports/${enc(id)}`);
  }
  return last;
}

/** Dealer identity beyond the id is not sent unless ASSISTANT_DEALER_NAMES=true. */
const DEALER_NAME_FIELDS = ['name', 'dealer_name', 'display_name', 'company', 'company_name', 'legal_name', 'owner', 'person', 'full_name', 'title'];

export const TOOLS: readonly ToolSpec[] = [
  {
    name: 'find_cars',
    label: 'Find cars',
    roles: ALL,
    description: 'Search the cars in VIN Central\'s own database by VIN fragment, make or model. Returns up to 10 matches (VIN, make, model, year, source).',
    input_schema: { type: 'object', properties: { query: { type: 'string', description: 'VIN fragment, make or model.', minLength: 2, maxLength: 60 } }, required: ['query'], additionalProperties: false },
    async run(ctx, i) {
      const r = await ctx.api.get('/vehicles', { search: String(i.query), page: 1, pageSize: 10 });
      return outcome(['vehicles.list'], [['matches', r]]);
    },
  },
  {
    name: 'car_facts',
    label: 'Car facts',
    roles: ALL,
    description:
      'Everything recorded about one car: the vehicle record and attributes with their sources, auction lots and history, and the resolved profile (make, model, year, mileage, the model unit key and segment the price and market tools use).',
    input_schema: { type: 'object', properties: { vin: VIN }, required: ['vin'], additionalProperties: false },
    async run(ctx, i) {
      const vin = up(i.vin);
      let rec = await ctx.api.get(`/vehicles/${enc(vin)}`);
      const { r: prof, registered } = await getKnown(ctx, vin, `/m/vin/${enc(vin)}/profile`, { lang: ctx.lang });
      if (registered) rec = await ctx.api.get(`/vehicles/${enc(vin)}`);
      return outcome(
        registered ? ['reports.create', 'vehicles.get', 'vin.profile'] : ['vehicles.get', 'vin.profile'],
        [['record', rec], ['profile', prof]],
        registered ? { vin, new_vin: true, note: NEW_VIN_NOTE } : { vin },
      );
    },
  },
  {
    name: 'vin_report',
    label: 'VIN report',
    roles: ALL,
    description:
      'The full VIN answer for one car: the verdict (buy, no bid, need repair), the bid limit (max bid) and its parts, the live-bid rules, validation flags ("not validated" parts), plus the summary of the newest saved VIN report for this car, if the user can see one. Pass repair_usd when the user gave a repair estimate.',
    input_schema: { type: 'object', properties: { vin: VIN, repair_usd: REPAIR }, required: ['vin'], additionalProperties: false },
    async run(ctx, i) {
      const vin = up(i.vin);
      const { r: answer, registered } = await getKnown(ctx, vin, `/m/vin/${enc(vin)}`, { repair: i.repair_usd as number | undefined, lang: ctx.lang });
      const list = await ctx.api.get('/reports', { vin, page: 1, size: 1 });
      const parts: Array<[string, PlatformResponse]> = [['answer', answer]];
      const routes = registered ? ['reports.create', 'vin.answer', 'reports.list'] : ['vin.answer', 'reports.list'];
      const items = (list.body as { items?: Array<{ id?: unknown }> } | null)?.items;
      const id = list.status === 200 && Array.isArray(items) && items[0] && typeof items[0].id === 'string' ? items[0].id : null;
      if (id && /^[0-9a-f-]{36}$/.test(id)) {
        const rep = await ctx.api.get(`/reports/${id}`);
        const b = rep.body as Record<string, unknown> | null;
        parts.push(['saved_report', { ...rep, body: b ? { id: b.id, status: b.status, as_of: b.as_of, created_at: b.created_at, modules: b.modules, summary: b.summary } : null }]);
        routes.push('reports.get');
      }
      return outcome(routes, parts, registered ? { vin, saved_report_exists: !!id, new_vin: true, note: NEW_VIN_NOTE } : { vin, saved_report_exists: !!id });
    },
  },
  {
    name: 'resale_price',
    label: 'Resale price',
    roles: ALL,
    description:
      'Prices in Georgia for one VIN: resale price when it sells, new price, expected auction price, time to sell in months, expected profit and chance of profit, and the bid limit. Each block says whether it is validated and which data date it rests on.',
    input_schema: { type: 'object', properties: { vin: VIN, repair_usd: REPAIR, mileage_km: MILEAGE }, required: ['vin'], additionalProperties: false },
    async run(ctx, i) {
      const vin = up(i.vin);
      const { r, registered } = await getKnown(ctx, vin, '/m/lab/vinprice', { vin, repair: i.repair_usd as number | undefined, mileage_km: i.mileage_km as number | undefined, lang: ctx.lang });
      return outcome(registered ? ['reports.create', 'lab.vinprice'] : ['lab.vinprice'], [['price', r]], registered ? { vin, new_vin: true, note: NEW_VIN_NOTE } : { vin });
    },
  },
  {
    name: 'price_by_description',
    label: 'Price by description',
    roles: ALL,
    description: 'The same price answer as resale_price for a car described by make, model, year and mileage, when there is no VIN.',
    input_schema: {
      type: 'object',
      properties: {
        make: { type: 'string', description: 'Make, e.g. Toyota.', minLength: 2, maxLength: 40 },
        model: { type: 'string', description: 'Model, e.g. Camry.', minLength: 1, maxLength: 60 },
        year: { type: 'integer', description: 'Model year.', minimum: 1980, maximum: 2030 },
        mileage_km: MILEAGE,
        repair_usd: REPAIR,
      },
      required: ['make', 'model', 'year'],
      additionalProperties: false,
    },
    async run(ctx, i) {
      const r = await ctx.api.get('/m/lab/vinprice/estimate', {
        make: String(i.make), model: String(i.model), year: i.year as number, mileage_km: i.mileage_km as number | undefined, repair: i.repair_usd as number | undefined, lang: ctx.lang,
      });
      return outcome(['lab.vinprice_estimate'], [['price', r]]);
    },
  },
  {
    name: 'time_to_sell',
    label: 'Time to sell',
    roles: ALL,
    description: 'How long cars of one model unit or one segment take to sell in Georgia (the share still unsold month by month). Give unit_key or segment.',
    input_schema: { type: 'object', properties: { unit_key: UNIT, segment: SEGMENT }, additionalProperties: false },
    async run(ctx, i) {
      if (!i.unit_key && !i.segment) return { status: 400, ok: false, result: { error: 'invalid_input', message: 'Give unit_key or segment.' }, routes: [] };
      const r = await ctx.api.get('/m/lab/duration', { unit: i.unit_key as string | undefined, segment: i.unit_key ? undefined : (i.segment as string | undefined), lang: ctx.lang });
      return outcome(['lab.duration'], [['duration', r]]);
    },
  },
  {
    name: 'market_outlook',
    label: 'Market outlook',
    roles: ALL,
    description: 'The demand forecast for the next four months for the whole market, one segment or one model unit, with the data date. grain "market" needs no key.',
    input_schema: {
      type: 'object',
      properties: { grain: { type: 'string', enum: ['market', 'segment', 'unit'], description: 'What to forecast.' }, key: { type: 'string', description: 'The segment name or unit key (not for market).', minLength: 2, maxLength: 80 } },
      required: ['grain'],
      additionalProperties: false,
    },
    async run(ctx, i) {
      const grain = String(i.grain);
      const r = await ctx.api.get('/m/lab/forward', { grain, key: grain === 'market' ? 'all' : (i.key as string | undefined), lang: ctx.lang });
      return outcome(['lab.forward'], [['forecast', r]], { grain, key: grain === 'market' ? 'all' : i.key ?? null });
    },
  },
  {
    name: 'market_signals',
    label: 'Market signals',
    roles: ALL,
    description: 'Models and segments whose sales are rising or falling unusually (emerging trends), with how sure the detector is. Optionally only one segment.',
    input_schema: { type: 'object', properties: { segment: SEGMENT }, additionalProperties: false },
    async run(ctx, i) {
      const r = await ctx.api.get('/m/lab/emerging', { lang: ctx.lang });
      const seg = typeof i.segment === 'string' ? i.segment.toLowerCase() : null;
      if (seg && r.status === 200 && r.body && typeof r.body === 'object') {
        const filt = (v: unknown): unknown =>
          Array.isArray(v) ? v.filter((x) => JSON.stringify(x).toLowerCase().includes(seg)) : v;
        const b = r.body as Record<string, unknown>;
        const out: Record<string, unknown> = {};
        for (const [k, v] of Object.entries(b)) out[k] = filt(v);
        return outcome(['lab.emerging'], [['signals', { ...r, body: out }]], { segment: i.segment });
      }
      return outcome(['lab.emerging'], [['signals', r]]);
    },
  },
  {
    name: 'market_catalog',
    label: 'Market catalog',
    roles: ALL,
    description: 'The data snapshot date, the segment names and the model unit keys the price and market tools accept. Use it to find the exact key before calling them.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
    async run(ctx) {
      const meta = await ctx.api.get('/m/lab/meta', { lang: ctx.lang });
      const units = await ctx.api.get('/m/lab/price/units', { min_sales: 80 });
      return outcome(['lab.meta', 'lab.price_units'], [['meta', meta], ['units', units]]);
    },
  },
  {
    name: 'listings',
    label: 'myauto.ge listings',
    roles: ALL,
    description:
      'Cars for sale on myauto.ge in the platform\'s copy: market statistics, and up to 10 listings matching a search such as "Toyota Camry". Dealer prices include 18% VAT and private ones do not: compare like with like.',
    input_schema: { type: 'object', properties: { search: { type: 'string', description: 'Make and model to search for.', minLength: 2, maxLength: 60 } }, additionalProperties: false },
    async run(ctx, i) {
      const stats = await ctx.api.get('/myauto/analytics');
      const parts: Array<[string, PlatformResponse]> = [['statistics', stats]];
      const routes = ['myauto.analytics'];
      if (i.search) {
        parts.push(['matches', await ctx.api.get('/myauto/listings', { search: String(i.search), page: 1, pageSize: 10 })]);
        routes.push('myauto.listings');
      }
      return outcome(routes, parts, {}, ['description', 'comment', 'comments', 'seller', 'user', 'user_id', 'client_id']);
    },
  },
  {
    name: 'dealer_matches',
    label: 'Dealer matches',
    roles: ALL,
    description:
      'Who buys cars of one model unit in Georgia, as a summary (the platform has no ranked list of named dealers per model): how many dealers have the model among their top models, by status (active, slowing, dormant, new) and buyer type; purchases in the last 30, 90 and 365 days against the usual level; the demand trend; how the model sells (rating, days to sell, typical sale price, margin before repair); and models the same dealers also buy. The unit key includes the make, e.g. "TOYOTA Camry [XV50]". Individual dealers are on the Dealers page (#/dealers); a dealer named by id is linked as [dealer <id>](#/dealers/<id>).',
    input_schema: { type: 'object', properties: { unit_key: UNIT }, required: ['unit_key'], additionalProperties: false },
    async run(ctx, i) {
      const r = await ctx.api.get(`/dealers/units/${enc(String(i.unit_key))}`);
      return outcome(['dealers.unit'], [['dealers', r]], { unit_key: i.unit_key }, ctx.dealerNames ? [] : DEALER_NAME_FIELDS);
    },
  },
  {
    name: 'explain_term',
    label: 'Glossary',
    roles: ALL,
    description: 'The platform\'s own definition of a term it uses (resale price, bid limit, segment, unit, not validated, time to sell, ...).',
    input_schema: { type: 'object', properties: { term: { type: 'string', description: 'The term.', minLength: 2, maxLength: 60 } }, required: ['term'], additionalProperties: false },
    async run(ctx, i) {
      const r = await ctx.api.get('/m/glossary', { term: String(i.term), lang: ctx.lang });
      return outcome(['models.glossary'], [['glossary', r]]);
    },
  },
  // ---- start a new lookup, read it, statistical figures and the calculations guide
  {
    name: 'start_report',
    label: 'Start a VIN report',
    roles: ALL,
    description:
      'Start a NEW full VIN report for one car, exactly like Run on the car page: it gathers the car\'s data again and runs the facts, price, market and dealer sections. Paid sources (CarFax history, APIAuctions records, the paid AI condition assessment) reuse data already held, which is free. Set fresh_carfax, fresh_apiauctions or fresh_ai_assessment only when the user asks for a fresh paid fetch: then nothing runs yet, the tool returns awaiting_confirmation with the estimated cost, and the person must press Confirm on the card under your answer. Never say a paid fetch ran or what it found until report_result shows it. Without a fresh fetch the report starts at once; this tool waits up to about 25 seconds and returns its state and report_id.',
    input_schema: {
      type: 'object',
      properties: {
        vin: VIN,
        repair_usd: REPAIR,
        fresh_carfax: { type: 'boolean', description: 'Fetch a fresh CarFax report (paid; the person confirms first).' },
        fresh_apiauctions: { type: 'boolean', description: 'Fetch fresh APIAuctions records (paid; the person confirms first).' },
        fresh_ai_assessment: { type: 'boolean', description: 'Run a fresh paid AI condition assessment (paid; the person confirms first).' },
      },
      required: ['vin'],
      additionalProperties: false,
    },
    async run(ctx, i) {
      const vin = up(i.vin);
      if (!ctx.api.post) return refusedOutcome(501, 'not_available', 'Starting a report is not available here.');
      const fresh: Record<string, boolean> = { apiauctions: i.fresh_apiauctions === true, carfax: i.fresh_carfax === true, ai_guarantee: i.fresh_ai_assessment === true };
      const paidFresh = PAID_SOURCES.filter((s) => fresh[s]);
      const needsClick = paidFresh.length > 0 && ctx.confirmPaid !== false;
      if (needsClick && !ctx.propose) return refusedOutcome(501, 'not_available', 'A paid fetch can only be confirmed in the chat page.');
      // A VIN the platform has never seen is registered first (free facts-only run): in one combined first run the market and
      // dealer sections look the car up before its record exists and are skipped.
      const known = await ctx.api.get(`/m/vin/${enc(vin)}/profile`, { lang: ctx.lang });
      const registered = notKnown(known) ? await registerVin(ctx.api, vin, ctx.lang) : null;
      const modules = MODULE_IDS.filter((m) => MODULES[m].defaultOn || paidFresh.some((s) => PAID_MODULE[s] === m));
      const request: ReportActionRequest = {
        vin, modules: [...modules], repair_usd: typeof i.repair_usd === 'number' ? i.repair_usd : null, lang: ctx.lang, refresh: fresh, confirm_spend: true,
      };
      if (needsClick && ctx.propose) {
        const est = await ctx.api.post('/reports/estimate', request as unknown as Record<string, unknown>);
        if (est.status !== 200) return outcome(['reports.estimate'], [['estimate', est]], { vin });
        const eb = (est.body ?? {}) as { estimate_cents?: unknown; modules?: Record<string, { will?: unknown }> };
        const will: Record<string, string> = {};
        for (const s of paidFresh) will[s] = String(eb.modules?.[PAID_MODULE[s]]?.will ?? 'unknown');
        const view = ctx.propose({ kind: 'report', request, paid: [...paidFresh], estimateCents: typeof eb.estimate_cents === 'number' ? eb.estimate_cents : null, will });
        return {
          status: 200, ok: true, routes: ['reports.estimate'], action: view,
          result: {
            vin, status: 'awaiting_confirmation', paid_sources: view.paid, estimate_usd: view.estimate_usd, will,
            message: 'Nothing has been paid or started yet. Tell the person the estimated cost and what each paid source will do (paid_call = it pays and fetches; reuse = data already held; not_configured = this source is not set up), and that they must press Confirm on the card below your answer. After they confirm, report_result reads the report.',
          },
        };
      }
      // Free (paid sources reuse what is held), or a role the owner lets pay without a click.
      const r = await ctx.api.post('/reports', { ...request, confirm_spend: paidFresh.length > 0 } as unknown as Record<string, unknown>);
      const id = reportId(r);
      if (!id) return outcome(['reports.create'], [['report', r.status === 200 || r.status === 202 ? { ...r, status: 502 } : r]], { vin });
      const done = await waitReport(ctx.api, id, 25_000);
      return outcome(['reports.create', 'reports.get'], [['report', done]], registered ? { vin, report_id: id, link: `#/car/report/${id}`, new_vin: true, note: NEW_VIN_NOTE } : { vin, report_id: id, link: `#/car/report/${id}` });
    },
  },
  {
    name: 'report_result',
    label: 'Read a VIN report',
    roles: ALL,
    description:
      'Read a VIN report by its id (from start_report, or the id a confirmed paid fetch gave): its status, the state of every section, the summary and the sections\' findings, including paid sources once they ran. If it is still running, say so and offer to look again.',
    input_schema: { type: 'object', properties: { report_id: { type: 'string', description: 'The report id.', pattern: '^[0-9a-f-]{36}$', minLength: 36, maxLength: 36 } }, required: ['report_id'], additionalProperties: false },
    async run(ctx, i) {
      const id = String(i.report_id);
      const r = await ctx.api.get(`/reports/${enc(id)}`);
      // the price sections' statistical counterparts are left out: statistical_price answers those, and the report alone fills the budget
      return outcome(['reports.get'], [['report', r]], { report_id: id, link: `#/car/report/${id}` }, ['statistical']);
    },
  },
  {
    name: 'statistical_price',
    label: 'Statistical price and its math',
    roles: ALL,
    plainKeys: false,
    description:
      'The statistical figures for one VIN, with no machine learning: the resale price by the price formula or, when the formula refuses the car, by the price regression as a labelled fallback; new and auction price by statistical methods; time to sell; bid limit and profit; each with its method, its measured accuracy and the math step by step with this car\'s own values (fit, base sales, s1, s2, s3, range). Use it when the user asks for statistical or formula-only figures, how a price was calculated, or to show the math.',
    input_schema: { type: 'object', properties: { vin: VIN, repair_usd: REPAIR, mileage_km: MILEAGE }, required: ['vin'], additionalProperties: false },
    async run(ctx, i) {
      const vin = up(i.vin);
      const { r, registered } = await getKnown(ctx, vin, '/m/lab/vinprice', { vin, repair: i.repair_usd as number | undefined, mileage_km: i.mileage_km as number | undefined, lang: ctx.lang });
      const st = r.status === 200 && r.body && typeof r.body === 'object' ? (r.body as { statistical?: unknown }).statistical : undefined;
      const part: PlatformResponse = r.status !== 200 ? r : st !== undefined ? { ...r, body: st } : { ...r, status: 404, body: null };
      return outcome(
        registered ? ['reports.create', 'lab.vinprice'] : ['lab.vinprice'],
        [['statistical', part]],
        registered ? { vin, link: `#/car/vin/${vin}`, new_vin: true, note: NEW_VIN_NOTE } : { vin, link: `#/car/vin/${vin}` },
      );
    },
  },
  {
    name: 'calculations_guide',
    label: 'How the numbers are calculated',
    roles: ALL,
    plainKeys: false,
    description:
      'The platform\'s guide to how every number is calculated: the price formula with the worked golden Camry example, the price regression, the AI blend and which part of it is machine learning, time to sell, the bid limit, warning flags, how accuracy is measured, and each method\'s measured accuracy with dates. Use it to explain methods in general; use statistical_price for one car\'s own math.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
    async run(ctx) {
      const r = await ctx.api.get('/m/models/guide.calculations', { lang: ctx.lang });
      return outcome(['models.card'], [['guide', r]], { link: '#/learn/calc' });
    },
  },
  // ---- admin and above
  {
    name: 'users_overview',
    label: 'Users overview',
    roles: ADMIN_UP,
    description: 'Who can sign in: counts by role and active or disabled, and the accounts by id with role, state and dates. Names and e-mail addresses are not included; the Admin > Users page shows them.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
    async run(ctx) {
      const r = await ctx.api.get('/users');
      if (r.status !== 200 || !Array.isArray(r.body)) return outcome(['users.list'], [['users', r]]);
      const rows = r.body as Array<Record<string, unknown>>;
      // The totals are counted here (per role and overall), so an answer never has to add numbers up itself: every
      // figure it states is one the tool gave (provenance.ts)
      const counts: Record<string, { total: number; active: number; disabled: number }> = {};
      let disabled = 0;
      for (const u of rows) {
        const role = String(u.role ?? 'unknown');
        counts[role] = counts[role] ?? { total: 0, active: 0, disabled: 0 };
        counts[role].total++;
        if (u.isActive === false || u.is_active === false) {
          counts[role].disabled++;
          disabled++;
        } else counts[role].active++;
      }
      const accounts = rows.map((u) => ({ id: u.id, role: u.role, active: !(u.isActive === false || u.is_active === false), created_at: u.createdAt ?? u.created_at ?? null, last_login_at: u.lastLoginAt ?? u.last_login_at ?? null }));
      return { status: 200, ok: true, result: { total: rows.length, active: rows.length - disabled, disabled, by_role: counts, accounts }, routes: ['users.list'], dropAlso: ['name'] };
    },
  },
  {
    name: 'jobs_overview',
    label: 'Jobs overview',
    roles: ADMIN_UP,
    description: 'Background work: the latest jobs (scrapes, price computations, nightly steps) with their state, and the worker statistics. Optionally only one state.',
    input_schema: {
      type: 'object',
      properties: { status: { type: 'string', enum: ['pending', 'running', 'succeeded', 'failed', 'cancelled'], description: 'Only jobs in this state.' } },
      additionalProperties: false,
    },
    async run(ctx, i) {
      const jobs = await ctx.api.get('/jobs', { status: i.status as string | undefined, limit: 25 });
      const stats = await ctx.api.get('/workers/stats');
      return outcome(['jobs.list', 'workers.stats'], [['jobs', jobs], ['worker_stats', stats]], {}, ['args', 'result', 'error_detail', 'lease_owner']);
    },
  },
  {
    name: 'spend_overview',
    label: 'Spend overview',
    roles: ADMIN_UP,
    description: 'Money spent on paid sources (CarFax, APIAuctions, AI assessments) against their caps, and the assistant\'s own usage and caps today.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
    async run(ctx) {
      const spend = await ctx.api.get('/settings/spend');
      const assistant = await ctx.api.get('/assistant/usage');
      return outcome(['settings.spend', 'assistant.usage'], [['paid_sources', spend], ['assistant', assistant]]);
    },
  },
  // ---- superadmin
  {
    name: 'service_health',
    label: 'Service health',
    roles: SUPER,
    description: 'Whether the platform\'s parts are healthy: database, migrations, the price models, the job queue and workers, with what needs attention. Names and states only.',
    input_schema: { type: 'object', properties: {}, additionalProperties: false },
    async run(ctx) {
      const plat = await ctx.api.get('/health/platform');
      const ov = await ctx.api.get('/ops/overview');
      const clean = (s: unknown) => (typeof s === 'string' ? s.replace(/\b[A-Z][A-Z0-9]*_[A-Z0-9_]+\b/g, '[setting]') : s);
      const checks = plat.status === 200 && plat.body && Array.isArray((plat.body as { checks?: unknown }).checks)
        ? ((plat.body as { checks: Array<Record<string, unknown>> }).checks).map((c) => ({ name: c.name, ok: c.ok, severity: c.severity, detail: clean(c.detail) }))
        : null;
      const parts: Array<[string, PlatformResponse]> = [
        ['checks', checks ? { ...plat, body: checks } : plat],
        ['overview', ov],
      ];
      return outcome(['health.platform', 'ops.overview'], parts, {}, ['gateway', 'upstream', 'upstreams', 'urls', 'table', 'pids', 'hosts']);
    },
  },
];

/** The tools of a role, sorted by name (a stable list keeps the cached prompt prefix stable). */
export function toolsForRole(role: ToolRole): ToolSpec[] {
  return TOOLS.filter((t) => t.roles.includes(role)).sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0));
}

export function toolByName(name: string): ToolSpec | undefined {
  return TOOLS.find((t) => t.name === name);
}
