import {
  createContext, useCallback, useContext, useEffect, useLayoutEffect, useMemo, useRef,
  useState,
} from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../legacy/vc/api/client';
import { errorText } from '../../legacy/vc/lib/errorText';
import type {
  AiFeedbackMark, AiFeedbackState, FeedbackDefect, FeedbackVerdict, Lang,
} from '../../legacy/vc/api/types';
import { useToast } from '../../legacy/vc/ui/Toast';
import { Check, Close, Comment, Plus } from '../../legacy/vc/ui/icons';
import { FEEDBACK_DEFECT, t } from './labels';

/**
 * Reviewer feedback controls.
 *
 * Three axes rather than a thumb: `correct` / `incorrect` / `missing`. A thumb
 * records satisfaction, and an expert can be dissatisfied with a correct
 * verdict — six months later nobody can tell which a thumb meant, and these
 * rows are the entire input to the improvement step.
 *
 * Two granularities, deliberately. A section-level "all correct" is one click
 * and expands server-side into a label per item, which is the only way per-item
 * data ever gets collected; per-item dissent is precise and overrides the bulk
 * affirmation whichever order the two were clicked in. Section-only would be
 * unattributable; item-only would never be filled in.
 */

interface FeedbackCtx {
  reviewing: boolean;
  lang: Lang;
  state: AiFeedbackState | null;
  busy: string | null;
  mine: (path: string) => AiFeedbackMark | undefined;
  others: (path: string) => AiFeedbackMark[];
  mark: (
    path: string,
    verdict: FeedbackVerdict,
    extra?: { defect?: FeedbackDefect | null; comment?: string | null },
  ) => Promise<void>;
}

const Ctx = createContext<FeedbackCtx | null>(null);

export const useFeedback = () => useContext(Ctx);

export function FeedbackProvider({
  assessmentId,
  reviewing,
  lang,
  onState,
  children,
}: {
  assessmentId: number;
  reviewing: boolean;
  lang: Lang;
  onState?: (s: AiFeedbackState | null) => void;
  children: React.ReactNode;
}) {
  const toast = useToast();
  const [state, setState] = useState<AiFeedbackState | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const publish = useCallback(
    (s: AiFeedbackState | null) => {
      setState(s);
      onState?.(s);
    },
    [onState],
  );

  // Loaded whether or not review mode is on: existing marks are shown as badges
  // on the read-only report too, so a second reader can see it was checked.
  useEffect(() => {
    let live = true;
    api
      .aiFeedback(assessmentId)
      .then((s) => live && publish(s))
      .catch(() => live && publish(null));
    return () => {
      live = false;
    };
  }, [assessmentId, publish]);

  const byPath = useMemo(() => {
    const mine = new Map<string, AiFeedbackMark>();
    const others = new Map<string, AiFeedbackMark[]>();
    // `mine` is a subset of `marks`, so identity by row id is exact and avoids
    // comparing e-mail addresses the client would have to be told.
    const myIds = new Set((state?.mine ?? []).map((m) => m.id));
    for (const m of state?.marks ?? []) {
      if (myIds.has(m.id)) mine.set(m.targetPath, m);
      else others.set(m.targetPath, [...(others.get(m.targetPath) ?? []), m]);
    }
    return { mine, others };
  }, [state]);

  const mark: FeedbackCtx['mark'] = useCallback(
    async (path, verdict, extra) => {
      setBusy(path);
      try {
        const next = await api.aiMark(assessmentId, {
          targetPath: path,
          verdict,
          defect: extra?.defect ?? null,
          comment: extra?.comment ?? null,
          lang,
        });
        publish(next);
      } catch (e) {
        toast.err(errorText(e, { en: 'Could not save that.', ka: 'შენახვა ვერ მოხერხდა.' /* [native] */ }));
      } finally {
        setBusy(null);
      }
    },
    [assessmentId, lang, publish, toast],
  );

  const value = useMemo<FeedbackCtx>(
    () => ({
      reviewing,
      lang,
      state,
      busy,
      mine: (p) => byPath.mine.get(p),
      others: (p) => byPath.others.get(p) ?? [],
      mark,
    }),
    [reviewing, lang, state, busy, byPath, mark],
  );

  return <Ctx.Provider value={value}>{children}</Ctx.Provider>;
}

// ---------------------------------------------------------------- controls

