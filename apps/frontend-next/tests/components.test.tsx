import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { JobPending, ApiProblem } from '../src/kit/ui';
import { Forbidden } from '../src/auth/states';
import { HttpError } from '../src/kit/http';
import type { PendingInfo } from '../src/kit/http';
import { AUTH } from '../src/i18n/ka/auth';

/**
 * The states of error-and-states.md section 4, rendered to text (no DOM needed): each says what
 * it is, in words, with a role the screen reader announces, and a failure is never drawn as a
 * blank, a zero or "cannot value". The English sentences are the t() keys, so the same text
 * must exist in the Georgian dictionary (also checked by npm run i18n:check).
 */
const base: PendingInfo = { status: 'pending', jobId: 'j7', kind: 'price.estimate', reason: null, etaS: null, queuePosition: null, fraction: null, elapsedS: 0, stillWorking: false };
const html = (el: React.ReactElement) => renderToStaticMarkup(el);

describe('JobPending', () => {
  it('pending: the title, the estimate, the queue and a bar when the fraction is known', () => {
    const h = html(<JobPending pending={{ ...base, etaS: 7, queuePosition: 2, fraction: 0.4 }} />);
    expect(h).toContain('role="status"');
    expect(h).toContain('Preparing the price');
    expect(h).toContain('about 7 s');
    expect(h).toContain('2 ahead of you');
    expect(h).toContain('role="progressbar"');
    expect(h).toContain('aria-valuenow="40"');
  });
  it('pending with nothing known says only that it is preparing', () => {
    const h = html(<JobPending pending={base} />);
    expect(h).toContain('Preparing the price');
    expect(h).not.toContain('ahead of you');
    expect(h).not.toContain('progressbar');
    expect(h).not.toContain('about');
  });
  it('running now (position 0) says nothing about a queue', () => {
    expect(html(<JobPending pending={{ ...base, queuePosition: 0 }} />)).not.toContain('ahead of you');
  });
  it('a title of the caller\'s own', () => {
    expect(html(<JobPending pending={base} title="Working out the outlook" />)).toContain('Working out the outlook');
  });
  it('warming: says so, shows the last data date, and never anything that reads as a verdict', () => {
    const h = html(<JobPending pending={{ ...base, status: 'warming', reason: 'fits_loading', jobId: null }} dataDate="2026-10-11" />);
    expect(h).toContain('The price models are warming up. This can take a few minutes after an update.');
    expect(h).toContain('Latest data: 2026-10-11');
    expect(h.toLowerCase()).not.toContain('cannot value');
    expect(h).not.toContain('$');
  });
  it('still working: the job continues, with a way to check again', () => {
    const h = html(<JobPending pending={{ ...base, stillWorking: true }} onCheckAgain={() => {}} />);
    expect(h).toContain('Still working. You can leave this page; the result will be ready when you come back.');
    expect(h).toContain('Check again');
  });
});

describe('ApiProblem', () => {
  const err = (status: number, code: string, extra: Record<string, unknown> = {}) => new HttpError(status, '/x', undefined, { code, rid: 'rid-123', ...extra });

  it('busy while the kit waits: a countdown, and nothing is lost', () => {
    const h = html(<ApiProblem what="the price" kind="busy" waiting={{ waitS: 5, attempt: 1 }} />);
    expect(h).toContain('The system is busy. Trying again in 5 s.');
    expect(h).toContain('Nothing is lost');
  });
  it('busy after the retries: a button', () => {
    const h = html(<ApiProblem what="the price" kind="busy" cause={err(503, 'busy')} onRetry={() => {}} />);
    expect(h).toContain('The system is busy. Try again in a moment.');
    expect(h).toContain('Try again');
    expect(h).toContain('Reference: rid-123');
  });
  it('unavailable: pages that do not need the price service still work', () => {
    const h = html(<ApiProblem what="the price" kind="unavailable" cause={err(503, 'models_unavailable')} onRetry={() => {}} />);
    expect(h).toContain('The price service is not reachable right now. Pages that do not need it still work.');
    expect(h).toContain('Try again');
    expect(h).toContain('Reference: rid-123');
  });
  it('forbidden: not offered a retry', () => {
    const h = html(<ApiProblem what="the queue" kind="forbidden" cause={err(403, 'forbidden_role')} onRetry={() => {}} />);
    expect(h).toContain('This is not available for your role.');
    expect(h).not.toContain('Try again');
  });
  it('not found, and a server error with the reference to quote', () => {
    expect(html(<ApiProblem what="x" kind="notfound" cause={err(404, 'not_found')} />)).toContain('We could not find that.');
    const h = html(<ApiProblem what="x" kind="http" cause={err(500, 'internal_error')} onRetry={() => {}} />);
    expect(h).toContain('Something went wrong on our side.');
    expect(h).toContain('role="alert"');
    expect(h).toContain('Reference: rid-123');
  });
  it('a rejected form value lists the field messages', () => {
    const h = html(<ApiProblem what="x" kind="http" cause={err(422, 'validation_failed', { details: [{ field: 'as_of', issue: 'as_of_before_data', message: 'as_of is before the data' }] })} />);
    expect(h).toContain('Some of what was sent was not accepted.');
    expect(h).toContain('as_of is before the data');
  });
  it('a timeout or an unreachable server falls back to the plain sentence, "missing, not zero"', () => {
    const h = html(<ApiProblem what="the bid" kind="timeout" error="timeout after 15 s" onRetry={() => {}} />);
    expect(h).toContain('Could not load the bid');
    expect(h).toContain('This is missing, not zero.');
  });
});

describe('the 403 page', () => {
  it('says whose page it is and who you are, with a way back and no retry', () => {
    const h = html(<Forbidden min="admin" role="expert" />);
    expect(h).toContain('Not available for your role');
    expect(h).toContain('This page is for Administrator or higher accounts. You are signed in as Expert.');
    expect(h).toContain('href="#/car"');
    expect(h).not.toContain('Try again');
  });
  it('superadmin-only pages', () => {
    expect(html(<Forbidden min="superadmin" role="admin" />)).toContain('This page is for Super administrator accounts. You are signed in as Administrator.');
  });
});

describe('Georgian for the same sentences', () => {
  const sentences = [
    'Preparing the price', 'about {eta} s', '{n} ahead of you', 'Still working. You can leave this page; the result will be ready when you come back.',
    'Check again', 'The price models are warming up. This can take a few minutes after an update.', 'Latest data: {date}',
    'The system is busy. Try again in a moment.', 'The system is busy. Trying again in {n} s.',
    'The price service is not reachable right now. Pages that do not need it still work.', 'This is not available for your role.',
    'We could not find that.', 'Something went wrong on our side.', 'Reference: {rid}', 'Not available for your role',
    'This page is for {role} accounts. You are signed in as {yourRole}.', 'Sign in', 'Wrong email or password.',
    'Too many attempts. Try again in {n} s', 'Your session has expired. Sign in again.', 'This account is no longer active.',
  ];
  it('every state sentence has a Georgian entry, and every placeholder survives', () => {
    for (const s of sentences) {
      const ka = AUTH[s];
      expect(ka, s).toBeTruthy();
      for (const ph of s.match(/\{\w+\}/g) ?? []) expect(ka, `${ph} in ${s}`).toContain(ph);
    }
  });
});
