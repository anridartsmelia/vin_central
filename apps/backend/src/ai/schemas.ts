import { z } from 'zod';

/**
 * Structured-output schemas. Every Claude call in the AI module returns one of
 * these — nothing is parsed out of free text, and the enums keep the vocabulary
 * stable so the same part never gets three different names across runs.
 */

export const VERDICTS = ['REJECTED', 'ELIGIBLE', 'ELIGIBLE_DOLL_RISK'] as const;

export const DollSignalSchema = z.object({
  criterion: z.string().describe('Which of the five doll criteria this maps to'),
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
  reasoning_en: z.string(),
  reasoning_ka: z.string().describe('The same explanation in Georgian'),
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
