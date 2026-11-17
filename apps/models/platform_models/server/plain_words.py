"""Plain words for readers (final polish, 2026-10-21): what the library sends in English or under old names, made readable in the platform.

Two jobs, both on the library's response bodies and never inside the library (demandlab stays untouched):

1. Provider and old-app names. The method registry (/m/models, /m/models/{card_id}, /m/glossary) and a few library answers name the AI
   provider ("Anthropic's Claude"), an outside server ("OpenAI-compatible") or the old apps ("Demand Lab", "VIN Oracle", "vin-central").
   Readers of VIN Central see plain names instead: "cloud language model", "the model's provider", "VIN Central". `rewrite()` walks a JSON
   value and changes only strings that contain one of those names; ids (`claude`), file paths (`demandlab/...`) and keys are left alone.

2. Market events in Georgian. The event register is English content (the library deliberately does not translate it, events.py
   `_sentence`). Every applied event (a dict with `event_id`, `name`, `direction`, `status`, `effective_date`) gets ADDITIVE fields, so every
   reader of the old shape keeps working:
       code             event_open | event_announced    (the sentence template)
       params           {name, date, direction, side}   (the values the sentence is built from)
       name_ka          the event's name in Georgian      DRAFT [native]: needs a native speaker's check
       sentence_ka      the library's own Georgian template (demandlab.phrases) filled with name_ka
       analogue_sentence_ka   when the library wrote an analogue sentence
   A client shows `name_ka` / `sentence_ka` to a Georgian reader and falls back to `name` / `sentence`.

Both are pure functions of the body, so the ETag of a card (cards.py) is computed AFTER the rewrite and changes when the words change.
"""
from __future__ import annotations

import json
import re
from typing import Any

# ---------------------------------------------------------------------------------------------------------------- 1. names
#: (pattern, replacement) in order; the first rules are the specific sentences, the last ones the fallbacks.
def _compile(rules) -> list[tuple[re.Pattern, str]]:
    return [(re.compile(p), r) for p, r in rules]


#: English strings (no Georgian letter in them)
_RULES_EN = _compile((
    (r"Claude \(language model\)", "Cloud language model"),
    (r"(^|(?<=[.!?]\s))Anthropic's Claude", "A cloud language model"),
    (r"Anthropic's Claude", "a cloud language model"),
    (r"\(any OpenAI-compatible server, such as vLLM or Ollama\)", "(any standard language-model server)"),
    (r"OpenAI-compatible", "standard"),
    (r"(^|(?<=[.!?]\s))Anthropic's", "The model provider's"),
    (r"Anthropic's", "the model provider's"),
    (r"(^|(?<=[.!?]\s))Anthropic\b(?!-)", "The model provider"),
    (r"\bAnthropic\b(?!-)", "the model provider"),
    (r"(^|(?<=[.!?]\s))Claude\b(?!-)", "The cloud language model"),
    (r"\bClaude\b(?!-)", "the cloud language model"),
))
#: Georgian strings
_RULES_KA = _compile((
    # Georgian (drafts, [native]); R2 of docs/ka-terms-binding.md: a method is never a მოდელი, the one exception is ენობრივი მოდელი (T19)
    (r"Claude \(ენობრივი მოდელი\)", "ღრუბლოვანი ენობრივი მოდელი"),
    (r"Anthropic-ის Claude", "ღრუბლოვანი ენობრივი მოდელი"),
    (r"\(OpenAI-თან თავსებადი ნებისმიერი სერვერი, მაგალითად vLLM ან Ollama\)", "(ენობრივი მოდელის ნებისმიერი სტანდარტული სერვერი)"),
    (r"OpenAI-თან თავსებადი", "სტანდარტული"),
    (r"Anthropic-ის", "მოდელის მომწოდებლის"),
    (r"Anthropic-ს", "მოდელის მომწოდებელს"),
    (r"Anthropic-ი", "მოდელის მომწოდებელი"),
    (r"Claude-ს", "ღრუბლოვან ენობრივ მოდელს"),
    (r"Claude-ის", "ღრუბლოვანი ენობრივი მოდელის"),
    (r"Claude", "ღრუბლოვანი ენობრივი მოდელი"),
    (r"Anthropic", "მოდელის მომწოდებელი"),
))
#: both languages: the old apps are one product now
_RULES_ALL = _compile((
    (r"\bDemand Lab\b", "VIN Central"),
    (r"\bVIN Oracle\b", "VIN Central"),
    (r"\bvin-central\b", "VIN Central"),
    (r"\bdemand-lab's own models\b", "our backup price models"),
))
_GEORGIAN = re.compile("[\u10D0-\u10FF]")

