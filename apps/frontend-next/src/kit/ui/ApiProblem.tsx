import { useEffect, useState } from 'react';
import { useT, useTp } from '../i18n';
import type { FailKind, HttpError } from '../http';
import FailState from './FailState';
import { Clock, Lock, Warn } from './icons';

/**
 * One panel for every way a request can fail, written from the `kind` the kit's http
 * classified (docs/contracts/error-and-states.md section 4). The page never pretends: load,
 * a warm-up or a restart is shown as what it is, never as an empty list or "cannot value".
 *
 *   busy         "The system is busy. Trying again in {n} s." while the kit waits, then a
 *                Try again button once its three retries are used.
 *   unavailable  "The price service is not reachable right now. Pages that do not need it
 *                still work." with Try again.
 *   forbidden    the backend's veto: "This is not available for your role."
 *   notfound     "We could not find that."
 *   invalid      "Some of what was sent was not accepted." with the field messages.
 *   error        "Something went wrong on our side."
 *   anything else (timeout, unreachable, a plain failure)  the FailState sentence.
 *
 * `auth` is not drawn here: a 401 sends the whole app to the sign-in page (auth/AuthProvider).
 * Every state shows the request id in small text when the server sent one, so a reader can
 * quote it to support.
 */
export default function ApiProblem({ what, kind, cause, error, waiting, onRetry }: {
  /** What could not be loaded, already translated: "the bid". Used by the generic sentence. */
  what: string;
  kind: FailKind | null;
  cause?: HttpError | null;
  /** The error as text (technical); folded in the generic state. */
  error?: string | null;
  /** The system said busy and the kit is waiting: `waitS` seconds. */
  waiting?: { waitS: number; attempt: number } | null;
  onRetry?: () => void;
}) {
  const t = useT();
  const tp = useTp();
  const rid = cause?.rid;
  const ridLine = rid ? <p className="dl-problem-rid">{tp('Reference: {rid}', { rid })}</p> : null;
  const retry = onRetry && <button type="button" className="dl-btn" onClick={onRetry}>{t('Try again')}</button>;

  if (waiting) return <Countdown waitS={waiting.waitS} />;

  switch (kind) {
    case 'busy':
      return (
        <div className="dl-fail" role="status">
          <Clock size={20} />
          <div>
            <p>{t('The system is busy. Try again in a moment.')}</p>
            {retry}{ridLine}
          </div>
        </div>
      );
    case 'unavailable':
      return (
        <div className="dl-fail" role="status">
          <Warn size={20} />
          <div>
            <p>{t('The price service is not reachable right now. Pages that do not need it still work.')}</p>
            {retry}{ridLine}
          </div>
        </div>
      );
    case 'forbidden':
      return (
        <div className="dl-fail" role="status">
          <Lock size={20} />
          <div>
            <p>{t('This is not available for your role.')}</p>
            {ridLine}
          </div>
        </div>
      );
    case 'notfound':
      return (
        <div className="dl-fail" role="status">
          <Warn size={20} />
          <div><p>{t('We could not find that.')}</p>{ridLine}</div>
        </div>
      );
    case 'http':
      if (cause && (cause.status === 400 || cause.status === 422)) {
        const lines = (cause.details ?? []).map((d) => d.message ?? `${d.field}: ${d.issue}`);
        return (
          <div className="dl-fail" role="alert">
            <Warn size={20} />
            <div>
              <p>{t('Some of what was sent was not accepted.')}</p>
              {lines.length > 0 && <ul>{lines.map((l, i) => <li key={i}>{l}</li>)}</ul>}
              {ridLine}
            </div>
          </div>
        );
      }
      if (cause && cause.status >= 500) {
        return (
          <div className="dl-fail" role="alert">
            <Warn size={20} />
            <div>
              <p>{t('Something went wrong on our side.')}</p>
              {retry}{ridLine}
            </div>
          </div>
        );
      }
      return <FailState what={what} onRetry={onRetry} error={error} />;
    default:
      return <FailState what={what} onRetry={onRetry} error={error} />;
  }
}

function Countdown({ waitS }: { waitS: number }) {
  const t = useT();
  const tp = useTp();
  const [left, setLeft] = useState(waitS);
  useEffect(() => {
    setLeft(waitS);
    const id = window.setInterval(() => setLeft((n) => Math.max(0, n - 1)), 1000);
    return () => window.clearInterval(id);
  }, [waitS]);
  return (
    <div className="dl-fail" role="status">
      <Clock size={20} />
      <div><p>{tp('The system is busy. Trying again in {n} s.', { n: left })}</p>
        <p className="dl-problem-rid">{t('Nothing is lost: this screen will fill in on its own.')}</p></div>
    </div>
  );
}
