import { createContext, useContext, useState } from 'react';
import type { AiAssessment, AiTranslation } from '../../legacy/vc/api/types';
import { Lightbox } from '../../legacy/vc/ui/Lightbox';
import RemoteImg from '../../kit/ui/RemoteImg';
import { count } from '../../kit/fmt';
import { Prose, Reasoning } from './Reasoning';
import { useModules } from '../../legacy/vc/ui/layout';
import type { ResolvedModule } from '../../legacy/vc/ui/modules';
import { Chevron, Warn } from '../../legacy/vc/ui/icons';

/**
 * The module a block is being rendered as.
 *
 * Only `Section` reads it, and only to find out whether it should offer a
 * disclosure control. Passing it through context rather than as a prop keeps
 * every call site in the block map free of layout plumbing — they describe
 * what the section contains, which is all they ever described.
 */
const ModuleCtx = createContext<ResolvedModule | null>(null);
import { ItemMark, SectionMark, useFeedback } from './Feedback';
import {
  SEVERITY_TONE, VERDICT_TONE, cents, pct, stamp, t, verdictLabel,
} from './labels';
import { SECTION_PATH, type ReportView } from './view';

/**
 * The decision report itself — the same markup on screen and on paper.
 * Print styling lives in `@media print`, so "Export PDF" is the browser's own
 * print-to-PDF rather than a bundled PDF library.
 *
 * Every block renders, including the empty ones. That is not cosmetic: a
 * section that disappears when its array is empty gives a reviewer nowhere to
 * say "it found no restoration signs and this car is obviously resprayed" —
 * which is the single most valuable correction the system can collect. An
 * absent finding needs a heading as much as a present one does.
 */
