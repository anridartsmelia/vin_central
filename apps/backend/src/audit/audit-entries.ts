import { createHash } from 'crypto';
import { AuditHit } from './audit-rules';
import { AuditEntry, AuditOutcome, cleanText } from './audit.service';

const VIN = /^[A-HJ-NPR-Z0-9]{17}$/;
const MAX_VINS_PER_REQUEST = 50;
/** Query keys of a dealer list whose VALUE is never stored (staff logins, D7); only the fact that the filter was used is. */
const DEALER_PII_FILTERS = new Set(['manager', 'sale', 'expert_login', 'expertlogin']);

export interface ReqForAudit {
  rid?: string;
  ip?: string;
  method?: string;
  query?: Record<string, unknown>;
  body?: unknown;
  /** `unverified`: read from the token WITHOUT checking its signature (logout is a public route, so no guard verified it). */
  user?: { id?: number; email?: string; role?: string; unverified?: boolean } | undefined;
  serviceClient?: { name?: string } | undefined;
  /** Set by POST /api/auth/login: true when the typed e-mail is an existing account (only then is the address itself stored). */
  loginKnownAccount?: boolean;
}

/**
 * Who a token says it is, WITHOUT verifying it. Only for the one audited route that is public: logout, where a session that has
 * already expired must still be clearable. The row says so (detail.identity = unverified_token); it is a hint for a human reading
 * the log, never an authorization input.
 */
export function unverifiedIdentity(token: string | null): ReqForAudit['user'] {
  if (!token) return undefined;
  try {
    const p = JSON.parse(Buffer.from(token.split('.')[1] ?? '', 'base64url').toString('utf8')) as { sub?: unknown; email?: unknown; role?: unknown };
    const email = typeof p.email === 'string' ? cleanText(p.email, 254) : null;
    if (!email) return undefined;
    return {
      email,
      role: typeof p.role === 'string' ? (cleanText(p.role, 32) ?? undefined) : undefined,
      id: typeof p.sub === 'number' ? p.sub : undefined,
      unverified: true,
    };
  } catch {
    return undefined;
  }
}

/**
 * What the e-mail box held, for the row of a failed login. The table is append-only, so nothing that is not an e-mail address may go in: a person who pastes
 * their password into the e-mail field (it fails the e-mail check with a 422) would otherwise have it kept for the whole retention period. Anything that is not
 * shaped like an address becomes the fixed marker below; an address-shaped string is kept (a human reading the log needs to know whose login failed).
 */
