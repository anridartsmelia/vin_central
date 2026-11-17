import { useEffect, useMemo, useState } from 'react';
import { api } from '../../legacy/vc/api/client';
import { errorText } from '../../legacy/vc/lib/errorText';
import { LoadFailed } from '../../legacy/vc/ui/LoadFailed';
import { useToast } from '../../legacy/vc/ui/Toast';
import { useLang } from '../../legacy/vc/ui/lang';
import { useLayout } from '../../legacy/vc/ui/layout';
import { MODULES, resolveModules, type ModuleOverrides, type Surface } from '../../legacy/vc/ui/modules';
import { useT, useTp } from '../../kit/i18n';

/* i18n:keys */
const SURFACES: { key: Surface; title: string; blurb: string }[] = [
  {
    key: 'report',
    title: 'Guarantee report',
    blurb: 'The blocks of an AI assessment, top to bottom.',
  },
  {
    key: 'drawer',
    title: 'Car drawer',
    blurb: 'The panel that opens when someone picks a car from the list.',
  },
];
/* i18n:end */

/**
 * Which blocks the interface shows, in what order, open or folded.
 *
 * One layout for everybody, which is the right default for a desk where people
 * hand each other reports: two colleagues looking at the same VIN should be
 * looking at the same page. It is stored as departures from the shipped
 * catalogue, so a block added in a later release turns up on its own with
 * sensible defaults rather than staying invisible until someone notices.
 */
