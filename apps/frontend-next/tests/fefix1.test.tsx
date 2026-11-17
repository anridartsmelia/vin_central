import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { chatHref, chatHrefForHash } from '../src/features/assistant/chatLink';
import { BOTTOM_MAX, PRIMARY, bottomFor, primaryFor } from '../src/shell/menu';
import { parseHash } from '../src/kit/route';
import { ApiError } from '../src/legacy/vc/api/client';
import { errorText } from '../src/legacy/vc/lib/errorText';
import { timeAgo, vinCheck } from '../src/legacy/vc/lib/format';
import { ATTR_LABEL, NHTSA_HIDDEN, NHTSA_LABEL, fieldLabel, spellOut } from '../src/features/report/fieldNames';
import { flagWords } from '../src/ui/FlagList';
import { day, num, usd } from '../src/features/dealers/ui';
import { DataTable } from '../src/kit/ui';
import { damageWords } from '../src/kit/auction';
import { REASON_LABEL, reasonText } from '../src/features/report/catalog';
import { KA as REPORT_KA } from '../src/features/report/i18n/report.ka';
import { KA as ADMIN_KA } from '../src/features/admin/i18n/admin.ka';
import { SHARED } from '../src/i18n/ka/shared';
import { CAR } from '../src/i18n/ka/car';
import { buildKa } from '../src/i18n';

/** fefix1: the frontend bug fixes that can be checked without a browser (the rest are in the host's browser run). */

describe('links into the chat app', () => {
  it('#/assistant/<id> keeps its conversation; #/assistant?vin= starts a chat about the car', () => {
    const at = (h: string) => { const r = parseHash(h); return chatHrefForHash(r.path, r.query); };
    expect(at('#/assistant/abc123')).toBe('/chat/?c=abc123');
    expect(at('#/assistant')).toBe('/chat/');
    expect(at('#/assistant?vin=5NPD74LF2JH356068')).toBe('/chat/?vin=5NPD74LF2JH356068');
    expect(chatHref({ vin: '1HGCM82633A123499' })).toBe('/chat/?vin=1HGCM82633A123499');
    expect(chatHref({ c: 'a b' })).toBe('/chat/?c=a+b');
  });
  it('the menu entry links to /chat/ directly, not through #/assistant', () => {
    expect(PRIMARY.find((m) => m.id === 'assistant')?.href).toBe('/chat/');
  });
});

describe('the bottom bar on a phone', () => {
  it('shows the chat among the first four for every role; the header keeps its order', () => {
    for (const role of ['expert', 'admin', 'superadmin'] as const) {
      const shown = bottomFor(role).slice(0, BOTTOM_MAX).map((m) => m.id);
      expect(shown).toContain('assistant');
      expect(shown.slice(0, 3)).toEqual(['car', 'cars', 'market']);
      expect(bottomFor(role).map((m) => m.id).sort()).toEqual(primaryFor(role).map((m) => m.id).sort());
    }
    expect(primaryFor('admin').map((m) => m.id)).toEqual(['car', 'cars', 'market', 'dealers', 'learn', 'assistant', 'admin']);
    expect(bottomFor(null)).toEqual([]);
  });
});

describe('errors of the ported screens in Georgian', () => {
  const e500 = new ApiError('Database exploded while saving', 500, { kind: 'error' });
  it('English keeps the server sentence; Georgian never shows it', () => {
    expect(errorText(e500, { en: 'Could not save.', ka: 'ვერ შეინახა.' }, 'en')).toBe('Database exploded while saving');
    expect(errorText(e500, { en: 'Could not save.', ka: 'ვერ შეინახა.' }, 'ka')).toBe('ვერ შეინახა.');
    expect(errorText(new Error('x'), { en: 'Could not save.', ka: 'ვერ შეინახა.' }, 'en')).toBe('Could not save.');
  });
  it('Georgian says what kind of failure it was', () => {
    const ka = (e: ApiError) => errorText(e, { en: '-', ka: '-' }, 'ka');
    expect(ka(new ApiError('Forbidden', 403, { kind: 'forbidden' }))).toMatch(/როლ/);
    expect(ka(new ApiError('slow', 0, { kind: 'timeout' }))).toMatch(/დროულად/);
    expect(ka(new ApiError('off', 503, { kind: 'unavailable', code: 'provider_not_configured' }))).toMatch(/გამორთულია/);
    expect(ka(new ApiError('bad', 400, { kind: 'invalid' }))).toMatch(/არ იქნა მიღებული/);
  });
});

