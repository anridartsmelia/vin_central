import { useEffect } from 'react';
import { parseHash } from '../../kit/route';
import { chatHrefForHash } from './chatLink';

/**
 * The assistant moved to its own app, served by the same server under /chat/ (same login). Any old #/assistant
 * link lands here and goes there. Nothing is shown in the meantime.
 *
 * fefix1: `location.replace`, not `assign`. The old entry (#/assistant) is replaced by the chat, so Back from the chat
 * returns to the page before it instead of landing here again and bouncing straight back into the chat. And
 * `#/assistant/<id>` keeps its conversation: it opens /chat/?c=<id> (and `#/assistant?vin=<VIN>` opens /chat/?vin=<VIN>).
 */
export default function ToChat() {
  useEffect(() => {
    const r = parseHash(window.location.hash);
    window.location.replace(chatHrefForHash(r.path, r.query));
  }, []);
  return null;
}
