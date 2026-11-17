# Georgian terminology: the binding rules

Status: **approved as a draft** (D11). Written for P1.5 from `docs/ka-terms-review.md` (kept in
vin-demand-lab, written by WP11). A native Georgian speaker has not yet confirmed any of it. Until
one does, every rule below is binding for the engineers and every string that follows it still
carries the visible "draft translation" marker (section 8). Native review is the gate for a
production (non-demo) release, not for the cutover (D11, risk R7).

This document makes the review's rules **binding**: the unified app, the server text and the
registry (`model_cards.py`) all use one word per thing. It is the only place a term is decided. It
is read **before** any screen is ported (plan section 6), because a wrong word in the shared kit is
wrong in hundreds of places.

```
  who reads this              what they take from it
  --------------------------  ----------------------------------------------------------
  P2.9 web foundation         the ban list (section 4) as a check inside i18n:check
  P3.1 library change set     the server-text rules (section 6) and the three files to clean
  P3.6 to P3.10 screens       sections 2, 3 and 5 while converting each screen
  P3.12 review pack           sections 7 and 8: the sheet a native reader works through
```

## 1. The rules

| # | Rule | Source |
| --- | --- | --- |
| R1 | **One word per concept**, in both languages, in every file, on the server and in the registry. If two words exist for one thing, the one in section 3 wins and the other is on the ban list. | review, rules |
| R2 | **მეთოდი is a forecasting method; მოდელი is a car model** (Camry, Sonata) and nothing else. The single exception is `ენობრივი მოდელი` (language model, T19), the technology's own name. | T17, T18, T19 |
| R3 | An auction bid is **შეთავაზება**. Our recommended ceiling reads `შეთავაზება მაქსიმუმ $X` (T1); the number as a table row or term is `მაქსიმალური ფასი აუქციონზე` (T2). This holds in **server text too**. | T1 to T5, D3 of the review |
| R4 | Never glue a case suffix onto an inserted name or label (not `{name}-ს`). Use a label construction: `მეთოდი: {name}`, `მარკა: {make}`. A suffix after a **number or a date** is allowed (`2024-დან`, `5-ზე`, `{n}-თვიანი`): question Q7, default allowed. | review, rules; Q7 |
| R5 | Proper names stay in Latin script: VIN, Copart, IAAI, myauto.ge, N-HiTS, Chronos, TimesFM, Claude. | review, rules |
| R6 | **Polite register everywhere**: controls, new screens and long prose use `თქვენ` forms (`შეიყვანეთ`, `აირჩიეთ`, `შეეხეთ`). Informal forms (`მოძებნე`, `გაუშვი`, `შეგიძლია`) are defects, including in long explanations. This settles Q8 in the polite direction until the native reader says otherwise. | review rules; Q8 |
| R7 | **One word for car: მანქანა.** `ავტომობილი` is not used in interface text; `ავტო` appears only inside proper names (AutoHelperBot, myauto.ge). | new here, section 5.1 |
| R8 | The **grade** of a number (Solid, Rough, Guess, Not tested yet) and the AI's **confidence percentage** are two different things with two different words. See section 5.2. | plan section 6; new here |
| R9 | **One verdict per page.** `ვერდიქტი` / "verdict" is used only for the bid answer. The AI report is the **guarantee decision** (`საგარანტიო გადაწყვეტილება`), never a verdict. See section 5.3. | plan section 6; new here |
| R10 | **Dealer group is not body type.** `ჯგუფი` means a group of dealers only; `ძარის ტიპი` means sedan, SUV, hatchback only. The English word "segment" is never shown to a reader for either. See section 5.4. | plan section 6; T20 |
| R11 | **Server-composed Georgian sentences move to codes plus parameters.** The server sends English with `text_lang: "en"` and codes with vars; the client composes the Georgian from its own dictionary (answer-contract.md section 4). | plan section 6 |
| R12 | A string that no native speaker has confirmed is marked `// [native]` in its dictionary and shows the draft marker in the UI. The 1,054 existing `[native]` drafts stay flagged and are listed in Admin. | plan section 6; R7 |

## 2. How to use the table

Section 3 repeats T1 to T40 of the review with the review's exact Georgian. `check/validate.py`
(section 8 of its output) compares this table to the review character by character, so the two
cannot drift apart. The first column is the review's own id.

## 3. The 40 terms (T1 to T40)

