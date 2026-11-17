/**
 * The VIN report's module list (docs/contracts/vin-report.md section 1 and 7). The ids never change; the web app's checklist,
 * the stored row and the report document all use them.
 */
export const MODULE_IDS = [
  'facts.vehicle',
  'facts.history',
  'facts.nhtsa',
  'collect.apiauctions',
  'collect.carfax',
  'collect.autohelperbot',
  'price.verdict',
  'price.bid_limit',
  'price.resale',
  'price.new',
  'price.auction',
  'price.time_to_sell',
  'price.profit',
  'price.methods',
  'market.forward',
  'market.trend',
  'market.signals',
  'market.listings',
  'dealers.buyers',
  'dealers.lots',
  'ai.guarantee',
] as const;

export type ModuleId = (typeof MODULE_IDS)[number];
export const MODULE_SET: ReadonlySet<string> = new Set(MODULE_IDS);

export type ModuleStatus = 'queued' | 'running' | 'done' | 'skipped' | 'failed' | 'needs_role' | 'not_configured';
export type ReportStatus = 'queued' | 'running' | 'done' | 'partial' | 'failed' | 'cancelled';
export type Role = 'expert' | 'admin' | 'superadmin';

/** The three sources a report may PAY for, and their module. */
export const PAID_SOURCES = ['apiauctions', 'carfax', 'ai_guarantee'] as const;
export type PaidSource = (typeof PAID_SOURCES)[number];
export const PAID_MODULE: Record<PaidSource, ModuleId> = {
  apiauctions: 'collect.apiauctions',
  carfax: 'collect.carfax',
  ai_guarantee: 'ai.guarantee',
};
/** UNIT_COST_CENTS key of each paid source (settings.service.ts). */
export const SPEND_SOURCE: Record<PaidSource, string> = {
  apiauctions: 'apiauctions',
  carfax: 'carfax',
  ai_guarantee: 'ai_assessment',
};
export const DEFAULT_REUSE_DAYS: Record<PaidSource, number> = { apiauctions: 30, carfax: 90, ai_guarantee: 30 };

export interface ModuleDef {
  id: ModuleId;
  group: 'A' | 'B' | 'C' | 'D' | 'E' | 'F';
  stage: 1 | 2 | 3 | 4;
  paid: boolean;
  dependsOn: ModuleId[];
  defaultOn: boolean;
  /** Human-readable source line stored with the module state (English; the web app translates the module, not this). */
  source: string;
  /** Route id the module reads through (route-policy.json), for "Sources and dates". */
  routeId: string;
  /** D13: always labelled not validated. */
  notValidated?: boolean;
}

const M = (
  id: ModuleId,
  group: ModuleDef['group'],
  stage: ModuleDef['stage'],
  source: string,
  routeId: string,
  o: Partial<Pick<ModuleDef, 'paid' | 'dependsOn' | 'defaultOn' | 'notValidated'>> = {},
): ModuleDef => ({ id, group, stage, source, routeId, paid: !!o.paid, dependsOn: o.dependsOn ?? [], defaultOn: o.defaultOn ?? true, notValidated: o.notValidated });

export const MODULES: Readonly<Record<ModuleId, ModuleDef>> = Object.freeze({
  'facts.vehicle': M('facts.vehicle', 'A', 1, 'Vehicle record and car profile', 'vehicles.get'),
  'facts.history': M('facts.history', 'A', 3, 'Auction lots, photos and collection history', 'vehicles.get', { dependsOn: ['facts.vehicle'] }),
  'facts.nhtsa': M('facts.nhtsa', 'A', 2, 'NHTSA (US government VIN decode, free)', 'vehicles.get'),
  'collect.apiauctions': M('collect.apiauctions', 'B', 2, 'APIAuctions', 'collect.vin', { paid: true }),
  'collect.carfax': M('collect.carfax', 'B', 2, 'CarFax', 'carfax.collect', { paid: true }),
  'collect.autohelperbot': M('collect.autohelperbot', 'B', 2, 'AutoHelperBot (office network only)', 'autohelperbot.collect', { defaultOn: false }),
  'price.verdict': M('price.verdict', 'C', 3, 'Price engine: verdict', 'vin.answer', { dependsOn: ['facts.vehicle'] }),
  'price.bid_limit': M('price.bid_limit', 'C', 3, 'Price engine: bid limit', 'vin.answer', { dependsOn: ['facts.vehicle'] }),
  'price.resale': M('price.resale', 'C', 3, 'Price engine: resale forecast', 'lab.vinprice', { dependsOn: ['facts.vehicle'] }),
  'price.new': M('price.new', 'C', 3, 'Price engine: new-car price', 'lab.vinprice', { dependsOn: ['facts.vehicle'] }),
  'price.auction': M('price.auction', 'C', 3, 'Price engine: auction price', 'lab.vinprice', { dependsOn: ['facts.vehicle'], notValidated: true }),
  'price.time_to_sell': M('price.time_to_sell', 'C', 3, 'Price engine: time to sell', 'lab.vinprice', { dependsOn: ['facts.vehicle'] }),
  'price.profit': M('price.profit', 'C', 3, 'Price engine: profit', 'lab.vinprice', { dependsOn: ['price.resale', 'price.auction'], notValidated: true }),
  'price.methods': M('price.methods', 'C', 3, 'Price engine: method comparison', 'lab.vinprice_leaderboard', { dependsOn: ['facts.vehicle'], defaultOn: false }),
  'market.forward': M('market.forward', 'D', 3, 'Market forecast', 'lab.forward', { dependsOn: ['facts.vehicle'] }),
  'market.trend': M('market.trend', 'D', 3, 'Market trend', 'lab.series', { dependsOn: ['facts.vehicle'] }),
  'market.signals': M('market.signals', 'D', 3, 'Market signals', 'lab.emerging', { dependsOn: ['facts.vehicle'] }),
  'market.listings': M('market.listings', 'D', 3, 'myauto.ge listings (stored copy)', 'myauto.listings', { dependsOn: ['facts.vehicle'] }),
  'dealers.buyers': M('dealers.buyers', 'E', 3, 'Dealer matches', 'dealers.unit', { dependsOn: ['facts.vehicle'] }),
  'dealers.lots': M('dealers.lots', 'E', 3, 'Dealer lot matches', 'dealers.lots', { dependsOn: ['facts.vehicle'], notValidated: true }),
  'ai.guarantee': M('ai.guarantee', 'F', 4, 'AI guarantee decision', 'ai.assess', {
    paid: true,
    dependsOn: ['facts.vehicle', 'facts.history', 'facts.nhtsa', 'collect.apiauctions', 'collect.carfax', 'collect.autohelperbot'],
  }),
});

