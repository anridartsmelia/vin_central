import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../legacy/vc/api/client';
import type { MyLookup, VinStatus } from '../../legacy/vc/api/types';
import { timeAgo } from '../../legacy/vc/lib/format';
import { Chevron, History } from '../../legacy/vc/ui/icons';
import { useLang } from '../../legacy/vc/ui/lang';
import { useT } from '../../legacy/vc/ui/strings';
import type { UiKey } from '../../legacy/vc/ui/strings';

/**
 * "Recent lookups" on All cars: the reader's own VIN look-ups and how their collection is getting on.
 * fefix1: every word on it is in the reader's language (it was English on the Georgian page: the heading, "Show all",
 * "Unknown vehicle", the source tags and the server's English status labels). Georgian drafts are [native].
 */
const STATUS_LABEL: Record<VinStatus, [en: string, ka: string]> = {
  pending: ['Queued', 'რიგშია'],
  gathering: ['Gathering', 'გროვდება'],
  ready: ['Ready', 'მზადაა'],
  partial: ['Partial', 'ნაწილობრივ'],
  error: ['Failed', 'ვერ მოხერხდა'],
};
/** Non-terminal statuses keep the poller alive. */
const LIVE: VinStatus[] = ['pending', 'gathering'];
const COLLAPSED = 5;

/** The tags name what we hold, as on the car list's badges (vehicles/VehiclesList.tsx), not the system behind it. */
const SOURCE_LABEL: Record<string, UiKey | null> = {
  apiauctions: 'srcHistory', nhtsa: 'srcSpecs', carfax: null, autohelperbot: 'srcListing',
};
const SOURCE_STATE: Record<string, [en: string, ka: string]> = {
  succeeded: ['collected', 'შეგროვდა'],
  skipped: ['already held', 'უკვე გვქონდა'],
  failed: ['failed', 'ვერ შეგროვდა'],
  dead_letter: ['failed for good', 'საბოლოოდ ვერ შეგროვდა'],
  pending: ['waiting', 'ელოდება'],
  running: ['collecting', 'გროვდება'],
};

export function MyLookups({ onSelect }: { onSelect: (vin: string) => void }) {
  const { lang, ka } = useLang();
  const t = useT();
  const L = (en: string, kaS: string) => (ka ? kaS : en);
  const [rows, setRows] = useState<MyLookup[] | null>(null);
  const [serverLabels, setServerLabels] = useState<Record<string, string>>({});
  const [expanded, setExpanded] = useState(false);
  const timer = useRef<number | undefined>(undefined);
  const live = useRef(false);

  const load = useCallback(async () => {
    window.clearTimeout(timer.current);
    try {
      const data = await api.myLookups();
      setRows(data);
      live.current = data.some((r) => LIVE.includes(r.status));
      if (live.current) timer.current = window.setTimeout(load, 2500);
    } catch {
      // A failed poll is not a finished look-up: while one was still running, keep asking (more slowly).
      if (live.current) timer.current = window.setTimeout(load, 6000);
    }
  }, []);

  useEffect(() => {
    // The server's own words for a status this page does not know yet (English only).
    api.statusVocabulary().then((v) => setServerLabels(v.labels ?? {})).catch(() => {});
    load();
    return () => window.clearTimeout(timer.current);
  }, [load]);

  if (!rows || rows.length === 0) return null;

  const shown = expanded ? rows : rows.slice(0, COLLAPSED);
  const statusWord = (s: string) => {
    const pair = STATUS_LABEL[s as VinStatus];
    if (pair) return pair[ka ? 1 : 0];
    return (!ka && serverLabels[s]) || s;
  };
  const sourceWord = (s: string) => {
    const k = SOURCE_LABEL[s];
    return k ? t(k) : s === 'carfax' ? 'CarFax' : s;
  };

  return (
    <section style={{ marginTop: 28 }} lang={lang}>
      <div className="section-title">
        <h2><History size={15} /> {L('Recent lookups', 'ბოლო ძიებები')} <span className="muted">· {rows.length}</span></h2>
        {rows.length > COLLAPSED && (
          <button className="linkbtn" onClick={() => setExpanded((e) => !e)} aria-expanded={expanded}>
            {expanded ? L('Show less', 'ნაკლების ჩვენება') : L(`Show all ${rows.length}`, `ყველას ჩვენება (${rows.length})`)}
          </button>
        )}
      </div>

      <div className="card">
        {shown.map((r) => {
          const title = [r.year, r.make, r.model].filter(Boolean).join(' ');
          const isLive = LIVE.includes(r.status);
          return (
            <button className="lkrow" key={r.vin} onClick={() => onSelect(r.vin)}>
              <span className={`lk-accent ${r.status}`} />

              <span className="lk-main">
                <span className="lk-title">{title || <span className="muted">{L('Unknown vehicle', 'უცნობი მანქანა')}</span>}</span>
                <span className="lk-meta">
                  <span className="mono">{r.vin}</span>
                  <span className="lk-dot">·</span>
                  {timeAgo(r.lastLookedUpAt)}
                  {r.lookupCount > 1 && <><span className="lk-dot">·</span>{r.lookupCount}× </>}
                </span>
              </span>

              <span className="lk-sources">
                {r.sources.map((s) => {
                  const bad = s.status === 'dead_letter' || s.status === 'failed';
                  const ok = s.status === 'succeeded' || s.status === 'skipped';
                  const state = SOURCE_STATE[s.status]?.[ka ? 1 : 0] ?? s.status;
                  return (
                    <span key={s.source} className={`srctag ${bad ? 'bad' : ok ? 'ok' : 'busy'}`}
                      title={`${sourceWord(s.source)}: ${state}`}>
                      {sourceWord(s.source)}
                    </span>
                  );
                })}
              </span>

              <span className={`vstatus ${r.status}`}>
                {isLive && <span className="spin" />}
                {statusWord(r.status)}
              </span>

              <Chevron size={16} />
            </button>
          );
        })}
      </div>
    </section>
  );
}
