"""Photos and documents — the two biggest token levers.

Images are downscaled before they ever reach the API (60-80% of vision tokens),
and CarFax PDFs are converted to markdown locally with MarkItDown rather than
being sent as documents.
"""
from __future__ import annotations

import base64
import io
import re
from dataclasses import dataclass
from pathlib import Path

import httpx
from PIL import Image


@dataclass
class Photo:
    url: str
    media_type: str
    b64: str
    width: int
    height: int
    kb: int


def _decode_ref(ref: str) -> Path | None:
    """CarFax rows store a driver-prefixed storage ref (`local:/path`,
    `gdrive:<id>`) or, for older rows, a bare path."""
    if not ref:
        return None
    m = re.match(r"^([a-z]+):(.+)$", ref, re.I)
    driver, target = (m.group(1).lower(), m.group(2)) if m else ("local", ref)
    if driver == "gdrive":
        return None  # sandbox reads the local filesystem only
    return Path(target)


def carfax_markdown(ref: str | None) -> tuple[str | None, str]:
    """Convert a stored CarFax PDF to markdown. Returns (markdown, note)."""
    if not ref:
        return None, "no CarFax report on file"
    path = _decode_ref(ref)
    if path is None:
        return None, "CarFax is in Google Drive; sandbox reads local files only"
    if not path.exists():
        # Paths written before the repo restructure point at vin-central/.
        moved = Path(str(path).replace("/vin-central/backend/", "/apps/backend/"))
        if moved.exists():
            path = moved
        else:
            return None, f"CarFax file missing on disk ({path.name})"
    try:
        import logging

        # pdfminer logs a FontBBox warning per embedded font — noise, not failure.
        for name in ("pdfminer", "pdfminer.pdffont", "pdfminer.pdfinterp"):
            logging.getLogger(name).setLevel(logging.ERROR)
        from markitdown import MarkItDown

        text = MarkItDown().convert(str(path)).text_content
    except Exception as e:  # noqa: BLE001 — a bad PDF must not kill the run
        return None, f"CarFax conversion failed: {e}"
    text = re.sub(r"\n{3,}", "\n\n", text).strip()
    return text, f"converted {path.name} ({len(text):,} chars of markdown)"


def fetch_photos(urls: list[str], limit: int, max_px: int,
                 timeout: float = 20.0) -> tuple[list[Photo], list[str]]:
    """Download, downscale and base64-encode up to `limit` photos.

    Returns (photos, notes). Failures are collected as notes rather than
    raised — partial photo coverage is a reportable fact, not an error.
    """
    photos: list[Photo] = []
    notes: list[str] = []
    if not urls:
        return photos, ["no photos available"]

    with httpx.Client(timeout=timeout, follow_redirects=True) as http:
        for url in urls:
            if len(photos) >= limit:
                break
            try:
                r = http.get(url)
                r.raise_for_status()
                img = Image.open(io.BytesIO(r.content))
                img = img.convert("RGB")
                # Thumbnail preserves aspect ratio and never upscales.
                img.thumbnail((max_px, max_px), Image.LANCZOS)
                buf = io.BytesIO()
                img.save(buf, format="JPEG", quality=82, optimize=True)
                data = buf.getvalue()
                photos.append(
                    Photo(
                        url=url,
                        media_type="image/jpeg",
                        b64=base64.standard_b64encode(data).decode(),
                        width=img.width,
                        height=img.height,
                        kb=len(data) // 1024,
                    )
                )
            except Exception as e:  # noqa: BLE001
                notes.append(f"{url.rsplit('/', 1)[-1]}: {type(e).__name__}")

    if len(urls) > len(photos):
        notes.append(f"used {len(photos)} of {len(urls)} available photos")
    return photos, notes


def image_blocks(photos: list[Photo]) -> list[dict]:
    """Anthropic image content blocks for the vision request."""
    return [
        {
            "type": "image",
            "source": {"type": "base64", "media_type": p.media_type, "data": p.b64},
        }
        for p in photos
    ]
