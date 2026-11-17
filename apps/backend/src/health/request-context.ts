import { AsyncLocalStorage } from 'async_hooks';

/** What every log line written while a request is being handled can say about it. Set by the request log middleware. */
export interface RequestContext {
  rid: string;
}

export const requestContext = new AsyncLocalStorage<RequestContext>();

/** The request id of the request being handled, or undefined outside a request (startup, a timer). */
export function currentRid(): string | undefined {
  return requestContext.getStore()?.rid;
}