export const INVALID_EMAIL_MARKER = '[not an e-mail address]';
const EMAIL_SHAPE = /^[^\s@<>()[\]\\,;:"]{1,64}@[A-Za-z0-9]([A-Za-z0-9.-]{0,251}[A-Za-z0-9])?\.[A-Za-z]{2,63}$/;
/** The audit actor for a well-formed e-mail that is not an account: a short sha256, never the address. */
export function unknownEmailHash(email: string): string {
  return `unknown-account:sha256:${createHash('sha256').update(`audit-login:${email.trim().toLowerCase()}`).digest('hex').slice(0, 16)}`;
}

export function typedEmail(v: unknown): string | null {
  if (v === undefined || v === null || v === '') return null;
  const s = cleanText(v, 254);
  if (!s) return null;
  return EMAIL_SHAPE.test(s) && s.length <= 254 ? s.toLowerCase() : INVALID_EMAIL_MARKER;
}

export interface Outcome {
  outcome: AuditOutcome;
  /** HTTP status when it is known (an error, or the middleware at the end of the response). */
  status?: number;
  /** The `code` of the error body. */
  code?: string;
  /** What the handler returned (login reads the user from it). */
  data?: unknown;
}

/** Outcome of an answer: 401, 403 and 429 are refusals, anything else at or above 400 is an error. */
export function outcomeForStatus(status: number): AuditOutcome {
  if (status === 401 || status === 403 || status === 429) return 'denied';
  return status >= 400 ? 'error' : 'ok';
}

function asArray(v: unknown): unknown[] {
  return Array.isArray(v) ? v : v === undefined || v === null ? [] : [v];
}

/** The VIN(s) a request is about: the route parameter, the query string, the body's `vin` or `vins`. Upper case, 17 characters or flagged. */
export function extractVins(req: ReqForAudit, hit: AuditHit): string[] {
  const name = hit.rule.param ?? 'vin';
  const body = (req.body && typeof req.body === 'object' ? (req.body as Record<string, unknown>) : {}) as Record<string, unknown>;
  const raw = [hit.params[name], ...asArray(req.query?.[name]), ...asArray(body[name]), ...(name === 'vin' ? asArray(body.vins) : [])];
  const seen = new Set<string>();
  for (const v of raw) {
    if (typeof v !== 'string') continue;
    const s = cleanText(v, 40);
    if (s) seen.add(s.toUpperCase());
    if (seen.size >= MAX_VINS_PER_REQUEST) break;
  }
  return [...seen];
}

function actorOf(req: ReqForAudit): { actor: string | null; role: string | null; userId?: number } {
  if (req.user?.email) return { actor: req.user.email, role: req.user.role ?? null, userId: req.user.id };
  if (req.serviceClient?.name) return { actor: req.serviceClient.name, role: 'service' };
  return { actor: null, role: null };
}

/**
 * The audit rows of one request (one row, except a request that names several VINs: one row per VIN, so a search by VIN finds
 * every request that touched it). Only names, ids and key names go in: never a request body value, never a masked field.
 */
export function buildEntries(req: ReqForAudit, hit: AuditHit, out: Outcome): AuditEntry[] {
  const { rule } = hit;
  const who = actorOf(req);
  const detail: Record<string, unknown> = { method: rule.method, route: `/api${rule.path}` };
  if (who.userId !== undefined) detail.user_id = who.userId;
  if (req.user?.unverified) detail.identity = 'unverified_token';
  if (out.status !== undefined) detail.status = out.status;
  if (out.code) detail.code = out.code;
  const base: AuditEntry = {
    rid: req.rid ?? null,
    actor: who.actor,
    actorRole: who.role,
    action: rule.id,
    outcome: out.outcome,
    ip: req.ip ?? null,
    detail,
  };

  switch (rule.cls) {
    case 'vin': {
      const vins = extractVins(req, hit);
      if (vins.length === 0) {
        const id = hit.params.id;
        return [{ ...base, resourceType: id ? rule.id.split('.')[0] : null, resourceId: id ?? null }];
      }
      return vins.map((v) => ({
        ...base,
        resourceType: 'vin',
        resourceId: v,
        detail: { ...detail, ...(VIN.test(v) ? {} : { vin_valid: false }), ...(vins.length > 1 ? { vin_count: vins.length } : {}) },
      }));
    }
    case 'dealer': {
      const id = hit.params.id;
      if (id) return [{ ...base, resourceType: 'dealer', resourceId: cleanText(id, 100) }];
      const filters: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(req.query ?? {})) {
        filters[k.slice(0, 40)] = DEALER_PII_FILTERS.has(k.toLowerCase()) ? '[used]' : v;
      }
      return [{ ...base, resourceType: 'dealer_list', resourceId: null, detail: { ...detail, filters } }];
    }
    case 'admin_write': {
      const body = req.body && typeof req.body === 'object' && !Array.isArray(req.body) ? Object.keys(req.body as object) : [];
      const id = hit.params.id ?? hit.params.source ?? null;
      return [
        {
          ...base,
          resourceType: rule.id.split('.')[0],
          resourceId: id,
          // The KEYS that were sent, never their values (a password, a cap, a layout document).
          detail: { ...detail, keys: body.slice(0, 50), query_keys: Object.keys(req.query ?? {}).slice(0, 20) },
        },
      ];
    }
    case 'login': {
      // Login: the email typed is the actor (a success replaces it with the account's own email); logout: see AuditInterceptor.
      const data = out.data && typeof out.data === 'object' ? (out.data as { user?: { email?: string; role?: string; id?: number } }) : undefined;
      const body = req.body && typeof req.body === 'object' ? (req.body as { email?: unknown }) : {};
      // The typed e-mail is stored only when it names a REAL account (AuthService marks the request); any other
      // well-formed address is stored as a one-way hash, so the log never collects addresses (or mistyped secrets) of people who have no account.
      const shaped = typedEmail(body.email);
      const typed = shaped && shaped !== INVALID_EMAIL_MARKER && req.loginKnownAccount !== true ? unknownEmailHash(shaped) : shaped;
      // login: the account that signed in, else the email typed; logout: the token's claim, else nothing
      const actor = data?.user?.email ? data.user.email.toLowerCase() : rule.id === 'auth.login' ? (typed ?? who.actor) : (who.actor ?? typed);
      const role = data?.user?.role ?? who.role;
      const d = { ...detail } as Record<string, unknown>;
      if (data?.user?.id !== undefined) d.user_id = data.user.id;
      return [{ ...base, actor, actorRole: role, resourceType: 'session', resourceId: null, detail: d }];
    }
  }
}
