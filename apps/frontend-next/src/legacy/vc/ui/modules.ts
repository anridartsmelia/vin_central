import type { Lang } from '../api/types';
import { t as reportLabel } from '../features/ai/labels';
import { tr as uiLabel } from './strings';

/**
 * The interface, as a list of things that can be turned on and off.
 *
 * Every block in the report and the vehicle drawer used to be a hard-coded
 * piece of JSX in a fixed order, with its own decision baked in about whether
 * it opened folded. That made "show me this one" and "stop folding that one" a
 * code change each time, which is how the same question came round twice in a
 * week. The blocks are the same blocks; what moved is who decides.
 *
 * The catalogue lives here rather than in the database because the parts that
 * are genuinely code — the markup, the feedback pointer, the label in two
 * languages — are code. What the backend stores is only the departures from
 * it, so adding a module ships working defaults with no migration, and
 * deleting one leaves an orphan key that is ignored rather than an error.
 */
export type Surface = 'report' | 'drawer';

export interface ModuleDef {
  id: string;
  surface: Surface;
  /** Shown in the report/drawer and in the admin list. One source of words. */
  label: (lang: Lang) => string;
  /** What the admin screen says this module is for. */
  hint: (lang: Lang) => string;
  show: boolean;
  open: boolean;
  /**
   * Modules that carry the decision itself. Always shown, always open.
   *
   * Hiding the verdict would leave a guarantee report that does not say
   * whether the guarantee was given — not a configuration, a broken page. They
   * are fixed on both axes rather than just on `show`, because these two draw
   * their own chrome instead of going through `Section`, so a stored
   * `open: false` would be a switch that quietly did nothing. The admin screen
   * shows them greyed rather than omitting them, so it is clear they exist and
   * clear why they have no switch.
   */
  required?: boolean;
}

const R = (k: Parameters<typeof reportLabel>[0]) => (lang: Lang) => reportLabel(k, lang);
const U = (k: Parameters<typeof uiLabel>[0]) => (lang: Lang) => uiLabel(k, lang);
const EN = (en: string, ka: string) => (lang: Lang) => (lang === 'ka' ? ka : en);

/**
 * Order here is the shipped order, and it is an argument: the verdict, then
 * why, then the evidence behind it, then how it was produced. An admin can
 * disagree — that is the point — but the default should be the reading a
 * person needs when they have one decision to make.
 */
