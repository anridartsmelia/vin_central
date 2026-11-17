import { LoggerService } from '@nestjs/common';
import { currentRid } from './request-context';

/** Takes a database password out of a connection string and a bearer token out of a header that ended up in a message. */
export function maskSecrets(s: string): string {
  return s
    .replace(/(postgres(?:ql)?:\/\/[^:/@\s]+:)[^@\s]*@/gi, '$1***@')
    .replace(/(Bearer\s+)[A-Za-z0-9._~+/=-]{8,}/gi, '$1***')
    .replace(/(password|passwd|secret|token|api[_-]?key)(["']?\s*[:=]\s*["']?)[^\s"',;]{4,}/gi, '$1$2***');
}

type Sink = (line: string) => void;
const stdout: Sink = (line) => {
  process.stdout.write(`${line}\n`);
};

/**
 * Nest's logger as one JSON object per line: {ts, level, context, rid, msg[, stack]}. `rid` is the request id of the request the
 * line was written for (AsyncLocalStorage, set by the request log middleware), so one request can be followed through the API
 * log, the audit rows and the job rows. Turned on with LOG_FORMAT=json (HealthModule); the default text logger is unchanged.
 */
export class JsonLogger implements LoggerService {
  constructor(
    private readonly sink: Sink = stdout,
    private readonly levels: ReadonlySet<string> = new Set(['log', 'error', 'warn', 'fatal']),
  ) {}

  log(message: unknown, ...rest: unknown[]): void {
    this.write('log', 'info', message, rest);
  }
  error(message: unknown, ...rest: unknown[]): void {
    this.write('error', 'error', message, rest);
  }
  warn(message: unknown, ...rest: unknown[]): void {
    this.write('warn', 'warn', message, rest);
  }
  debug(message: unknown, ...rest: unknown[]): void {
    this.write('debug', 'debug', message, rest);
  }
  verbose(message: unknown, ...rest: unknown[]): void {
    this.write('verbose', 'debug', message, rest);
  }
  fatal(message: unknown, ...rest: unknown[]): void {
    this.write('fatal', 'fatal', message, rest);
  }

  private write(kind: string, level: string, message: unknown, rest: unknown[]): void {
    if (!this.levels.has(kind)) return;
    const strings = rest.filter((r): r is string => typeof r === 'string');
    // Nest passes (message, context) and, for errors, (message, stack, context).
    const context = strings.length ? strings[strings.length - 1] : undefined;
    const stack = kind === 'error' && strings.length > 1 ? strings[0] : undefined;
    let msg: string;
    if (typeof message === 'string') msg = message;
    else {
      try {
        msg = JSON.stringify(message);
      } catch {
        msg = String(message);
      }
    }
    const line: Record<string, unknown> = { ts: new Date().toISOString(), level, ...(context ? { context } : {}), ...(currentRid() ? { rid: currentRid() } : {}), msg: maskSecrets(msg).slice(0, 4000) };
    if (stack) line.stack = maskSecrets(stack).slice(0, 4000);
    this.sink(JSON.stringify(line));
  }
}
