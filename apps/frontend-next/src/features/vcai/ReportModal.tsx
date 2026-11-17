import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../legacy/vc/api/client';
import { errorText } from '../../legacy/vc/lib/errorText';
import type { AiAssessment, AiFeedbackState, AiTranslation, AiVerdict, Lang } from '../../legacy/vc/api/types';
import { useToast } from '../../legacy/vc/ui/Toast';
import { useOverlay } from '../../legacy/vc/ui/useOverlay';
import { useLang } from '../../legacy/vc/ui/lang';
import { Check, Close, Globe, Pencil, Printer } from '../../legacy/vc/ui/icons';
import { AssessmentReport } from './AssessmentReport';
import { FeedbackProvider } from './Feedback';
import { VERDICT_TONE, cents, stamp, t, verdictLabel } from './labels';
import { buildView } from './view';

const TRANSLATION_POLL_MS = 4000;
const VERDICTS: AiVerdict[] = ['REJECTED', 'ELIGIBLE', 'ELIGIBLE_DOLL_RISK'];

/**
 * Full-bleed reading surface for one assessment. It sits above the vehicle
 * drawer because a report is read, not skimmed — and because the print sheet
 * targets exactly this element.
 *
 * It owns three pieces of state the report itself should not care about: which
 * language is on screen, whether review mode is on, and the Georgian rendering
 * fetched from the backend.
 */
