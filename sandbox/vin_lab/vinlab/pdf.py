"""PDF export.

Builds a print-specific HTML document from a stored assessment and renders it
with headless Chromium. Rendering from the saved JSON rather than from the live
run means any past record can be exported at any time, and a template change
re-renders the whole history without touching the API.

Light theme on purpose — the screen UI is dark, but a dark PDF is unreadable
printed and wastes toner.
"""
from __future__ import annotations

import html
from pathlib import Path

CSS = """
@page { size: A4; margin: 16mm 14mm 18mm; }
* { box-sizing: border-box; }
body { font: 10.5pt/1.5 -apple-system, 'Helvetica Neue', Arial, sans-serif;
       color: #181c22; margin: 0; font-variant-numeric: tabular-nums; }
h1 { font-size: 19pt; margin: 0 0 2mm; letter-spacing: -.01em; }
h2 { font-size: 8.5pt; text-transform: uppercase; letter-spacing: .12em;
     color: #7f8694; margin: 7mm 0 2mm; font-weight: 600;
     border-bottom: .4pt solid #dfe2e7; padding-bottom: 1.5mm; }
.sub { color: #4f5561; font-size: 9pt; margin-bottom: 5mm; }
.mono { font-family: 'SF Mono', Menlo, monospace; font-size: 9pt; }
.verdict { border: 1.2pt solid; border-radius: 3mm; padding: 4mm 5mm; margin: 4mm 0 6mm; }
.v-REJECTED { border-color: #c93540; background: #fdf3f4; }
.v-ELIGIBLE { border-color: #17834a; background: #f2f9f5; }
.v-ELIGIBLE_DOLL_RISK { border-color: #8f6e09; background: #fdfaf0; }
.verdict .big { font-size: 15pt; font-weight: 700; letter-spacing: .01em; }
.verdict .ka { color: #4f5561; margin-top: .5mm; }
.codes { margin-top: 2.5mm; }
.code { display: inline-block; font-family: 'SF Mono', Menlo, monospace;
        font-size: 7.5pt; letter-spacing: .04em; background: rgba(0,0,0,.055);
        padding: .8mm 2mm; border-radius: 1mm; margin: 0 1.5mm 1.5mm 0; }
table { width: 100%; border-collapse: collapse; font-size: 9pt; }
th { text-align: left; font-size: 7.5pt; text-transform: uppercase;
     letter-spacing: .1em; color: #7f8694; padding: 1.5mm 2mm 1.5mm 0;
     border-bottom: .4pt solid #c4cad3; font-weight: 600; }
td { padding: 1.8mm 2mm 1.8mm 0; border-top: .3pt solid #eceef1;
     vertical-align: top; }
tr { break-inside: avoid; }
.flag { color: #8f6e09; font-weight: 700; }
.muted { color: #7f8694; }
.sev-severe { color: #c93540; font-weight: 600; }
.sev-moderate { color: #8f6e09; }
.op { font-family: 'SF Mono', Menlo, monospace; font-size: 7.5pt;
      text-transform: uppercase; background: #f9eae0; color: #bc3c09;
      padding: .6mm 1.6mm; border-radius: 1mm; }
p { margin: 0 0 2.5mm; }
ul { margin: 1mm 0; padding-left: 5mm; }
li { margin: .8mm 0; }
.ka { border-left: 1.2pt solid #d2440c; padding-left: 3.5mm; margin-top: 3mm; }
.shots { display: grid; grid-template-columns: repeat(4, 1fr); gap: 2mm; }
.shots figure { margin: 0; break-inside: avoid; }
.shots img { width: 100%; aspect-ratio: 4/3; object-fit: cover;
             border: .3pt solid #dfe2e7; border-radius: 1mm; }
.shots figcaption { font-family: 'SF Mono', Menlo, monospace; font-size: 6.5pt;
                    color: #7f8694; margin-top: .5mm; }
.foot { margin-top: 8mm; padding-top: 2.5mm; border-top: .4pt solid #dfe2e7;
        font-size: 7.5pt; color: #7f8694; }
.avoid { break-inside: avoid; }
"""

VERDICT_KA = {
    "REJECTED": "არ გაიცემა გარანტია",
    "ELIGIBLE": "გარანტია გაიცემა",
    "ELIGIBLE_DOLL_RISK": "გარანტია გაიცემა — კუკლის რისკი",
}


def _e(v) -> str:
    return html.escape(str(v)) if v not in (None, "") else "—"


def _paras(text: str) -> str:
    return "".join(f"<p>{_e(p)}</p>" for p in (text or "").split("\n\n") if p.strip())


