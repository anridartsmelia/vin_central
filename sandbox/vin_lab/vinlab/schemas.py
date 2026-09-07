"""Structured output schemas.

Every Claude call in this sandbox returns one of these. Nothing is parsed out
of free text, and the enums keep the vocabulary stable across runs so the same
part never gets three different names.
"""
from __future__ import annotations

from enum import Enum

from pydantic import BaseModel, Field


# --------------------------------------------------------------- guarantee

class Verdict(str, Enum):
    REJECTED = "REJECTED"
    ELIGIBLE = "ELIGIBLE"
    ELIGIBLE_DOLL_RISK = "ELIGIBLE_DOLL_RISK"


class DollSignal(BaseModel):
    criterion: str = Field(description="Which of the five doll criteria this maps to")
    triggered: bool
    evidence: str = Field(description="The specific data that supports this, or why not")


class GuaranteeAssessment(BaseModel):
    verdict: Verdict
    reason_codes: list[str] = Field(
        description="Machine-readable codes, e.g. FLOOD_DAMAGE, HIGH_MILEAGE, DOLL_CANDIDATE"
    )
    canonical_damage: list[str] = Field(
        description="Raw damage strings normalised to canonical codes"
    )
    doll_signals: list[DollSignal]
    doll_confidence: float = Field(ge=0.0, le=1.0)
    data_gaps: list[str] = Field(
        description="What was missing and how it limits this assessment"
    )
    reasoning_en: str
    reasoning_ka: str = Field(description="The same explanation in Georgian")
    recommended_action: str


# ------------------------------------------------------------------ damage

class DamageType(str, Enum):
    CRACKED = "CRACKED"
    DENTED = "DENTED"
    SCRATCHED = "SCRATCHED"
    TORN = "TORN"
    MISSING = "MISSING"
    DEFORMED = "DEFORMED"
    SHATTERED = "SHATTERED"
    BURNED = "BURNED"
    CORRODED = "CORRODED"
    MISALIGNED = "MISALIGNED"
    PAINT_DAMAGE = "PAINT_DAMAGE"


class Severity(str, Enum):
    MINOR = "minor"
    MODERATE = "moderate"
    SEVERE = "severe"


class Operation(str, Enum):
    REPAIR = "repair"
    REPLACE = "replace"
    BLEND = "blend"
    INSPECT = "inspect"


class DamageFinding(BaseModel):
    part: str = Field(
        description="Component name in UPPER_SNAKE_CASE, e.g. FRONT_BUMPER_COVER"
    )
    damage: DamageType
    severity: Severity
    operation: Operation
    confidence: float = Field(ge=0.0, le=1.0)
    evidence: str = Field(description="What in the photo shows this")
    photo_index: int = Field(description="0-based index of the clearest photo")


class RestorationSign(BaseModel):
    sign: str = Field(description="e.g. panel gap, paint mismatch, overspray")
    location: str
    confidence: float = Field(ge=0.0, le=1.0)
    note: str


class DamageAssessment(BaseModel):
    views_covered: list[str] = Field(description="e.g. front, left, rear, interior")
    views_missing: list[str] = Field(
        description="Angles needed for a complete assessment but not photographed"
    )
    findings: list[DamageFinding]
    restoration_signs: list[RestorationSign] = Field(
        description="Evidence of prior repair — feeds the doll assessment"
    )
    implied_parts: list[str] = Field(
        description="Parts likely needed but not directly visible, e.g. clips, absorber"
    )
    hidden_damage_risk: Severity
    hidden_damage_note: str
    overall_condition: str
    # No prices anywhere: the model identifies damage, a pricing table costs it.
    assessment_note: str = Field(
        description="Caveats — photo quality, angles, anything not assessable"
    )
