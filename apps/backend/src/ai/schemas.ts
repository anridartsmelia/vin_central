import { z } from 'zod';
import { DOLL_CRITERIA } from './prompts';

/**
 * Structured-output schemas. Every Claude call in the AI module returns one of
 * these — nothing is parsed out of free text, and the enums keep the vocabulary
 * stable so the same part never gets three different names across runs.
 */

export const VERDICTS = ['REJECTED', 'ELIGIBLE', 'ELIGIBLE_DOLL_RISK'] as const;

export const DollSignalSchema = z.object({
  // The key is what we count, filter and correct against; the label is what a
  // reviewer reads. v1 had only the label, which meant the same criterion was
  // named three different ways across three runs.
  criterion_key: z.enum(DOLL_CRITERIA),
  criterion: z.string().describe('Short human label for this criterion'),
  triggered: z.boolean(),
  evidence: z.string().describe('The specific data supporting this, or why not'),
});

export const GuaranteeSchema = z.object({
  verdict: z.enum(VERDICTS),
  reason_codes: z
    .array(z.string())
    .describe('Machine-readable codes, e.g. FLOOD_DAMAGE, HIGH_MILEAGE'),
  canonical_damage: z
    .array(z.string())
    .describe('Raw damage strings normalised to canonical codes'),
  doll_signals: z.array(DollSignalSchema),
  doll_confidence: z.number().min(0).max(1),
  data_gaps: z
    .array(z.string())
    .describe('What was missing and how it limits this assessment'),
  // No reasoning_ka: v2 moved Georgian out to a separate translation pass, so
  // this model stops spending output tokens (at assessment prices) on phrasing
  // and the Georgian can be corrected without touching the decision record.
  reasoning_en: z.string(),
  recommended_action: z.string(),
});
export type GuaranteeAssessment = z.infer<typeof GuaranteeSchema>;

export const DAMAGE_TYPES = [
  'CRACKED', 'DENTED', 'SCRATCHED', 'TORN', 'MISSING', 'DEFORMED',
  'SHATTERED', 'BURNED', 'CORRODED', 'MISALIGNED', 'PAINT_DAMAGE',
] as const;
export const SEVERITIES = ['minor', 'moderate', 'severe'] as const;
export const OPERATIONS = ['repair', 'replace', 'blend', 'inspect'] as const;

export const DamageFindingSchema = z.object({
  part: z.string().describe('Component in UPPER_SNAKE_CASE, e.g. FRONT_BUMPER_COVER'),
  damage: z.enum(DAMAGE_TYPES),
  severity: z.enum(SEVERITIES),
  operation: z.enum(OPERATIONS),
  confidence: z.number().min(0).max(1),
  evidence: z.string().describe('What in the photo shows this'),
  photo_index: z.number().int().describe('0-based index of the clearest photo'),
});

export const RestorationSignSchema = z.object({
  sign: z.string().describe('e.g. panel gap, paint mismatch, overspray'),
  location: z.string(),
  confidence: z.number().min(0).max(1),
  note: z.string(),
});

export const DamageSchema = z.object({
  views_covered: z.array(z.string()),
  views_missing: z
    .array(z.string())
    .describe('Angles needed for a complete assessment but not photographed'),
  findings: z.array(DamageFindingSchema),
  restoration_signs: z
    .array(RestorationSignSchema)
    .describe('Evidence of prior repair — feeds the doll assessment'),
  implied_parts: z
    .array(z.string())
    .describe('Parts likely needed but not directly visible'),
  hidden_damage_risk: z.enum(SEVERITIES),
  hidden_damage_note: z.string(),
  overall_condition: z.string(),
  // No price field anywhere: the model identifies damage, a pricing table costs it.
  assessment_note: z.string().describe('Caveats — photo quality, angles, blind spots'),
});
export type DamageAssessment = z.infer<typeof DamageSchema>;

// --- translation ------------------------------------------------------------
// A mirror of the two schemas above holding only the strings a reader sees.
// Enums, numbers, confidences and photo indices are deliberately absent: they
// are rendered from static dictionaries in the UI, which is both free and
// consistent, and it removes any way for the translator to alter a value.
//
// Arrays here MUST stay index-aligned with the English. The service checks and
// repairs alignment rather than trusting it — a shifted array would attach the
// wrong Georgian sentence to the wrong finding, which is worse than no Georgian.

export const GuaranteeTranslationSchema = z.object({
  reason_codes: z.array(z.string()),
  doll_signals: z.array(
    z.object({
      criterion: z.string(),
      evidence: z.string(),
    }),
  ),
  data_gaps: z.array(z.string()),
  reasoning: z.string(),
  recommended_action: z.string(),
});
export type GuaranteeTranslation = z.infer<typeof GuaranteeTranslationSchema>;

export const DamageTranslationSchema = z.object({
  views_covered: z.array(z.string()),
  views_missing: z.array(z.string()),
  findings: z.array(
    z.object({
      part: z.string(),
      evidence: z.string(),
    }),
  ),
  restoration_signs: z.array(
    z.object({
      sign: z.string(),
      location: z.string(),
      note: z.string(),
    }),
  ),
  implied_parts: z.array(z.string()),
  hidden_damage_note: z.string(),
  overall_condition: z.string(),
  assessment_note: z.string(),
});
export type DamageTranslation = z.infer<typeof DamageTranslationSchema>;

export interface AssessmentTranslation {
  guarantee?: GuaranteeTranslation;
  damage?: DamageTranslation;
}
