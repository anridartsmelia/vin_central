import * as http from 'http';
import * as https from 'https';

/**
 * One HTTP exchange with an upstream, as a stream: it resolves when the RESPONSE HEADERS arrive and hands over the response, which
 * the caller pipes to the browser without buffering (no new dependency: node:http is the proxy).
 */
export type UpstreamFailureKind = 'refused' | 'timeout' | 'reset' | 'aborted';

export class UpstreamFailure extends Error {
  constructor(
    readonly kind: UpstreamFailureKind,
    readonly code?: string,
  ) {
    super(`upstream ${kind}${code ? ` (${code})` : ''}`);
  }
}

export interface UpstreamCall {
  url: URL;
  method: string;
  /** Path and query, already translated and encoded. */
  path: string;
  headers: Record<string, string>;
  body?: Buffer;
  /** Time allowed until the response HEADERS arrive. */
  timeoutMs: number;
  signal?: AbortSignal;
}

const agents = new Map<string, http.Agent | https.Agent>();

/** One keep-alive agent per origin, so a busy route does not pay a TCP handshake per request. */
function agentFor(url: URL): http.Agent | https.Agent {
  const k = url.origin;
  let a = agents.get(k);
  if (!a) {
    const opts = { keepAlive: true, keepAliveMsecs: 10_000, maxSockets: 64, maxFreeSockets: 8 };
    a = url.protocol === 'https:' ? new https.Agent(opts) : new http.Agent(opts);
    agents.set(k, a);
  }
  return a;
}

function classify(e: NodeJS.ErrnoException): UpstreamFailure {
  const code = e.code ?? '';
  if (['ECONNREFUSED', 'ENOTFOUND', 'EHOSTUNREACH', 'ENETUNREACH', 'EAI_AGAIN'].includes(code)) return new UpstreamFailure('refused', code);
  if (code === 'ETIMEDOUT') return new UpstreamFailure('timeout', code);
  return new UpstreamFailure('reset', code || e.name);
}

/** Opens the exchange. Rejects with UpstreamFailure. A reused keep-alive socket the peer had already closed is retried once for a GET or HEAD. */
export function callUpstream(c: UpstreamCall): Promise<http.IncomingMessage> {
  const deadline = Date.now() + c.timeoutMs;
  const attempt = (retry: boolean): Promise<http.IncomingMessage> =>
    new Promise((resolve, reject) => {
      if (c.signal?.aborted) return reject(new UpstreamFailure('aborted'));
      const lib = c.url.protocol === 'https:' ? https : http;
      const headers = { ...c.headers };
      if (c.body) headers['content-length'] = String(c.body.length);
      let settled = false;
      const req = lib.request(
        {
          protocol: c.url.protocol,
          hostname: c.url.hostname.replace(/^\[|\]$/g, ''),
          port: c.url.port || undefined,
          method: c.method,
          path: c.path,
          headers,
          agent: agentFor(c.url),
        },
        (res) => {
          if (settled) return res.destroy();
          settled = true;
          clearTimeout(timer);
          c.signal?.removeEventListener('abort', onAbort);
          resolve(res);
        },
      );
      const finish = (f: UpstreamFailure | null, again = false): void => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        c.signal?.removeEventListener('abort', onAbort);
        if (again) {
          attempt(false).then(resolve, reject);
          return;
        }
        reject(f);
      };
      const timer = setTimeout(() => {
        finish(new UpstreamFailure('timeout'));
        req.destroy();
      }, Math.max(1, deadline - Date.now()));
      const onAbort = (): void => {
        finish(new UpstreamFailure('aborted'));
        req.destroy();
      };
      c.signal?.addEventListener('abort', onAbort, { once: true });
      req.on('error', (e: NodeJS.ErrnoException) => {
        const idempotent = c.method === 'GET' || c.method === 'HEAD';
        if (retry && idempotent && req.reusedSocket && ['ECONNRESET', 'EPIPE'].includes(e.code ?? '')) return finish(null, true);
        finish(classify(e));
      });
      req.end(c.body);
    });
  return attempt(true);
}
