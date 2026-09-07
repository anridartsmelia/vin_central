#!/usr/bin/env python
"""vin-lab — interactive sandbox for the VIN Central AI phase.

    ./run.sh                       interactive: type a VIN, get two reports
    ./run.sh 1GKS1FKT7NR214765     one-shot
    ./run.sh --profile-only VIN    gather sources, print the profile, no API calls
    ./run.sh --list                VINs in the database with the most sources

Environment:
    ANTHROPIC_API_KEY   read by the SDK itself
    DATABASE_URL        default postgres://vin:vin@localhost:5432/vin_central
    VINLAB_MAX_IMAGES   photos sent to the vision call (default 8)
    VINLAB_EFFORT       low|medium|high|xhigh|max  (default high)
"""
from __future__ import annotations

import argparse
import sys
from datetime import datetime, timezone
import traceback
from pathlib import Path

import anthropic
import psycopg

sys.path.insert(0, str(Path(__file__).resolve().parent))

from vinlab.claude import ClaudeClient          # noqa: E402
from vinlab.config import Settings              # noqa: E402
from vinlab.media import carfax_markdown, fetch_photos  # noqa: E402
from vinlab.profile import gather, profile_json  # noqa: E402
from vinlab.render import damage_md, guarantee_md, usage_md  # noqa: E402
from vinlab.reports import assess_damage, assess_guarantee   # noqa: E402
from vinlab import pdf as pdfgen                             # noqa: E402
from vinlab import store                                     # noqa: E402

DIM, BOLD, GREEN, RED, YELLOW, RESET = (
    "\033[2m", "\033[1m", "\033[32m", "\033[31m", "\033[33m", "\033[0m"
)


def step(n: int, total: int, msg: str) -> None:
    print(f"{DIM}[{n}/{total}]{RESET} {msg}", flush=True)


def explain_api_error(e: Exception) -> str:
    """Most-specific first — a single broad handler would lose the distinction
    between 'fix your key' and 'wait and retry'."""
    if isinstance(e, anthropic.AuthenticationError):
        return ("API key rejected. Check ANTHROPIC_API_KEY in .env — it should "
                "start with 'sk-ant-' and have no surrounding quotes.")
    if isinstance(e, anthropic.PermissionDeniedError):
        return "The key is valid but lacks access to this model."
    if isinstance(e, anthropic.NotFoundError):
        return (f"Model '{Settings.from_env().model}' not found. Check "
                "VINLAB_MODEL in .env.")
    if isinstance(e, anthropic.RateLimitError):
        retry = e.response.headers.get("retry-after", "60") if e.response else "60"
        return f"Rate limited. Retry in about {retry}s, or lower VINLAB_MAX_IMAGES."
    if isinstance(e, anthropic.BadRequestError):
        return f"Request rejected: {e.message}"
    if isinstance(e, anthropic.APIConnectionError):
        return "Could not reach the API — check your network."
    if isinstance(e, anthropic.APIStatusError):
        if e.status_code >= 500:
            return f"Anthropic server error ({e.status_code}). Retry shortly."
        return f"API error {e.status_code}: {e.message}"
    return f"{type(e).__name__}: {e}"


def list_vins(cfg: Settings, limit: int = 15) -> None:
    sql = """
      SELECT v.vin, v.year, v.make, v.model,
             (SELECT count(*) FROM apiauctions_records a WHERE a.vin=v.vin) apia,
             (SELECT count(*) FROM carfax_reports f WHERE f.vin=v.vin) cfx,
             (SELECT count(*) FROM vehicle_attributes t WHERE t.vin=v.vin) attrs
        FROM vehicles v
       WHERE EXISTS (SELECT 1 FROM apiauctions_records a WHERE a.vin=v.vin)
       ORDER BY attrs DESC LIMIT %s"""
    with psycopg.connect(cfg.database_url) as conn:
        rows = conn.execute(sql, (limit,)).fetchall()
    print(f"\n{BOLD}VINs with the richest data{RESET}\n")
    print(f"  {'VIN':<20} {'vehicle':<30} {'sales':>6} {'carfax':>7} {'attrs':>6}")
    for vin, yr, mk, md, apia, cfx, attrs in rows:
        name = f"{yr or ''} {mk or ''} {md or ''}".strip()[:30]
        print(f"  {vin:<20} {name:<30} {apia:>6} {cfx:>7} {attrs:>6}")
    print()