/**
 * The block-level control, shown under a section heading in review mode.
 *
 * `omittable` gates "something is missing", because most blocks cannot be
 * incomplete — a verdict is always present, a list of findings need not be.
 */
export function SectionMark({
  path,
  omittable = false,
  affirmable = true,
}: {
  path: string;
  omittable?: boolean;
  affirmable?: boolean;
}) {
  const fb = useFeedback();
  const [panel, setPanel] = useState<FeedbackVerdict | null>(null);
  const anchor = useRef<HTMLDivElement>(null);
  if (!fb?.reviewing) return null;

  const { lang } = fb;
  const current = fb.mine(path);
  const busy = fb.busy === path;

  return (
    <div className="fb fb-section" ref={anchor}>
      {affirmable && (
        <button
          type="button"
          className={`fb-btn good ${current?.verdict === 'correct' ? 'on' : ''}`}
          disabled={busy}
          onClick={() =>
            current?.verdict === 'correct'
              ? fb.mark(path, 'retracted')
              : fb.mark(path, 'correct')
          }
          title={t('allCorrect', lang)}
        >
          <Check size={13} /> {t('allCorrect', lang)}
        </button>
      )}
      <button
        type="button"
        className={`fb-btn bad ${current?.verdict === 'incorrect' ? 'on' : ''}`}
        disabled={busy}
        onClick={() => setPanel(panel === 'incorrect' ? null : 'incorrect')}
      >
        <Close size={13} /> {t('incorrect', lang)}
      </button>
      {omittable && (
        <button
          type="button"
          className={`fb-btn warn ${current?.verdict === 'missing' ? 'on' : ''}`}
          disabled={busy}
          onClick={() => setPanel(panel === 'missing' ? null : 'missing')}
        >
          <Plus size={13} /> {t('missing', lang)}
        </button>
      )}
      <MarkSummary path={path} />
      {panel && (
        <MarkPanel
          anchor={anchor}
          verdict={panel}
          initial={current}
          lang={lang}
          onCancel={() => setPanel(null)}
          onSave={async (defect, comment) => {
            await fb.mark(path, panel, { defect, comment });
            setPanel(null);
          }}
        />
      )}
    </div>
  );
}

/** The row-level control: two small buttons that sit inside a table cell. */
export function ItemMark({ path }: { path: string }) {
  const fb = useFeedback();
  const [open, setOpen] = useState(false);
  const anchor = useRef<HTMLSpanElement>(null);
  if (!fb?.reviewing) return null;

  const { lang } = fb;
  const current = fb.mine(path);
  const busy = fb.busy === path;
  // An 'affirmed' mark came from a section-level "all correct", not from
  // someone reading this row. Shown faintly so it does not read as a judgement.
  const affirmed = current?.verdict === 'correct' && current.origin === 'affirmed';

  return (
    <span className="fb fb-item" ref={anchor}>
      <button
        type="button"
        className={`fb-dot good ${current?.verdict === 'correct' ? (affirmed ? 'soft' : 'on') : ''}`}
        disabled={busy}
        title={t('correct', lang)}
        aria-label={t('correct', lang)}
        onClick={() =>
          current?.verdict === 'correct' && !affirmed
            ? fb.mark(path, 'retracted')
            : fb.mark(path, 'correct')
        }
      >
        <Check size={12} />
      </button>
      <button
        type="button"
        className={`fb-dot bad ${current?.verdict === 'incorrect' ? 'on' : ''}`}
        disabled={busy}
        title={t('incorrect', lang)}
        aria-label={t('incorrect', lang)}
        onClick={() => setOpen((v) => !v)}
      >
        <Close size={12} />
      </button>
      {current?.comment && (
        <span className="fb-hascomment" title={current.comment}>
          <Comment size={12} />
        </span>
      )}
      {open && (
        <MarkPanel
          anchor={anchor}
          verdict="incorrect"
          initial={current}
          lang={lang}
          onCancel={() => setOpen(false)}
          onSave={async (defect, comment) => {
            await fb.mark(path, 'incorrect', { defect, comment });
            setOpen(false);
          }}
        />
      )}
    </span>
  );
}