#: a cheap test on the raw bytes before any JSON is parsed (most answers name none of these)
_NEEDLE = re.compile(rb"Anthropic|Claude|OpenAI|Demand Lab|VIN Oracle|vin-central|demand-lab's|\"event_id\"")
_TEXT = re.compile(r"Anthropic|Claude|OpenAI|Demand Lab|VIN Oracle|vin-central|demand-lab's")

#: keys whose values are identifiers or file paths, never prose
#: (`app` and `source` are matched by the web app: kit/explain/appNames.ts oldAppScreen maps 'Demand Lab' to no prefix and 'VIN Oracle' to Car;
#: kit/auction.ts sourceWords maps 'vin-central' to "from our car database")
_KEEP_KEYS = frozenset({"code", "related", "id", "card", "card_id", "approach", "event_id", "key", "path", "file", "files", "sources", "module",
                        "app", "source", "origin", "order_name", "kind", "tab", "route", "replaced_by"})
#: a string that IS one of the old names (an identifier, wherever it sits) is kept; only prose that mentions them is rewritten
_BARE_NAME = re.compile(r"^\s*(?:Demand Lab|VIN Oracle|vin-central|demand-lab)\s*$")


def plain(s: str, *, bare: bool = False) -> str:
    """One string with the provider and old-app names replaced (unchanged when it names none). `bare`: a bare name is replaced too
    (a glossary `aka` entry is a word shown to the reader, not an identifier)."""
    if not _TEXT.search(s) or (not bare and _BARE_NAME.match(s)):
        return s
    for pat, rep in (_RULES_KA if _GEORGIAN.search(s) else _RULES_EN) + _RULES_ALL:
        s = pat.sub(rep, s)
    return s