describe('the VIN hint and dates of the ported screens', () => {
  it('the hint follows the language', () => {
    expect(vinCheck('1HG', 'en').hint).toMatch(/Keep going/);
    expect(vinCheck('1HG', 'ka').hint).toMatch(/[Ⴀ-ჿ]/);
    expect(vinCheck('1HGCM82633A123499', 'ka')).toMatchObject({ ok: true });
    expect(vinCheck('1HG-CM', 'ka').ok).toBe(false);
  });
  it('an older look-up date is a date in words, never ISO', () => {
    const s = timeAgo('2026-07-26T14:43:26Z');
    expect(s).not.toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(s).toMatch(/2026/);
    expect(timeAgo('not a date')).toBe('—');
  });
});

describe('report field names', () => {
  it('known fields read in words; unknown ones are written out, never raw', () => {
    const t = (s: string) => s;
    expect(fieldLabel('BodyClass', t, NHTSA_LABEL)).toEqual({ text: 'Body type', known: true });
    expect(fieldLabel('primary_damage', t, ATTR_LABEL)).toEqual({ text: 'Main damage', known: true });
    expect(fieldLabel('PlantCompanyNameX', t, NHTSA_LABEL)).toEqual({ text: 'Plant company name x', known: false });
    expect(spellOut('sale_date')).toBe('Sale date');
    expect(spellOut('GVWR_to')).toBe('Gvwr to');
    for (const id of ['MakeID', 'ModelID', 'ManufacturerId', 'ErrorCode', 'ErrorText', 'VIN']) expect(NHTSA_HIDDEN.has(id)).toBe(true);
  });
  it('every label has Georgian in the app dictionary', () => {
    const ka = buildKa();
    const missing = [...Object.values(NHTSA_LABEL), ...Object.values(ATTR_LABEL)].filter((k) => !ka[k]);
    expect(missing).toEqual([]);
  });
});

describe('engine flag codes in a sentence', () => {
  it('are words, and an unknown code is not shown raw', () => {
    const t = (s: string) => s;
    expect(flagWords(['thin_data'], t)).toBe('Not enough sales of this car');
    expect(flagWords(['thin_data', 'insufficient_data'], t)).toBe('Not enough sales of this car; another technical reason');
    expect(flagWords(['something_new'], t)).not.toContain('something_new');
    expect(SHARED['another technical reason']).toBeTruthy();
  });
});

describe('dealer numbers and dates do not follow the browser locale', () => {
  it('separators, decimals and dates are written by hand', () => {
    expect(num(18001)).toBe('18,001');
    expect(num(1.5, 2)).toBe('1.5');
    expect(num(2, 1)).toBe('2');
    expect(num(-1234.56, 1)).toBe('−1,234.6');
    expect(num(null)).toBe('—');
    expect(usd(-12345.4)).toBe('−$12,345');
    expect(day('2026-10-19T20:25:00Z')).not.toMatch(/^\d{4}-\d{2}-\d{2}$/);
    expect(day(null)).toBe('—');
  });
});

describe('report reason codes', () => {
  it('every code the runner sends has words, and an unknown one is never shown raw', () => {
    const t = (s: string) => s;
    expect(reasonText('no_estimate', t)).toBe('Our price methods have no figure for this car.');
    expect(reasonText('something_new', t)).toBe('This part could not be completed.');
    const ka = buildKa();
    for (const v of Object.values(REASON_LABEL)) expect(ka[v], v).toBeTruthy();
  });
});

describe('auction damage codes stored without spaces', () => {
  it('read like the spaced ones (the dealer profiles store FRONTEND, MINORDENT/SCRATCHES)', () => {
    expect(damageWords('FRONTEND')).toMatchObject({ en: 'front' });
    expect(damageWords('MINORDENT/SCRATCHES')).toMatchObject({ en: 'minor dents and scratches' });
    expect(damageWords('FRONT END')).toMatchObject({ en: 'front' });
  });
});

describe('a table that stops being sortable', () => {
  it('no sort bar when no column may sort (a list longer than one server page)', () => {
    const h = renderToStaticMarkup(
      <DataTable columns={[{ key: 'a', label: 'A', sortable: false }, { key: 'b', label: 'B', sortable: false }]}
                 rows={[{ a: 'x', b: 1 }, { a: 'y', b: 2 }]} rowKey={(r) => r.a} caption="Reports" />);
    expect(h).not.toContain('dl-table-sortbar');
  });
});

describe('the Georgian added by the fixes', () => {
  it('has every new key', () => {
    for (const k of ['Loading…', 'Saving…']) expect(SHARED[k]).toBeTruthy();
    for (const k of ['Queued', 'Gathering', 'Partial', 'Failed', 'the search history', 'Job cancelled.', 'Could not cancel the job.',
      'This is your own account: another administrator changes its role or switches it off.', 'the saved layout']) expect(ADMIN_KA[k]).toBeTruthy();
    expect(CAR['Ask about this car']).toBeTruthy();
    expect(REPORT_KA['Copy this link']).toBeTruthy();
    for (const v of [...Object.values(ADMIN_KA), ...Object.values(REPORT_KA)]) expect(v).not.toMatch(/[})]-/);
  });
});