export function ReportModal({ a, onClose }: { a: AiAssessment; onClose: () => void }) {
  const toast = useToast();
  // App-wide now: switching here switches the whole interface, because a
  // reader who works in Georgian works in Georgian everywhere, not only
  // inside this one modal.
  const { lang, setLang } = useLang();
  const [reviewing, setReviewing] = useState(false);
  const [translation, setTranslation] = useState<AiTranslation | null>(null);
  const [translating, setTranslating] = useState(false);
  const [feedback, setFeedback] = useState<AiFeedbackState | null>(null);

  // Escape and the scroll lock come from the overlay stack. Saving and
  // restoring `body.style.overflow` here was the wrong fix for the drawer
  // underneath: when both closed on the same keypress this restored `hidden`
  // with nothing left open, and the page could no longer scroll.
  useOverlay(onClose);

  // Fetched once per report, not per language switch: toggling back and forth
  // should be instant. Polled while it is in flight — the assessment marks
  // itself done and kicks the translation off behind it, so opening a report
  // straight after a run finds one still running.
  useEffect(() => {
    let live = true;
    let timer: number;
    const load = async () => {
      try {
        const tr = await api.aiTranslation(a.id);
        if (!live) return;
        setTranslation(tr);
        if (tr?.status === 'running') timer = window.setTimeout(load, TRANSLATION_POLL_MS);
      } catch {
        if (live) setTranslation(null);
      }
    };
    void load();
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [a.id]);

  const translate = useCallback(async () => {
    setTranslating(true);
    try {
      setTranslation(await api.aiRetranslate(a.id));
    } catch (e) {
      toast.err(errorText(e, { en: 'The translation failed.', ka: 'თარგმნა ვერ მოხერხდა.' /* [native] */ }, lang));
    } finally {
      setTranslating(false);
    }
  }, [a.id, toast]);

  const view = useMemo(() => buildView(a, translation, lang), [a, translation, lang]);
  const tone = a.verdict ? VERDICT_TONE[a.verdict] : '';
  const L = (k: Parameters<typeof t>[0]) => t(k, lang);
  const needsTranslation = lang === 'ka' && !view.translated;

  // Portalled to <body>: the panel that opens this lives inside the vehicle
  // drawer, and the print sheet has to be able to hide the app without hiding
  // the report.
  return createPortal(
    <FeedbackProvider
      assessmentId={a.id}
      reviewing={reviewing}
      lang={lang}
      onState={setFeedback}
    >
      <div className="ai-modal-scrim" onClick={onClose} />
      <div className="ai-modal" role="dialog" aria-modal="true" aria-label={L('reportTitle')}>
        <header className="ai-modal-top">
          <div className="ai-modal-id">
            <span className="ai-modal-eyebrow">{L('reportTitle')}</span>
            <h2>{a.vehicle || (lang === 'ka' ? 'უცნობი მანქანა' /* [native] */ : 'Unknown vehicle')}</h2>
            <div className="ai-modal-meta">
              <span className="mono">{a.vin}</span>
              <span className="ai-sep">·</span>
              <span>{stamp(a.createdAt)}</span>
              <span className="ai-sep">·</span>
              <span>{cents(a.costCents)}</span>
              {a.verdict && (
                <span className={`ai-tag ${tone}`}>{a.verdict.replace(/_/g, ' ')}</span>
              )}
              {feedback && feedback.summary.corrections > 0 && (
                <span className="ai-tag warn">
                  {feedback.summary.corrections} {L('corrections')}
                </span>
              )}
            </div>
          </div>
          <div className="ai-modal-tools">
            <div className="ai-langsw" role="group" aria-label="Language">
              <Globe size={14} />
              <button
                className={lang === 'en' ? 'on' : ''}
                onClick={() => setLang('en')}
                aria-pressed={lang === 'en'}
              >
                EN
              </button>
              <button
                className={lang === 'ka' ? 'on' : ''}
                onClick={() => setLang('ka')}
                aria-pressed={lang === 'ka'}
              >
                ქარ
              </button>
            </div>
            <button
              className={`btn ${reviewing ? 'btn-primary' : 'ghost'}`}
              onClick={() => setReviewing((v) => !v)}
            >
              {reviewing ? <Check size={15} /> : <Pencil size={15} />}
              {reviewing ? L('exitReview') : L('review')}
            </button>
            <button
              className="btn ghost"
              onClick={() => window.print()}
              title={lang === 'ka' ? 'ამობეჭდვა ან PDF-ად შენახვა' /* [native] */ : 'Print or save as PDF'}
            >
              <Printer size={15} /> {lang === 'ka' ? 'PDF-ად შენახვა' /* [native] */ : 'Export PDF'}
            </button>
            <button className="iconbtn" onClick={onClose} aria-label={lang === 'ka' ? 'ანგარიშის დახურვა' /* [native] */ : 'Close report'}>
              <Close />
            </button>
          </div>
        </header>

        {needsTranslation && (
          <div className="ai-transbar">
            <span>
              {translation?.status === 'running'
                ? L('translating')
                : translation?.status === 'error'
                  ? `${L('translationFailed')} ${translation.error ?? ''}`
                  : view.partiallyTranslated
                    ? L('partialTranslation')
                    : L('noTranslation')}
            </span>
            {translation?.status === 'running' ? (
              <span className="spin" />
            ) : (
              <button className="btn ghost fb-sm" disabled={translating} onClick={translate}>
                {translating ? (
                  <>
                    <span className="spin" /> {L('translating')}
                  </>
                ) : (
                  L('translateNow')
                )}
              </button>
            )}
          </div>
        )}

        <div className="ai-modal-body">
          <AssessmentReport a={a} view={view} translation={translation} />
          {reviewing && (
            <ReviewFooter
              assessmentId={a.id}
              lang={lang}
              feedback={feedback}
              onSaved={setFeedback}
              onRetranslate={view.translated ? translate : undefined}
            />
          )}
        </div>
      </div>
    </FeedbackProvider>,
    document.body,
  );
}

/**
 * The sign-off. `correctedVerdict` is the highest-value field in the whole
 * feedback schema and the cheapest to fill: everywhere else a human grades an
 * answer, and here they give one.
 */
function ReviewFooter({
  assessmentId,
  lang,
  feedback,
  onSaved,
  onRetranslate,
}: {
  assessmentId: number;
  lang: Lang;
  feedback: AiFeedbackState | null;
  onSaved: (s: AiFeedbackState) => void;
  onRetranslate?: () => void;
}) {
  const toast = useToast();
  const mine = feedback?.myReview ?? null;
  const [note, setNote] = useState(mine?.note ?? '');
  const [corrected, setCorrected] = useState(mine?.correctedVerdict ?? '');
  const [saving, setSaving] = useState(false);
  const L = (k: Parameters<typeof t>[0]) => t(k, lang);

  // The envelope is created server-side by the first mark, so its saved values
  // can arrive after this component mounts. Seeded once, keyed on the envelope
  // id: re-seeding on every refetch would refill a note the reviewer had just
  // deliberately cleared, since every mark triggers one.
  const seeded = useRef<number | null>(null);
  useEffect(() => {
    if (!mine || seeded.current === mine.id) return;
    seeded.current = mine.id;
    setNote(mine.note ?? '');
    setCorrected(mine.correctedVerdict ?? '');
  }, [mine]);

  const save = async (submit: boolean) => {
    setSaving(true);
    try {
      onSaved(
        await api.aiSaveReview(assessmentId, {
          note: note.trim() || null,
          correctedVerdict: corrected || null,
          submit,
        }),
      );
      if (submit) toast.ok(L('reviewSubmitted'));
    } catch (e) {
      toast.err(errorText(e, { en: 'Could not save the review.', ka: 'მიმოხილვის შენახვა ვერ მოხერხდა.' /* [native] */ }));
    } finally {
      setSaving(false);
    }
  };

  return (
    <section className="ai-sec ai-reviewfoot">
      <h3>
        {L('review')}
        {mine?.status === 'submitted' && (
          <span className="ai-tag good">{L('reviewSubmitted')}</span>
        )}
        {mine?.status === 'draft' && <span className="ai-tag">{L('reviewDraft')}</span>}
      </h3>

      <label className="ai-rf-row">
        <span>{L('yourVerdict')}</span>
        <select value={corrected} onChange={(e) => setCorrected(e.target.value)}>
          <option value="">—</option>
          {VERDICTS.map((v) => (
            <option key={v} value={v}>
              {verdictLabel(v, lang)}
            </option>
          ))}
        </select>
      </label>

      <label className="ai-rf-row col">
        <span>{L('reviewNote')}</span>
        <textarea
          rows={3}
          value={note}
          placeholder={t('commentPlaceholder', lang)}
          onChange={(e) => setNote(e.target.value)}
        />
      </label>

      <div className="actions">
        <button className="btn ghost" disabled={saving} onClick={() => save(false)}>
          {L('save')}
        </button>
        <button className="btn btn-primary" disabled={saving} onClick={() => save(true)}>
          <Check size={15} /> {L('submitReview')}
        </button>
        {onRetranslate && (
          <button className="btn ghost" onClick={onRetranslate}>
            {L('retranslate')}
          </button>
        )}
      </div>

      {feedback && feedback.reviews.length > 0 && (
        <div className="ai-rf-others">
          <span className="ai-history-lbl">{L('reviewedBy')}</span>
          {feedback.reviews.map((r) => (
            <div key={r.id} className="ai-rf-other">
              <span className={`ai-hbar ${r.status === 'submitted' ? 'good' : ''}`} />
              <span className="ai-hverdict">{r.reviewerEmail}</span>
              {r.correctedVerdict && (
                <span className="ai-tag warn">
                  {verdictLabel(r.correctedVerdict as AiVerdict, lang)}
                </span>
              )}
              <span className="muted">{r.sectionsReviewed.length} / 12</span>
              <span className="muted">{stamp(r.submittedAt)}</span>
            </div>
          ))}
        </div>
      )}
    </section>
  );
}
