import { useCallback, useEffect, useRef, useState } from 'react';
import { api } from '../../api/client';
import type { MyLookup, VinStatus } from '../../api/types';
import { timeAgo } from '../../lib/format';
import { Chevron, History } from '../../ui/icons';

const FALLBACK_LABELS: Record<VinStatus, string> = {
  pending: 'Queued', gathering: 'Gathering', ready: 'Ready', partial: 'Partial', error: 'Failed',
};
/** Non-terminal statuses keep the poller alive. */
const LIVE: VinStatus[] = ['pending', 'gathering'];
const COLLAPSED = 5;

const SOURCE_LABEL: Record<string, string> = {
  apiauctions: 'History', nhtsa: 'Specs', carfax: 'CarFax', autohelperbot: 'AHB',
};

export function MyLookups({ onSelect }: { onSelect: (vin: string) => void }) {
  const [rows, setRows] = useState<MyLookup[] | null>(null);
  const [labels, setLabels] = useState<Record<string, string>>(FALLBACK_LABELS);
  const [expanded, setExpanded] = useState(false);
  const timer = useRef<number | undefined>(undefined);

  const load = useCallback(async () => {
    try {
      const data = await api.myLookups();
      setRows(data);
      window.clearTimeout(timer.current);
      if (data.some((r) => LIVE.includes(r.status))) {
        timer.current = window.setTimeout(load, 2500);
      }
    } catch {
      /* transient */
    }
  }, []);

  useEffect(() => {
    api.statusVocabulary().then((v) => setLabels(v.labels)).catch(() => {});
    load();
    return () => window.clearTimeout(timer.current);
  }, [load]);

  if (!rows || rows.length === 0) return null;

  const shown = expanded ? rows : rows.slice(0, COLLAPSED);

  return (
    <section style={{ marginTop: 28 }}>
      <div className="section-title">
        <h2><History size={15} /> Recent lookups <span className="muted">· {rows.length}</span></h2>
        {rows.length > COLLAPSED && (
          <button className="linkbtn" onClick={() => setExpanded((e) => !e)}>
            {expanded ? 'Show less' : `Show all ${rows.length}`}
          </button>
        )}
      </div>

      <div className="card">
        {shown.map((r) => {
          const title = [r.year, r.make, r.model].filter(Boolean).join(' ');
          const live = LIVE.includes(r.status);
          return (
            <button className="lkrow" key={r.vin} onClick={() => onSelect(r.vin)}>
              <span className={`lk-accent ${r.status}`} />

              <span className="lk-main">
                <span className="lk-title">{title || <span className="muted">Unknown vehicle</span>}</span>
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
                  return (
                    <span key={s.source}
                      className={`srctag ${bad ? 'bad' : ok ? 'ok' : 'busy'}`}
                      title={`${s.source}: ${s.status}${s.error ? ` — ${s.error}` : ''}`}>
                      {SOURCE_LABEL[s.source] ?? s.source}
                    </span>
                  );
                })}
              </span>

              <span className={`vstatus ${r.status}`}>
                {live && <span className="spin" />}
                {labels[r.status] ?? r.status}
              </span>

              <Chevron size={16} />
            </button>
          );
        })}
      </div>
    </section>
  );
}
