import { useState } from 'react';
import { useT } from '../i18n';
import { KEYS, storageGet, storageSet } from '../storage';

/** Storage key for the first-run card (spec 5.7); a screen's own key must start with `vp.`. */
export const COACH_KEY = KEYS.coach;

function dismissed(key: string): boolean {
  return storageGet(key) === '1';
}

/**
 * "Start here" (spec 5.7): shown inline on the first visit, never as a modal. Three steps,
 * "Try an example" and "Show me around". Dismissal is stored in localStorage inside
 * try/catch; if storage fails the card simply shows again next time. Steps arrive translated.
 */
export default function StartHere({ storageKey = COACH_KEY, steps, onExample, onTour }: {
  storageKey?: string;
  steps: string[];
  onExample?: () => void;
  onTour?: () => void;
}) {
  const t = useT();
  const [gone, setGone] = useState(() => dismissed(storageKey));
  if (gone) return null;
  const close = () => {
    storageSet(storageKey, '1'); // if storage fails the card shows again next time
    setGone(true);
  };
  return (
    <section className="dl-start" aria-labelledby="dl-start-title">
      <h2 id="dl-start-title">{t('Start here')}</h2>
      <ol>{steps.map((s, i) => <li key={i}>{s}</li>)}</ol>
      <div className="dl-start-actions">
        {onExample && <button type="button" className="dl-btn" onClick={onExample}>{t('Try an example')}</button>}
        {onTour && <button type="button" className="dl-btn dl-btn--ghost" onClick={onTour}>{t('Show me around')}</button>}
        <button type="button" className="dl-link" onClick={close}>{t('Got it, hide this')}</button>
      </div>
    </section>
  );
}
