/**
 * Pure helpers of the chat (extended), kept free of React so the unit tests run them in node:
 *   SseParser     server-sent events of POST /api/assistant/chat, fed chunk by chunk
 *   parseBlocks   the small, SAFE subset of Markdown the answers use: paragraphs (single line breaks kept), headings, lists,
 *                 pipe tables, fenced code, bold, inline code, app links
 *   vinState      what the VIN box says about what was typed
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
  | { t: 'br' }
  | { t: 'link'; v: string; href: string };

export type Block =
  | { t: 'p'; v: Inline[] }
  | { t: 'h'; v: Inline[] }
  | { t: 'ul'; items: Inline[][] }
  | { t: 'ol'; items: Inline[][] }
  | { t: 'table'; head: Inline[][]; rows: Inline[][][]; right: boolean[] }
  | { t: 'pre'; v: string };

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

const TABLE_ROW = /^\s*\|.*\|\s*$/;
const TABLE_RULE = /^\s*\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/;

function cells(line: string): string[] {
  return line.trim().replace(/^\|/, '').replace(/\|$/, '').split('|').map((c) => c.trim());
}

export function parseBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  const lines = text.replace(/\r\n/g, '\n').split('\n');
  let para: string[] = [];
  let list: { kind: 'ul' | 'ol'; items: Inline[][] } | null = null;
  const flushPara = () => {
    if (para.length) {
      const v: Inline[] = [];
      para.forEach((l, i) => {
        if (i) v.push({ t: 'br' });
        v.push(...parseInline(l));
      });
      blocks.push({ t: 'p', v });
    }
    para = [];
  };
  const flushList = () => {
    if (list) blocks.push(list.kind === 'ul' ? { t: 'ul', items: list.items } : { t: 'ol', items: list.items });
    list = null;
  };
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trimEnd();
    // fenced code: everything up to the closing fence (or the end) stays as written
    if (/^\s*```/.test(line)) {
      flushPara();
      flushList();
      const body: string[] = [];
      i++;
      while (i < lines.length && !/^\s*```/.test(lines[i])) body.push(lines[i++]);
      blocks.push({ t: 'pre', v: body.join('\n') });
      continue;
    }
    // a pipe table: a header row, the |---| rule, then rows
    if (TABLE_ROW.test(line) && i + 1 < lines.length && TABLE_RULE.test(lines[i + 1])) {
      flushPara();
      flushList();
      const head = cells(line);
      const rule = cells(lines[i + 1]);
      const right = head.map((_, k) => /-:\s*$/.test(rule[k] ?? ''));
      const rows: Inline[][][] = [];
      i += 2;
      while (i < lines.length && TABLE_ROW.test(lines[i])) {
        const r = cells(lines[i]);
        rows.push(head.map((_, k) => parseInline(r[k] ?? '')));
        i++;
      }
      i--;
      blocks.push({ t: 'table', head: head.map((h) => parseInline(h)), rows, right });
      continue;
    }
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

/** The answer as plain text (for the screen-reader announcement): no Markdown marks. */
export function plainText(text: string): string {
  return text
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/\[([^\]]+)\]\([^)]*\)/g, '$1')
    .replace(/[*`#|]+/g, ' ')
    .replace(/^-{2,}.*$/gm, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/** Money of the assistant's own usage: cents matter, so four decimals under a dollar. */
export function usdSmall(n: number): string {
  if (!Number.isFinite(n)) return '-';
  return n < 1 ? `$${n.toFixed(4)}` : `$${n.toFixed(2)}`;
}

/** Money a person pays: two decimals. */
export function usd(n: number): string {
  return `$${(Math.round(n * 100) / 100).toFixed(2)}`;
}

// ---------------------------------------------------------------- VINs

/** A VIN anywhere in a text (17 characters, never I, O or Q). */
export const VIN_IN_TEXT = /\b[A-HJ-NPR-Z0-9]{17}\b/gi;

export interface VinState {
  /** What the box holds: upper case, spaces and dashes dropped. */
  value: string;
  length: number;
  /** 0-based positions of characters a VIN never has (I, O, Q, anything not a letter or digit). */
  bad: number[];
  tooLong: boolean;
  /** 17 characters, none of them bad. */
  valid: boolean;
}

export function normalizeVin(s: string): string {
  return s.toUpperCase().replace(/[\s-]+/g, '').slice(0, 20);
}

export function vinState(raw: string): VinState {
  const value = normalizeVin(raw);
  const bad: number[] = [];
  for (let i = 0; i < value.length; i++) if (!/[A-HJ-NPR-Z0-9]/.test(value[i])) bad.push(i);
  return { value, length: value.length, bad, tooLong: value.length > 17, valid: value.length === 17 && bad.length === 0 };
}

/** The last VIN mentioned in these texts (newest last), or null. */
export function lastVin(texts: string[]): string | null {
  for (let i = texts.length - 1; i >= 0; i--) {
    // a real VIN has digits (the serial at the end is digits); this keeps a long word from passing for one
    const all = (texts[i].match(VIN_IN_TEXT) ?? []).filter((v) => (v.match(/\d/g) ?? []).length >= 4);
    if (all.length) return all[all.length - 1].toUpperCase();
  }
  return null;
}