/**
 * Georgian drafts of the source lines above ([native]: to be checked by a native speaker against docs/ka-terms-binding.md).
 * The web app shows `source_ka` in Georgian mode when it is present (GET /api/reports/:id adds it to every module state).
 */
export const SOURCE_KA: Readonly<Record<string, string>> = Object.freeze({
  'Vehicle record and car profile': 'მანქანის ჩანაწერი და პროფილი',
  'Auction lots, photos and collection history': 'აუქციონის ლოტები, ფოტოები და შეგროვების ისტორია',
  'NHTSA (US government VIN decode, free)': 'NHTSA (აშშ-ის სახელმწიფო VIN გაშიფვრა, უფასო)',
  APIAuctions: 'APIAuctions',
  CarFax: 'CarFax',
  'AutoHelperBot (office network only)': 'AutoHelperBot (მხოლოდ ოფისის ქსელში)',
  'Price engine: verdict': 'ფასის ძრავა: ვერდიქტი',
  'Price engine: bid limit': 'ფასის ძრავა: მაქსიმალური ფასი აუქციონზე',
  'Price engine: resale forecast': 'ფასის ძრავა: გადაყიდვის პროგნოზი',
  'Price engine: new-car price': 'ფასის ძრავა: ახალი მანქანის ფასი',
  'Price engine: auction price': 'ფასის ძრავა: აუქციონის ფასი',
  'Price engine: time to sell': 'ფასის ძრავა: გაყიდვის დრო',
  'Price engine: profit': 'ფასის ძრავა: მოგება',
  'Price engine: method comparison': 'ფასის ძრავა: მეთოდების შედარება',
  'Market forecast': 'ბაზრის პროგნოზი',
  'Market trend': 'ბაზრის ტენდენცია',
  'Market signals': 'ბაზრის სიგნალები',
  'myauto.ge listings (stored copy)': 'myauto.ge განცხადებები (შენახული ასლი)',
  'Dealer matches': 'შესაფერისი დილერები',
  'Dealer lot matches': 'დილერების შესაფერისი ლოტები',
  'AI guarantee decision': 'AI საგარანტიო გადაწყვეტილება',
});

/**
 * Role sets of the NATIVE source routes a module calls (route-policy.json `native`, target column). The backend image cannot
 * read docs/, so this is a copy of exactly the rows the report uses; the gateway routes are read from the generated access table
 * at run time (access.table.generated.ts). Today every one is `all`.
 */
export const NATIVE_SOURCE_ROLES: Readonly<Record<string, readonly Role[]>> = {
  'vehicles.get': ['superadmin', 'admin', 'expert'],
  'collect.vin': ['superadmin', 'admin', 'expert'],
  'carfax.collect': ['superadmin', 'admin', 'expert'],
  'autohelperbot.collect': ['superadmin', 'admin', 'expert'],
  'ai.assess': ['superadmin', 'admin', 'expert'],
  'ai.latest': ['superadmin', 'admin', 'expert'],
  'myauto.listings': ['superadmin', 'admin', 'expert'],
  'dealers.unit': ['superadmin', 'admin', 'expert'],
  'dealers.lots': ['superadmin', 'admin', 'expert'],
};

export const isAdminUp = (role: string | undefined): boolean => role === 'admin' || role === 'superadmin';