| # | English on screen | Georgian | Concept |
| --- | --- | --- | --- |
| T1 | Bid up to $X | შეთავაზება მაქსიმუმ $X | the verdict: how much to offer |
| T2 | maximum bid | მაქსიმალური ფასი აუქციონზე | the number itself, as a row or term |
| T3 | live bid, current bid, last bid seen | (მიმდინარე) შეთავაზება; ბოლო ნანახი შეთავაზება | a bid somebody already placed on the lot |
| T4 | No bid | შეთავაზება არ არის | no bid for this car |
| T5 | What to bid | რამდენი შევთავაზოთ | heading of the bid sheet |
| T6 | Resale when it sells / resale at expected sale | გადაყიდვის ფასი გაყიდვისას / გადაყიდვის ფასი მოსალოდნელი გაყიდვისას | the resale figure the bid uses (the one canonical resale) |
| T7 | on arrival / if sold today / in 6 months | ჩამოსვლისას / დღეს რომ გაიყიდოს / ექვს თვეში | secondary points on the price path |
| T8 | Price formula (was "Price engine") | ფასის ფორმულა | the company's price engine |
| T9 | cost of getting it here | აქ ჩამოტანის ხარჯი | cost of shipping, customs, fees |
| T10 | cost of money / holding cost | ფულის ღირებულება / შენახვის ხარჯი | interest on the money while the car waits to sell |
| T11 | safety cushion | უსაფრთხოების მარაგი | the amount held back in case the car sells low (risk buffer) |
| T12 | repair contingency | შეკეთების რეზერვი | extra money on top of the repair estimate |
| T13 | your profit (margin) | თქვენი მოგება (მარჟა in technical text) | the margin the buyer keeps |
| T14 | typical profit | ტიპური მოგება | the middle profit outcome |
| T15 | chance of any profit | რაიმე მოგების შანსი | chance the deal makes any money |
| T16 | Price it | შეფასება | the "Price it" button |
| T17 | model | მოდელი | a car model (Camry, Sonata) |
| T18 | method | მეთოდი | a forecasting method |
| T19 | language model | ენობრივი მოდელი | the technology name for an LLM |
| T20 | body type (also "segment") | ძარის ტიპი | sedan, SUV, hatchback |
| T21 | time to sell | გაყიდვის ვადა | how long a car takes to sell |
| T22 | never sell | ვერასდროს გაიყიდება | a car that is never sold |
| T23 | rising / flat / falling | იზრდება / უცვლელია / ეცემა | direction of sales |
| T24 | we already know them / we forecast them too | უკვე ვიცით / მათაც ვაპროგნოზებთ | cars still to arrive |
| T25 | our car database | ჩვენი მანქანების ბაზა | the company's VIN database (vin-central) |
| T26 | saved copy | შენახული ასლი | a saved snapshot of the data |
| T27 | our training computer | ჩვენი სავარჯიშო კომპიუტერი | the GPU computer that trains the AI methods |
| T28 | overall error | საერთო ცდომილება | CRPS, the main score |
| T29 | typical miss | ტიპური აცდენა | MAPE / WAPE / median % miss |
| T30 | against repeating last month | ბოლო თვის გამეორებასთან შედარებით | MASE, "against naive" |
| T31 | 8 in 10 | 10-დან 8 | the 80% range |
| T32 | could not be told apart | ვერ განვასხვავეთ | overlapping intervals |
| T33 | Solid | მყარი | confidence, top level |
| T34 | Rough | მიახლოებითი | confidence, second level |
| T35 | Guess | ვარაუდი | confidence, third level |
| T36 | Not tested yet | ჯერ არ შემოწმებულა | confidence, untested |
| T37 | too close to call | ძნელი სათქმელია | a probability that cannot be called |
| T38 | not reliable here | აქ სანდო არ არის | a figure the screen will not stand behind |
| T39 | not estimated - the bid is optimistic | არ არის შეფასებული - მაქსიმალური ფასი ზედმეტად ოპტიმისტურია | holding cost not estimated |
| T40 | Car / Market / Signals / Learn | მანქანა / ბაზარი / სიგნალები / ახსნა | the four destinations |

Where each term appears today is in the review's column "where"; it is not repeated here so the two
files cannot disagree about it.

## 4. The ban list (retired words)

These words must not appear in any Georgian string, dictionary or server text. The P2.9
`i18n:check` gate is extended with this list (a case-insensitive substring test over every `ka`
dictionary and the Python text catalogue); P3.1 adds the same test to the library's tests.

