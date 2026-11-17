import { describe, expect, it } from 'vitest';
import { SseParser, parseBlocks, parseInline, safeHref, usdSmall } from '../src/features/assistant/format';
import { primaryFor } from '../src/shell/menu';
import { mayCall } from '../src/auth/access';
import { KA } from '../src/features/assistant/i18n/assistant.ka';
import routes from '../src/features/assistant/routes';

/** The assistant page's pure parts (event stream, the safe Markdown subset), its menu entry and route, its dictionary. */
describe('the event stream parser', () => {
  it('splits events across chunk boundaries, skips pings, parses JSON', () => {
    const p = new SseParser();
    const a = p.push('event: start\ndata: {"conversation_id":"c1"}\n\n: ping\n\nevent: te');
    expect(a).toEqual([{ event: 'start', data: { conversation_id: 'c1' } }]);
    const b = p.push('xt\ndata: {"d":"Hel"}\n\nevent: text\r\ndata: {"d":"lo"}\r\n\r\n');
    expect(b.map((e) => (e.data as { d: string }).d).join('')).toBe('Hello');
    expect(p.push('event: done\ndata: {"status":"ok"}')).toEqual([]);
    expect(p.push('\n\n')).toEqual([{ event: 'done', data: { status: 'ok' } }]);
  });
});

describe('the safe Markdown subset', () => {
  it('paragraphs, lists, bold, code and app links only', () => {
    const blocks = parseBlocks('Resale is **$6,437**.\n\n- one [Car page](#/car/vin/4T1BF1FK2EU336816)\n- two `code`\n\n1. first\n2. second');
    expect(blocks.map((b) => b.t)).toEqual(['p', 'ul', 'ol']);
    expect(parseInline('see [dealer GE1319](#/dealers/GE1319)')).toEqual([{ t: 'text', v: 'see ' }, { t: 'link', v: 'dealer GE1319', href: '#/dealers/GE1319' }]);
  });
  it('never makes a link out of anything but an app hash route, and never HTML', () => {
    for (const bad of ['https://evil.example/x', 'javascript:alert(1)', '//evil', '#/../x', 'data:text/html,x', '#/a"onmouseover="x']) {
      expect(safeHref(bad)).toBeNull();
      expect(parseInline(`[click](${bad})`).some((p) => p.t === 'link')).toBe(false);
    }
    const html = parseInline('<img src=x onerror=alert(1)>');
    expect(html).toEqual([{ t: 'text', v: '<img src=x onerror=alert(1)>' }]);
  });
  it('money of the assistant\'s usage keeps its cents', () => {
    expect(usdSmall(0.01234)).toBe('$0.0123');
    expect(usdSmall(2.5)).toBe('$2.50');
  });
});

describe('the menu entry and the route', () => {
  it('every role sees Assistant, between Learn and Admin', () => {
    expect(mayCall('expert', 'assistant.status')).toBe(true);
    expect(mayCall('expert', 'assistant.usage')).toBe(false);
    expect(mayCall('admin', 'assistant.usage')).toBe(true);
    expect(primaryFor('expert').map((m) => m.id)).toEqual(['car', 'cars', 'market', 'dealers', 'learn', 'assistant']);
    expect(primaryFor('admin').map((m) => m.id)).toEqual(['car', 'cars', 'market', 'dealers', 'learn', 'assistant', 'admin']);
    expect(primaryFor(null)).toEqual([]);
  });
  it('#/assistant and #/assistant/<id> are one page', () => {
    expect(routes).toHaveLength(1);
    expect(routes[0].pattern).toBe('/assistant/:id?');
    expect(routes[0].minRole).toBe('expert');
  });
});

describe('the Georgian dictionary', () => {
  it('has the menu word and the platform refusals, and glues no suffix after a placeholder', () => {
    expect(KA['Assistant']).toBeTruthy();
    expect(KA['I cannot help with that request.']).toBeTruthy();
    for (const v of Object.values(KA)) expect(v).not.toMatch(/[})]-/);
    for (const v of Object.values(KA)) expect(v).not.toMatch(/ავტომობილ|ფსონ|ბიდი/);
  });
});
