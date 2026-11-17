/**
 * The assistant's secrets and infrastructure scanner.
 *
 * Two uses, one set of detectors:
 *
 *   scanKnowledge(text)  STRICT. Run on every knowledge-pack file and on the system prompt before anything is sent to the
 *                        reasoning engine. Any finding refuses the whole pack (the assistant then reports "not configured").
 *                        Also flags infrastructure words (ssh, VPN, Kubernetes, nginx, Postgres ...): a knowledge pack explains
 *                        what the platform does and how to use it, never how it is deployed.
 *   redactText(text)     LENIENT. Run on every tool result before the engine sees it and on every answer before the reader
 *                        sees it. Replaces the matches with a marker; never throws; keeps ordinary data (prices, VINs, dates).
 *
 * Security never depends on this file alone: the engine has no route to infrastructure (its tools call the platform's own API
 * as the signed-in user), so this is defence in depth against data that happens to carry such strings.
 */

export interface Finding {
  kind: FindingKind;
  /** 1-based line of the match. */
  line: number;
  /** The match with its middle masked (never the whole value). */
  sample: string;
}

export type FindingKind =
  | 'ipv4'
  | 'ipv6'
  | 'loopback'
  | 'url'
  | 'hostname'
  | 'port'
  | 'path'
  | 'secret'
  | 'credential'
  | 'env'
  | 'email'
  | 'phone'
  | 'long_token'
  | 'infrastructure';

/** Public web sites the platform's data comes from: allowed by name in a knowledge pack and kept in tool results. */
export const ALLOWED_DOMAINS: readonly string[] = ['myauto.ge', 'copart.com', 'iaai.com', 'carfax.com', 'nhtsa.gov'];

const TLDS =
  'com|net|org|io|ge|dev|internal|local|lan|corp|cloud|app|ai|co|info|biz|xyz|tech|site|online|host|server|gov|edu|eu|ru|de|uk|us|am|az|tr';

interface Detector {
  kind: FindingKind;
  re: RegExp;
  /** Used by redactText as well (false: knowledge packs only). */
  redact: boolean;
  /** Skip a match (e.g. an allowed domain). */
  skip?: (m: string) => boolean;
}

const isAllowedDomain = (m: string): boolean => {
  const host = m.toLowerCase().replace(/^www\./, '');
  return ALLOWED_DOMAINS.some((d) => host === d || host.endsWith('.' + d));
};

/** Mixed letters and digits, long, not a plain word: an opaque token, hash or key. */
function looksOpaque(s: string): boolean {
  if (s.length < 32) return false;
  const digits = (s.match(/\d/g) ?? []).length;
  const letters = (s.match(/[A-Za-z]/g) ?? []).length;
  return digits >= 4 && letters >= 4;
}