# ---------------------------------------------------------------------------------------------------------------- 2. events
#: Georgian names of the event register entries (Event_Register_Seed_2026_08_28.json). ALL DRAFTS [native]: a native speaker checks them.
EVENT_NAME_KA: dict[str, str] = {
    "EV-0001": "სომხეთსა და ყირგიზეთში ავტომობილების EAEU-ის გარდამავალი ტარიფები სრულდება (მოქმედებს EAEU-ის ერთიანი განაკვეთები)",  # [native]
    "EV-0002": "COVID-19: საგანგებო მდგომარეობა და ლოკდაუნი საქართველოში (მათ შორის რუსთავის ავტობაზრობის დახურვა)",  # [native]
    "EV-0003": "საკონტეინერო გადაზიდვის ფასის გლობალური პიკი: აშშ-დან ფოთამდე გადაზიდვა ძვირდება",  # [native]
    "EV-0004": "მეორადი ავტომობილების ფასების პიკი აშშ-ში (Manheim-ის ინდექსი 257.7, 2021 დეკემბერი / 2022 იანვარი)",  # [native]
    "EV-0005": "რუსეთის სრულმასშტაბიანი შეჭრა უკრაინაში",  # [native]
    "EV-0006": "ეროვნული ბანკის რეფინანსირების განაკვეთის პიკი 11% (2022) და შემდგომი შემცირება 8%-მდე; 2026 აპრილში ზრდა 8.25%-მდე",  # [native]
    "EV-0007": "უკრაინაში ავტომობილების უბაჟო იმპორტის ფანჯარა (2022 აპრილი, გაუქმდა 2022 წლის 1 ივლისიდან)",  # [native]
    "EV-0008": "ლარის გამყარება: დოლარის კურსი 2.8 ლარს ქვემოთ ეცემა (2022 მარტში 3.45 იყო)",  # [native]
    "EV-0009": "რუსეთში ნაწილობრივი მობილიზაცია და მასობრივი გადმოსვლა საქართველოში ზემო ლარსით",  # [native]
    "EV-0010": "ქარიშხალი იანი (ფლორიდა, 2022 წლის 28 სექტემბერი): დაახლოებით 358 ათასი წყალში ჩაძირული ავტომობილი",  # [native]
    "EV-0011": "სომხეთში განბაჟებული ავტომობილები რუსეთში EAEU-ის საქონლის სრულ სტატუსს იღებს; ყაზახეთი ზღვარს აწესებს",  # [native]
    "EV-0012": "აზერბაიჯანი 10 წელზე ძველი ავტომობილების იმპორტს კრძალავს (ევრო-4 მინიმუმი, 2025 სექტემბრიდან ევრო-5)",  # [native]
    "EV-0013": "რუსეთი საქართველოსთან სავიზო რეჟიმს და ფრენების აკრძალვას აუქმებს (პირდაპირი ფრენები განახლდა)",  # [native]
    "EV-0014": "საქართველო კრძალავს აშშ-ის წარმოშობის ავტომობილების რეექსპორტს და ტრანზიტს რუსეთსა და ბელარუსში",  # [native]
    "EV-0015": "რუსეთი უტილიზაციის მოსაკრებელს ზრდის (2023 წლის 1 აგვისტო; შემდეგ 2024 ოქტომბერი, 2025 იანვარი, 2026 აპრილი)",  # [native]
    "EV-0016": "საქართველო: ევრო-5 მოთხოვნა და 2013 წლამდე ავტომობილების რეგისტრაციის აკრძალვა (ძალაშია 2024 წლის 1 იანვრიდან)",  # [native]
    "EV-0017": "წითელი ზღვის კრიზისი: გადაზიდვის ფასის ნახტომი (2024 იანვარი; მეორე ნახტომი 2024 ივნისი-ივლისი)",  # [native]
    "EV-0018": "რუსეთის დადგენილება 1291: 2024 წლის 1 აპრილიდან ყირგიზეთში, ყაზახეთში, სომხეთსა და ბელარუსში განბაჟებული ავტომობილები სხვაობას იხდიან",  # [native]
    "EV-0019": "მეორადი ავტომობილების ფასების ძირი აშშ-ში (Manheim 196.1, 2024 ივნისი): 2022-24 წლების ვარდნის დასასრული",  # [native]
    "EV-0020": "ქარიშხლები ჰელენი და მილტონი (2024 სექტემბერი-ოქტომბერი): დაახლოებით 347 ათასი წყალში ჩაძირული ავტომობილი",  # [native]
    "EV-0021": "რუსეთი: უტილიზაციის მოსაკრებელი +70-85% (2024 წლის 1 ოქტომბერი), შემდეგ 2025 იანვარი და 2026 აპრილი",  # [native]
    "EV-0022": "ყაზახეთი ზღუდავს პირადი ავტომობილების იმპორტს: ერთი ავტომობილი ერთ პირზე წელიწადში, ერთიანი გადასახდელი ღირებულების 48-54%",  # [native]
    "EV-0023": "ყაზახეთი: ყირგიზეთში რეგისტრირებული ავტომობილები უცხოურ საქონლად ითვლება; ყირგიზეთში ლეგალიზაციის ფანჯარა 2025 აპრილი-სექტემბერი",  # [native]
    "EV-0024": "აშშ-ის 232-ე მუხლის ტარიფები: 25% იმპორტირებულ მსუბუქ ავტომობილებზე (2025 წლის 3 აპრილი) და ნაწილებზე (2025 წლის 3 მაისი)",  # [native]
    "EV-0025": "უზბეკეთი: უტილიზაციის მოსაკრებელი 3-4-ჯერ იზრდება",  # [native]
    "EV-0026": "აზერბაიჯანი: ევრო-5 მოთხოვნა იმპორტირებულ საწვავიან ავტომობილებზე",  # [native]
    "EV-0027": "ყაზახეთი: ელექტრომობილების უბაჟო კვოტა ამოიწურა; 2025 წლის 16 ოქტომბრიდან დღგ 12%, 2026 წლის 1 იანვრიდან 16%",  # [native]
    "EV-0028": "რუსეთი: უტილიზაციის მოსაკრებელი ცხენის ძალაზე დამოკიდებული ხდება; 160 ცხენის ძალაზე მეტი პირადი იმპორტი კომერციულ განაკვეთს იხდის",  # [native]
    "EV-0029": "აზერბაიჯანი ჰიბრიდებს დღგ-ის შეღავათს უუქმებს: იმპორტირებული ჰიბრიდები დაახლოებით 18%-ით ძვირდება",  # [native]
    "EV-0030": "საქართველო აცხადებს 6 წელზე ძველი ავტომობილების იმპორტისა და რეგისტრაციის აკრძალვას 2026 წლის 1 აპრილიდან (ელექტრომობილების გარდა)",  # [native]
    "EV-0031": "საქართველო 6-წლიან აკრძალვას აქციზის დაახლოებით 5.6-ჯერ ზრდით ცვლის (კანონი N1477, ძალაშია 2026 წლის 2 აპრილიდან)",  # [native]
    "EV-0032": "ეროვნული ბანკი რეფინანსირების განაკვეთს 8.25%-მდე ზრდის (2026 წლის 6 მაისი); დოლარის კურსი 2.73-დან 2.605 ლარამდე",  # [native]
    "EV-0033": "EAEU: ელექტრომობილების უბაჟო კვოტები სრულდება; 2027 წლის 1 იანვრიდან ელექტრომობილებზე 15%-იანი საერთო ტარიფი",  # [native]
}

