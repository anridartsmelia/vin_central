import { json, urlencoded } from 'express';
import type { NextFunction, Request, RequestHandler, Response } from 'express';
import { sendError } from './exception.filter';
import { RidRequest } from './request-id';

/** One megabyte everywhere (docs/contracts/identity-assertion.md section 1: Body limit). */
export const DEFAULT_BODY_LIMIT = '1mb';
/** The one exception: a worker reports a scrape result (thousands of listings) in a single POST. */
export const WORKER_COMPLETE_BODY_LIMIT = '50mb';

const WORKER_COMPLETE_PATH = /^\/api\/worker-api\/jobs\/[^/]+\/complete\/?$/;

/** The path of a request without its query string. */
export function pathOf(req: Request): string {
  return (req.originalUrl ?? req.url ?? '').split('?')[0];
}

/** Which JSON limit applies to this request. */
export function bodyLimitFor(method: string, path: string): string {
  return method.toUpperCase() === 'POST' && WORKER_COMPLETE_PATH.test(path)
    ? WORKER_COMPLETE_BODY_LIMIT
    : DEFAULT_BODY_LIMIT;
}

/**
 * JSON and urlencoded body parsing with the limits above.
 *
 * Why not just app.use(json({limit})): the limit depends on the route, and a
 * body-parser failure (413, malformed JSON) happens in a middleware, outside
 * every Nest exception filter, so Express would answer with its HTML error
 * page. Errors are therefore rendered here with the same error body as every
 * other route. body-parser rejects on Content-Length before reading, so a
 * 2 MB upload costs nothing.
 *
 * The caller creates the Nest app with { bodyParser: false }, so Nest's own
 * 100 kB parser is not also installed.
 */
/**
 * Says whether the caller of a request holds a valid service token. Parsers run BEFORE the guards, so without this anyone could make the API read and parse 50 MB on
 * the worker complete route; with it the 50 MB limit is for a caller that has already proved who it is (a lookup that is cached for 5 s per token), and everybody else
 * gets the 1 MB limit and the usual 413. Absent (a test harness without a token service) means nobody is trusted with the large body.
 */
export type CallerCheck = (req: Request) => Promise<boolean>;

export function bodyParserMiddleware(isAuthenticatedWorker?: CallerCheck): RequestHandler {
  const small = [json({ limit: DEFAULT_BODY_LIMIT }), urlencoded({ extended: true, limit: DEFAULT_BODY_LIMIT })];
  const big = [
    json({ limit: WORKER_COMPLETE_BODY_LIMIT }),
    urlencoded({ extended: true, limit: WORKER_COMPLETE_BODY_LIMIT }),
  ];
  return (req: Request, res: Response, next: NextFunction): void => {
    const fail = (err: unknown): void => sendError(req as RidRequest, res, err);
    const run = (parsers: typeof small): void => {
      parsers[0](req, res, (e1?: unknown) => {
        if (e1) return fail(e1);
        parsers[1](req, res, (e2?: unknown) => (e2 ? fail(e2) : next()));
      });
    };
    if (bodyLimitFor(req.method, pathOf(req)) !== WORKER_COMPLETE_BODY_LIMIT) return run(small);
    if (!isAuthenticatedWorker) return run(small);
    isAuthenticatedWorker(req).then(
      (yes) => run(yes ? big : small),
      () => run(small),                       // the token lookup failed (database down): the guard will refuse the request anyway
    );
  };
}
