import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/api';
import {
  cleanVin,
  errorText,
  factText,
  findingLine,
  groupDigits,
  kaDate,
  kaDateTime,
  kaValue,
  reasonText,
  REASON,
  RUN_ANSWER,
  runLine,
  runSourceText,
  sourceLine,
  vehicleLine,
  VIN_OK,
  whenText,
} from '../src/ka';
import { parse } from '../src/router';
import { feedbackItems } from '../src/pages/Feedback';
import { matches } from '../src/pages/History';
import type { CheckView, HistoryItem } from '../src/types';

describe('values in Georgian', () => {
  it('translates what the sources write, and keeps what it does not know', () => {
    expect(kaValue('FRONT END')).toBe('წინა მხარე');
    expect(kaValue('Front End')).toBe('წინა მხარე');
    expect(kaValue('Sedan/Saloon')).toBe('სედანი');
    expect(kaValue('MINOR DENT/SCRATCHES')).toBe('მცირე ჩაზნექილობა და ნაკაწრები');
    expect(kaValue('Automatic')).toBe('ავტომატიკა');
    expect(kaValue('YES')).toBe('არის');
    expect(kaValue('SALVAGE CERTIFICATE (TX)')).toBe('SALVAGE CERTIFICATE (TX)');
    expect(kaValue('Salvage (Alabama)')).toBe('Salvage (Alabama)');
    expect(kaValue('Clean (Texas)')).toBe('სუფთა (Texas)');
    expect(kaValue('Sport Utility Vehicle [SUV]/Multipurpose Vehicle [MPV]')).toBe('ჯიპი (SUV)');
    expect(kaValue('Something new')).toBe('Something new');
  });

  it('formats numbers, money, dates and counts', () => {
    expect(groupDigits(98400)).toBe('98 400');
    expect(factText({ key: 'odometer', value: '98400' })).toEqual(['გარბენი', '98 400 მილი']);
    expect(factText({ key: 'odometer', value: '98,400 mi (Actual)' })[1]).toBe('98,400 მილი (Actual)');
    expect(factText({ key: 'sale_price', value: '1100' })).toEqual(['ბოლო გაყიდვის ფასი', '$1 100']);
    expect(factText({ key: 'sale_price', value: '$1,100.00' })[1]).toBe('$1 100');
    expect(factText({ key: 'sale_date', value: '2026-07-20T00:00:00Z' })[1]).toBe('20.07.2026');
    expect(kaDate('07/20/2026')).toBe('20.07.2026');
    expect(factText({ key: 'displacement', value: '2.5' })[1]).toBe('2.5 ლ');
    expect(factText({ key: 'sales_count', value: '3' })[1]).toBe('3-ჯერ');
    expect(factText({ key: 'event:03/2026', value: 'ავარია' })).toEqual(['03/2026', 'ავარია']);
    expect(factText({ key: 'make_model', value: 'Toyota Camry SE' })[1]).toBe('Toyota Camry SE');
  });

  it('builds the line under the car name', () => {
    expect(vehicleLine({ body: 'Sedan/Saloon', displacement: '2.5', transmission: 'Automatic' })).toBe('სედანი · 2.5 ლ · ავტომატიკა');
    expect(vehicleLine({ body: null, displacement: null, transmission: null })).toBe('');
  });

  it('names a damage finding in one line', () => {
    expect(findingLine({ damage: 'CRACKED', severity: 'moderate', operation: 'replace' })).toBe('გაბზარული, საშუალო, შეცვლა');
  });
});