_SENT_OPEN = ("From {date} {name} is in force ({dir}). This forecast does not yet include "
              "its effect; the range is widened on the {side} side.")
_SENT_ANNOUNCED = ("{name} comes into force on {date} ({dir}). This forecast does "
                   "not yet include its effect; the range is widened on the {side} side.")
_KA_FALLBACK = {  # used only when the library's phrase table cannot be imported (a unit test without the library)
    _SENT_OPEN: "{date}-დან ძალაშია {name} ({dir}). ეს პროგნოზი მის ეფექტს ჯერ არ ითვალისწინებს; დიაპაზონი {side} მხრიდან ფართოვდება.",
    _SENT_ANNOUNCED: "{name} ძალაში შედის {date}-ს ({dir}). ეს პროგნოზი მის ეფექტს ჯერ არ ითვალისწინებს; დიაპაზონი {side} მხრიდან ფართოვდება.",
    "down": "კლებისკენ", "up": "ზრდისკენ", "unclear": "გაურკვეველი", "low": "ქვედა", "high": "ზედა", "both": "ორივე",
}
_ANALOGUE_FEW = re.compile(r"^We have seen (\d+) similar event\(s\) \((.*)\); experience is not yet enough for a number\.$")
_ANALOGUE_MANY = re.compile(r"^(\d+) similar events are on record, but none has a measured outcome yet, so no average can be quoted\.$")


def _say_ka(template: str, **kw) -> str:
    try:
        from demandlab.phrases import say          # the library's own Georgian for its own sentence (not edited, only called)
        return say(template, "ka", **kw)
    except Exception:  # noqa: BLE001 - the library is optional here (unit tests); the same words are kept as a fallback
        return _KA_FALLBACK.get(template, template).format(**kw) if kw else _KA_FALLBACK.get(template, template)


def event_name_ka(event_id: str | None, name: str | None) -> str | None:
    """The Georgian name of a register entry (a [native] draft), or None when the register entry is unknown."""
    return EVENT_NAME_KA.get(str(event_id or ""))


def _is_event(d: dict) -> bool:
    return isinstance(d.get("event_id"), str) and "name" in d and ("status" in d or "direction" in d)


