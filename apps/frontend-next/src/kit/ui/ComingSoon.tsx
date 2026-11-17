import { useT } from '../i18n';

/** Placeholder body for a stage-B page that is not built yet (spec 11.3 WP1.8). */
export default function ComingSoon({ page }: { page: string }) {
  const t = useT();
  return (
    <main className="dl-page" data-page={page}>
      <h1>{t('Coming soon')}</h1>
      <p className="dl-soon">{t('This page is being rebuilt. The old screens stay in the app until it is ready.')}</p>
    </main>
  );
}
