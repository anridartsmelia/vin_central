/**
 * The VIN Central wordmark (decision D21): the indigo square mark with the car glyph, and
 * the name in the display face. A proper name, never translated, always lang="en".
 * Used by the header and the sign-in page. The same mark is public/favicon.svg.
 */
export const BRAND_NAME = 'VIN Central';

/** The car glyph of the mark (the lucide-style Car vin-central's header used). */
export function CarMark({ size = 17 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2}
         strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M5 13l1.5-4.5A2 2 0 0 1 8.4 7h7.2a2 2 0 0 1 1.9 1.5L19 13" />
      <path d="M4 17h16v-4H4z" />
      <circle cx="7.5" cy="17.5" r="1.5" />
      <circle cx="16.5" cy="17.5" r="1.5" />
    </svg>
  );
}

export default function Brand({ href, big }: { href?: string; big?: boolean }) {
  const inner = (
    <>
      <span className="dl-brand-mark" aria-hidden="true"><CarMark size={big ? 19 : 17} /></span>
      <span className="dl-brand-name">{BRAND_NAME}</span>
    </>
  );
  const cls = `dl-shell-name dl-brand${big ? ' dl-brand--big' : ''}`;
  return href
    ? <a className={cls} href={href} lang="en" aria-label={BRAND_NAME}>{inner}</a>
    : <span className={cls} lang="en">{inner}</span>;
}