export const MODULES: readonly ModuleDef[] = [
  // ---- the guarantee report ----
  {
    id: 'verdict', surface: 'report', show: true, open: true, required: true,
    label: EN('Verdict', 'საგარანტიო გადაწყვეტილება'),
    hint: EN('The decision, the doll confidence, and the headline.', 'გადაწყვეტილება, კუკლის ალბათობა და სათაური.'),
  },
  {
    id: 'reason_codes', surface: 'report', show: true, open: true,
    label: R('reasonCodes'),
    hint: EN('The specific facts behind the decision.', 'კონკრეტული ფაქტები გადაწყვეტილების უკან.'),
  },
  {
    id: 'recommended_action', surface: 'report', show: true, open: true,
    label: R('recommendedAction'),
    hint: EN('What to do about this car.', 'რა უნდა მოიმოქმედოთ ამ მანქანაზე.'),
  },
  {
    id: 'doll_signals', surface: 'report', show: true, open: true,
    label: R('dollCriteria'),
    hint: EN('The five doll tests, and which ones fired.', 'კუკლის ხუთი ტესტი და რომელი ამოქმედდა.'),
  },
  {
    id: 'reasoning', surface: 'report', show: true, open: true,
    label: R('reasoning'),
    hint: EN('The argument behind the verdict, in prose.', 'საგარანტიო გადაწყვეტილების დასაბუთება ტექსტად.'),
  },
  {
    id: 'data_gaps', surface: 'report', show: true, open: true,
    label: R('dataGaps'),
    hint: EN('What the assessment needed and did not have.', 'რაც შეფასებას სჭირდებოდა და არ ჰქონდა.'),
  },
  {
    id: 'findings', surface: 'report', show: true, open: true,
    label: R('damageFindings'),
    hint: EN('Panel-by-panel damage read from the photos.', 'დაზიანება ფოტოებიდან, დეტალების მიხედვით.'),
  },
  {
    id: 'hidden_damage', surface: 'report', show: true, open: true,
    label: R('hiddenDamage'),
    hint: EN('How likely the photos hide something worse.', 'რამდენად სავარაუდოა, რომ ფოტოებს უარესი ემალება.'),
  },
  {
    id: 'restoration_signs', surface: 'report', show: true, open: true,
    label: R('restorationSigns'),
    hint: EN('Traces of earlier repair work.', 'ადრინდელი შეკეთების კვალი.'),
  },
  {
    id: 'implied_parts', surface: 'report', show: true, open: true,
    label: R('impliedParts'),
    hint: EN('Parts likely damaged but not visible in any photo.', 'დეტალები, რომლებიც სავარაუდოდ დაზიანდა, მაგრამ ფოტოზე არ ჩანს.'),
  },
  {
    id: 'coverage', surface: 'report', show: true, open: true,
    label: R('photoCoverage'),
    hint: EN('Which angles the photos covered, and which they missed.', 'რომელი რაკურსები დაიფარა ფოტოებით და რომელი არა.'),
  },
  {
    id: 'audit', surface: 'report', show: true, open: true,
    label: R('audit'),
    hint: EN('Model, prompt version, cost and timings.', 'მოდელი, პრომპტის ვერსია, ღირებულება და დრო.'),
  },

  // ---- the vehicle drawer ----
  {
    id: 'ai_panel', surface: 'drawer', show: true, open: true, required: true,
    label: EN('AI assessment', 'AI შეფასება'),
    hint: EN('The verdict for this car, and the button to run one.', 'ამ მანქანის საგარანტიო გადაწყვეტილება და შეფასების ღილაკი.'),
  },
  {
    id: 'collect', surface: 'drawer', show: true, open: true,
    label: U('collectTitle'),
    hint: EN('Re-fetch the sources, or buy a CarFax report.', 'წყაროების ხელახლა გამოთხოვა ან CarFax-ის ყიდვა.'),
  },
  {
    id: 'auction_links', surface: 'drawer', show: true, open: true,
    label: EN('View on auction site', 'ნახე აუქციონის საიტზე'),
    hint: EN('Direct links to the Copart and IAAI lots.', 'პირდაპირი ბმულები Copart-ისა და IAAI-ის ლოტებზე.'),
  },
  {
    id: 'photos', surface: 'drawer', show: true, open: true,
    label: U('photos'),
    hint: EN('Every photograph collected for this car.', 'ამ მანქანის ყველა შეგროვებული ფოტო.'),
  },
  {
    id: 'attributes', surface: 'drawer', show: true, open: true,
    label: EN('Specifications & market', 'მახასიათებლები და ბაზარი'),
    hint: EN('What each source says the car is, and where they disagree.', 'რას ამბობს თითოეული წყარო მანქანაზე და სად არ ემთხვევიან.'),
  },
  {
    id: 'history', surface: 'drawer', show: true, open: false,
    label: U('historyTitle'),
    hint: EN('Every collection run for this car. Folded by default.', 'ამ მანქანის ყველა შემოწმება. ნაგულისხმევად დაკეცილი.'),
  },
] as const;

/** What the backend stores: departures from the catalogue above. */
export interface ModuleConfig {
  show: boolean;
  open: boolean;
  order: number;
}
export type ModuleOverrides = Record<string, Partial<ModuleConfig>>;

export interface ResolvedModule extends ModuleDef {
  order: number;
}

/**
 * The catalogue with the admin's overrides applied.
 *
 * Sorted by the configured order, ties broken by catalogue position so a
 * partially configured layout stays stable rather than reshuffling the
 * modules nobody has touched. `required` modules ignore a stored `show:
 * false` — an old config should not be able to blank the verdict if the
 * catalogue later decides it is essential.
 */
export function resolveModules(
  surface: Surface,
  overrides: ModuleOverrides | null | undefined,
): ResolvedModule[] {
  const cfg = overrides ?? {};
  return MODULES.filter((m) => m.surface === surface)
    .map((m, i) => {
      const o = cfg[m.id] ?? {};
      return {
        ...m,
        show: m.required ? true : o.show ?? m.show,
        open: m.required ? true : o.open ?? m.open,
        order: typeof o.order === 'number' ? o.order : i,
      };
    })
    .sort((a, b) => a.order - b.order || MODULES.indexOf(a) - MODULES.indexOf(b));
}

/** Every module of a surface, visible or not — what the admin screen edits. */
export const modulesFor = (surface: Surface, overrides: ModuleOverrides | null | undefined) =>
  resolveModules(surface, overrides);
