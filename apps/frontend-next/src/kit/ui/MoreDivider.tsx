import { useT } from '../i18n';

/** The hairline "more" between the main rows and the secondary ones (spec 4.2). */
export default function MoreDivider({ label }: { label?: string }) {
  const t = useT();
  return (
    <div className="dl-more" role="separator">
      <span>{label ?? t('more')}</span>
    </div>
  );
}