describe('sources', () => {
  it('says what a source without facts means', () => {
    expect(sourceLine({ key: 'carfax', state: 'waiting', facts: [], detail: null }, false)).toMatch(/ვეძებთ/);
    expect(sourceLine({ key: 'carfax', state: 'empty', facts: [], detail: null }, false)).toMatch(/ანგარიში არ აქვს/);
    expect(sourceLine({ key: 'autohelperbot', state: 'failed', facts: [], detail: 'x' }, true)).toMatch(/მის გარეშე/);
    expect(sourceLine({ key: 'nhtsa', state: 'received', facts: [{ key: 'year', value: '2014' }], detail: null }, true)).toBeNull();
  });

  it('tells "car not found" from "could not be checked", and says why it could not', () => {
    expect(sourceLine({ key: 'autohelperbot', state: 'empty', facts: [], detail: null }, false)).toBe('ამ VIN კოდით მანქანა ვერ მოიძებნა.');
    const down = sourceLine({ key: 'autohelperbot', state: 'failed', facts: [], detail: 'x', reason: 'worker_offline' }, false);
    expect(down).toBe(`ვერ შემოწმდა: ${REASON.worker_offline}.`);
    expect(sourceLine({ key: 'apiauctions', state: 'failed', facts: [], detail: 'x', reason: 'not_configured' }, true)).toMatch(/არ არის მოწყობილი/);
    expect(reasonText(undefined)).toBe(REASON.other);
    expect(kaDateTime('2026-12-01T10:05:00')).toBe('01.12.2026 10:05');
    expect(RUN_ANSWER.same).toMatch(/პასუხი იგივეა/);
    expect(sourceLine({ key: 'nhtsa', state: 'empty', facts: [], detail: null }, false)).toMatch(/ვერ გაშიფრა/);
    expect(runLine({ status: 'error', errorCode: 'sources_failed', answer: 'none' })).toMatch(/ვერ შემოწმდა/);
    expect(runSourceText('nhtsa', { check: 'ok', car: 'not_found', reason: null })).toBe('VIN ვერ გაიშიფრა');
    expect(runSourceText('carfax', { check: 'failed', car: null, reason: 'limit' })).toBe(`ვერ შემოწმდა (${REASON.limit})`);
  });
});

describe('input and errors', () => {
  it('cleans and checks a VIN', () => {
    expect(cleanVin(' 4t1bf1fk2 eu336816 ')).toBe('4T1BF1FK2EU336816');
    expect(VIN_OK.test('4T1BF1FK2EU336816')).toBe(true);
    expect(VIN_OK.test('4T1-BF1')).toBe(false);
    expect(VIN_OK.test('ABC')).toBe(false);
  });

  it('shows a Georgian sentence for every failure, never the server text', () => {
    expect(errorText(new ApiError(401, 'invalid_credentials', 'Invalid email or password'))).toBe('ელფოსტა ან პაროლი არასწორია.');
    expect(errorText(new ApiError(0, 'network', 'x'))).toMatch(/კავშირი/);
    expect(errorText(new ApiError(429, 'login_throttled', 'x'))).toMatch(/მცდელობა/);
    expect(errorText(new ApiError(500, 'internal_error', 'Boom'))).toMatch(/სერვერმა/);
    expect(errorText(new Error('x'))).toMatch(/სერვერმა/);
  });

  it('says when, in words', () => {
    const now = new Date(2026, 10, 20, 15, 0);
    expect(whenText(new Date(2026, 10, 20, 14, 20).toISOString(), now)).toBe('დღეს · 14:20');
    expect(whenText(new Date(2026, 10, 19, 9, 0).toISOString(), now)).toBe('გუშინ');
    expect(whenText(new Date(2026, 10, 17, 9, 0).toISOString(), now)).toBe('17.11');
    expect(whenText(new Date(2025, 0, 2, 9, 0).toISOString(), now)).toBe('02.01.2025');
  });
});

describe('pages', () => {
  it('reads the three pages from the path', () => {
    expect(parse('/')).toEqual({ page: 'search', id: null });
    expect(parse('/c/42')).toEqual({ page: 'search', id: 42 });
    expect(parse('/history')).toEqual({ page: 'history' });
    expect(parse('/login', '?next=%2Fc%2F42')).toEqual({ page: 'login', next: '/c/42' });
    expect(parse('/login', '?next=https://evil.example')).toEqual({ page: 'login', next: '/' });
    expect(parse('/login', '?next=//evil.example')).toEqual({ page: 'login', next: '/' });
  });

  it('filters the history by VIN or name', () => {
    const h = { id: 1, vin: '4T1BF1FK2EU336816', vehicle: '2014 Toyota Camry SE' } as HistoryItem;
    expect(matches(h, '')).toBe(true);
    expect(matches(h, 'eu33')).toBe(true);
    expect(matches(h, 'camry')).toBe(true);
    expect(matches(h, 'accord')).toBe(false);
  });

  it('lists every item a user can mark wrong, in the order of the answer', () => {
    const view = {
      answer: { guarantee: 'yes', kukla: 'suspect', recommendation: 'რ' },
      damage: {
        findings: [{ part: 'კაპოტი', damage: 'DENTED', severity: 'minor', operation: 'repair' }],
        restorationSigns: [{ location: 'კარი', sign: 'ფერი' }],
      },
    } as unknown as CheckView;
    expect(feedbackItems(view).map((i) => i.key)).toEqual(['guarantee', 'kukla', 'recommendation', 'finding:0', 'restoration:0']);
    expect(feedbackItems(view)[1].title).toBe('საეჭვოა');
    expect(feedbackItems({ answer: null } as unknown as CheckView)).toEqual([]);
  });
});
