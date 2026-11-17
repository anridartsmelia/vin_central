import { useEffect } from 'react';
import { navigate, useRoute } from '../../kit/route';
import { useT } from '../../kit/i18n';
import { resolve } from '../../shell/routes';
import { targetFor } from './target';

/** Some real page answers this path: not a redirect, not the "not built yet" page, not nothing. */
export function answers(path: string[]): boolean {
  const r = resolve(path);
  return !!r.page && !r.key.startsWith('redirect-') && !r.key.startsWith('soon-') && r.key !== 'missing';
}

/**
 * An old address (table.ts): replace the history entry with the new one. Renders a one-line
 * note for the instant before the hash changes, and a link in case it does not.
 */
export default function RedirectPage() {
  const t = useT();
  const route = useRoute();
  const to = targetFor(route, answers) ?? '#/car';
  // Keyed on the old address too: two old addresses in a row with the same target (the page
  // stays mounted between them) must each be replaced.
  const from = route.path.join('/') + '?' + route.query.toString();
  useEffect(() => { navigate(to, true); }, [to, from]);
  return (
    <main className="dl-page" id="dl-main">
      <p>{t('This address has moved.')} <a className="dl-link" href={to}>{t('Open the new page')}</a></p>
    </main>
  );
}
