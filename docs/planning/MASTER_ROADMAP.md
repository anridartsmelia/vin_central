# VIN Intelligence Platform — Master Roadmap & Strategic Overview

**Audience:** Company leadership, business stakeholders
**Scope:** Consolidates Phase 1 (data platform) and Phase 2 (automated buying pipeline) into
one strategic narrative — what we're building, why, how AI is being adopted responsibly, and
what success looks like.

---

## 1. Executive Vision

The company is the largest auto importer in the region. Sourcing decisions today depend on
manual research: someone finds an auction listing, digs up whatever history and market data
they can, estimates repair and shipping cost, and judges whether a car is worth buying. That
process doesn't scale with volume, is inconsistent between people, and leaves money and risk
on the table that a systematic approach would catch.

**The VIN Intelligence Platform turns that manual process into a governed, auditable, largely
automated pipeline — while keeping a human decision-maker as the final authority on every
purchase.** It is an internal capability, not a product sold externally. Its value is
operational: more cars evaluated, more consistently, at lower research cost per car, with a
system that gets measurably better at predicting outcomes the longer it runs.

This is being built in two integrated phases, described below, on a shared foundation.

## 2. What the System Does

**Phase 1 — Data Platform.** For any vehicle (by VIN), the system automatically gathers every
available fact — commercial and government vehicle history, and web-scraped auction/
marketplace/dealer data including photos — into one shared record. It gives inspection
experts a full raw data view, an AI-generated condition report, and a chat assistant that
answers questions strictly grounded in that vehicle's own data, with every claim traceable to
its source.

**Phase 2 — Automated Buying Pipeline.** Built on top of Phase 1's data platform, the system
watches auctions (starting with Copart) for vehicles matching the company's sourcing criteria,
researches each candidate, produces two independent opinions on whether it's worth buying (a
strict rule-based check and an AI assessment that includes visual photo analysis), reconciles
them, prices the deal (repair, shipping, margin, forecasted resale value), and sets aside an
internal risk buffer sized to how confident the assessment is. A human expert reviews the
recommendation and is the only one who ever executes an actual purchase. After a car arrives,
its real condition is recorded and compared against what was predicted — this is what allows
the system to keep improving.

## 3. AI Strategy — Adopted Responsibly, With a Governed Exit Plan

Every AI-driven judgment in this platform — condition reports, chat answers, market
forecasting, and photo-based damage assessment — starts on **Claude, Anthropic's AI model
suite.** This is the fastest, highest-quality path to a working system: no infrastructure to
build or operate, best-in-class reasoning and vision capability, and enterprise-grade
reliability appropriate for a system the business will depend on operationally.

**This is a deliberate, monitored choice — not a permanent, unexamined dependency.** The
platform is architected from day one so that if outcomes don't hold up — cost that doesn't
scale sensibly with volume, quality that falls short, an unacceptable dependency on a single
outside vendor for decision-critical work, or a future requirement that vehicle data never
leave company infrastructure — **the company can pivot to running its own AI models in-house,
entirely on company hardware, without rebuilding the platform.** That self-hosted path is
already designed and will be kept functional and reviewed on a regular cadence, specifically
so it's a real, ready option and not a theoretical one if the day comes to use it.

In short: **best available AI now, full independence available on demand.** This is the same
posture a well-run technology organization takes toward any critical vendor — adopt the best
tool, but never let the business become unable to walk away from it.

## 4. Why This Design

- **Cost discipline at scale.** At the volume this company operates (thousands of auction
  listings evaluated per day in Phase 2), evaluating every listing with paid data and AI calls
  would be wasteful. The pipeline is staged so cheap, free filtering happens first, and money
  is spent only on candidates worth the deeper research.
- **Two independent opinions, not one.** A pure rules system misses nuance; a pure AI system
  can be inconsistent. Running both, and routing disagreements to a human, means expert
  attention goes exactly where it's needed — the genuinely uncertain cases — instead of
  everywhere or nowhere.