/** What other people said about this target. Shown side by side, never merged. */
function MarkSummary({ path }: { path: string }) {
  const fb = useFeedback();
  const others = fb?.others(path) ?? [];
  if (!fb || others.length === 0) return null;
  const disputed = others.filter((m) => m.verdict !== 'correct');
  return (
    <span className="fb-others" title={others.map((m) => m.reviewerEmail).join(', ')}>
      {disputed.length > 0
        ? `${disputed.length} ${t('corrections', fb.lang)}`
        : `+${others.length}`}
    </span>
  );
}

/**
 * Defect chips and a free-text box.
 *
 * The comment is never required. Gating the highest-value sentiment behind
 * writing a sentence between auction lots is how a feedback system ends up
 * holding nothing but approvals.
 */
function MarkPanel({
  anchor,
  verdict,
  initial,
  lang,
  onSave,
  onCancel,
}: {
  anchor: React.RefObject<HTMLElement>;
  verdict: FeedbackVerdict;
  initial?: AiFeedbackMark;
  lang: Lang;
  onSave: (defect: FeedbackDefect | null, comment: string | null) => Promise<void>;
  onCancel: () => void;
}) {
  const [defect, setDefect] = useState<FeedbackDefect | null>(initial?.defect ?? null);
  const [comment, setComment] = useState(initial?.comment ?? '');
  const [saving, setSaving] = useState(false);
  const panel = useRef<HTMLDivElement>(null);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);

  // Portalled and fixed-positioned rather than absolutely placed next to the
  // button: the panel opens inside `.ai-tablewrap` (overflow-x: auto) and
  // `.ai-modal-body` (overflow-y: auto), either of which would clip it.
  useLayoutEffect(() => {
    const place = () => {
      const a = anchor.current?.getBoundingClientRect();
      if (!a) return;
      const h = panel.current?.offsetHeight ?? 260;
      const w = panel.current?.offsetWidth ?? 340;
      const below = a.bottom + 6;
      setPos({
        top: below + h > window.innerHeight - 8 ? Math.max(8, a.top - h - 6) : below,
        left: Math.min(Math.max(8, a.left), Math.max(8, window.innerWidth - w - 8)),
      });
    };
    place();
    // Capture phase: the scroller is the modal body, not the window.
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
    };
  }, [anchor]);

  useEffect(() => {
    const away = (e: MouseEvent) => {
      const target = e.target as Node;
      if (panel.current?.contains(target) || anchor.current?.contains(target)) return;
      onCancel();
    };
    const esc = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // Swallow it: the report modal also closes on Escape, and dismissing the
      // whole report because someone abandoned one comment is not the intent.
      e.stopPropagation();
      onCancel();
    };
    document.addEventListener('mousedown', away);
    document.addEventListener('keydown', esc, true);
    return () => {
      document.removeEventListener('mousedown', away);
      document.removeEventListener('keydown', esc, true);
    };
  }, [anchor, onCancel]);

  const defects = (Object.keys(FEEDBACK_DEFECT) as FeedbackDefect[]).filter((d) =>
    verdict === 'missing' ? d === 'source_actually_held' || d === 'other' : true,
  );

  return createPortal(
    <div
      className="fb-panel"
      ref={panel}
      style={pos ? { top: pos.top, left: pos.left } : { visibility: 'hidden' }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="fb-panel-lbl">{t('whatKind', lang)}</div>
      <div className="fb-chips">
        {defects.map((d) => (
          <button
            key={d}
            type="button"
            className={`fb-chip ${defect === d ? 'on' : ''}`}
            onClick={() => setDefect(defect === d ? null : d)}
          >
            {FEEDBACK_DEFECT[d][lang === 'ka' ? 1 : 0]}
          </button>
        ))}
      </div>
      <textarea
        className="fb-text"
        rows={3}
        value={comment}
        placeholder={t('commentPlaceholder', lang)}
        onChange={(e) => setComment(e.target.value)}
      />
      <div className="fb-panel-actions">
        <button
          type="button"
          className="btn btn-primary fb-sm"
          disabled={saving}
          onClick={async () => {
            setSaving(true);
            try {
              await onSave(defect, comment.trim() || null);
            } finally {
              setSaving(false);
            }
          }}
        >
          {t('save', lang)}
        </button>
        <button type="button" className="btn ghost fb-sm" onClick={onCancel}>
          {t('cancel', lang)}
        </button>
      </div>
    </div>,
    document.body,
  );
}
