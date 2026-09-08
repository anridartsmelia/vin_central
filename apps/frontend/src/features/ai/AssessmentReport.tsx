import { useState } from 'react';
import type { AiAssessment, AiFinding } from '../../api/types';
import { Lightbox } from '../../ui/Lightbox';
import { Warn } from '../../ui/icons';
import {
  SEVERITY_TONE, VERDICT_EN, VERDICT_KA, VERDICT_TONE, cents, humanCode, pct, stamp,
} from './labels';

/**
 * The decision report itself — the same markup on screen and on paper.
 * Print styling lives in `@media print`, so "Export PDF" is the browser's own
 * print-to-PDF rather than a bundled PDF library.
 */
export function AssessmentReport({ a }: { a: AiAssessment }) {
  const [lightbox, setLightbox] = useState<number | null>(null);
  const g = a.guarantee;
  const d = a.damage;
  const photos = a.photoUrls ?? [];

  return (
    <div className="ai-report">
      {a.error && (
        <div className="ai-callout bad">
          <Warn size={15} />
          <div><b>The run did not finish.</b><div>{a.error}</div></div>
        </div>
      )}

      {/* ---- verdict ---- */}
      {g && a.verdict && (
        <div className={`ai-verdict ${VERDICT_TONE[a.verdict]}`}>
          <div className="ai-verdict-main">
            <span className="ai-verdict-code">{a.verdict.replace(/_/g, ' ')}</span>
            <h2>{VERDICT_EN[a.verdict]}</h2>
            <p className="ai-ka">{VERDICT_KA[a.verdict]}</p>
          </div>
          <div className="ai-doll">
            <span className="ai-doll-lbl">Doll confidence</span>
            <span className="ai-doll-val">{pct(g.doll_confidence)}</span>
            <span className="ai-meter">
              <span className="ai-meter-fill" style={{ width: `${Math.round(g.doll_confidence * 100)}%` }} />
            </span>
          </div>
        </div>
      )}

      {g && g.reason_codes.length > 0 && (
        <div className="ai-codes">
          {g.reason_codes.map((c) => (
            <span className="ai-code" key={c} title={c}>{humanCode(c)}</span>
          ))}
        </div>
      )}

      {/* ---- recommended action ---- */}
      {g?.recommended_action && (
        <section className="ai-sec">
          <h3>Recommended action</h3>
          <div className="ai-callout"><div>{g.recommended_action}</div></div>
        </section>
      )}

      {/* ---- doll criteria ---- */}
      {g && g.doll_signals.length > 0 && (
        <section className="ai-sec">
          <h3>Doll criteria <span className="muted">· {g.doll_signals.filter((s) => s.triggered).length} of {g.doll_signals.length} triggered</span></h3>
          <div className="ai-tablewrap">
            <table className="mtable ai-table">
              <colgroup>
                <col style={{ width: 34 }} /><col style={{ width: '26%' }} /><col />
              </colgroup>
              <thead><tr><th /><th>Criterion</th><th>Evidence</th></tr></thead>
              <tbody>
                {g.doll_signals.map((s, i) => (
                  <tr key={i} className={s.triggered ? 'flagged' : ''}>
                    <td className="ai-flag">{s.triggered ? '▲' : '·'}</td>
                    <td>{s.criterion}</td>
                    <td className="muted">{s.evidence}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}

      {/* ---- reasoning ---- */}
      {g && (
        <section className="ai-sec">
          <h3>Reasoning</h3>
          {g.reasoning_en.split(/\n\n+/).map((p, i) => <p key={i} className="ai-para">{p}</p>)}
          {g.reasoning_ka && (
            <div className="ai-ka-block">
              {g.reasoning_ka.split(/\n\n+/).map((p, i) => <p key={i}>{p}</p>)}
            </div>
          )}
        </section>
      )}

      {/* ---- gaps ---- */}
      {g && g.data_gaps.length > 0 && (
        <section className="ai-sec">
          <h3>What we could not verify</h3>
          <div className="ai-callout warn">
            <Warn size={15} />
            <ul className="ai-list">{g.data_gaps.map((x, i) => <li key={i}>{x}</li>)}</ul>
          </div>
        </section>
      )}

      {/* ---- damage ---- */}
      {d && (
        <>
          <section className="ai-sec">
            <h3>
              Damage findings <span className="muted">· {d.findings.length}</span>
              <span className={`ai-risk ${SEVERITY_TONE[d.hidden_damage_risk] ?? 'warn'}`}>
                hidden-damage risk: {d.hidden_damage_risk}
              </span>
            </h3>
            {d.overall_condition && <p className="ai-para muted">{d.overall_condition}</p>}
            {d.findings.length === 0 ? (
              <p className="muted ai-para">No visible damage identified in the supplied photographs.</p>
            ) : (
              <div className="ai-tablewrap">
                <table className="mtable ai-table">
                  {/* Evidence is the only column that should absorb slack — the
                      rest hold short, scannable values. */}
                  <colgroup>
                    <col style={{ width: '15%' }} /><col style={{ width: '11%' }} />
                    <col style={{ width: '11%' }} /><col style={{ width: '11%' }} />
                    <col style={{ width: '7%' }} /><col /><col style={{ width: 68 }} />
                  </colgroup>
                  <thead>
                    <tr>
                      <th>Part</th><th>Damage</th><th>Severity</th><th>Operation</th>
                      <th>Conf.</th><th>Evidence</th><th>Photo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.findings.map((f: AiFinding, i) => (
                      <tr key={i}>
                        <td><b title={f.part}>{humanCode(f.part)}</b></td>
                        <td>{humanCode(f.damage)}</td>
                        <td><span className={`ai-sev ${SEVERITY_TONE[f.severity] ?? ''}`}>{f.severity}</span></td>
                        <td><span className="ai-op">{f.operation}</span></td>
                        <td className="mono">{pct(f.confidence)}</td>
                        <td className="muted">{f.evidence}</td>
                        <td>
                          {photos[f.photo_index] ? (
                            <img className="ai-thumb" src={photos[f.photo_index]} alt={`Photo ${f.photo_index}`}
                              loading="lazy" onClick={() => setLightbox(f.photo_index)} />
                          ) : <span className="muted mono">#{f.photo_index}</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {d.hidden_damage_note && <p className="ai-para muted">{d.hidden_damage_note}</p>}
          </section>

          {d.restoration_signs.length > 0 && (
            <section className="ai-sec">
              <h3>Signs of prior repair <span className="muted">· feeds the doll assessment</span></h3>
              <div className="ai-tablewrap">
                <table className="mtable ai-table">
                  <colgroup>
                    <col style={{ width: '22%' }} /><col style={{ width: '20%' }} />
                    <col style={{ width: '7%' }} /><col />
                  </colgroup>
                  <thead><tr><th>Sign</th><th>Location</th><th>Conf.</th><th>Note</th></tr></thead>
                  <tbody>
                    {d.restoration_signs.map((s, i) => (
                      <tr key={i}>
                        <td><b>{s.sign}</b></td>
                        <td>{s.location}</td>
                        <td className="mono">{pct(s.confidence)}</td>
                        <td className="muted">{s.note}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </section>
          )}

          {d.implied_parts.length > 0 && (
            <section className="ai-sec">
              <h3>Parts implied but not visible</h3>
              <div className="ai-codes">
                {d.implied_parts.map((p, i) => <span className="ai-code" key={i} title={p}>{humanCode(p)}</span>)}
              </div>
              <p className="ai-para muted">
                Listed as parts, not prices — a derivation table turns these into line items.
              </p>
            </section>
          )}

          <section className="ai-sec">
            <h3>Photo coverage <span className="muted">· {photos.length} analysed</span></h3>
            <dl className="facts">
              <div style={{ display: 'contents' }}>
                <dt>Views covered</dt><dd>{d.views_covered.join(', ') || '—'}</dd>
              </div>
              <div style={{ display: 'contents' }}>
                <dt>Views missing</dt>
                <dd className={d.views_missing.length ? 'ai-missing' : ''}>{d.views_missing.join(', ') || 'none'}</dd>
              </div>
            </dl>
            {photos.length > 0 && (
              <div className="ai-shots">
                {photos.map((src, i) => (
                  <figure key={i} onClick={() => setLightbox(i)}>
                    <img src={src} alt={`Vehicle photo ${i}`} loading="lazy" />
                    <figcaption>#{i}</figcaption>
                  </figure>
                ))}
              </div>
            )}
            {d.assessment_note && <p className="ai-para muted">{d.assessment_note}</p>}
          </section>
        </>
      )}

      {/* ---- audit trail ---- */}
      <section className="ai-sec ai-audit">
        <h3>How this was produced</h3>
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
          <div style={{ display: 'contents' }}><dt>Sources</dt><dd>{a.coverage || '—'}</dd></div>
          <div style={{ display: 'contents' }}><dt>Model</dt><dd>{a.model || '—'}</dd></div>
          <div style={{ display: 'contents' }}><dt>Ruleset</dt><dd>{a.promptVersion || '—'}</dd></div>
          <div style={{ display: 'contents' }}>
            <dt>Tokens</dt>
            <dd>{a.inputTokens.toLocaleString()} in / {a.outputTokens.toLocaleString()} out</dd>
          </div>
          <div style={{ display: 'contents' }}><dt>Cost</dt><dd>{cents(a.costCents)}</dd></div>
          <div style={{ display: 'contents' }}><dt>Requested by</dt><dd>{a.requestedBy || '—'}</dd></div>
          <div style={{ display: 'contents' }}><dt>Finished</dt><dd>{stamp(a.finishedAt)}</dd></div>
        </dl>
        <p className="ai-para muted ai-disclaimer">
          Assessment #{a.id} · machine-generated from the data held on {stamp(a.createdAt)}.
          It is decision support, not the decision: a human reviewer signs off.
        </p>
      </section>

      {lightbox !== null && photos.length > 0 && (
        <Lightbox images={photos} index={lightbox} onClose={() => setLightbox(null)} />
      )}
    </div>
  );
}
