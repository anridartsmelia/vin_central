"""The two reports.

Both follow the same rule as the production design: facts are rendered from the
profile, only the narrative comes from the model, and no price is ever produced
by Claude.
"""
from __future__ import annotations

from .claude import ClaudeClient
from .media import Photo, image_blocks
from .profile import VehicleProfile, profile_json
from .schemas import DamageAssessment, GuaranteeAssessment

# --------------------------------------------------------------------------
# Policy text. In production this is generated from the versioned ruleset;
# here it is inline so it can be edited and re-run in seconds.
# --------------------------------------------------------------------------
GUARANTEE_POLICY = """\
NO GUARANTEE is given when the vehicle shows any of:
  vandalism · flood/submerged · obvious mechanical damage · burned ·
  obvious engine damage · obvious transmission damage · heavily stripped ·
  rollover
Mileage limit: reject at 150,000+ miles. Toyota (and Lexus): reject at 200,000+.

DOLL (კუკლა) — a car that looks clean but is suspect. Any of:
  1. Many damage events in its history
  2. Sold to an insurer, then bought from the insurer by a dealer
  3. Sold at auction in other years as well
  4. A dealer is selling it, no damage is noted, and it is at an insurance auction
  5. History is clean, but it visibly looks restored — uneven panel gaps,
     poor respray, parts not sitting correctly

IMPORTANT: 'normal wear' and 'minor dent/scratches' at a salvage auction are
DOLL INDICATORS, not automatic rejections — a damage-free car at a salvage
auction is exactly the suspicious pattern. Treat them as ELIGIBLE_DOLL_RISK
unless another rule rejects the car outright.
"""

GUARANTEE_SYSTEM = f"""\
You assess used vehicles for a Georgian auto-import business that decides
whether to offer a purchase guarantee. You are given a structured profile
assembled from auction records, sale history, decoded specs and (when
available) a CarFax report.

{GUARANTEE_POLICY}

Rules for your output:
- Apply the policy exactly. Do not invent criteria.
- Cite the specific field that drives each conclusion. If a conclusion rests on
  data you were not given, say so in data_gaps instead of assuming.
- Never state a monetary value. You are not pricing anything.
- reasoning_ka must be natural Georgian for a non-technical colleague, not a
  transliteration of the English.
- Odometer readings can be rolled back; if history contradicts the reading, say so.
"""

DAMAGE_SYSTEM = """\
You are a vehicle damage assessor working from auction photographs for a
Georgian auto-import business.

Identify visible damage and evidence of prior repair. For each finding, name
the specific component, what is wrong with it, how severe it is, and which
photo shows it.

Rules:
- Report only what is actually visible. Absence of evidence is not evidence of
  absence — record angles you could not see in views_missing.
- Use UPPER_SNAKE_CASE component names (FRONT_BUMPER_COVER, LEFT_FENDER,
  WINDSHIELD, HEADLAMP_ASSEMBLY_LEFT, ...). Be consistent.
- implied_parts is for components that a competent estimator knows are needed
  but which are not visible in the photos — clips, absorbers, brackets, a clock
  spring behind a deployed airbag.
- restoration_signs feeds a separate 'is this car secretly rebuilt' assessment.
  Look for inconsistent panel gaps, paint texture or colour differing between
  adjacent panels, overspray on trim or rubber seals, mismatched fasteners,
  replaced-part markings.
- NEVER estimate a price, a cost, or labour hours. A pricing table does that.
  Your job ends at identifying parts and operations.
- Give an honest confidence per finding. A blurry or distant photo means low
  confidence, and saying so is more useful than a confident guess.
"""


def assess_guarantee(
    claude: ClaudeClient, profile: VehicleProfile
) -> GuaranteeAssessment:
    """Report 1 — eligibility plus doll assessment."""
    parts: list[dict] = [
        {
            "type": "text",
            "text": (
                "Assess this vehicle for guarantee eligibility.\n\n"
                "=== VEHICLE PROFILE ===\n" + profile_json(profile)
            ),
        }
    ]
    if profile.carfax_markdown:
        # Markdown, not the PDF — a fraction of the tokens.
        parts.append(
            {
                "type": "text",
                "text": "=== CARFAX REPORT (converted to markdown) ===\n"
                + profile.carfax_markdown,
            }
        )
    else:
        parts.append(
            {"type": "text", "text": "=== CARFAX ===\nNot available for this VIN."}
        )

    return claude.parse(
        label="guarantee",
        system=GUARANTEE_SYSTEM,
        content=parts,
        schema=GuaranteeAssessment,
    )


def assess_damage(
    claude: ClaudeClient, profile: VehicleProfile, photos: list[Photo]
) -> DamageAssessment:
    """Report 2 — image analytics for damage and repair scope."""
    if not photos:
        raise RuntimeError("no photos available for damage analysis")

    parts: list[dict] = [
        {
            "type": "text",
            "text": (
                f"Assess visible damage on this {profile.name} (VIN {profile.vin}).\n"
                f"Auction records list the damage as: "
                f"{', '.join(profile.damage_raw) or 'not stated'}.\n"
                f"Odometer: {profile.odometer_raw or 'unknown'}.\n\n"
                f"{len(photos)} photographs follow, in order (index 0 first)."
            ),
        }
    ]
    parts.extend(image_blocks(photos))
    parts.append(
        {
            "type": "text",
            "text": (
                "Produce the structured assessment. Remember: no prices, and be "
                "explicit about what the photos do not show."
            ),
        }
    )

    return claude.parse(
        label="damage",
        system=DAMAGE_SYSTEM,
        content=parts,
        schema=DamageAssessment,
        # Being wrong here has a downstream cost, so spend more thinking.
        effort="max",
        # effort=max spends heavily on thinking before the JSON is emitted;
        # 16k truncated mid-object on a real 8-photo run. Still well inside
        # the SDK's 10-minute default timeout, so no streaming needed.
        max_tokens=32000,
    )