def enrich_event(d: dict) -> dict:
    """Add code, params, name_ka, sentence_ka (and analogue_sentence_ka) to one applied event; the old fields are untouched."""
    name, eff = d.get("name") or d.get("event_id") or "", str(d.get("effective_date") or "")
    direction = d.get("direction") or "unclear"
    side = {"down": "low", "up": "high"}.get(direction, "both")
    status = d.get("status")
    code = "event_announced" if status == "announced" else "event_open"
    d.setdefault("code", code)
    d.setdefault("params", {"name": name, "date": eff, "direction": direction, "side": side})
    ka = event_name_ka(d.get("event_id"), name)
    d.setdefault("name_ka", ka)
    if "sentence" in d:
        tpl = _SENT_ANNOUNCED if code == "event_announced" else _SENT_OPEN
        d.setdefault("sentence_ka", _say_ka(tpl, name=ka or name, date=eff, dir=_say_ka(direction), side=_say_ka(side)))
    a = d.get("analogue_sentence")
    if isinstance(a, str) and "analogue_sentence_ka" not in d:
        m1, m2 = _ANALOGUE_FEW.match(a), _ANALOGUE_MANY.match(a)
        if m1:
            # the library lists the similar events by their English names cut at 48 letters: the Georgian sentence gives the count only
            d["analogue_sentence_ka"] = f"მსგავსი მოვლენა უკვე {m1.group(1)}-ჯერ გვინახავს; ციფრისთვის გამოცდილება ჯერ არ კმარა."  # [native]
        elif m2:
            d["analogue_sentence_ka"] = f"აღრიცხულია {m2.group(1)} მსგავსი მოვლენა, მაგრამ არცერთის შედეგი ჯერ გაზომილი არ არის, ამიტომ საშუალოს ვერ ვიტყვით."  # [native]
        else:
            d["analogue_sentence_ka"] = None
    return d


# ---------------------------------------------------------------------------------------------------------------- the walk
def rewrite(o: Any, _key: str | None = None) -> Any:
    """A copy of a JSON value with plain names and Georgian event fields (see the module docstring). Pure; keys are never changed."""
    if isinstance(o, str):
        return o if _key in _KEEP_KEYS else plain(o, bare=_key == "aka")
    if isinstance(o, list):
        return [rewrite(v, _key) for v in o]
    if isinstance(o, dict):
        out = {k: rewrite(v, k) for k, v in o.items()}
        if _is_event(out):
            enrich_event(out)
        return out
    return o


def needs(body: bytes) -> bool:
    """True when the raw body may hold something `rewrite` changes (a cheap byte test before parsing)."""
    return bool(_NEEDLE.search(body))


def rewrite_bytes(body: bytes) -> bytes:
    """The JSON body rewritten, or the same bytes when nothing in it changes (or it is not JSON)."""
    if not needs(body):
        return body
    try:
        o = json.loads(body)
    except (ValueError, UnicodeDecodeError):
        return body
    new = rewrite(o)
    if new == o:
        return body
    return json.dumps(new, ensure_ascii=False, separators=(",", ":"), allow_nan=True).encode("utf-8")


class PlainWordsMiddleware:
    """Rewrites the JSON answers of the library routes (/m/lab/*) with `rewrite_bytes`. Other paths pass through untouched and unbuffered.

    Only a complete, uncompressed application/json answer is rewritten; Content-Length is set to the new size."""

    PREFIXES = ("/m/lab/",)

    def __init__(self, app):
        self.app = app

    async def __call__(self, scope, receive, send):
        if scope["type"] != "http" or not scope["path"].startswith(self.PREFIXES):
            await self.app(scope, receive, send)
            return
        start: dict | None = None
        chunks: list[bytes] = []
        passthrough = False

        async def wrapped(message):
            nonlocal start, passthrough
            if message["type"] == "http.response.start":
                hdrs = {k.lower(): v for k, v in message.get("headers", [])}
                ctype = hdrs.get(b"content-type", b"")
                if not ctype.startswith(b"application/json") or hdrs.get(b"content-encoding"):
                    passthrough = True
                    await send(message)
                    return
                start = message
                return
            if message["type"] == "http.response.body" and not passthrough and start is not None:
                chunks.append(message.get("body", b""))
                if message.get("more_body"):
                    return
                body = rewrite_bytes(b"".join(chunks))
                headers = [(k, v) for k, v in start.get("headers", []) if k.lower() != b"content-length"]
                headers.append((b"content-length", str(len(body)).encode()))
                await send({**start, "headers": headers})
                await send({"type": "http.response.body", "body": body})
                return
            await send(message)

        await self.app(scope, receive, wrapped)
