import type { ReactNode } from 'react';
import { useTx } from '../kit/i18n';
import { useExplain } from '../kit/explain';
import { age, date } from '../kit/fmt';
import { Help } from '../kit/ui/icons';
import LangToggle from '../ui/LangToggle';
import Brand from './Brand';
import Settings from './Settings';
import UserMenu from './UserMenu';

/**
 * The header (spec 3.1, 4.1): app name, the data date as a relative age, EN | KA, "?"
 * (explain this screen), settings and the account menu. At 1024px and up the four
 * destinations sit in it (`nav`), followed by Dealers and Admin for the roles that may open
 * them (`more`); below that the destinations are the bottom bar and Dealers and Admin move
 * into the account menu.
 *
 * It holds no h1: each page's h1 is the reader's question (spec 10, one h1 per screen).
 */
export default function Header({ asof, asofState, nav, more, wide, onHelp, onTour }: {
  /** 'YYYY-MM-DD': /api/m/lab/meta asof, which is exclusive (the day AFTER the last day covered). */
  asof: string | null;
  /** Whether the date is still loading, or could not be loaded. */
  asofState: 'ok' | 'loading' | 'failed';
  nav: ReactNode;
  more: ReactNode;
  /** The layout is wide (>= 1024px): Dealers and Admin are in `more`, not in the account menu. */
  wide: boolean;
  onHelp: () => void;
  onTour: () => void;
}) {
  const x = useTx();
  const { t, tp, lang } = x;
  const { mounted } = useExplain();

  // meta.asof is EXCLUSIVE (panel.py: the day after the snapshot's cutoff), so the last
  // day the data covers is the day before. The car footer ("company sales to ...") and VIN
  // Oracle already print that inclusive date; the header now agrees with them.
  const last = asof ? dayBefore(asof) : null;
  let dataLine: string;
  if (last) dataLine = tp('Data to {date}, {age}', { date: date(last, lang), age: age(last, new Date(), tp) });
  else if (asofState === 'loading') dataLine = t('Checking how fresh the data is');
  else dataLine = t('Data date not known: the server did not answer');

  void dataLine; // the header data line was removed at the user's request (2026-10-21); pages show their own data dates
  return (
    <header className="dl-shell-head">
      <div className="dl-shell-bar">
        <Brand href="#/home" />
        {nav}
        {more}
        <div className="dl-shell-tools">
          <LangToggle />
          <button type="button" className="dl-iconbtn" aria-label={t('Explain this screen')}
                  aria-keyshortcuts="?" data-tour="shell.help" onClick={onHelp} disabled={!mounted}>
            <Help size={22} />
          </button>
          <Settings onTour={onTour} />
          <UserMenu showMore={!wide} />
        </div>
      </div>
    </header>
  );
}

/** '2026-10-12' -> '2026-10-11' (UTC arithmetic, so no time zone can shift the day). */
function dayBefore(iso: string): string {
  const d = new Date(`${iso.slice(0, 10)}T00:00:00Z`);
  if (Number.isNaN(d.getTime())) return iso;
  d.setUTCDate(d.getUTCDate() - 1);
  return d.toISOString().slice(0, 10);
}
