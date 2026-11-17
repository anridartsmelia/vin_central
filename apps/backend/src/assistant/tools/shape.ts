import { redactDeep } from '../security/scanner';

/**
 * What of a route's answer reaches the reasoning engine. Three steps, in this order:
 *   1. drop fields that are never needed to answer and could carry personal or infrastructure data (links, photos, contact
 *      details, staff logins, tokens, file locations), whatever the route;
 *   2. redact every string (security/scanner.ts redactText: addresses, hosts, ports, paths, keys, e-mails, phones);
 *   3. cap the size: long arrays keep their first items and say how many there were, long strings are cut, and the whole
 *      result is held under a character budget (the engine pays for every token it reads).
 * With `plainKeys` the statistical key names of price and market answers are renamed to everyday words (plainKey), so
 * the engine reads, and repeats, "most likely" and "usual low/high" instead of median and p10/p90. Values are never changed.
 */

/** Keys dropped wherever they appear (compared lower-case, also as the last part of a snake_case or camelCase name). */
const DROP_KEYS = new Set([
  'url', 'urls', 'href', 'link', 'links', 'photo', 'photos', 'image', 'images', 'thumbnail', 'thumbnails', 'thumb', 'media', 'video',
  'path', 'file', 'files', 'filename', 'pdf', 'html', 'raw', 'raw_json', 'payload', 'headers', 'cookie', 'cookies',
  'token', 'tokens', 'password', 'passwordhash', 'password_hash', 'secret', 'apikey', 'api_key', 'key_hash', 'lease_token', 'jti',
  'email', 'emails', 'phone', 'phones', 'mobile', 'whatsapp', 'telegram', 'contact', 'contacts', 'address', 'ip', 'host', 'hostname', 'port',
  'manager', 'managers', 'sale', 'expert_login', 'manager_login', 'login', 'staff', 'client_name', 'client_phone', 'seller_name',
  'seller_phone', 'owner_name', 'user_name', 'created_by', 'requested_by', 'actor', 'pid', 'worker', 'worker_name', 'node', 'dsn',
  'database_url', 'connection', 'stack', 'trace', 'env',
]);

export function dropKey(key: string): boolean {
  const k = key.toLowerCase();
  if (DROP_KEYS.has(k)) return true;
  const snake = key.replace(/([a-z0-9])([A-Z])/g, '$1_$2').toLowerCase();
  if (DROP_KEYS.has(snake)) return true;
  const parts = snake.split('_');
  const last = parts[parts.length - 1];
  return ['url', 'urls', 'href', 'photo', 'photos', 'image', 'images', 'email', 'phone', 'token', 'password', 'secret', 'path', 'login'].includes(last);
}

/** Statistical name parts and their everyday words (whole snake_case parts only, compared lower-case). */
const PLAIN_PARTS: Record<string, string> = {
  median: 'most_likely', p50: 'most_likely', q50: 'most_likely', mean: 'average',
  p10: 'usual_low', q10: 'usual_low', p90: 'usual_high', q90: 'usual_high',
  p25: 'lower_quarter', q25: 'lower_quarter', p75: 'upper_quarter', q75: 'upper_quarter',
  p05: 'lowest', q05: 'lowest', p5: 'lowest', q5: 'lowest', p95: 'highest', q95: 'highest',
  quantiles: 'range', quantile: 'range',
};

/**
 * The everyday name of a key: "median" -> "most_likely", "profit_q10" -> "profit_usual_low", "p_profit" -> "chance_of_profit".
 * Keys without a statistical part are returned unchanged.
 */
export function plainKey(key: string): string {
  if (key === 'p_profit') return 'chance_of_profit';
  if (key.startsWith('p_profit_')) return `chance_of_profit_${key.slice('p_profit_'.length)}`;
  const parts = key.split('_');
  let changed = false;
  const out = parts.map((p) => {
    const r = PLAIN_PARTS[p.toLowerCase()];
    if (!r) return p;
    changed = true;
    return r;
  });
  return changed ? out.join('_') : key;
}

export interface ShapeOptions {
  /** Items kept per array. */
  maxItems?: number;
  /** Characters kept per string. */
  maxString?: number;
  /** Characters of the whole JSON result. */
  budget?: number;
  /** Extra keys to drop for this tool (e.g. dealer names when ASSISTANT_DEALER_NAMES=false). */
  dropAlso?: string[];
  /** Rename statistical keys to everyday words (plainKey). Off for the tools that explain the math. */
  plainKeys?: boolean;
}

function prune(v: unknown, o: Required<Omit<ShapeOptions, 'budget'>>, depth: number, extra: Set<string>): unknown {
  if (v === null || v === undefined) return v ?? null;
  if (typeof v === 'string') return v.length > o.maxString ? v.slice(0, o.maxString) + '…' : v;
  if (typeof v !== 'object') return v;
  if (depth > 7) return '[nested data omitted]';
  if (Array.isArray(v)) {
    const head = v.slice(0, o.maxItems).map((x) => prune(x, o, depth + 1, extra));
    if (v.length > o.maxItems) head.push({ _more_items_not_shown: v.length - o.maxItems, _total_items: v.length });
    return head;
  }
  const out: Record<string, unknown> = {};
  const src = v as Record<string, unknown>;
  for (const [k, x] of Object.entries(src)) {
    if (dropKey(k) || extra.has(k.toLowerCase())) continue;
    let name = k;
    if (o.plainKeys) {
      const p = plainKey(k);
      // a plain name that another key of this object already uses keeps the original name (no value is ever lost)
      if (p !== k && !(p in src) && !(p in out)) name = p;
    }
    out[name] = prune(x, o, depth + 1, extra);
  }
  return out;
}

/** The JSON text the engine reads for one tool result, and how much was redacted. */
export function shapeForEngine(value: unknown, opts: ShapeOptions = {}): { json: string; redacted: number; truncated: boolean } {
  const budget = opts.budget ?? 12_000;
  const extra = new Set((opts.dropAlso ?? []).map((k) => k.toLowerCase()));
  let truncated = false;
  const plainKeys = opts.plainKeys === true;
  const attempts: Array<Required<Omit<ShapeOptions, 'budget'>>> = [
    { maxItems: opts.maxItems ?? 15, maxString: opts.maxString ?? 500, dropAlso: [], plainKeys },
    { maxItems: 8, maxString: 240, dropAlso: [], plainKeys },
    { maxItems: 4, maxString: 120, dropAlso: [], plainKeys },
    { maxItems: 2, maxString: 80, dropAlso: [], plainKeys },
  ];
  let json = '';
  let redacted = 0;
  for (let i = 0; i < attempts.length; i++) {
    const pruned = prune(value, attempts[i], 0, extra);
    const r = redactDeep(pruned);
    redacted = r.count;
    json = JSON.stringify(r.value);
    if (json.length <= budget) {
      truncated = i > 0;
      return { json, redacted, truncated };
    }
  }
  truncated = true;
  return { json: JSON.stringify({ _truncated: true, part: json.slice(0, budget - 60) }), redacted, truncated };
}
