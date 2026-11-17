import { useEffect, useState } from 'react';
import { req } from '../../legacy/vc/api/client';
import { useT } from '../../kit/i18n';

/**
 * Which sources can run on THIS instance, from GET /api/collect/status (every role; key values are never sent,
 * only whether they are set). On an instance without scrapers (the demo: DEMO_PAID_OFF=true) the backend refuses
 * every scrape, import, discovery scan and worker job with 503, so the buttons that start them are disabled up front
 * with the reason, instead of letting the reader click and get an error.
 *
 * One request per page load, shared by every admin panel. A failed or older backend answers `null` (unknown):
 * the buttons then stay as they were, and the backend's own refusal still explains itself.
 */
export interface SourceStatus {
  /** Scraping, CSV import, discovery scans and worker jobs run here. */
  scrapers: boolean;
  /** The paid API Auctions lookup (the per-VIN collection) has its key here. */
  apiauctions: boolean;
  carfax: boolean;
  ai: boolean;
}

type Raw = { scrapers?: boolean; demo_paid_off?: boolean; apiauctions?: boolean; carfax?: boolean; ai?: boolean };

let probe: Promise<SourceStatus | null> | null = null;

export function loadSourceStatus(): Promise<SourceStatus | null> {
  probe ??= req<Raw>('/collect/status')
    .then((s) => ({
      scrapers: s.scrapers !== false && s.demo_paid_off !== true,
      apiauctions: s.apiauctions !== false,
      carfax: s.carfax !== false,
      ai: s.ai !== false,
    }))
    .catch(() => {
      probe = null; // ask again next time; unknown for now
      return null;
    });
  return probe;
}

/** null while loading or when the backend did not say. */
export function useSourceStatus(): SourceStatus | null {
  const [s, setS] = useState<SourceStatus | null>(null);
  useEffect(() => {
    let live = true;
    loadSourceStatus().then((v) => { if (live) setS(v); });
    return () => { live = false; };
  }, []);
  return s;
}

/** The one reason shown on a disabled source button (its tooltip). */
export function useOffReason(): string {
  return useT()('Not configured on this instance');
}

/** "Not configured on this instance" + what that means (`what`, already translated), next to the disabled buttons. */
export function OffNote({ what }: { what: string }) {
  const reason = useOffReason();
  return (
    <div className="adm-off" role="note" style={{ marginTop: 10 }}>
      <span className="adm-off-tag">{reason}</span>
      <span>{what}</span>
    </div>
  );
}
