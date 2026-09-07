"""Anthropic client wrapper: one place for model, params and cost accounting."""
from __future__ import annotations

from dataclasses import dataclass, field
from typing import Any, TypeVar

import anthropic
from pydantic import BaseModel

from .config import PRICE_IN_PER_MTOK, PRICE_OUT_PER_MTOK, Settings

T = TypeVar("T", bound=BaseModel)


@dataclass
class Usage:
    calls: int = 0
    input_tokens: int = 0
    output_tokens: int = 0
    cache_read: int = 0
    cache_write: int = 0
    per_call: list[dict] = field(default_factory=list)

    def add(self, label: str, u: Any) -> None:
        self.calls += 1
        i, o = u.input_tokens, u.output_tokens
        cr = getattr(u, "cache_read_input_tokens", 0) or 0
        cw = getattr(u, "cache_creation_input_tokens", 0) or 0
        self.input_tokens += i
        self.output_tokens += o
        self.cache_read += cr
        self.cache_write += cw
        self.per_call.append(
            {"label": label, "in": i, "out": o, "cache_read": cr,
             "usd": round(i / 1e6 * PRICE_IN_PER_MTOK + o / 1e6 * PRICE_OUT_PER_MTOK, 4)}
        )

    @property
    def usd(self) -> float:
        return round(
            self.input_tokens / 1e6 * PRICE_IN_PER_MTOK
            + self.output_tokens / 1e6 * PRICE_OUT_PER_MTOK,
            4,
        )


class ClaudeClient:
    def __init__(self, cfg: Settings):
        self.cfg = cfg
        # Zero-arg constructor: resolves ANTHROPIC_API_KEY, ANTHROPIC_AUTH_TOKEN
        # or an `ant auth login` profile. The key never passes through our code.
        self.client = anthropic.Anthropic()
        self.usage = Usage()

    def parse(
        self,
        *,
        label: str,
        system: str,
        content: list[dict] | str,
        schema: type[T],
        effort: str | None = None,
        max_tokens: int = 16000,
    ) -> T:
        """One structured-output call. Returns a validated pydantic instance.

        Adaptive thinking is on (the default for Opus 5) and the system prompt
        carries a cache breakpoint, since it is identical across VINs.
        """
        response = self.client.messages.parse(
            model=self.cfg.model,
            max_tokens=max_tokens,
            system=[
                {
                    "type": "text",
                    "text": system,
                    # Stable prefix — same for every VIN, so it caches.
                    "cache_control": {"type": "ephemeral"},
                }
            ],
            thinking={"type": "adaptive"},
            output_config={"effort": effort or self.cfg.effort},
            messages=[{"role": "user", "content": content}],
            output_format=schema,
        )

        self.usage.add(label, response.usage)

        if response.stop_reason == "refusal":
            detail = getattr(response, "stop_details", None)
            raise RuntimeError(
                f"{label}: the model declined this request"
                + (f" ({detail.category})" if detail else "")
            )
        if response.parsed_output is None:
            raise RuntimeError(f"{label}: no structured output returned")
        return response.parsed_output
