import { describe, expect, it } from 'vitest';
import { ApiError } from '../src/api';
import { matches } from '../src/components';
import {
  REASON,
  agoText,
  cleanVin,
  errorText,
  factLabel,
  factValue,
  kaDateTime,
  kaValue,
  reasonText,
  runLine,
  sourceName,
  sourceResult,
  thumbLetters,
  vehicleLine,
  vinProblem,
} from '../src/ka';
import { href, parse } from '../src/router';
import type { HistoryItem } from '../src/types';

describe('VIN', () => {
  it('keeps letters and digits, upper case, 17 at most', () => {
    expect(cleanVin(' 1n4al3ap8-en388880 x')).toBe('1N4AL3AP8EN388880');
  });
  it('is 17 characters and never I, O or Q', () => {
    expect(vinProblem('1N4AL3AP8EN388880')).toBeNull();
    expect(vinProblem('1N4AL3AP8EN388')).toBe('VIN კოდი 17 სიმბოლოა — შეყვანილია 14');
    expect(vinProblem('1N4AL3AP8EN38888O')).toMatch(/I, O და Q/);
  });
});

describe('facts', () => {
  it('formats each fact as the app shows it', () => {
    expect(factLabel('mileage')).toBe('გარბენი');
    expect(factValue('mileage', '110000')).toBe('110 000 მილი');
    expect(factValue('mileage', '1 mi')).toBe('1 მილი');
    expect(factValue('market_value', '$2,150.00')).toBe('$2 150');
    expect(factValue('sale_date', '2026-07-27T13:30:00Z')).toBe('27.07.2026');
    expect(factValue('displacement', '2.5')).toBe('2.5 ლ');
    expect(factValue('secondary_damage', 'WATER/FLOOD')).toBe('წყალი / წყალდიდობა');
    expect(factValue('lot', '45667622')).toBe('45667622');
  });
  it('names every source the backend uses', () => {
    expect(sourceName('apiauctions')).toBe('API Auctions');
    expect(sourceName('API Auctions')).toBe('API Auctions');
    expect(sourceName('iaai')).toBe('IAAI');
    expect(sourceName('photos')).toBe('ფოტო');
    expect(sourceName('Other')).toBe('Other');
  });
  it('translates known values and keeps the rest', () => {
    expect(kaValue('Sedan/Saloon')).toBe('სედანი');
    expect(kaValue('Something')).toBe('Something');
    expect(kaValue('Sport Utility Vehicle [SUV]/Multipurpose Vehicle [MPV]')).toBe('ჯიპი (SUV)');
    expect(kaValue('Salvage (Alabama)')).toBe('Salvage (Alabama)');
    expect(vehicleLine({ body: 'Sedan/Saloon', displacement: '2.5', transmission: null })).toBe('სედანი · 2.5 ლ');
  });
});

describe('source answers', () => {
  it('says found, not found and could not be checked, each with its reason', () => {
    expect(sourceResult({ state: 'received' })).toBe('მანქანა მოიძებნა');
    expect(sourceResult({ state: 'empty' })).toBe('მანქანა ვერ მოიძებნა');
    expect(sourceResult({ state: 'failed', reason: 'auth' })).toBe('ვერ შემოწმდა');
    expect(sourceResult({ state: 'waiting' })).toBe('მოწმდება');
    expect(sourceResult({ state: 'empty', key: 'nhtsa' })).toBe('VIN ვერ გაიშიფრა');
    expect(runLine({ status: 'error', errorCode: 'sources_failed', answer: 'none' })).toMatch(/ვერ შემოწმდა/);
    expect(runLine({ status: 'error', errorCode: 'not_found', answer: 'none' })).toBe('მანქანა ვერ მოიძებნა');
    expect(runLine({ status: 'done', errorCode: null, answer: 'same' })).toMatch(/პასუხი იგივეა/);
    expect(runLine({ status: 'photos', errorCode: null, answer: 'new' })).toBe('მოწმდება');
    expect(reasonText('worker_offline')).toBe(REASON.worker_offline);
    expect(reasonText(null)).toBe(REASON.other);
    for (const r of Object.keys(REASON)) expect(REASON[r as keyof typeof REASON]).toMatch(/[ა-ჿ]/);
    expect(kaDateTime('2026-12-01T09:07:00')).toBe('01.12.2026 09:07');
    expect(kaDateTime(null)).toBe('');
  });
});

describe('lists', () => {
  it('shows a make for a car without a photo', () => {
    expect(thumbLetters('2014 NISSAN Altima', '1N4')).toBe('NI');
    expect(thumbLetters(null, '1N4AL3AP8EN388880')).toBe('1N');
  });
  it('filters by VIN or name', () => {
    const h = { id: 1, vin: '1N4AL3AP8EN388880', vehicle: '2014 NISSAN Altima' } as HistoryItem;
    expect(matches(h, 'en3888')).toBe(true);
    expect(matches(h, 'altima')).toBe(true);
    expect(matches(h, 'camry')).toBe(false);
  });
  it('says when, in words', () => {
    const now = new Date(2026, 10, 30, 15, 0);
    expect(agoText(new Date(2026, 10, 30, 14, 59, 30).toISOString(), now)).toBe('ახლა');
    expect(agoText(new Date(2026, 10, 30, 14, 57).toISOString(), now)).toBe('3 წუთის წინ');
    expect(agoText(new Date(2026, 10, 30, 12, 0).toISOString(), now)).toBe('3 საათის წინ');
    expect(agoText(new Date(2026, 10, 29, 9, 0).toISOString(), now)).toBe('გუშინ');
    expect(agoText(new Date(2026, 10, 17, 9, 0).toISOString(), now)).toBe('17.11.2026');
    expect(agoText(null, now)).toBe('');
  });
});

describe('pages', () => {
  it('reads the pages under /v2', () => {
    expect(parse('/v2/')).toEqual({ page: 'search', id: null });
    expect(parse('/v2')).toEqual({ page: 'search', id: null });
    expect(parse('/v2/c/42')).toEqual({ page: 'search', id: 42 });
    expect(parse('/v2/history')).toEqual({ page: 'history' });
    expect(parse('/v2/login', '?next=%2Fv2%2Fc%2F42')).toEqual({ page: 'login', next: '/v2/c/42' });
    expect(parse('/v2/login', '?next=https://evil.example')).toEqual({ page: 'login', next: '/v2/' });
    expect(parse('/v2/login', '?next=%2Fapi%2Fauth%2Flogout')).toEqual({ page: 'login', next: '/v2/' });
    expect(href('/history')).toBe('/v2/history');
  });
  it('shows a Georgian sentence for a failure, never the server text', () => {
    expect(errorText(new ApiError(401, 'invalid_credentials', 'Invalid'))).toBe('ელფოსტა ან პაროლი არასწორია.');
    expect(errorText(new ApiError(500, 'internal_error', 'Boom'))).toMatch(/სერვერმა/);
  });
});
