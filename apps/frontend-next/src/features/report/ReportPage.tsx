import { useEffect } from 'react';
import { buildHash, navigate, useRoute } from '../../kit/route';
import { useT } from '../../kit/i18n';
import { normVin } from './types';

/**
 * The old report addresses (decision D22) land on the Car page, replacing the history entry:
 *   #/report[?vin=&repair=]   -> #/car/vin/<VIN>[?repair=]   (or #/car without a VIN)
 *   #/report/list             -> #/car/reports
 *   #/report/<id>             -> #/car/report/<id>  (which opens the report's car)
 * `mock=1` is carried over.
 */
export default function ReportPage() {
  const t = useT();
  const route = useRoute();
  const seg = route.path[1];
  const q = new URLSearchParams();
  for (const k of ['mock', 'all', 'page', 'lang', 'theme']) { const v = route.query.get(k); if (v) q.set(k, v); }
  let to: string;
  if (seg === 'list') {
    const v = route.query.get('vin'); if (v) q.set('vin', v);
    to = buildHash(['car', 'reports'], q);
  } else if (seg) to = buildHash(['car', 'report', seg], q);
  else {
    const vin = normVin(route.query.get('vin') ?? '');
    const rep = route.query.get('repair'); if (rep) q.set('repair', rep);
    to = vin.length === 17 ? buildHash(['car', 'vin', vin], q) : buildHash(['car'], q);
  }
  useEffect(() => { navigate(to, true); }, [to]);
  return (
    <main className="dl-page" id="dl-main">
      <p>{t('This address has moved.')} <a className="dl-link" href={to}>{t('Open the new page')}</a></p>
    </main>
  );
}
