import { useMemo } from 'react';
import { api } from '../../api/client';
import { metaShared } from '../market/load';
import type { AiEvidence, Meta, Row } from '../../api/client';
import { useTx } from '../../kit/i18n';
import type { T } from '../../kit/i18n';
import { useApi } from '../../kit/useApi';
import type { AiBoard } from './numbers';
import { AI_FAMILIES, useFamilyName, useFamilyOf, useMethodName, useRegistryLoading } from './common';

/**
 * "Did the AI beat simpler methods?" (spec 4.19), composed on the client from
 * /api/leaderboard?supply=ai (every method rescored on the AI window) and
 * /api/ai/evidence (which methods could not be told apart from the leader).
 *
 * The answer is about whether the gap is real, not about who ranked first: a first place
 * that "could not be told apart" from a simpler method is "Not clearly", never "Yes".
 * Used by the AI page and by the Learn hub's one-line answer.
 */

export type AiAnswerKind = 'yes' | 'no' | 'unclear_ai_first' | 'unclear_simple_first' | 'unchecked';

export interface AiResult {
  kind: AiAnswerKind;
  /** The verdict word: Yes / No / Not clearly / Not checked. */
  word: string;
  /** The answer as one sentence, word first (the Learn hub prints it alone). */
  sentence: string;
  /** The same without the leading word (the verdict card prints the word above it). */
  detail: string;
  board: AiBoard;
  grain: string;
  bestAi: string | null;
  bestSimple: string | null;
  bestNeural: string | null;
  bestPretrained: string | null;
}

export interface AiResultState {
  /** 'none': this data carries no AI comparison (meta.ai_grains is empty). */
  state: 'loading' | 'none' | 'error' | 'ready';
  result: AiResult | null;
  error: string | null;
  retry: () => void;
}

/**
 * Which family a method belongs to. The registry answers; only while it is unreachable
 * does the approach id's prefix stand in, and only for this yes/no logic (never shown).
 */
function isAiBy(familyOf: (id: string) => string | null) {
  return (id: string) => {
    const f = familyOf(id);
    if (f) return AI_FAMILIES.includes(f);
    return /^(nn_|fm_)/.test(id) || id === 'claude' || id === 'local_llm';
  };
}

export function useAiResult(): AiResultState {
  const x = useTx();
  // One shared /api/m/lab/meta request per session (features/market/load), not one per page.
  const meta = useApi<Meta>(() => metaShared(), []);
  const grain = meta.data?.ai_grains?.includes('unit') ? 'unit' : meta.data?.ai_grains?.[0] ?? null;
  const board = useApi<Row[]>(() => api.leaderboard({ grain: grain ?? 'unit', supply: 'ai' }), [grain],
                              { enabled: !!grain });
  // Optional: without it the ranking stands, but nothing says whether the gap is real.
  const ev = useApi<AiEvidence>(() => api.aiEvidence(grain ?? 'unit'), [grain], { enabled: !!grain });
  const nameOf = useMethodName();
  const familyOf = useFamilyOf();
  const familyName = useFamilyName();
  const registryLoading = useRegistryLoading();

  const result = useMemo<AiResult | null>(() => {
    if (!grain || !board.data || !board.data.length || ev.loading) return null;
    return composeAiResult(board.data, ev.data, grain, { nameOf, familyOf, familyName }, x);
  }, [grain, board.data, ev.data, ev.loading, x, nameOf, familyOf, familyName]);

  const retry = () => { meta.retry(); board.retry(); ev.retry(); };
  if (meta.error) return { state: 'error', result: null, error: meta.error, retry };
  if (meta.data && !grain) return { state: 'none', result: null, error: null, retry };
  if (board.error) return { state: 'error', result: null, error: board.error, retry };
  if (board.data && !board.data.length) return { state: 'none', result: null, error: null, retry };
  if (!result || registryLoading) return { state: 'loading', result: null, error: null, retry };
  return { state: 'ready', result, error: null, retry };
}

/** How a method's name and family are looked up (the registry, through common.tsx). */
export interface MethodLookup {
  nameOf: (id: string) => string;
  familyOf: (id: string) => string | null;
  familyName: (family: string | null) => string;
}

/**
 * The answer, from the AI leaderboard and the evidence (pure: no fetching, no hooks).
 * The evidence's leader is used when it is on the board; without evidence the answer is
 * "Not checked", because a first place alone does not say whether the gap is real.
 */
export function composeAiResult(boardRows: Row[], evData: AiEvidence | null, grain: string,
                                look: MethodLookup, x: T): AiResult | null {
  if (!boardRows.length) return null;
  const { nameOf, familyOf, familyName } = look;

  const isAi = isAiBy(familyOf);
  const rows = [...boardRows].sort((a, b) => a.crps - b.crps);
  const evidence = evData && rows.some((r) => r.approach === evData.leader) ? evData : null;
  const leader = evidence?.leader ?? rows[0].approach;
  const names: Record<string, string> = {};
  const families: Record<string, string> = {};
  for (const r of rows) {
    names[r.approach] = nameOf(r.approach);
    families[r.approach] = familyName(familyOf(r.approach));
  }
  const bestAi = rows.find((r) => isAi(r.approach))?.approach ?? null;
  const bestSimple = rows.find((r) => !isAi(r.approach))?.approach ?? null;
  const bestNeural = rows.find((r) => familyOf(r.approach) === 'neural' || (!familyOf(r.approach) && r.approach.startsWith('nn_')))?.approach ?? null;
  const bestPretrained = rows.find((r) => familyOf(r.approach) === 'foundation' || (!familyOf(r.approach) && r.approach.startsWith('fm_')))?.approach ?? null;
  const tied = evidence?.indistinguishable ?? [];
  // In rank order, the best tied method on the other side of the question.
  const tiedSimple = rows.find((r) => tied.includes(r.approach) && !isAi(r.approach))?.approach ?? null;
  const tiedAi = rows.find((r) => tied.includes(r.approach) && isAi(r.approach))?.approach ?? null;
  const leaderAi = isAi(leader);

  let kind: AiAnswerKind;
  let detail: string;
  let word: string;
  if (!evidence) {
    kind = 'unchecked';
    word = x.t('Not checked');
    detail = leaderAi
      ? x.tp('An AI method came first: {ai}. Whether its lead is real was not checked.', { ai: names[leader] })
      : x.tp('A simpler method came first: {simple}. Whether its lead is real was not checked.', { simple: names[leader] });
  } else if (leaderAi && tiedSimple) {
    kind = 'unclear_ai_first';
    word = x.t('Not clearly');
    detail = x.tp('An AI method came first: {ai}. But a simpler method could not be told apart from it: {simple}.',
                    { ai: names[leader], simple: names[tiedSimple] });
  } else if (leaderAi) {
    kind = 'yes';
    word = x.t('Yes');
    detail = x.tp('An AI method came first: {ai}. Every simpler method was clearly behind it.', { ai: names[leader] });
  } else if (tiedAi) {
    kind = 'unclear_simple_first';
    word = x.t('Not clearly');
    detail = x.tp('A simpler method came first: {simple}. But an AI method could not be told apart from it: {ai}.',
                    { simple: names[leader], ai: names[tiedAi] });
  } else {
    kind = 'no';
    word = x.t('No');
    detail = x.tp('A simpler method came first: {simple}. Every AI method was clearly behind it.', { simple: names[leader] });
  }
  return {
    kind, word, detail, grain,
    sentence: kind === 'unchecked' ? detail : `${word}. ${detail}`,
    board: { rows, ev: evidence, leader, names, families },
    bestAi, bestSimple, bestNeural, bestPretrained,
  };
}
