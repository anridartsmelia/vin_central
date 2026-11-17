/**
 * The executive summary JSON (vin-report.md section 4.1). Composed from what the modules STORED: no new calls, numbers and codes
 * only (the web app writes the sentence in EN or KA). A part whose module is missing or not done is null, never guessed.
 */
export interface ModuleStateLike {
  status: string;
  reason?: string | null;
  data_date?: string | null;
}

const num = (v: unknown): number | null => (typeof v === 'number' && Number.isFinite(v) ? v : null);

export function buildSummary(
  results: Record<string, any>,
  states: Record<string, ModuleStateLike>,
  params: { repair_usd: number | null },
): Record<string, unknown> {
  const done = (id: string) => states[id]?.status === 'done';
  const verdictR = results['price.verdict'];
  const bidR = results['price.bid_limit'];
  const resaleR = results['price.resale'];
  const ttsR = results['price.time_to_sell'];
  const buyersR = results['dealers.buyers'];
  const aiR = results['ai.guarantee'];

  const v = verdictR?.verdict;
  const verdict = done('price.verdict') && v
    ? {
        code: v.call ?? null,
        label_key: v.headline_code ?? null,
        headline: v.headline ?? null,
        reasons: Array.isArray(v.reason_codes) ? v.reason_codes : [],
        risks: Array.isArray(v.risks) ? v.risks.map((r: any) => r?.code ?? r?.kind ?? null).filter(Boolean) : [],
        validation: v.validation?.status ?? null,
      }
    : null;

  // No repair estimate = 'not known yet': the bid limit is the bid before repairs (price.bid_limit basis before_repairs), never
  // "need a repair estimate" (the field is hidden by the user's decision of 2026-10-21).
  let bid_limit: Record<string, unknown> | null = null;
  if (bidR || states['price.bid_limit']) {
    const usable = !!(bidR && bidR.usable) && states['price.bid_limit']?.status !== 'skipped';
    bid_limit = {
      usd: usable ? num(bidR.max_bid) : null,
      usable,
      need_repair: states['price.bid_limit']?.reason === 'need_repair',
      before_repairs: params.repair_usd === null && bidR?.basis === 'before_repairs',
      repair_usd: params.repair_usd,
      before_repair: bidR ? num(bidR.before_repair) : null,
    };
  }

  const resale = done('price.resale') && resaleR
    ? { p50: num(resaleR.p50), p10: num(resaleR.p10), p90: num(resaleR.p90), currency: resaleR.currency ?? 'USD', expected_sale_date: resaleR.expected_sale_date ?? null }
    : null;

  const time_to_sell = done('price.time_to_sell') && ttsR ? { months: num(ttsR.months) } : null;

  const top_dealers = done('dealers.buyers') && Array.isArray(buyersR?.items)
    ? buyersR.items.slice(0, 3).map((d: any) => ({
        dealer_id: d.dealer_id ?? null, name: d.name ?? null, city: d.city ?? null, score: num(d.score), rec_score: num(d.rec_score),
        // the "Why" in BOTH languages (the recommender writes both): the web app shows the reader's language, never a fixed one
        reason_en: typeof d.reason_en === 'string' && d.reason_en ? d.reason_en : null,
        reason_ka: typeof d.reason_ka === 'string' && d.reason_ka ? d.reason_ka : null,
      }))
    : [];

  const a = aiR?.assessment;
  const ai = done('ai.guarantee') && a
    ? { decision: a.verdict ?? null, confidence: num(a.doll_confidence), assessment_id: a.id ?? null, date: a.finished_at ?? null }
    : null;

  const dealStatus = results['price.verdict']?.deal_validation?.status ?? (done('price.profit') ? 'not_validated' : null);

  const data_dates: Record<string, string | null> = {};
  for (const [id, s] of Object.entries(states)) if (s?.data_date) data_dates[id] = s.data_date;

  return {
    verdict,
    bid_limit,
    resale,
    time_to_sell,
    top_dealers,
    ai,
    validation: { deal: dealStatus },
    data_dates,
  };
}

/** Report status from the module states (section 3.2). */
export function finalStatus(states: Record<string, ModuleStateLike>, cancelled: boolean): 'done' | 'partial' | 'failed' | 'cancelled' {
  if (cancelled) return 'cancelled';
  const all = Object.values(states);
  const nDone = all.filter((s) => s.status === 'done').length;
  if (nDone === all.length) return 'done';
  return nDone === 0 ? 'failed' : 'partial';
}
