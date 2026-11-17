import { randomUUID } from 'crypto';
import type { NextFunction, Request, Response } from 'express';

export const REQUEST_ID_HEADER = 'X-Request-Id';

/** An express request that has been through requestIdMiddleware. */
export type RidRequest = Request & { rid?: string };

/**
 * Mints the request id (a UUID v4) for every request, puts it on the
 * response as X-Request-Id and on `req.rid`.
 *
 * It is always minted here and a value sent by the client is ignored: the id
 * is what logs, audit rows, job rows and the Python assertion (claim `rid`)
 * are joined on, so a caller must not be able to choose it (to collide with
 * another request's lines or to forge a log search). The gateway reads it with
 * getRequestId() for the identity assertion; the request log and the audit module for their lines and rows.
 */
export function requestIdMiddleware(req: RidRequest, res: Response, next: NextFunction): void {
  const rid = randomUUID();
  req.rid = rid;
  res.setHeader(REQUEST_ID_HEADER, rid);
  next();
}

/** The request id of this request; mints (and publishes) one if the middleware did not run, so an error body always carries a rid. */
export function getRequestId(req: RidRequest | undefined, res?: Response): string {
  if (!req) return randomUUID();
  if (!req.rid) {
    req.rid = randomUUID();
    if (res && !res.headersSent) res.setHeader(REQUEST_ID_HEADER, req.rid);
  }
  return req.rid;
}