const DETECTORS: Detector[] = [
  // Private keys, provider keys, JWTs, cloud keys: always.
  {
    kind: 'secret',
    re: /-----BEGIN [A-Z ]*PRIVATE KEY-----|\bsk-ant-[A-Za-z0-9_-]{6,}|\bsk-[A-Za-z0-9]{20,}|\bAKIA[0-9A-Z]{16}\b|\bgh[pousr]_[A-Za-z0-9]{20,}|\bglpat-[A-Za-z0-9_-]{10,}|\bxox[abpr]-[A-Za-z0-9-]{10,}|\beyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
    redact: true,
  },
  // "password: x", "api key = y", "token=..." with a value.
  {
    kind: 'credential',
    re: /\b(?:password|passwd|passphrase|pwd|api[ _-]?key|secret[ _-]?key|access[ _-]?token|auth[ _-]?token|private[ _-]?key|client[ _-]?secret|bearer)\b\s*[:=]\s*\S+/gi,
    redact: true,
  },
  // Environment settings: an assignment line, or the name of a sensitive setting.
  {
    kind: 'env',
    re: /^[ \t]*(?:export[ \t]+)?[A-Z][A-Z0-9]*_[A-Z0-9_]+[ \t]*=[ \t]*\S+|\b(?:DATABASE_URL|JWT_SECRET|ANTHROPIC_API_KEY|ANTHROPIC_AUTH_TOKEN|ASSERTION_PRIVATE_KEY|PYTHON_TRUSTED_KEYS|PGPASSWORD|[A-Z0-9]+(?:_[A-Z0-9]+)*_(?:PASSWORD|SECRET|TOKEN|API_KEY|PRIVATE_KEY|DSN))\b/gm,
    redact: true,
  },
  { kind: 'url', re: /\b[a-z][a-z0-9+.-]{1,15}:\/\/[^\s<>"')\]]+/gi, redact: true },
  { kind: 'loopback', re: /\blocalhost\b|\b127\.0\.0\.1\b|\b0\.0\.0\.0\b|(?<![\w:])::1\b/gi, redact: true },
  // An address may end a sentence ("... is 10.0.0.5."): a trailing dot is allowed when no digit follows it.
  { kind: 'ipv4', re: /(?<![\w]|\d\.)(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)(?:\.(?:25[0-5]|2[0-4]\d|1\d\d|[1-9]?\d)){3}(?![\w]|\.\d)/g, redact: true },
  { kind: 'ipv6', re: /(?<![\w:])(?:[0-9a-f]{1,4}:){3,7}[0-9a-f]{1,4}(?![\w:])/gi, redact: true },
  {
    kind: 'hostname',
    re: new RegExp(`(?<![\\w@.-])(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\\.)+(?:${TLDS})(?![\\w-])`, 'gi'),
    redact: true,
    skip: isAllowedDomain,
  },
  // host:port, "port 8080", ":5432" after a word.
  { kind: 'port', re: /\bports?\s*[:=#]?\s*\d{2,5}\b|(?<=[A-Za-z\]])[:]\d{2,5}\b/gi, redact: true },
  // Absolute paths of a machine, home-relative paths, Windows paths, key and env files.
  {
    kind: 'path',
    re: /(?:^|(?<=[\s'"(=,:]))(?:\/(?:home|Users|etc|var|opt|srv|root|tmp|usr|mnt|data|private|proc|run)\/[^\s'"),]*|~\/[^\s'"),]+|[A-Za-z]:\\[^\s'"),]+)|(?<![\w])\.env(?:\.[\w-]+)?\b|\b[\w-]+\.(?:pem|key|p12|pfx)\b|\bid_(?:rsa|ed25519)\b|(?<![\w])\.ssh\b/g,
    redact: true,
  },
  { kind: 'email', re: /\b[A-Za-z0-9._%+-]+@[A-Za-z0-9.-]+\.[A-Za-z]{2,}\b/g, redact: true },
  // Phone numbers: international form, or a Georgian mobile (5XX XX XX XX).
  { kind: 'phone', re: /(?<![\w+])\+\d[\d\s-]{7,16}\d(?!\d)|(?<![\w.,$])5\d{2}[\s-]?\d{2}[\s-]?\d{2}[\s-]?\d{2}(?![\w.,])/g, redact: true },
  // Long opaque tokens (hashes, keys) - mixed letters and digits, 32+ characters.
  { kind: 'long_token', re: /[A-Za-z0-9+/_-]{32,}={0,2}/g, redact: true, skip: (m) => !looksOpaque(m) },
  // Words about how the platform is deployed: knowledge packs only (a car listing may say "VPN" or "cluster" innocently).
  {
    kind: 'infrastructure',
    re: /\b(?:ssh|sshd|scp|rsync|vpn|tunnels?|kubernetes|k8s|kubectl|helm|docker|containers?|nginx|supervisord?|systemd|cron(?:tab)?|postgres(?:ql)?|psql|pg_dump|clickhouse|redis|rabbitmq|gitlab|github|ingress|firewall|subnet|hostnames?|ip address(?:es)?|gpu host|data ?cent(?:er|re)|env(?:ironment)? (?:file|variable)s?|api keys?|passwords?|secrets?|tokens?)\b/gi,
    redact: false,
  },
];

function lineOf(text: string, index: number): number {
  let n = 1;
  for (let i = 0; i < index && i < text.length; i++) if (text.charCodeAt(i) === 10) n++;
  return n;
}

/** Masks the middle of a match so a finding can be logged without repeating the value. */
export function maskSample(m: string): string {
  const s = m.replace(/\s+/g, ' ');
  if (s.length <= 6) return s[0] + '***';
  return `${s.slice(0, 3)}***${s.slice(-2)} (${s.length} chars)`;
}

/**
 * Every finding of the strict scan. Empty means the text may be loaded into a knowledge pack or a system prompt.
 * `allowInfraWords`: only for the fixed rules of the system prompt, which must NAME what the assistant never reveals
 * ("passwords", "API keys"); every value detector still runs on them.
 */
export function scanKnowledge(text: string, o: { allowInfraWords?: boolean } = {}): Finding[] {
  const out: Finding[] = [];
  for (const d of DETECTORS) {
    if (o.allowInfraWords && d.kind === 'infrastructure') continue;
    d.re.lastIndex = 0;
    let m: RegExpExecArray | null;
    while ((m = d.re.exec(text)) !== null) {
      if (m[0].length === 0) {
        d.re.lastIndex++;
        continue;
      }
      if (d.skip && d.skip(m[0])) continue;
      out.push({ kind: d.kind, line: lineOf(text, m.index), sample: maskSample(m[0]) });
    }
  }
  return out.sort((a, b) => a.line - b.line || a.kind.localeCompare(b.kind));
}

export const REDACTED = '[removed]';

/** Replaces every redactable match (secrets, credentials, settings, URLs, addresses, hosts, ports, paths, e-mails, phones, opaque tokens). */
export function redactText(text: string): { text: string; count: number; kinds: FindingKind[] } {
  let out = text;
  let count = 0;
  const kinds = new Set<FindingKind>();
  for (const d of DETECTORS) {
    if (!d.redact) continue;
    d.re.lastIndex = 0;
    out = out.replace(d.re, (m: string) => {
      if (!m || (d.skip && d.skip(m))) return m;
      count++;
      kinds.add(d.kind);
      return REDACTED;
    });
  }
  return { text: out, count, kinds: [...kinds] };
}

/** Redacts every string inside a JSON-like value (object keys are kept). */
export function redactDeep<T>(value: T, depth = 0): { value: T; count: number } {
  let count = 0;
  const walk = (v: unknown, d: number): unknown => {
    if (typeof v === 'string') {
      const r = redactText(v);
      count += r.count;
      return r.text;
    }
    if (d > 12 || v === null || typeof v !== 'object') return v;
    if (Array.isArray(v)) return v.map((x) => walk(x, d + 1));
    const o: Record<string, unknown> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>)) o[k] = walk(x, d + 1);
    return o;
  };
  const value2 = walk(value, depth) as T;
  return { value: value2, count };
}

/**
 * Streaming redaction for the answer: text arrives in small deltas and a match can straddle two of them, or two words
 * ("port 3103", "password: x"). The filter redacts the COMPLETE words it holds (everything up to the last whitespace) in context
 * every time, keeps the last `hold` characters back (so a two-word match is always seen whole before any of it leaves), and
 * releases the rest at a whitespace. A trailing partial word is never redacted early (that would let its tail leak) and never
 * released. A run of `maxHold` characters without whitespace is released redacted, so a reader never waits on one endless token.
 */
export class StreamRedactor {
  private pending = '';
  removed = 0;
  constructor(private readonly maxHold = 400, private readonly hold = 120) {}

  push(delta: string): string {
    this.pending += delta;
    const ws = lastWhitespace(this.pending, this.pending.length);
    if (ws < 0) return this.pending.length > this.maxHold ? this.flush() : '';
    const r = redactText(this.pending.slice(0, ws + 1));
    this.removed += r.count;
    this.pending = r.text + this.pending.slice(ws + 1);
    const limit = this.pending.length - this.hold;
    if (limit <= 0) return '';
    const cut = lastWhitespace(this.pending, limit);
    if (cut < 0) return '';
    const out = this.pending.slice(0, cut + 1);
    this.pending = this.pending.slice(cut + 1);
    return out;
  }

  /** The rest, redacted. */
  flush(): string {
    const r = redactText(this.pending);
    this.removed += r.count;
    this.pending = '';
    return r.text;
  }
}

/** The index of the last whitespace before `end`, or -1. */
function lastWhitespace(s: string, end: number): number {
  for (let i = Math.min(end, s.length) - 1; i >= 0; i--) {
    const c = s.charCodeAt(i);
    if (c === 32 || c === 10 || c === 9 || c === 13) return i;
  }
  return -1;
}