| Retired | Use instead | Why | Seen today in |
| --- | --- | --- | --- |
| ფსონი, ფსონის, ფსონს, "დადება" for a bid | შეთავაზება; `მაქსიმალური ფასი აუქციონზე` for the number | a wager is not an offer (T1) | `phrases.py` (6 lines), `dealers/lots.py` (3), `vinprice/estimate.py` (1), vin-central `DealerProfile.tsx` (a bid label and a regex that rewrites it) |
| ბიდი | შეთავაზება | a loan word the review decided against (T1, Q1) | none found in any string; guard only |
| ფასის ძრავი | ფასის ფორმულა | ძრავი is also the car's engine (T8) | server prose in `phrases.py` (about six lines) |
| GPU სერვერი | ჩვენი სავარჯიშო კომპიუტერი (T27; see Q3) | plain words for a reader outside the company | comments in `model_cards.py` only (fixed by WP11); guard |
| რისკის რეზერვი | უსაფრთხოების მარაგი | "reserve" is already the repair contingency (T11, T12) | server prose in `phrases.py` line 105 (a live string) |
| მარტივთან შედარებით | ბოლო თვის გამეორებასთან შედარებით | said "the simple one" without saying which (T30) | comments only (`lib/ka.ts`, `model_cards.py`); guard |
| ტიპი as a lone label | ძარის ტიპი | ambiguous next to kinds of cars and methods (T20) | guard |
| მოდელი meaning a forecasting method ("AI მოდელები", "ყველა მოდელი" for methods) | მეთოდი | R2 | guard |
| ავტომობილი, ავტომობილები, ავტომობილის | მანქანა, მანქანები, მანქანის | R7 | vin-central `ui/strings.ts` (3 labels) and `lib/glossary.ts` (1) |
| ვერდიქტი for the AI report | საგარანტიო გადაწყვეტილება | R9 | vin-central `ui/modules.ts` (the module "Verdict" that shows the AI report) |
| The same word სანდოობა for both the grade and the AI percentage | see section 5.2 | R8 | `features/ai/labels.ts` and the Lab's `shared.ts` |

The test must allow the retired word inside a comment, inside this document and inside the review
(they explain the ban). It runs over string values only, never over comments.

## 5. Decisions the review did not make (new here, each marked for the native reader)

The review fixed 40 terms and asked ten questions. The unified app puts three vocabularies on one
screen for the first time, and four of those collisions are real in the code today. Each is decided
here so the port does not stall, and each is flagged for the native reader (section 7, Q11 to Q14).
The decision follows what is already in the code wherever possible.

### 5.1 One word for car (R7)

`მანქანა` is already the word in the navigation (T40), in T25 (`ჩვენი მანქანების ბაზა`) and in the
bulk of both apps. vin-central uses `ავტომობილი` in four labels (`Cars`, `Look up a car`, `Your
cars`, and one glossary sentence). Those four change. `ავტომობილი` is the formal word; the reader
should not see two registers for the same noun.

### 5.2 The grade and the AI percentage (R8)

Two different things carry the same Georgian word today:

| Thing | Where | Today | Decision |
| --- | --- | --- | --- |
| **Grade** of a number: Solid, Rough, Guess, Not tested yet (T33 to T36) | the Lab's `ConfidenceBadge`, every number sheet | `სანდოობა: {level}` | **keeps** `სანდოობა` as the label, with the four values მყარი, მიახლოებითი, ვარაუდი, ჯერ არ შემოწმებულა. It is on every number, so it moves least. |
| **Confidence percentage** the AI model reports for a finding (a damage item, a restoration sign) | vin-central `AssessmentReport.tsx`, label `Conf.` | `სანდოობა` | **changes** to `AI-ს დარწმუნებულობა` (header) and is always shown with a percent sign. |

The English side is split the same way: the grade is "Confidence" (kit `ConfidenceBadge`) and the
AI column becomes "AI certainty", so the English reader sees two words as well. The grade never
carries a percent sign and the AI figure never carries Solid or Rough.

### 5.3 Verdict and guarantee decision (R9)

| Thing | English | Georgian |
| --- | --- | --- |
| The bid answer for a car (`verdict` in the answer contract) | "Verdict" in headings that need a noun; the headline itself is the T1 sentence | the headline is `შეთავაზება მაქსიმუმ $X`; a heading that needs a noun uses `ვერდიქტი` |
| The AI purchase-guarantee report | "Guarantee decision" | `საგარანტიო გადაწყვეტილება` (already the report title in `features/ai/labels.ts`) |

vin-central's module list calls the AI report "Verdict" (`ui/modules.ts`, with the hint "the
decision, the doll confidence, and the headline"). That module is renamed "Guarantee decision" in
English and Georgian, so a Car page never shows two things called verdict. The words "doll" and
`კუკლა` are existing company vocabulary for the guarantee criteria and are not touched here.