export function AssessmentReport({
  a,
  view,
  translation,
}: {
  a: AiAssessment;
  view: ReportView;
  translation?: AiTranslation | null;
}) {
  const [lightbox, setLightbox] = useState<number | null>(null);
  const fb = useFeedback();
  const reviewing = !!fb?.reviewing;
  const { lang, guarantee: g, damage: d, photos } = view;
  const L = (k: Parameters<typeof t>[0]) => t(k, lang);
  const modules = useModules('report');

  /**
   * Every block of the report, by module id.
   *
   * Built as a map rather than written out in order, because the order is no
   * longer a property of this file — an admin sets it, along with which blocks
   * appear at all. A block whose module is switched off simply never has its
   * entry read, so the work of building it is skipped too.
   *
   * The `g &&` / `d &&` guards stay: configuration says what a reader wants to
   * see, the data says what there is to show, and a module that is switched on
   * with nothing behind it still renders nothing.
   */
  const blocks: Record<string, React.ReactNode> = {
    verdict: g && (
      <>
        <div className={`ai-verdict ${VERDICT_TONE[g.verdict]}`}>
          <div className="ai-verdict-main">
            <span className="ai-verdict-code">{g.verdict.replace(/_/g, ' ')}</span>
            <h2>{verdictLabel(g.verdict, lang)}</h2>
            {/* The other language, always: the desk and the analyst read the
                same sheet and must not have to agree on one first. */}
            <p className={lang === 'ka' ? 'ai-alt' : 'ai-ka'}>
              {verdictLabel(g.verdict, lang === 'ka' ? 'en' : 'ka')}
            </p>
          </div>
          <div className="ai-doll">
            <span className="ai-doll-lbl">{L('dollConfidence')}</span>
            <span className="ai-doll-val">{pct(g.dollConfidence)}</span>
            <span className="ai-meter">
              <span
                className="ai-meter-fill"
                style={{ width: `${Math.round(g.dollConfidence * 100)}%` }}
              />
            </span>
          </div>
        </div>
        <SectionMark path={SECTION_PATH.verdict} />
      </>
    ),
    reason_codes: g && (
      <Section title={L('reasonCodes')} path={SECTION_PATH.reason_codes} omittable>
        {g.reasonCodes.length === 0 ? (
          <Empty>{L('emptyReasonCodes')}</Empty>
        ) : (
          <div className="ai-codes">
            {g.reasonCodes.map((c) => (
              <span className="ai-code" key={c.path} title={c.code}>
                {c.label}
                <ItemMark path={c.path} />
              </span>
            ))}
          </div>
        )}
      </Section>
    ),
    recommended_action: g && (
      <Section title={L('recommendedAction')} path={SECTION_PATH.recommended_action}>
        <div className="ai-callout">
          <div>{g.recommendedAction ? <Prose text={g.recommendedAction} /> : <span className="muted">—</span>}</div>
        </div>
      </Section>
    ),
    doll_signals: g && (
      <Section
        title={L('dollCriteria')}
        path={SECTION_PATH.doll_signals}
        omittable
        note={
          g.dollSignals.length
            ? `${g.dollSignals.filter((s) => s.triggered).length} / ${g.dollSignals.length} ${L('triggeredOf')}`
            : undefined
        }
      >
        {g.dollSignals.length === 0 ? (
          <Empty>{L('emptyDollSignals')}</Empty>
        ) : (
          <div className="ai-tablewrap">
            <table className="mtable ai-table">
              <colgroup>
                <col style={{ width: 34 }} />
                <col style={{ width: '26%' }} />
                <col />
                {reviewing && <col style={{ width: 62 }} />}
              </colgroup>
              <thead>
                <tr>
                  <th />
                  <th>{L('criterion')}</th>
                  <th>{L('evidence')}</th>
                  {reviewing && <th />}
                </tr>
              </thead>
              <tbody>
                {g.dollSignals.map((s) => (
                  <tr key={s.path} className={s.triggered ? 'flagged' : ''}>
                    <td className="ai-flag">{s.triggered ? '▲' : '·'}</td>
                    <td title={s.key}>{s.label}</td>
                    <td className="muted"><Prose text={s.evidence} /></td>
                    {reviewing && <td><ItemMark path={s.path} /></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    ),
    reasoning: g && (
      <Section title={L('reasoning')} path={SECTION_PATH.reasoning}>
        {g.reasoning ? <Reasoning text={g.reasoning} /> : <Empty>—</Empty>}
      </Section>
    ),
    data_gaps: g && (
      <Section title={L('dataGaps')} path={SECTION_PATH.data_gaps} omittable>
        {g.dataGaps.length === 0 ? (
          <Empty>{L('emptyDataGaps')}</Empty>
        ) : (
          <div className="ai-callout warn">
            <Warn size={15} />
            <ul className="ai-list">
              {g.dataGaps.map((x) => (
                <li key={x.path}>
                  <Prose text={x.text} />
                  <ItemMark path={x.path} />
                </li>
              ))}
            </ul>
          </div>
        )}
      </Section>
    ),
    findings: (
      !d ? (
        <Section title={L('damageFindings')} path={SECTION_PATH.findings} omittable>
          <Empty>{L('emptyDamage')}</Empty>
        </Section>
      ) : (
        <Section
          title={L('damageFindings')}
          path={SECTION_PATH.findings}
          omittable
          note={`${d.findings.length}`}
        >
          {d.overallCondition && (
            <p className="ai-para muted">
              <Prose text={d.overallCondition} />
            </p>
          )}
          {d.findings.length === 0 ? (
            <Empty>{L('emptyFindings')}</Empty>
          ) : (
            <div className="ai-tablewrap">
              <table className="mtable ai-table">
                {/* Evidence is the only column that should absorb slack — the
                    rest hold short, scannable values. */}
                <colgroup>
                  <col style={{ width: '15%' }} /><col style={{ width: '11%' }} />
                  <col style={{ width: '11%' }} /><col style={{ width: '11%' }} />
                  <col style={{ width: '7%' }} /><col /><col style={{ width: 68 }} />
                  {reviewing && <col style={{ width: 62 }} />}
                </colgroup>
                <thead>
                  <tr>
                    <th>{L('part')}</th><th>{L('damage')}</th><th>{L('severity')}</th>
                    <th>{L('operation')}</th><th>{L('confidence')}</th>
                    <th>{L('evidence')}</th><th>{L('photo')}</th>
                    {reviewing && <th />}
                  </tr>
                </thead>
                <tbody>
                  {d.findings.map((f) => (
                    <tr key={f.path}>
                      <td><b title={f.part}>{f.partLabel}</b></td>
                      <td>{f.damageLabel}</td>
                      <td>
                        <span className={`ai-sev ${SEVERITY_TONE[f.severity] ?? ''}`}>
                          {f.severityLabel}
                        </span>
                      </td>
                      <td><span className="ai-op">{f.operationLabel}</span></td>
                      <td className="mono">{pct(f.confidence)}</td>
                      <td className="muted"><Prose text={f.evidence} /></td>
                      <td>
                        {photos[f.photoIndex] ? (
                          <RemoteImg
                            className="ai-thumb"
                            src={photos[f.photoIndex]}
                            alt={`${L('photo')} ${f.photoIndex}`}
                            onClick={() => setLightbox(f.photoIndex)}
                          />
                        ) : (
                          <span className="muted mono">#{f.photoIndex}</span>
                        )}
                      </td>
                      {reviewing && <td><ItemMark path={f.path} /></td>}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </Section>
      )
    ),
    hidden_damage: d && (
      <Section
        title={L('hiddenDamage')}
        path={SECTION_PATH.hidden_damage}
      >
        <p className="ai-para">
          <span className={`ai-risk ${SEVERITY_TONE[d.hiddenDamageRisk] ?? 'warn'}`}>
            {L('hiddenDamageRisk')}: {d.hiddenDamageRiskLabel}
          </span>
        </p>
        {d.hiddenDamageNote && <p className="ai-para muted">{d.hiddenDamageNote}</p>}
      </Section>
    ),
    restoration_signs: d && (
      <Section
        title={L('restorationSigns')}
        path={SECTION_PATH.restoration_signs}
        omittable
        note={L('feedsDoll')}
      >
        {d.restorationSigns.length === 0 ? (
          <Empty>{L('emptyRestoration')}</Empty>
        ) : (
          <div className="ai-tablewrap">
            <table className="mtable ai-table">
              <colgroup>
                <col style={{ width: '22%' }} /><col style={{ width: '20%' }} />
                <col style={{ width: '7%' }} /><col />
                {reviewing && <col style={{ width: 62 }} />}
              </colgroup>
              <thead>
                <tr>
                  <th>{L('sign')}</th><th>{L('location')}</th>
                  <th>{L('confidence')}</th><th>{L('note')}</th>
                  {reviewing && <th />}
                </tr>
              </thead>
              <tbody>
                {d.restorationSigns.map((s) => (
                  <tr key={s.path}>
                    <td><b>{s.sign}</b></td>
                    <td>{s.location}</td>
                    <td className="mono">{pct(s.confidence)}</td>
                    <td className="muted"><Prose text={s.note} /></td>
                    {reviewing && <td><ItemMark path={s.path} /></td>}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Section>
    ),
    implied_parts: d && (
      <Section
        title={L('impliedParts')}
        path={SECTION_PATH.implied_parts}
        omittable
      >
        {d.impliedParts.length === 0 ? (
          <Empty>{L('emptyImplied')}</Empty>
        ) : (
          <>
            <div className="ai-codes">
              {d.impliedParts.map((p) => (
                <span className="ai-code" key={p.path} title={p.code}>
                  {p.label}
                  <ItemMark path={p.path} />
                </span>
              ))}
            </div>
            <p className="ai-para muted">{L('impliedPartsNote')}</p>
          </>
        )}
      </Section>
    ),
    coverage: d && (
      <Section
        title={L('photoCoverage')}
        path={SECTION_PATH.coverage}
        omittable
        note={`${photos.length} ${L('analysed')}`}
      >
        <dl className="facts">
          <div style={{ display: 'contents' }}>
            <dt>{L('viewsCovered')}</dt>
            <dd>{d.viewsCovered.join(', ') || '—'}</dd>
          </div>
          <div style={{ display: 'contents' }}>
            <dt>{L('viewsMissing')}</dt>
            <dd className={d.viewsMissing.length ? 'ai-missing' : ''}>
              {d.viewsMissing.join(', ') || L('none')}
            </dd>
          </div>
        </dl>
        {photos.length === 0 ? (
          <Empty>{L('emptyPhotos')}</Empty>
        ) : (
          <div className="ai-shots">
            {photos.map((src, i) => (
              <figure key={i} onClick={() => setLightbox(i)}>
                <RemoteImg src={src} alt={`${L('photo')} ${i}`} />
                <figcaption>#{i}</figcaption>
              </figure>
            ))}
          </div>
        )}
        {d.assessmentNote && <p className="ai-para muted">{d.assessmentNote}</p>}
      </Section>
    ),
    audit: (
      <section className="ai-sec ai-audit">
        <h3>{L('audit')}</h3>
        {a.steps.length > 0 && (
          <ol className="ai-steps">
            {a.steps.map((s, i) => (
              <li key={i} className={s.state}>
                <span className="ai-dot" />
                <span className="ai-step-lbl">{s.label}</span>
                <span className="ai-step-det">{s.detail}</span>
              </li>
            ))}
          </ol>
        )}
        <dl className="facts">
          <Fact k={L('sources')} v={a.coverage || '—'} />
          <Fact k={L('model')} v={a.model || '—'} />
          <Fact
            k={L('ruleset')}
            v={a.promptVersion ? `${a.promptVersion}${a.promptSha ? ` · ${a.promptSha}` : ''}` : '—'}
          />
          <Fact
            k={L('tokens')}
            v={`${count(a.inputTokens)} in / ${count(a.outputTokens)} out`}
          />
          <Fact k={L('cost')} v={cents(a.costCents)} />
          {translation && (
            <Fact
              k={L('translation')}
              v={
                translation.status === 'done'
                  ? `${translation.model ?? '—'} · ${cents(translation.costCents)}`
                  : (translation.error ?? translation.status)
              }
            />
          )}
          <Fact k={L('requestedBy')} v={a.requestedBy || '—'} />
          <Fact k={L('finished')} v={stamp(a.finishedAt)} />
        </dl>
        {/* No "all correct" here: this block says what the machine did, not what
            the car is. It still takes corrections — "coverage says no CarFax and
            we hold one" is a collection bug worth more than a prompt tweak. */}
        <SectionMark path={SECTION_PATH.audit} affirmable={false} />
        <p className="ai-para muted ai-disclaimer">
          #{a.id} · {L('disclaimer')} {stamp(a.createdAt)}. {L('disclaimerTail')}
          {view.translated && <> · {t('machineTranslated', lang)}</>}
        </p>
      </section>
    ),
  };

  return (
    <div className={`ai-report ${lang === 'ka' ? 'ka' : ''} ${reviewing ? 'reviewing' : ''}`}>
      {a.error && (
        <div className="ai-callout bad">
          <Warn size={15} />
          <div><b>{L('runFailed')}</b><div>{a.error}</div></div>
        </div>
      )}

      {reviewing && <p className="ai-review-intro">{L('reviewIntro')}</p>}

      {modules.map((m) => {
        const node = blocks[m.id];
        if (!m.show || !node) return null;
        // The module travels with its block so `Section` can read its own
        // configuration without every call site threading props through.
        return (
          <ModuleCtx.Provider key={m.id} value={m}>
            {node}
          </ModuleCtx.Provider>
        );
      })}

      {lightbox !== null && photos.length > 0 && (
        <Lightbox images={photos} index={lightbox} onClose={() => setLightbox(null)} />
      )}
    </div>
  );
}


/**
 * A report block.
 *
 * Open unless its module says otherwise, and every module ships open — a
 * document you have to click through is not one you can read. What changed is
 * that folding is now something an admin can ask for on a specific block,
 * rather than a judgement baked in here.
 *
 * A block configured closed gets a disclosure control; one configured open has
 * nothing to disclose and shows no chevron at all. Two states, not three, so
 * the default layout has no disclosure furniture anywhere in it.
 *
 * Review mode overrides both: you cannot check what you cannot see.
 */
function Section({
  title,
  path,
  note,
  omittable,
  children,
}: {
  title: string;
  path: string;
  note?: string;
  omittable?: boolean;
  children: React.ReactNode;
}) {
  const fb = useFeedback();
  const mod = useContext(ModuleCtx);
  const counts = fb?.state?.summary.bySection[sectionKeyOf(path)];
  const corrections = (counts?.incorrect ?? 0) + (counts?.missing ?? 0);
  const reviewing = !!fb?.reviewing;

  const collapsible = mod ? !mod.open : false;
  // Initialised closed rather than derived from `collapsible`, because the
  // layout arrives after the first paint: deriving it would freeze whatever
  // the config happened to be before the fetch resolved.
  const [open, setOpen] = useState(false);
  const shown = !collapsible || open || reviewing;

  const heading = (
    <>
      {title}
      {note && <span className="muted"> · {note}</span>}
      {corrections > 0 && !reviewing && (
        <span className="ai-fbadge" title={`${corrections} correction(s) from reviewers`}>
          {corrections}
        </span>
      )}
    </>
  );

  return (
    <section className={`ai-sec ${collapsible ? 'ai-sec-foldable' : ''} ${shown ? 'open' : ''}`}>
      <h3>
        {collapsible && !reviewing ? (
          <button
            type="button"
            className="ai-sec-toggle"
            aria-expanded={open}
            onClick={() => setOpen((v) => !v)}
          >
            <Chevron size={14} />
            {heading}
          </button>
        ) : (
          heading
        )}
      </h3>
      {/* Always in the DOM, hidden with CSS. Rendering it conditionally would
          leave a folded section out of the markup entirely, and `@media print`
          cannot bring back what was never there — the sheet would print a
          heading with nothing under it. */}
      <div className="ai-sec-content" hidden={!shown}>
        <SectionMark path={path} omittable={omittable} />
        {children}
      </div>
    </section>
  );
}

/**
 * Section key from its path — the backend keys summaries by key, the report
 * addresses by pointer, and this is the one place the two meet.
 */
const KEY_BY_PATH = Object.fromEntries(
  Object.entries(SECTION_PATH).map(([k, v]) => [v, k]),
) as Record<string, string>;
const sectionKeyOf = (path: string) => KEY_BY_PATH[path] ?? path;

const Empty = ({ children }: { children: React.ReactNode }) => (
  <p className="ai-para ai-empty">{children}</p>
);

const Fact = ({ k, v }: { k: string; v: string }) => (
  <div style={{ display: 'contents' }}>
    <dt>{k}</dt>
    <dd>{v}</dd>
  </div>
);
