# Dealers section: demo guide

An internal dealer intelligence and recommendation system for Caucasus Auto managers.
It covers Georgia only: dealers with Country = 'Georgia', and recommendations for cars
going to the Georgian market. Profiles show real dealer names and sit behind the
vin-central login. Only the superadmin, admin and expert roles can see the tab.

Data snapshot: warehouse frozen 2026-10-19 20:25 UTC (`data/dealers/2026-10-19T20-25Z` on the GPU host).

## How to open it

1. Open VIN Central (the demo instance: see `docs/demo/OPEN-THE-DEMO.md` and `deploy/demo/README.md`).
2. Sign in with your own manager account (role superadmin,
   admin or expert). On a dev setup, use the seeded expert user from
   `apps/backend/scripts/seed-dev-users.js`.
3. Click the **Dealers / დილერები** tab. The EN / ქარ switch in the header changes the
   language of the whole section.

If the page shows "being prepared", a pipeline table is missing. See "Refresh" below.

## 5-minute demo script

| Time | Screen | What to show |
|---|---|---|
| 0:00 | Dealer list | 6,752 Georgian dealers. The status chips show active 872, slowing 493, new 425 and dormant 4,962. Sort by score, filter by city or manager, search by name or ID. |
| 0:45 | **GE2937** profile | A high-volume dealer: 355 cars in 12 months, active, "Regular wide-range buyers". The score is 53/100 (average); open "Why this score?". |
| 1:30 | GE2937, What to source | **New options**: the KIA K5 [DL3] has a severe crowding warning; the Jeep Wrangler [JL] is also there. **More of**: Camry XV70 and others. Click "Explain" to show fit, value, risk and crowding. Click a unit to open its unit page (IMDb-style rating). |
| 2:15 | GE2937, Lots this week | 10 matched lots, each offered to at most 5 dealers. Point out the red "PAST auctions" banner (see the limits below). |
| 2:45 | GE2937, Weekly brief | Switch the brief between English and ქართული. Every number in it comes from the models. |
| 3:15 | **GE6725** profile | A top performer: score 86/100 (excellent) on 125 cars a year. Compare its results with its peers. |
| 3:45 | **GE8909** profile | A cold-start dealer: new, 4 purchases, not scored ("0 of 12 sold cars needed"). Its suggestions are labelled "Starter suggestion". |
| 4:15 | How good are the recommendations | The replay test. "Did the AI win?" says **No**. Then show the method table; ★ marks the method used in production. |

## What each screen means

- **Dealer list**: one row per Georgian dealer, with status, behaviour segment, score,
  last purchase, and buys in the last 90 and 365 days.
  - Status is *new* when the first buy or registration was within 180 days, *dormant*
    when there has been no clean buy for 180 days, and *slowing* when there has been no
    buy for 90 days or the buying rate fell below half.
- **Profile**:
  - identity;
  - taste: top units, price, age and mileage bands, damage, title, auction and destination mix;
  - behaviour: 24 months of buying;
  - results: Rustavi and Marneuli automarket sales of the dealer's cars, compared with peers;
  - risks: concentration, declining units, crowding, churn;
  - peers: the dealer's segment.
- **Score (0-100)**: shown only for dealers with at least 12 sold, linked cars in the last
  3 years (408 dealers). It has four parts, each a percentile among scored dealers:
  - margin against the same unit's median: 40%;
  - speed of sale against the same unit's median: 30%;
  - sold share: 15%;
  - buying trend: 15%.

  Backtest: a score computed as of 2025-10-19 predicted the next year's within-unit margin
  (Spearman 0.37). By score quintile, the median future margin excess runs from -$209 to +$551.
- **What to source**: 10 *new options*, which are units the dealer has never bought, and 5
  *more of*, which are units the dealer already buys. They are ranked by a statistical
  recommender. The reason text quotes co-purchase, peer lift, the unit's median margin
  before repair, days to sell, and crowding: how many dealers bought the unit in the last
  30 days.
- **Lots this week**: specific Copart and IAAI lots matched to the dealer by unit,
  price band, title and damage tolerance, and auction preference. Each lot goes to at most
  5 dealers (checked: the maximum is 5 and no lot exceeds it). Lots are spread across
  suitable dealers.
- **Weekly brief**: at most 120 words, in English and Georgian, built from templates (no
  language model). It covers status, score, own results, the top 2 new units, a crowding
  warning, one unit to keep buying, the top lot and the top risk.