### 5.4 Dealer group and body type (R10)

The code uses the English word "segment" for two unrelated things: the Lab's body-type segments
(sedan, SUV) and the dealers pipeline's dealer segments (clusters of dealers). The reader sees:

| Thing | English | Georgian |
| --- | --- | --- |
| a body type | "Body type" | `ძარის ტიპი` (T20) |
| a cluster of dealers, and the peers a dealer is compared with | "Dealer group" | `დილერთა ჯგუფი`, short form `ჯგუფი` only next to the word dealer or inside a dealers table |

"Segment" stays in code, route names and the API. It is never a label. The dealer page that links
to a car unit (`#/market/model/<unit_key>`) uses `მოდელი` and `ძარის ტიპი` for the car, never
`ჯგუფი`.

## 6. Server text

1. **The server never writes the reader's Georgian.** Responses carry English text with
   `text_lang: "en"` and stable codes with `vars` (answer-contract.md section 4). The client has one
   template per code in its own dictionary, where this document applies and where the
   `i18n:check` gate runs.
2. Until P3.1 lands, the library still composes some Georgian itself. P3.1 removes it from
   `phrases.py`, `dealers/lots.py` and `vinprice/estimate.py` (the lines in section 4), and moves the
   remaining sentences to codes plus parameters.
3. The registry (`model_cards.py`: 65 cards, 61 terms, ka and en) is the one source of explanations.
   Its Georgian follows sections 1 and 3, and the 18 vin-central trade terms and the AI-report
   vocabulary added to it in P3.1 follow them as well.
4. A server-supplied Georgian string that reaches the client anyway is shown with the draft marker
   and listed in Admin, never silently accepted.

## 7. Open questions for the native reader

The review's ten questions stand unchanged, with the **default that holds until they are answered**.
Q11 to Q14 are new, from section 5.

| Q | Question | Default until answered |
| --- | --- | --- |
| Q1 | Does the trade say ფსონი, ბიდი or შეთავაზება for a Copart bid? | შეთავაზება |
| Q2 | Is `შენახვის ხარჯი` (holding cost, T10) read as a storage fee? Alternatives: ფულის გაყინვის ხარჯი, კაპიტალის ღირებულება | as T10 |
| Q3 | Is `ჩვენი სავარჯიშო კომპიუტერი` (T27) clear, or is საწვრთნელი კომპიუტერი better? | as T27 |
| Q4 | Is `მიახლოებითი` (T34) strong enough as a warning? | as T34 |
| Q5 | Is `ენობრივი მოდელი` (T19) natural next to car models? | as T19 |
| Q6 | Is `ახსნა` (T40) right for the Learn tab? Alternatives: სწავლა, გზამკვლევი | as T40 |
| Q7 | Is a suffix after a number or date fine (`2024-დან`)? | allowed (R4) |
| Q8 | Polite form in all prose, or informal in long explanations? | polite everywhere (R6) |
| Q9 | Is the short `ძარა` fine inside a list of inputs? | allowed in lists only |
| Q10 | Is `მოდელი და თაობა` clearer than `მოდელი` for a forecast unit? | as in the registry |
| Q11 | Is `AI-ს დარწმუნებულობა` the right label for the AI's percentage, next to the grade label `სანდოობა`? | section 5.2 |
| Q12 | Is `საგარანტიო გადაწყვეტილება` the right name for the AI report, and `ვერდიქტი` right for the bid answer? | section 5.3 |
| Q13 | Is `დილერთა ჯგუფი` clear as "a cluster of dealers", distinct from `ძარის ტიპი`? | section 5.4 |
| Q14 | Is `მანქანა` the word every reader expects, with `ავტომობილი` retired? | section 5.1 |

## 8. Enforcement and change control

- **Draft marker.** Until the native reader signs off, every `[native]` string shows the visible
  draft marker; Admin lists them (P3.9, from the P3.12 sheet).
- **Changing a term.** Edit the table in section 3 **and** every file in the review's "where"
  column in the same change, then rerun `check/validate.py` (its section 8 fails when this document
  and the review disagree, so the review is updated in the same change). One word per thing: a term
  is never changed in one place only.
- **Gates.** `i18n:check` (keys and the ban list, P2.9), `tips:check` (every number has an
  explanation, P3.6 to P3.10), and the Python text test (P3.1).
- **Not covered here.** Spelling and grammar of the 1,054 drafts: that is the native reader's pass
  (P6.6), not this document's.
