import type { Translate, TranslateVars } from '../../kit/i18n';

/**
 * Plain words for the run log (collection_runs) shown on #/admin and #/admin/activity.
 * The raw source ids and server messages are internal; a reader gets a sentence, an admin who needs the raw text
 * gets it as the row's tooltip.
 */

/* i18n:keys */
const SOURCE_LABEL: Record<string, string> = {
  collect_vin: 'Looked up a VIN',
  collect_carfax: 'CarFax report',
  collect_autohelperbot: 'AutoHelperBot lookup',
  import_copart: 'Imported Copart CSV',
  import_iaai: 'Imported IAAI CSV',
  scrape_copart: 'Refreshed Copart',
  scrape_iaai: 'Refreshed IAAI',
  scrape_autoastat: 'Refreshed autoAstat',
  scrape_myauto: 'Refreshed myauto.ge',
  myauto_sync: 'Refreshed myauto.ge',
  sync_myauto: 'Refreshed myauto.ge',
  ai_assess: 'AI assessment',
  discovery_scan: 'Scanned for buying candidates',
};

const STATUS_LABEL: Record<string, string> = {
  running: 'running',
  success: 'done',
  error: 'failed',
  skipped: 'already had it',
};

/** Rules, first match wins: a raw server message -> one plain sentence. */
const ERROR_RULES: [RegExp, string][] = [
  [/not configured|provider_not_configured|no provider key|switched off on this instance/i, 'This source is not configured on this instance.'],
  [/status code 401|unauthori[sz]ed/i, 'The source refused our login. The account or key needs checking.'],
  [/status code 403|forbidden|captcha|cloudflare|imperva/i, 'The source blocked the request (access denied or a bot check).'],
  [/status code 404|not found/i, 'The source has no record for this car.'],
  [/status code 429|rate.?limit|too many requests/i, 'The source asked us to slow down (too many requests). It will work again later.'],
  [/status code 5\d\d|bad gateway|service unavailable|gateway time/i, 'The source had a server error on its side.'],
  [/timeout|timed out|ETIMEDOUT|ESOCKETTIMEDOUT/i, 'The source did not answer in time.'],
  [/ECONNREFUSED|ENOTFOUND|EAI_AGAIN|ECONNRESET|socket hang up|network/i, 'Could not reach the source (network problem).'],
  [/invalid input syntax|violates|duplicate key|null value in column|relation .* does not exist|syntax error at/i, 'Saving the result failed because of a data problem on our side.'],
  [/invalid vin|vin.*(invalid|length)/i, 'The VIN is not valid.'],
  [/quota|spend cap|budget/i, 'The spending limit for paid sources was reached.'],
];
/* i18n:end */

export function sourceLabel(source: string, t: Translate): string {
  const k = SOURCE_LABEL[source];
  return k ? t(k) : source;
}

export function statusLabel(status: string, t: Translate): string {
  const k = STATUS_LABEL[status];
  return k ? t(k) : status;
}

/** One plain sentence for a raw run error; unknown messages read as a generic failure (the raw text stays under "Technical message"). */
export function plainError(message: string | null | undefined, t: Translate): string {
  const raw = String(message ?? '').trim();
  if (!raw) return t('Failed without a message.');
  for (const [re, text] of ERROR_RULES) if (re.test(raw)) return t(text);
  return t('Something went wrong while collecting.');
}

/** Known success messages of the run log, in the reader's language; anything else is shown as the server wrote it. */
export function plainMessage(message: string, tp: TranslateVars): string {
  const m = message.match(/^(\d+) new candidate\(s\) from (\d+) match(?:es)?\.?$/i);
  if (m) return tp('{n} new candidates from {m} matching lots', { n: m[1], m: m[2] });
  return message;
}

/** Display names of the data sources (proper names: the same in both languages). */
const SOURCE_NAME: Record<string, string> = {
  copart: 'Copart', iaai: 'IAAI', apiauctions: 'API Auctions', nhtsa: 'NHTSA', carfax: 'CarFax',
  autohelperbot: 'AutoHelperBot', myauto: 'myauto.ge', autoastat: 'autoAstat',
};
export function sourceName(id: string): string {
  return SOURCE_NAME[String(id).toLowerCase()] ?? id;
}
