/**
 * What each kind of method is, in plain words: the part of the old "How it works" tab
 * (ModelGuide FAMILIES) that the registry does not carry. The family NAMES come from the
 * registry (vocabulary.families); only these explanations live here.
 * Shown in the "What the kinds of method mean" fold on #/learn/methods. Order: how much
 * each kind assumes, least first. Families the registry does not list are skipped.
 */
export interface FamilyNote { family: string; what: string; strong: string; weak: string }

/* i18n:keys */
export const FAMILY_NOTES: FamilyNote[] = [
  {
    family: "baseline",
    what: 'A rule you could apply with a pencil, such as "next month sells like this month".',
    strong: 'They are the bar every other method must beat. A complicated method that cannot beat "repeat last month" is not earning its keep.',
    weak: 'Blind to everything new: a rule change, a new tax, a glut of cars. They repeat the past until the past stops repeating.',
  },
  {
    family: "arithmetic",
    what: 'A fixed calculation from known parts, such as the bid: resale, minus costs, minus your profit.',
    strong: 'Every step can be read and checked by hand.',
    weak: 'It is only as good as the figures it is given.',
  },
  {
    family: "statistical",
    what: 'A formula fitted to this market’s own history: a trend, the pattern through the year, and how many cars are on sale.',
    strong: 'Honest about how unsure it is, and every number can be traced to a reason you can argue with.',
    weak: 'It can only follow the shapes the formula allows, so it cannot notice something truly new.',
  },
  {
    family: "ml",
    what: 'Hundreds of small decision trees, each correcting the one before, learning from every car model at once.',
    strong: 'Finds combinations a formula would miss, and a rare car borrows what was learned from common ones.',
    weak: 'It needs enough data per car, it can learn a pattern that was a coincidence, and it cannot say why in a sentence.',
  },
  {
    family: "neural",
    what: 'Networks built for forecasting, trained on our own history on our training computer.',
    strong: 'They can follow shapes no formula can, and they improve with more history.',
    weak: 'Our history is short for them: about 700 car models with roughly 50 months each, so they can end up memorising the past.',
  },
  {
    family: "foundation",
    what: 'Large methods trained by other companies on huge collections of unrelated series, then shown our history without learning from it.',
    strong: 'Nothing is fitted to our data, so nothing can be overfitted, which helps where a car model has little history.',
    weak: 'They see only a column of numbers: not the make, not the mileage, not the customs rules.',
  },
  {
    family: "llm",
    what: 'A language model shown the recent numbers in words, and asked what explains a change.',
    strong: 'It can read a tariff change or an import ban in the event register and say whether it explains what the numbers did.',
    weak: 'As a forecaster of numbers it is the weakest and the most expensive, and it can give a fluent, wrong explanation.',
  },
  {
    family: "external",
    what: 'A figure produced by someone else’s service, such as an auction’s own retail estimate.',
    strong: 'It brings in what that service knows and we do not.',
    weak: 'We cannot see how it was made, so we can only test it against what happened.',
  },
];
/* i18n:end */
