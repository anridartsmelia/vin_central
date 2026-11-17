import { useEffect, useState } from 'react';
import type { SyntheticEvent } from 'react';
import { useRoute } from '../../kit/route';
import { FailState } from '../../kit/ui';
import { useT } from '../../kit/i18n';
import { mUrl } from '../../kit/apiBase';
import StatusPanel from './StatusPanel';
import AdminHeader from '../admin/AdminHeader';
import './ops.css';

type Tab = 'training' | 'outcomes' | 'status';

/** #/admin/ops[/outcomes|/status]; /queue and /snapshots (plan names) open the status tab. */
function tabOf(seg: string | undefined): Tab {
  if (seg === 'outcomes') return 'outcomes';
  if (seg === 'status' || seg === 'queue' || seg === 'snapshots') return 'status';
  return 'training';
}

/* i18n:keys */
const TAB_LABEL: Record<Tab, string> = { training: 'Training', outcomes: 'Outcomes', status: 'Platform status' };
/* i18n:end */
const TAB_HREF: Record<Tab, string> = { training: '#/admin/ops', outcomes: '#/admin/ops/outcomes', status: '#/admin/ops/status' };

/**
 * Ops (interim, admin and above). The training monitor and the outcomes page are the old
 * :8600 pages, rewritten by the Python app to work under /api/m/ops/legacy/ (ops.py rewrite_page),
 * shown in an iframe until the native port; above them, the native platform status from Nest.
 * The iframe is same-origin (the page sends frame-ancestors 'self'), so the session cookie
 * authorises it and a sign-out ends it too.
 */
export default function OpsPage() {
  const t = useT();
  const route = useRoute();
  const tab = tabOf(route.path[2]);
  const tag = route.query.get('tag');
  const src = tab === 'outcomes'
    ? mUrl('/ops/legacy/outcomes') + (tag ? '?tag=' + encodeURIComponent(tag) : '')
    : mUrl('/ops/legacy/');
  // A refusal (429, 401, 503 ...) inside the frame used to show the raw JSON body in the browser's JSON
  // viewer. The frame is same-origin, so its document can be read on load: a JSON answer is an error, shown as the
  // kit's fail state with Try again.
  const [frameErr, setFrameErr] = useState<string | null>(null);
  const [nonce, setNonce] = useState(0);
  useEffect(() => { setFrameErr(null); }, [src]);
  function onFrameLoad(e: SyntheticEvent<HTMLIFrameElement>) {
    try {
      const doc = e.currentTarget.contentDocument;
      if (!doc || !/json/i.test(doc.contentType || '')) return;
      const text = doc.querySelector('pre')?.textContent ?? doc.body?.textContent ?? '';
      let msg = '500 error: the page did not load';
      try {
        const j = JSON.parse(text) as { statusCode?: number; code?: string; message?: string };
        msg = `${j.statusCode ?? 500} ${j.code ?? 'error'}: ${j.message ?? ''}`;
      } catch { /* not the platform error body: the generic failure above */ }
      setFrameErr(msg);
    } catch { /* cross-origin (API on another host): nothing to read */ }
  }

  return (
    <main className="dl-page dl-page--wide ops-page" id="dl-main">
      <AdminHeader active="ops" title={t('Admin')}
        sub={t('How the forecasting methods are trained and tested, and whether the platform is healthy. For administrators.')}
        source={t('Platform status: read live from the database. Training and outcomes: the forecasting service.')} />

      <nav className="ops-tabs" aria-label={t('Ops pages')}>
        {(['training', 'outcomes', 'status'] as Tab[]).map((k) => (
          <a key={k} href={TAB_HREF[k]} className={k === tab ? 'on' : ''} aria-current={k === tab ? 'page' : undefined}>{t(TAB_LABEL[k])}</a>
        ))}
      </nav>

      {tab === 'status' ? <StatusPanel full /> : (
        <>
          <StatusPanel />
          <section className="ops-frame-wrap" aria-label={t(TAB_LABEL[tab])}>
            <div className="ops-frame-bar">
              <span className="ops-meta">{tab === 'training'
                ? t('The training monitor: runs, methods and the newest scores. English only until the native page ships.')
                : t('Outcomes: how each forecast compared with what happened. English only until the native page ships.')}</span>
              <a className="dl-link" href={src} target="_blank" rel="noopener">{t('Open in a new tab')}</a>
            </div>
            {frameErr
              ? <FailState what={t(TAB_LABEL[tab])} error={frameErr}
                           onRetry={() => { setFrameErr(null); setNonce((n) => n + 1); }} />
              : <iframe key={`${src}#${nonce}`} className="ops-frame" src={src} aria-label={t(TAB_LABEL[tab])}
                        referrerPolicy="same-origin" onLoad={onFrameLoad} />}
          </section>
        </>
      )}
    </main>
  );
}
