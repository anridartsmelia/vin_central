"""Render assessments to markdown.

Facts come from the profile; only the narrative sections come from the model.
That split is deliberate — see docs/architecture/AI_ARCHITECTURE.md §10.
"""
from __future__ import annotations

from datetime import datetime, timezone

from .claude import Usage
from .media import Photo
from .profile import VehicleProfile
from .schemas import DamageAssessment, GuaranteeAssessment, Verdict

VERDICT_KA = {
    Verdict.REJECTED: "არ გაიცემა გარანტია",
    Verdict.ELIGIBLE: "გარანტია გაიცემა",
    Verdict.ELIGIBLE_DOLL_RISK: "გარანტია გაიცემა — კუკლის რისკი",
}


def _fmt(v) -> str:
    return "—" if v in (None, "", []) else str(v)


def guarantee_md(p: VehicleProfile, a: GuaranteeAssessment, model: str) -> str:
    L: list[str] = []
    L.append(f"# Guarantee assessment — {p.name}")
    L.append("")
    L.append(f"## {a.verdict.value}  ·  {VERDICT_KA[a.verdict]}")
    L.append("")
    if a.reason_codes:
        L.append("**Reason codes:** " + ", ".join(f"`{c}`" for c in a.reason_codes))
    if a.verdict is not Verdict.REJECTED:
        L.append(f"**Doll confidence:** {a.doll_confidence:.0%}")
    L.append("")

    L.append("## 1 · Vehicle")
    L.append("")
    L.append("| Field | Value | |")
    L.append("| --- | --- | --- |")
    L.append(f"| VIN | `{p.vin}` | |")
    L.append(f"| Vehicle | {p.name} | |")
    L.append(f"| Odometer | {_fmt(p.odometer_raw)} | {_fmt(p.odometer_miles)} mi |")
    L.append(f"| Damage (raw) | {_fmt(', '.join(p.damage_raw))} | |")
    L.append(f"| Damage (canonical) | {_fmt(', '.join(a.canonical_damage))} | model-normalised |")
    L.append(f"| Title codes | {_fmt(', '.join(p.title_codes))} | |")
    L.append("")

    L.append("## 2 · Doll signals")
    L.append("")
    if a.doll_signals:
        L.append("| | Criterion | Evidence |")
        L.append("| --- | --- | --- |")
        for s in a.doll_signals:
            L.append(f"| {'⚑' if s.triggered else '·'} | {s.criterion} | {s.evidence} |")
    else:
        L.append("_No doll signals evaluated._")
    L.append("")

    L.append("## 3 · Data coverage")
    L.append("")
    L.append(f"Sources held: {p.coverage()}")
    L.append("")
    if a.data_gaps:
        L.append("**Gaps that limit this assessment:**")
        L.extend(f"- {g}" for g in a.data_gaps)
    else:
        L.append("No material gaps reported.")
    L.append("")

    L.append("## 4 · Reasoning")
    L.append("")
    L.append(a.reasoning_en)
    L.append("")
    L.append("### ქართულად")
    L.append("")
    L.append(a.reasoning_ka)
    L.append("")
    L.append("## 5 · Recommended action")
    L.append("")
    L.append(a.recommended_action)
    L.append("")
    L.append("---")
    L.append(f"_Model {model} · generated {datetime.now(timezone.utc):%Y-%m-%d %H:%M UTC}_")
    return "\n".join(L)


def damage_md(
    p: VehicleProfile, d: DamageAssessment, photos: list[Photo],
    photo_notes: list[str], model: str,
) -> str:
    L: list[str] = []
    L.append(f"# Damage analysis — {p.name}")
    L.append("")
    L.append(f"**VIN** `{p.vin}` · **{len(photos)} photo(s) analysed** · "
             f"hidden-damage risk: **{d.hidden_damage_risk.value}**")
    L.append("")
    L.append(f"> {d.overall_condition}")
    L.append("")

    L.append("## 1 · Findings")
    L.append("")
    if d.findings:
        L.append("| Part | Damage | Severity | Operation | Conf. | Photo | Evidence |")
        L.append("| --- | --- | --- | --- | --- | --- | --- |")
        for f in d.findings:
            L.append(
                f"| `{f.part}` | {f.damage.value} | {f.severity.value} | "
                f"**{f.operation.value}** | {f.confidence:.0%} | #{f.photo_index} | {f.evidence} |"
            )
    else:
        L.append("_No visible damage identified._")
    L.append("")

    L.append("## 2 · Parts implied but not visible")
    L.append("")
    if d.implied_parts:
        L.extend(f"- `{x}`" for x in d.implied_parts)
        L.append("")
        L.append("_A parts-derivation table turns these into line items; pricing is a "
                 "database lookup, never a model output._")
    else:
        L.append("_None._")
    L.append("")

    L.append("## 3 · Signs of prior repair")
    L.append("")
    if d.restoration_signs:
        L.append("| Sign | Location | Conf. | Note |")
        L.append("| --- | --- | --- | --- |")
        for s in d.restoration_signs:
            L.append(f"| {s.sign} | {s.location} | {s.confidence:.0%} | {s.note} |")
        L.append("")
        L.append("_These feed the doll assessment in the guarantee report._")
    else:
        L.append("_No restoration indicators visible._")
    L.append("")

    L.append("## 4 · Hidden damage")
    L.append("")
    L.append(f"**Risk: {d.hidden_damage_risk.value}** — {d.hidden_damage_note}")
    L.append("")

    L.append("## 5 · Photo coverage")
    L.append("")
    L.append(f"**Covered:** {_fmt(', '.join(d.views_covered))}")
    L.append("")
    L.append(f"**Missing:** {_fmt(', '.join(d.views_missing))}")
    if photo_notes:
        L.append("")
        L.extend(f"- {n}" for n in photo_notes)
    L.append("")
    L.append(f"_{d.assessment_note}_")
    L.append("")
    L.append("---")
    L.append(f"_Model {model} · generated {datetime.now(timezone.utc):%Y-%m-%d %H:%M UTC}_")
    return "\n".join(L)


def usage_md(u: Usage) -> str:
    L = ["| Call | In | Out | Cached | USD |", "| --- | --- | --- | --- | --- |"]
    for c in u.per_call:
        L.append(f"| {c['label']} | {c['in']:,} | {c['out']:,} | {c['cache_read']:,} | ${c['usd']:.4f} |")
    L.append(f"| **total** | **{u.input_tokens:,}** | **{u.output_tokens:,}** | "
             f"**{u.cache_read:,}** | **${u.usd:.4f}** |")
    return "\n".join(L)
