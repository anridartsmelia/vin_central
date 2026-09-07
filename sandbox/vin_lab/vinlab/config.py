"""Sandbox configuration, entirely from the environment.

ANTHROPIC_API_KEY is read by the SDK itself — we never pass it around or log it.
DATABASE_URL defaults to the local dev database.
"""
from __future__ import annotations

import os
from dataclasses import dataclass
from pathlib import Path

ROOT = Path(__file__).resolve().parent.parent

# Only Phase 1 rejects. Everything else routes to review.
MODEL = os.getenv("VINLAB_MODEL", "claude-opus-5")

# Rates for claude-opus-5, USD per million tokens. Used for cost reporting only.
PRICE_IN_PER_MTOK = 5.00
PRICE_OUT_PER_MTOK = 25.00


@dataclass(frozen=True)
class Settings:
    database_url: str
    model: str
    effort: str
    max_images: int
    downscale_px: int
    out_dir: Path

    @classmethod
    def from_env(cls) -> "Settings":
        return cls(
            database_url=os.getenv(
                "DATABASE_URL", "postgres://vin:vin@localhost:5432/vin_central"
            ),
            model=MODEL,
            # high is the sweet spot; "max" for damage estimates where being
            # wrong costs money.
            effort=os.getenv("VINLAB_EFFORT", "high"),
            max_images=int(os.getenv("VINLAB_MAX_IMAGES", "8")),
            downscale_px=int(os.getenv("VINLAB_DOWNSCALE_PX", "1024")),
            out_dir=Path(os.getenv("VINLAB_OUT", str(ROOT / "out"))),
        )

    def has_api_key(self) -> bool:
        """The SDK also accepts an `ant auth login` profile, so a missing env
        var is not proof there are no credentials — it just means we cannot
        tell before the first call."""
        return bool(os.getenv("ANTHROPIC_API_KEY") or os.getenv("ANTHROPIC_AUTH_TOKEN"))
