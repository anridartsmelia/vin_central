import { useEffect, useState, type ImgHTMLAttributes, type ReactNode } from 'react';
import { useT } from '../i18n';

// `placeholder` is a string attribute in React's HTMLAttributes, so the stand-in is called `fallback`.
type Props = Omit<ImgHTMLAttributes<HTMLImageElement>, 'src' | 'referrerPolicy' | 'placeholder'> & {
  src: string | null | undefined;
  /** What to show when there is no src or the photo did not load. Default: a neutral box with the img's className. */
  fallback?: ReactNode;
};

/**
 * A photo hot-linked from a third-party host: auction lots (Copart, IAAI) and myauto.ge listings.
 *
 * - referrerpolicy=no-referrer: the photo host does not learn which page of ours showed it.
 * - loading=lazy, decoding=async: a page of 50 listings does not fetch 50 photos up front.
 * - on error (expired lot, host refused the hot-link) a placeholder takes the photo's place,
 *   so a card never shows a broken-image icon.
 *
 * The viewer's browser still fetches the photo from that host, so the host sees the viewer's IP
 * address. Fixing that needs a server-side photo proxy or cache, which is out of scope here
 * (listed as open work in the fix hand-off).
 */
export default function RemoteImg({ src, fallback, className, alt = '', onError, ...rest }: Props) {
  const t = useT();
  const [broken, setBroken] = useState(false);
  useEffect(() => { setBroken(false); }, [src]);
  if (!src || broken) {
    if (fallback !== undefined) return <>{fallback}</>;
    const label = t('The photo did not load');
    return (
      <span className={`kit-img-missing${className ? ' ' + className : ''}`} role="img" aria-label={label}>
        <svg viewBox="0 0 24 24" width="22" height="22" aria-hidden="true" focusable="false">
          <path d="M4 5h16v14H4z M4 15l4.5-4.5 3.5 3.5 2.5-2.5L20 17 M3 3l18 18" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" />
        </svg>
      </span>
    );
  }
  return (
    <img
      loading="lazy"
      decoding="async"
      {...rest}
      src={src}
      alt={alt}
      className={className}
      referrerPolicy="no-referrer"
      onError={(e) => { setBroken(true); onError?.(e); }}
    />
  );
}
