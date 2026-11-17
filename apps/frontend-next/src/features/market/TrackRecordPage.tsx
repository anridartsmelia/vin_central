import { useTx } from '../../kit/i18n';
import { useRoute } from '../../kit/route';
import FailState from '../../kit/ui/FailState';
import { LoadingState, PageHeader } from '../../kit/ui';
import { lastDataDay, marketTabs } from './load';
import VolumeTab, { validRecord } from '../volume/VolumeTab';
import type { RecordState } from '../volume/VolumeTab';
import { useMeta } from './useForward';
import './market.css';

/** URL query names (spec 3.2) <-> the record's own state names. */
const Q: Record<keyof RecordState, string> = {
  grain: 'level', key: 'key', origin: 'origin', approach: 'method', supply: 'supply',
};

/**
 * #/learn/record?level=&key=&origin=&method=&supply= (spec 3.2, 4.13): "How good are these
 * forecasts? Check a past month". The old Volume tab, intact and relabelled, with every
 * choice in the URL so a presenter can bookmark "pretend it is Jan 2025" and share it.
 * Choices are written with replace, so moving the slider does not fill the Back history.
 *
 * FROZEN SIGNATURE (spec 11.4): default export, no props; reads its route with useRoute().
 */
export default function TrackRecordPage() {
  const x = useTx();
  const route = useRoute();
  const meta = useMeta();
  const raw: Partial<RecordState> = {};
  for (const k of Object.keys(Q) as (keyof RecordState)[]) {
    const v = route.query.get(Q[k]);
    if (v) raw[k] = v;
  }
  const onChange = (patch: Partial<RecordState>) => {
    const out: Record<string, string> = {};
    for (const [k, v] of Object.entries(patch) as [keyof RecordState, string][]) out[Q[k]] = v;
    if (patch.grain === 'market') out.key = '';
    route.setQuery(out, true);
  };

  return (
    <main className="dl-page dl-page--wide mk-page" data-page="learn.record">
      <PageHeader title={x.t('Track record')}
                  sub={<>{x.t('How good are these forecasts?')} {x.t('Check a past month')}</>}
                  dataDate={lastDataDay(meta.data?.asof)} source={x.t('Our own sales records')}
                  tabs={marketTabs('record', x.t)} />
      {meta.data ? <VolumeTab meta={meta.data} state={validRecord(meta.data, raw)} onChange={onChange} />
        : meta.error ? <FailState what={x.t('the track record')} onRetry={meta.retry} error={meta.error} />
        : <LoadingState what={x.t('the track record')} lines={6} onRetry={meta.retry} />}
    </main>
  );
}