def run_vin(vin: str, cfg: Settings, *, profile_only: bool = False,
            opts_pdf: bool = False) -> int:
    total = 2 if profile_only else 5
    print(f"\n{BOLD}── {vin}{RESET}")

    step(1, total, "gathering sources…")
    try:
        p = gather(vin, cfg.database_url)
    except psycopg.Error as e:
        print(f"{RED}database error: {e}{RESET}")
        return 1
    if not any(s.present for s in p.sources):
        print(f"{RED}no data for this VIN — try --list{RESET}")
        return 1
    print(f"      {p.name}")
    print(f"      {p.coverage()}")

    step(2, total, "reading CarFax…")
    p.carfax_markdown, cf_note = carfax_markdown(p.carfax_ref)
    print(f"      {cf_note}")

    if profile_only:
        print(f"\n{profile_json(p)}\n")
        return 0

    out, run_id = store.new_run_dir(cfg.out_dir, vin)
    claude = ClaudeClient(cfg)

    step(3, total, f"guarantee assessment ({cfg.model}, effort={cfg.effort})…")
    try:
        g = assess_guarantee(claude, p)
    except anthropic.APIError as e:
        print(f"      {RED}{explain_api_error(e)}{RESET}")
        return 1
    colour = {"REJECTED": RED, "ELIGIBLE": GREEN}.get(g.verdict.value, YELLOW)
    print(f"      {colour}{BOLD}{g.verdict.value}{RESET}"
          f"  {', '.join(g.reason_codes) or '—'}")
    (out / "guarantee.md").write_text(guarantee_md(p, g, cfg.model))

    step(4, total, f"downloading + downscaling photos (max {cfg.max_images})…")
    photos, notes = fetch_photos(p.photo_urls, cfg.max_images, cfg.downscale_px)
    if photos:
        avg = sum(x.kb for x in photos) // len(photos)
        print(f"      {len(photos)} photo(s), ~{avg} KB each at {cfg.downscale_px}px")
    for n in notes:
        print(f"      {DIM}{n}{RESET}")

    if photos:
        step(5, total, "damage analysis (effort=max)…")
        try:
            d = assess_damage(claude, p, photos)
        except anthropic.APIError as e:
            # The guarantee report already succeeded — keep it rather than
            # failing the whole run.
            print(f"      {RED}{explain_api_error(e)}{RESET}")
            print(f"      {DIM}guarantee.md was still written{RESET}")
            d = None
        if d is not None:
            print(f"      {len(d.findings)} finding(s), "
                  f"{len(d.restoration_signs)} restoration sign(s), "
                  f"hidden-damage risk {d.hidden_damage_risk.value}")
            (out / "damage.md").write_text(damage_md(p, d, photos, notes, cfg.model))
    else:
        d = None
        step(5, total, f"{YELLOW}damage analysis skipped — no usable photos{RESET}")

    (out / "usage.md").write_text(usage_md(claude.usage))
    record = {
        "vin": vin, "run_id": run_id,
        "created_at": datetime.now(timezone.utc).isoformat(timespec="seconds"),
        "vehicle": p.name, "coverage": p.coverage(), "model": cfg.model,
        "guarantee": g.model_dump(mode="json"),
        "damage": d.model_dump(mode="json") if d is not None else None,
        "photos": [f"data:{x.media_type};base64,{x.b64}" for x in photos],
        "usage": {"calls": claude.usage.calls, "input": claude.usage.input_tokens,
                  "output": claude.usage.output_tokens, "usd": claude.usage.usd,
                  "per_call": claude.usage.per_call},
    }
    store.save(out, record)
    if opts_pdf:
        pdfgen.render(record, out / "report.pdf", record["photos"])
        print(f"  {GREEN}✓{RESET} {out}/report.pdf")
    print(f"\n  {GREEN}✓{RESET} {out}/guarantee.md")
    if photos and (out / "damage.md").exists():
        print(f"  {GREEN}✓{RESET} {out}/damage.md")
    print(f"  {DIM}{claude.usage.calls} call(s) · "
          f"{claude.usage.input_tokens:,} in / {claude.usage.output_tokens:,} out · "
          f"${claude.usage.usd:.4f}{RESET}\n")
    return 0


def main() -> int:
    ap = argparse.ArgumentParser(prog="vin-lab", description=__doc__,
                                 formatter_class=argparse.RawDescriptionHelpFormatter)
    ap.add_argument("vin", nargs="?", help="VIN to analyse")
    ap.add_argument("--profile-only", action="store_true",
                    help="gather and print the profile; make no API calls")
    ap.add_argument("--list", action="store_true", help="list VINs with rich data")
    ap.add_argument("--pdf", action="store_true", help="also export a PDF report")
    ap.add_argument("--history", action="store_true", help="list stored analyses")
    opts = ap.parse_args()

    cfg = Settings.from_env()

    if opts.list:
        list_vins(cfg)
        return 0
    if not opts.profile_only and not cfg.has_api_key():
        env = Path(__file__).resolve().parent / ".env"
        print(f"{YELLOW}ANTHROPIC_API_KEY is not set.{RESET}\n")
        if env.exists():
            print(f"  Add it to {env}:")
            print(f"    {DIM}ANTHROPIC_API_KEY=sk-ant-...{RESET}")
        else:
            print("  Create the env file and add your key:")
            print(f"    {DIM}cp .env.example .env{RESET}")
        print(f"\n  Or for a single run:  {DIM}ANTHROPIC_API_KEY=sk-ant-... ./run.sh{RESET}")
        print(f"  To inspect data with no API calls: "
              f"{DIM}./run.sh --profile-only <VIN>{RESET}\n")
        return 2
    if opts.history:
        runs = store.history(cfg.out_dir)
        if not runs:
            print("no stored analyses yet")
            return 0
        print(f"\n{BOLD}Previous analyses{RESET}\n")
        for r in runs:
            print(f"  {r.created_at[:16].replace('T',' ')}  {r.vin:<20} "
                  f"{(r.verdict or '—'):<20} {r.findings:>2} finding(s)  ${r.usd:.4f}")
        print()
        return 0
    if opts.vin:
        return run_vin(opts.vin.strip().upper(), cfg,
                       profile_only=opts.profile_only, opts_pdf=opts.pdf)

    print(f"{BOLD}vin-lab{RESET} — enter a VIN, or 'list', or 'quit'")
    while True:
        try:
            raw = input(f"\n{BOLD}vin>{RESET} ").strip()
        except (EOFError, KeyboardInterrupt):
            print()
            return 0
        if not raw:
            continue
        if raw.lower() in {"q", "quit", "exit"}:
            return 0
        if raw.lower() in {"l", "list"}:
            list_vins(cfg)
            continue
        try:
            run_vin(raw.upper(), cfg, profile_only=opts.profile_only,
                    opts_pdf=opts.pdf)
        except Exception as e:  # noqa: BLE001 — a sandbox must survive one bad VIN
            print(f"{RED}failed: {type(e).__name__}: {e}{RESET}")
            if "--debug" in sys.argv:
                traceback.print_exc()


if __name__ == "__main__":
    sys.exit(main())