export function LayoutPanel() {
  const toast = useToast();
  const t = useT();
  const tp = useTp();
  const { lang } = useLang();
  // fefix1: wait for the saved layout itself (the shipped defaults used to show, editable, until it came), and say so
  // when it could not be read, instead of offering the defaults as if they were what everyone sees.
  const { overrides, reload, loaded, failed } = useLayout();
  const [draft, setDraft] = useState<ModuleOverrides>({});
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    setDraft(overrides ?? {});
  }, [overrides]);

  // What the draft would actually produce — the same resolver the report uses,
  // so the list can never disagree with the page it is configuring.
  const rows = useMemo(
    () => Object.fromEntries(SURFACES.map((s) => [s.key, resolveModules(s.key, draft)])),
    [draft],
  );

  const dirty = useMemo(
    () => JSON.stringify(draft) !== JSON.stringify(overrides ?? {}),
    [draft, overrides],
  );

  /**
   * Write the whole surface back, so order stays a dense 0..n-1.
   *
   * Rebuilt from the catalogue rather than merged into what was loaded, which
   * makes saving a cleanup too: ids that no longer exist — a module dropped in
   * a release, or junk from a hand-written API call — are not carried
   * forward. They were inert either way, but a config file that accumulates
   * dead keys is one nobody can read later.
   */
  const commit = (_surface: Surface, next: { id: string; show: boolean; open: boolean }[]) => {
    setDraft((prev) => {
      const known = new Set(MODULES.map((m) => m.id));
      const out: ModuleOverrides = {};
      for (const [id, v] of Object.entries(prev)) if (known.has(id)) out[id] = v;
      next.forEach((m, i) => {
        out[m.id] = { show: m.show, open: m.open, order: i };
      });
      return out;
    });
  };

  const move = (surface: Surface, id: string, by: -1 | 1) => {
    const list = rows[surface].map((m) => ({ id: m.id, show: m.show, open: m.open }));
    const i = list.findIndex((m) => m.id === id);
    const j = i + by;
    if (i < 0 || j < 0 || j >= list.length) return;
    [list[i], list[j]] = [list[j], list[i]];
    commit(surface, list);
  };

  const toggle = (surface: Surface, id: string, field: 'show' | 'open') => {
    const list = rows[surface].map((m) =>
      m.id === id ? { id: m.id, show: m.show, open: m.open, [field]: !m[field] } : { id: m.id, show: m.show, open: m.open },
    );
    commit(surface, list as { id: string; show: boolean; open: boolean }[]);
  };

  async function save() {
    setBusy(true);
    try {
      await api.setLayout(draft);
      await reload();
      toast.ok(t('Layout saved for everyone'));
    } catch (e) {
      toast.err(errorText(e, { en: t('Could not save the layout'), ka: t('Could not save the layout') }));
    } finally {
      setBusy(false);
    }
  }

  async function resetAll() {
    setBusy(true);
    try {
      await api.setLayout({});
      await reload();
      setDraft({});
      toast.ok(t('Layout reset to the shipped defaults'));
    } catch (e) {
      toast.err(errorText(e, { en: t('Could not reset the layout'), ka: t('Could not reset the layout') }));
    } finally {
      setBusy(false);
    }
  }

  if (!loaded) return <div className="empty"><span className="spin" /> {t('Loading…')}</div>;
  if (failed != null) return <LoadFailed what={t('the saved layout')} error={failed} onRetry={() => { void reload(); }} />;

  return (
    <>
      <div className="section-title">
        <h2>{t('Layout')}</h2>
        <div className="actions">
          <button className="btn ghost" disabled={busy || !Object.keys(draft).length} onClick={resetAll}>
            {t('Reset to defaults')}
          </button>
          <button className="btn btn-primary" disabled={busy || !dirty} onClick={save}>
            {busy ? <><span className="spin" /> {t('Saving…')}</> : t('Save layout')}
          </button>
        </div>
      </div>

      <p className="muted" style={{ margin: '0 0 18px', fontSize: 13, maxWidth: '60ch' }}>
        {t('These settings apply to everyone. Show puts a block on the page; Open shows its contents straight away. Turn Open off and the block becomes a heading people click to expand.')}
      </p>

      {SURFACES.map((s) => (
        <div key={s.key} style={{ marginBottom: 26 }}>
          <div className="section-title"><h2>{t(s.title)}</h2></div>
          <div className="card pad">
            <p className="muted" style={{ margin: '0 0 14px', fontSize: 13 }}>{t(s.blurb)}</p>
            <ul className="modlist">
              {rows[s.key].map((m, i) => (
                <li key={m.id} className={m.show ? '' : 'off'}>
                  <span className="modlist-ord">{i + 1}</span>
                  <span className="modlist-main">
                    <b>{m.label(lang)}</b>
                    <span className="muted">{m.hint(lang)}</span>
                  </span>

                  <label className="modlist-sw" title={m.required ? t('This block carries the decision and cannot be hidden.') : t('Show this block')}>
                    <input
                      type="checkbox"
                      checked={m.show}
                      disabled={m.required}
                      onChange={() => toggle(s.key, m.id, 'show')}
                    />
                    {t('Show')}
                  </label>

                  <label
                    className="modlist-sw"
                    title={
                      m.required
                        ? t('This block carries the decision and is always open.')
                        : t('Show the contents without a click')
                    }
                  >
                    <input
                      type="checkbox"
                      checked={m.open}
                      disabled={!m.show || m.required}
                      onChange={() => toggle(s.key, m.id, 'open')}
                    />
                    {t('Open')}
                  </label>

                  <span className="modlist-move">
                    <button
                      className="btn ghost sm" disabled={i === 0}
                      aria-label={tp('Move {name} up', { name: m.label(lang) })}
                      onClick={() => move(s.key, m.id, -1)}
                    >↑</button>
                    <button
                      className="btn ghost sm" disabled={i === rows[s.key].length - 1}
                      aria-label={tp('Move {name} down', { name: m.label(lang) })}
                      onClick={() => move(s.key, m.id, 1)}
                    >↓</button>
                  </span>
                </li>
              ))}
            </ul>
          </div>
        </div>
      ))}

      <p className="muted" style={{ fontSize: 12.5 }}>
        {tp('{n} blocks in total. A block with nothing to show for a given car stays out of the page whatever this says.', { n: MODULES.length })}
      </p>
    </>
  );
}
