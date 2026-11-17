/**
 * Pure helpers of the assistant page, kept free of React so the unit tests run them in node:
 *   SseParser     server-sent events of POST /api/assistant/chat, fed chunk by chunk
 *   parseBlocks   the small, SAFE subset of Markdown the answers use (paragraphs, lists, bold, code, app links)
 *
 * Safety: nothing here produces HTML. Text stays text (React escapes it); the only links kept are the app's own hash routes
 * (#/car/vin/..., #/dealers/...). Any other link target is shown as its label, never as a link.
 */

export interface SseEvent {
  event: string;
  data: unknown;
}

export class SseParser {
  private buf = '';

  /** Feed text; get the complete events in it (a partial event waits for the next chunk). */
  push(chunk: string): SseEvent[] {
    this.buf += chunk.replace(/\r\n/g, '\n');
    const out: SseEvent[] = [];
    let i: number;
    while ((i = this.buf.indexOf('\n\n')) >= 0) {
      const block = this.buf.slice(0, i);
      this.buf = this.buf.slice(i + 2);
      let event = 'message';
      const data: string[] = [];
      for (const line of block.split('\n')) {
        if (!line || line.startsWith(':')) continue;
        const c = line.indexOf(':');
        const field = c < 0 ? line : line.slice(0, c);
        const value = c < 0 ? '' : line.slice(c + 1).replace(/^ /, '');
        if (field === 'event') event = value;
        else if (field === 'data') data.push(value);
      }
      if (!data.length) continue;
      let parsed: unknown = data.join('\n');
      try {
        parsed = JSON.parse(parsed as string);
      } catch {
        /* plain text data */
      }
      out.push({ event, data: parsed });
    }
    return out;
  }
}

export type Inline =
  | { t: 'text'; v: string }
  | { t: 'b'; v: string }
  | { t: 'code'; v: string }
  | { t: 'link'; v: string; href: string };

export type Block =
  | { t: 'p'; v: Inline[] }
  | { t: 'h'; v: Inline[] }
  | { t: 'ul'; items: Inline[][] }
  | { t: 'ol'; items: Inline[][] };

/** An app link the page may follow: a hash route of this app, plain characters only. */
export function safeHref(href: string): string | null {
  const h = href.trim();
  return /^#\/[A-Za-z0-9/_\-.%?=&[\] ]{0,200}$/.test(h) && !h.includes('..') ? h.replace(/ /g, '%20') : null;
}

export function parseInline(s: string): Inline[] {
  const out: Inline[] = [];
  const re = /\*\*([^*]+)\*\*|`([^`]+)`|\[([^\]]{1,120})\]\(([^)\s]{1,220})\)/g;
  let last = 0;
  let m: RegExpExecArray | null;
  while ((m = re.exec(s)) !== null) {
    if (m.index > last) out.push({ t: 'text', v: s.slice(last, m.index) });
    if (m[1] !== undefined) out.push({ t: 'b', v: m[1] });
    else if (m[2] !== undefined) out.push({ t: 'code', v: m[2] });
    else {
      const href = safeHref(m[4]);
      out.push(href ? { t: 'link', v: m[3], href } : { t: 'text', v: m[3] });
    }
    last = re.lastIndex;
  }
  if (last < s.length) out.push({ t: 'text', v: s.slice(last) });
  return out;
}

export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let para: string[] = [];
  let list: { kind: 'ul' | 'ol'; items: Inline[][] } | null = null;
  const flushPara = () => {
    if (para.length) blocks.push({ t: 'p', v: parseInline(para.join(' ')) });
    para = [];
  };
  const flushList = () => {
    if (list) blocks.push(list.kind === 'ul' ? { t: 'ul', items: list.items } : { t: 'ol', items: list.items });
    list = null;
  };
  for (const raw of lines) {
    const line = raw.trimEnd();
    const bullet = /^\s*[-*•]\s+(.*)$/.exec(line);
    const num = /^\s*\d{1,2}[.)]\s+(.*)$/.exec(line);
    const head = /^\s*#{1,6}\s+(.*)$/.exec(line);
    if (!line.trim()) {
      flushPara();
      flushList();
    } else if (head) {
      flushPara();
      flushList();
      blocks.push({ t: 'h', v: parseInline(head[1]) });
    } else if (bullet || num) {
      flushPara();
      const kind = bullet ? 'ul' : 'ol';
      if (!list || list.kind !== kind) {
        flushList();
        list = { kind, items: [] };
      }
      list.items.push(parseInline((bullet ?? num)![1]));
    } else {
      flushList();
      para.push(line.trim());
    }
  }
  flushPara();
  flushList();
  return blocks;
}

/** Money of the assistant's own usage: cents matter, so four decimals under a dollar. */
export function usdSmall(n: number): string {
  if (!Number.isFinite(n)) return '-';
  return n < 1 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
}