- **Unit page**:
  - a rating with Bayesian shrinkage, from sales in the last 3 years;
  - median margin before repair and days to sell;
  - crowding level;
  - who buys the unit (counts only);
  - related units.
- **Segments**: 9 behaviour groups. 6 come from k-means; the other 3 are rule groups:
  lapsed, occasional, never bought.

## Replay results (run 20261019T2152Z-990605)

Protocol:
- 3 validation cutoffs were used for tuning.
- 9 quarterly evaluation cutoffs (2024-07 to 2026-07) were never tuned on.
- The target is the units each dealer bought for Georgia in the next 3 months.
- The ranges below are 95% intervals.

| List | Statistical champion | ndcg | Recall | Hit rate |
|---|---|---|---|---|
| All (top 10) | blend(repeat, ALS, popularity) | 0.287 [0.271, 0.303] | 0.368 | 0.588 |
| New options (top 10) | blend(EASE, popularity) | 0.133 [0.118, 0.149] | 0.214 | 0.332 |
| More of (top 5) | blend(repeat, popularity) | 0.542 [0.520, 0.565] | 0.645 | 0.807 |

The AI layer is two neural recommenders trained on the GPU: SASRec (a transformer) and a
two-tower model. **Neither beat the statistical champion on any list**, so neither is used.

- The rule: a neural model is adopted only if its paired ndcg gain has a lower bound above 0
  at the family-wise level (0.9917).
- Best case: two-tower on "more of", at -0.006 [-0.015, +0.003].

Crowding is penalised in the ranking. The measured effect is that units bought by twice
the usual number of dealers sell about 61% slower, with about $520 less margin. The hybrid
profit-and-speed reranking did not show a margin gain beyond noise.

## Honest limits

- **Georgia only.** Dealers in other countries are not profiled. Purchases to every
  destination count towards activity; taste and recommendations use cars going to Georgia.
- **Margin is before repair.** Repair costs are not recorded anywhere. Margins come only
  from cars listed and sold on the Rustavi or Marneuli automarket (about 1 in 5 cars going
  to Georgia).
- **Lot freshness.** No fresh lots exist. Copart and IAAI showed an hCaptcha to the
  server, so the scrape was stopped. All 1,415 lot recommendations (365 dealers, 284 lots)
  are **past** auctions from 2026-07-20 to 2026-09-08. The screen and every lot reason say
  "PAST LOT".
- **Lot money figures are hidden.** The auction-price forecast looks far too low on IAAI
  lots, for example $4-5k for a 2022 BMW X5. The UI therefore does not show expected
  auction price, expected profit or chance of profit. Only the max bid (before repair) is
  shown. The briefs never quote lot profit.
- **Lot reach.** Lots were time-boxed to 300 priced lots, so only 365 of 6,752 dealers get
  any lot.
- **Cold start.**
  - 1,396 dealers never bought; they get Georgia-popularity suggestions.
  - 1,718 dealers have 1-4 purchases; they get the champion blend.
  - Both groups are labelled "Starter suggestion".
  - Only 408 dealers can be scored honestly. The rest show "not scored" with their count.
- **Unit suggestions are not capped.** Popular units (BMW X5 G05, Tesla Model Y/3) are
  suggested to thousands of dealers, mostly cold-start dealers. The 5-dealer cap applies
  to lots only.
- **Coverage.** 91% of purchases map to a model generation; the rest appear as
  MAKE|MODEL (for example Mercedes M-Class, Nissan Xterra).
- **Score parts.** The trend and sold-share parts (30% of the weight) did not predict the
  next year in the backtest. That weight is a product choice.
- **Not native-checked.** The Georgian text has not been reviewed by a native speaker.
- **Cut tonight:**
  - fresh lots;
  - verified lot profit;
  - unit-level crowding cap;
  - deep links (the browser Back button does not step between dealer screens);
  - a scheduled nightly run;
  - a full browser walkthrough while logged in.

## Refresh

On the GPU host (about 5 minutes without --replay; detached, with a log):

```
cd ~/vin-demand-lab/backend
setsid nohup .venv/bin/python -m demandlab.dealers.nightly > ~/logs/dealers_nightly.log 2>&1 < /dev/null &
```

This runs extract (a fresh warehouse snapshot), then profiles, recs, lots, briefs, and
finally the export to vin_central. It stops at the first failed step, and the export runs
only if every earlier step succeeded.

Options:
- `--replay` re-runs the 40-minute replay test, including neural training.
- `--snap DIR` reuses a snapshot.
- `--dry-run` prints the plan.

Nothing is scheduled. The Nest API reads the tables live, so no restart is needed.
