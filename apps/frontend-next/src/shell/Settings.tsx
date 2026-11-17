import { useEffect, useId, useRef, useState } from 'react';
import { useT } from '../kit/i18n';
import { useExplain } from '../kit/explain';
import { useTheme } from '../kit/theme';
import type { ThemeChoice } from '../kit/theme';
import { Segmented } from '../kit/ui';
import { Settings as Gear } from '../kit/ui/icons';

/**
 * Settings (spec 3.1, 5.7, 7): theme Auto / Light / Dark, Explain mode, "Show me around".
 * A disclosure panel, not a modal: the page stays usable around it. Esc or a click outside
 * closes it and focus goes back to the gear. Every choice is stored on this device
 * (localStorage, inside try/catch in shared/theme and the explain context).
 */
export default function Settings({ onTour }: { onTour: () => void }) {
  const t = useT();
  const [open, setOpen] = useState(false);
  const [theme, setTheme] = useTheme();
  const { explainMode, setExplainMode } = useExplain();
  const box = useRef<HTMLDivElement>(null);
  const btn = useRef<HTMLButtonElement>(null);
  const panelId = useId();
  const themeId = useId();
  const explainHint = useId();

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); setOpen(false); btn.current?.focus(); }
    };
    const onDown = (e: PointerEvent) => {
      if (box.current && !box.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    document.addEventListener('pointerdown', onDown);
    return () => {
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('pointerdown', onDown);
    };
  }, [open]);

  const themes: { id: ThemeChoice; label: string }[] = [
    { id: 'auto', label: t('Auto') },
    { id: 'light', label: t('Light') },
    { id: 'dark', label: t('Dark') },
  ];

  return (
    <div className="dl-settings" ref={box}>
      <button type="button" ref={btn} className="dl-iconbtn" aria-expanded={open} aria-controls={panelId}
              aria-label={t('Settings')} data-tour="shell.settings" onClick={() => setOpen((o) => !o)}>
        <Gear size={22} />
      </button>
      {open && (
        <div id={panelId} className="dl-settings-panel" role="group" aria-label={t('Settings')}>
          <div className="dl-settings-item">
            <p id={themeId} className="dl-settings-label">{t('Theme')}</p>
            <Segmented options={themes} value={theme} onChange={setTheme} ariaLabel={t('Theme')} />
            <p className="dl-settings-hint">{t('Auto follows your device.')}</p>
          </div>
          <div className="dl-settings-item">
            <button type="button" role="switch" aria-checked={explainMode} aria-describedby={explainHint}
                    className="dl-switch" onClick={() => setExplainMode(!explainMode)}>
              <span className="dl-switch-track" aria-hidden="true"><span className="dl-switch-knob" /></span>
              <span className="dl-settings-label">{t('Explain mode')}</span>
            </button>
            <p id={explainHint} className="dl-settings-hint">
              {t('For presenting to a room: larger text, thicker underlines under the words you can tap, '
                + 'and an explanation on every card.')}
            </p>
          </div>
          <div className="dl-settings-item">
            <button type="button" className="dl-btn dl-btn--ghost"
                    onClick={() => { setOpen(false); onTour(); }}>
              {t('Show me around')}
            </button>
            <p className="dl-settings-hint">{t('A short guided walk through this screen.')}</p>
          </div>
        </div>
      )}
    </div>
  );
}
