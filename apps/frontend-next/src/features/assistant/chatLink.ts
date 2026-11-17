/**
 * Links into the chat app (apps/assistant-web), served by the same server under /chat/ with the same sign-in.
 * Its deep links (decided with the chat redesign, fefix1):
 *
 *   /chat/?c=<conversation id>   opens that conversation
 *   /chat/?vin=<VIN>             starts a new chat about that car
 *
 * Absolute on purpose: the main app is served at / and the chat at /chat/ of the same origin.
 */
export const CHAT_PATH = '/chat/';

export function chatHref(q: { c?: string | null; vin?: string | null } = {}): string {
  const p = new URLSearchParams();
  if (q.c) p.set('c', q.c);
  if (q.vin) p.set('vin', q.vin);
  const s = p.toString();
  return CHAT_PATH + (s ? `?${s}` : '');
}

/**
 * The chat address for an old in-app link: `#/assistant` (a new chat), `#/assistant/<id>` (that conversation) and
 * `#/assistant?vin=<VIN>` (a chat about that car).
 */
export function chatHrefForHash(path: readonly string[], query: URLSearchParams): string {
  const id = path[0] === 'assistant' && path[1] ? path[1] : null;
  return chatHref({ c: id, vin: id ? null : query.get('vin') });
}