- **Human authority is never removed.** No car is purchased without a person approving it.
  The system's role is to do research and math at a volume no team could match manually, not
  to replace the buying decision.
- **The system is designed to improve itself.** Every purchase outcome recorded after a car
  arrives feeds back into the platform, so prediction accuracy — and the internal risk-reserve
  sizing — gets better with real operating history, not just at launch.
- **One platform, not two.** Phase 2 is built entirely on top of the Phase 1 data
  infrastructure — same data store, same expert team, same AI service layer. There is no
  duplicated system to maintain.

## 5. Roadmap

| Phase | Focus | Outcome |
|---|---|---|
| **Phase 1** | Data platform + expert tooling | Any VIN can be researched end-to-end automatically; experts get a full dossier, an AI report, and a grounded chat assistant |
| **Phase 2** | Automated buying pipeline | Auctions are watched continuously; candidates are researched, priced, and risk-assessed automatically; experts review recommendations instead of starting research from zero |
| **Future (not yet scoped)** | Deeper automation | Candidates include: automated bidding within human-approved limits, dedicated computer-vision damage detection (vs. today's AI vision assessment), expanded auction/source coverage, predictive model trained directly on accumulated outcome data |

## 6. Risk Management Summary

| Risk | Business exposure | How it's managed |
|---|---|---|
| Dependence on a single AI vendor | Operational continuity of a decision-critical system | Governed contingency plan to self-hosted AI, reviewed on a fixed schedule, activatable without a platform rebuild (§3) |
| Cost scaling with volume | AI/data spend could grow faster than value at high volume | Staged cost-controlled pipeline; spend caps enforced in code, not just policy; cost is a standing leadership metric |
| Buying a car that turns out worse than assessed | Direct financial loss on that purchase | Internal risk reserve sized to assessment confidence; human review on every purchase; outcome tracking feeds continuous recalibration |
| Early-stage rule/AI miscalibration | Both false rejects (missed good deals) and false accepts (bad purchases) while the system is new | Every disagreement between the rules check and the AI check is routed to a human before any recommendation is finalized |
| Single-server infrastructure | Downtime risk to an operationally-relied-on system | Flagged as a priority to address before Phase 2 reaches full production volume |

## 7. Governance & Decision Rights

- **Purchase authority:** always human. The system recommends; it never executes a bid or
  spends company money on its own.
- **Sourcing criteria and rule thresholds:** owned by business/sourcing leadership, managed
  through an admin interface — not a standing engineering request queue.
- **AI vendor strategy:** the Claude-first / self-hosted-contingency decision (§3) should be
  reviewed on a regular cadence by engineering and business leadership together, using the
  cost and quality metrics defined in the technical architecture as the evidence base.
- **Risk reserve sizing and claims:** reserve amounts are system-calculated from confidence
  scoring; actual claims (when a purchase underperforms its assessment) should have a defined
  internal approval step, tracked for audit and for feeding back into recalibration.

## 8. What Success Looks Like

- More vehicles evaluated per day than manual research could ever cover, at a controlled and
  predictable cost per evaluation
- Fewer surprises on arrival — the gap between predicted and actual condition should narrow
  measurably over time as outcome data accumulates
- Expert time shifted from broad manual research toward the genuinely uncertain,
  high-judgment cases where it matters most
- A clean, auditable record of every recommendation, every human decision, and every outcome
  — supporting both operational improvement and accountability
- A real, tested ability to bring AI capability fully in-house if the business ever needs to,
  without disruption to how the platform operates

## 9. Decisions Needed From Leadership

- Sign-off on the Claude-first AI strategy and the specific trigger conditions for reviewing
  the self-hosted contingency plan (see technical architecture §4.2)
- Concrete sourcing criteria (makes/models/years/price ranges) to configure auction discovery
- Budget/threshold for AI and data-acquisition spend caps
- Priority and timeline for second-server infrastructure (reliability investment)
- Formal recovery-time expectations if the platform goes down (currently undefined)
