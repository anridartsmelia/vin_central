import type {
  AiAssessment, AiTranslation, AiVerdict, Lang,
} from '../../legacy/vc/api/types';
import {
  damageTypeLabel, dollCriterionLabel, humanCode, operationLabel, severityLabel,
} from './labels';

/**
 * One language's view of one assessment.
 *
 * The report component reads only this. Two things fall out of that: swapping
 * language is swapping one object rather than threading a flag through forty
 * pieces of JSX, and every renderable item carries its own JSON pointer — so a
 * feedback control never has to reconstruct an address from where it happens to
 * sit in the tree.
 *
 * These pointers are the same strings the backend validates against
 * (`ai/report-sections.ts`). Keep the two in step.
 */

export const SECTION_PATH = {
  verdict: '/guarantee/verdict',
  reason_codes: '/guarantee/reason_codes',
  recommended_action: '/guarantee/recommended_action',
  doll_signals: '/guarantee/doll_signals',
  reasoning: '/guarantee/reasoning_en',
  data_gaps: '/guarantee/data_gaps',
  findings: '/damage/findings',
  hidden_damage: '/damage/hidden_damage',
  restoration_signs: '/damage/restoration_signs',
  implied_parts: '/damage/implied_parts',
  coverage: '/damage/coverage',
  audit: '/audit',
} as const;

export type SectionKey = keyof typeof SECTION_PATH;

export interface Addressed {
  /** RFC 6901 pointer to this exact item. */
  path: string;
}

export interface CodeView extends Addressed {
  code: string;
  label: string;
}

export interface DollSignalView extends Addressed {
  key?: string;
  label: string;
  triggered: boolean;
  evidence: string;
}

export interface FindingView extends Addressed {
  part: string;
  partLabel: string;
  damageLabel: string;
  severity: string;
  severityLabel: string;
  operationLabel: string;
  confidence: number;
  evidence: string;
  photoIndex: number;
}

export interface RestorationView extends Addressed {
  sign: string;
  location: string;
  confidence: number;
  note: string;
}

export interface GapView extends Addressed {
  text: string;
}

export interface GuaranteeView {
  verdict: AiVerdict;
  dollConfidence: number;
  reasonCodes: CodeView[];
  dollSignals: DollSignalView[];
  dataGaps: GapView[];
  reasoning: string;
  recommendedAction: string;
}

export interface DamageView {
  viewsCovered: string[];
  viewsMissing: string[];
  findings: FindingView[];
  restorationSigns: RestorationView[];
  impliedParts: CodeView[];
  hiddenDamageRisk: string;
  hiddenDamageRiskLabel: string;
  hiddenDamageNote: string;
  overallCondition: string;
  assessmentNote: string;
}

export interface ReportView {
  lang: Lang;
  /** True when the Georgian on screen came from the translation pass. */
  translated: boolean;
  /**
   * True when *some* Georgian is on screen without a translation row — a v1
   * assessment, whose `reasoning_ka` was generated inline before the
   * translation pass existed. Without this the banner claimed the reader was
   * looking at English while the reasoning underneath it was Georgian.
   */
  partiallyTranslated: boolean;
  guarantee: GuaranteeView | null;
  damage: DamageView | null;
  photos: string[];
}

/**
 * Build the view. When Georgian is asked for but no translation exists, the
 * English strings are used unchanged rather than blanking the report — a
 * half-empty report is worse than a readable one in the wrong language, and
 * `translated` lets the UI say which it is.
 */
export function buildView(
  a: AiAssessment,
  tr: AiTranslation | null,
  lang: Lang,
): ReportView {
  const ka = lang === 'ka' && tr?.status === 'done' ? tr.payload : null;
  const kg = ka?.guarantee ?? null;
  const kd = ka?.damage ?? null;
  const g = a.guarantee;
  const d = a.damage;

  return {
    lang,
    translated: lang === 'ka' && !!ka,
    partiallyTranslated: lang === 'ka' && !ka && !!g?.reasoning_ka,
    photos: a.photoUrls ?? [],
    guarantee: g
      ? {
          verdict: g.verdict,
          dollConfidence: g.doll_confidence,
          reasonCodes: g.reason_codes.map((code, i) => ({
            path: `${SECTION_PATH.reason_codes}/${i}`,
            code,
            // The code itself is never translated — it is the identifier the
            // Georgian text is a rendering of, and it stays in the tooltip.
            label: kg?.reason_codes[i] ?? humanCode(code),
          })),
          dollSignals: g.doll_signals.map((s, i) => ({
            path: `${SECTION_PATH.doll_signals}/${i}`,
            key: s.criterion_key,
            // A fixed enum, so the label is a lookup rather than a translation:
            // identical on every report, and free.
            label: dollCriterionLabel(
              s.criterion_key,
              kg?.doll_signals[i]?.criterion ?? s.criterion,
              lang,
            ),
            triggered: s.triggered,
            evidence: kg?.doll_signals[i]?.evidence ?? s.evidence,
          })),
          dataGaps: g.data_gaps.map((text, i) => ({
            path: `${SECTION_PATH.data_gaps}/${i}`,
            text: kg?.data_gaps[i] ?? text,
          })),
          // v1 rows carry reasoning_ka inline; v2 moved it to the translation
          // pass. Prefer the translation, fall back to the v1 field, then to
          // English — a v1 report must keep reading after the schema changed.
          reasoning:
            kg?.reasoning ??
            (lang === 'ka' ? g.reasoning_ka || g.reasoning_en : g.reasoning_en),
          recommendedAction: kg?.recommended_action ?? g.recommended_action,
        }
      : null,
    damage: d
      ? {
          viewsCovered: kd?.views_covered ?? d.views_covered,
          viewsMissing: kd?.views_missing ?? d.views_missing,
          findings: d.findings.map((f, i) => ({
            path: `${SECTION_PATH.findings}/${i}`,
            part: f.part,
            partLabel: kd?.findings[i]?.part ?? humanCode(f.part),
            damageLabel: damageTypeLabel(f.damage, lang),
            severity: f.severity,
            severityLabel: severityLabel(f.severity, lang),
            operationLabel: operationLabel(f.operation, lang),
            confidence: f.confidence,
            evidence: kd?.findings[i]?.evidence ?? f.evidence,
            photoIndex: f.photo_index,
          })),
          restorationSigns: d.restoration_signs.map((s, i) => ({
            path: `${SECTION_PATH.restoration_signs}/${i}`,
            sign: kd?.restoration_signs[i]?.sign ?? s.sign,
            location: kd?.restoration_signs[i]?.location ?? s.location,
            confidence: s.confidence,
            note: kd?.restoration_signs[i]?.note ?? s.note,
          })),
          impliedParts: d.implied_parts.map((code, i) => ({
            path: `${SECTION_PATH.implied_parts}/${i}`,
            code,
            label: kd?.implied_parts[i] ?? humanCode(code),
          })),
          hiddenDamageRisk: d.hidden_damage_risk,
          hiddenDamageRiskLabel: severityLabel(d.hidden_damage_risk, lang),
          hiddenDamageNote: kd?.hidden_damage_note ?? d.hidden_damage_note,
          overallCondition: kd?.overall_condition ?? d.overall_condition,
          assessmentNote: kd?.assessment_note ?? d.assessment_note,
        }
      : null,
  };
}