def build_html(rec: dict, photos: list[str] | None = None) -> str:
    g = rec.get("guarantee") or {}
    d = rec.get("damage") or {}
    u = rec.get("usage") or {}
    verdict = g.get("verdict", "—")

    h = [f"<!doctype html><meta charset='utf-8'><style>{CSS}</style>"]
    h.append(f"<h1>{_e(rec.get('vehicle'))}</h1>")
    h.append(f"<div class='sub mono'>{_e(rec.get('vin'))} · "
             f"assessed {_e(rec.get('created_at'))[:16].replace('T', ' ')} UTC</div>")

    if g:
        h.append(f"<div class='verdict v-{_e(verdict)}'>"
                 f"<div class='big'>{_e(verdict).replace('_', ' ')}</div>"
                 f"<div class='ka'>{_e(VERDICT_KA.get(verdict, ''))}</div>"
                 f"<div class='codes'>"
                 + "".join(f"<span class='code'>{_e(c)}</span>"
                           for c in g.get("reason_codes", []))
                 + "</div></div>")

        conf = g.get("doll_confidence")
        h.append(f"<h2>Doll signals"
                 + (f" · confidence {round((conf or 0) * 100)}%" if conf is not None else "")
                 + "</h2><table><thead><tr><th style='width:6mm'></th>"
                 "<th style='width:52mm'>Criterion</th><th>Evidence</th></tr></thead><tbody>")
        for s in g.get("doll_signals", []):
            mark = "⚑" if s.get("triggered") else "·"
            cls = "flag" if s.get("triggered") else "muted"
            h.append(f"<tr><td class='{cls}'>{mark}</td><td>{_e(s.get('criterion'))}</td>"
                     f"<td class='muted'>{_e(s.get('evidence'))}</td></tr>")
        h.append("</tbody></table>")

        h.append("<h2>Data coverage</h2>")
        h.append(f"<p class='mono muted'>{_e(rec.get('coverage'))}</p>")
        gaps = g.get("data_gaps") or []
        if gaps:
            h.append("<ul>" + "".join(f"<li>{_e(x)}</li>" for x in gaps) + "</ul>")

        h.append("<h2>Reasoning</h2>" + _paras(g.get("reasoning_en", "")))
        h.append("<div class='ka'>" + _paras(g.get("reasoning_ka", "")) + "</div>")
        h.append("<h2>Recommended action</h2>"
                 f"<p>{_e(g.get('recommended_action'))}</p>")

    if d:
        h.append(f"<h2>Damage findings · hidden-damage risk "
                 f"{_e(d.get('hidden_damage_risk'))}</h2>")
        h.append(f"<p class='muted'>{_e(d.get('overall_condition'))}</p>")
        h.append("<table><thead><tr><th>Part</th><th>Damage</th><th>Sev.</th>"
                 "<th>Op</th><th>Conf.</th><th>Photo</th><th>Evidence</th>"
                 "</tr></thead><tbody>")
        for f in d.get("findings", []):
            h.append(
                f"<tr><td class='mono'>{_e(f.get('part'))}</td>"
                f"<td>{_e(f.get('damage'))}</td>"
                f"<td class='sev-{_e(f.get('severity'))}'>{_e(f.get('severity'))}</td>"
                f"<td><span class='op'>{_e(f.get('operation'))}</span></td>"
                f"<td class='mono'>{round((f.get('confidence') or 0) * 100)}%</td>"
                f"<td class='mono'>#{_e(f.get('photo_index'))}</td>"
                f"<td class='muted'>{_e(f.get('evidence'))}</td></tr>")
        h.append("</tbody></table>")

        signs = d.get("restoration_signs") or []
        if signs:
            h.append("<h2>Signs of prior repair</h2><table><thead><tr><th>Sign</th>"
                     "<th>Location</th><th>Conf.</th><th>Note</th></tr></thead><tbody>")
            for s in signs:
                h.append(f"<tr><td>{_e(s.get('sign'))}</td><td>{_e(s.get('location'))}</td>"
                         f"<td class='mono'>{round((s.get('confidence') or 0) * 100)}%</td>"
                         f"<td class='muted'>{_e(s.get('note'))}</td></tr>")
            h.append("</tbody></table>")

        implied = d.get("implied_parts") or []
        if implied:
            h.append("<h2>Parts implied, not visible</h2><div class='codes'>"
                     + "".join(f"<span class='code'>{_e(p)}</span>" for p in implied)
                     + "</div><p class='muted' style='margin-top:2mm'>A derivation table "
                       "turns these into line items; pricing is a database lookup, never "
                       "a model output.</p>")

        h.append("<h2>Photo coverage</h2><div class='avoid'>")
        h.append(f"<p><b>Covered:</b> {_e(', '.join(d.get('views_covered') or []))}<br>"
                 f"<b>Missing:</b> <span class='muted'>"
                 f"{_e(', '.join(d.get('views_missing') or []))}</span></p>")
        if photos:
            h.append("<div class='shots'>" + "".join(
                f"<figure><img src='{src}'><figcaption>#{i}</figcaption></figure>"
                for i, src in enumerate(photos)) + "</div>")
        h.append(f"<p class='muted' style='margin-top:2mm'>"
                 f"{_e(d.get('assessment_note'))}</p></div>")

    h.append(f"<div class='foot'>Model {_e(rec.get('model'))} · "
             f"{u.get('calls', 0)} call(s) · ${u.get('usd', 0):.4f} · "
             f"Generated by vin-lab (sandbox). Assessments are advisory; "
             f"a rejection is a policy outcome, not a valuation.</div>")
    return "".join(h)


def render(rec: dict, dest: Path, photos: list[str] | None = None) -> Path:
    """Write a PDF next to the stored assessment. Returns the path."""
    from playwright.sync_api import sync_playwright

    doc = build_html(rec, photos)
    with sync_playwright() as p:
        browser = p.chromium.launch()
        try:
            page = browser.new_page()
            page.set_content(doc, wait_until="load")
            page.pdf(
                path=str(dest),
                format="A4",
                print_background=True,
                margin={"top": "16mm", "bottom": "18mm", "left": "14mm", "right": "14mm"},
                display_header_footer=True,
                header_template="<div></div>",
                footer_template=(
                    "<div style='font:7pt -apple-system,Arial;color:#7f8694;"
                    "width:100%;padding:0 14mm;display:flex;"
                    "justify-content:space-between'>"
                    f"<span>{html.escape(str(rec.get('vin', '')))}</span>"
                    "<span class='pageNumber'></span></div>"
                ),
            )
        finally:
            browser.close()
    return dest
