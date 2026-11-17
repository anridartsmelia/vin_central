"""Making the auction feeds' vocabulary into the one the Georgian market data uses (ported from vinoracle/normalize.py).

Copart and IAAI publish four-letter make codes (TOYT, HOND, MERZ) and trim-laden model names ('CAMRY SE', 'SANTA FE SPORT'); the sales data spells makes out and
names models by the generation map. The make table, the trim words and the model spellings live in demand-lab's `demandlab.modelnames`, the one copy every
service reads: this module only asks it.

What was NOT carried over from the Oracle:
  * the NOT_A_CAR blacklist. Whether a make is a passenger car is the library's own list, `demandlab.vinprice.targets.auction.CAR_MAKES`, which is what
    `estimate.car_from_profile` uses to refuse a car. Two lists said it twice and could disagree (the Oracle let a Can-Am through that the library refused).
  * the display name's private lookup of the reference directory: the library's own default (`resale._default_reference`) is used, so the name leads back to
    the unit the price card prices, as before.

The library is imported lazily inside the functions, so importing this module needs no demand-lab and no data.
"""
from __future__ import annotations

import re
from functools import lru_cache

#: US auction odometers are in miles; the Georgian market works in kilometres.
MILES_TO_KM = 1.609344

#: Trim levels and drivetrain suffixes the auction feeds append to the model. The generation map keys on the model alone, so "CAMRY SE" must find "Camry".
#: Not GT or GTI: an Elantra GT is a different car from an Elantra, and the Rustavi sales file it under a unit of its own (6 sales).
_MODEL_NOISE = re.compile(
    r"\b(SE|LE|XLE|XSE|SEL|SEL PLUS|LX|EX|EXL|EX-L|SPORT|TOURING|LIMITED|PLATINUM|"
    r"TITANIUM|PREMIUM|BASE|S|SV|SL|SR|SR5|SLE|SLT|LT|LS|LTZ|4MATIC|QUATTRO|"
    r"XDRIVE|AWD|FWD|RWD|4WD|4X4|4X2|HYBRID|PHEV|EV|TURBO|V6|V8|I4)\b", re.I)


def _names():
    from demandlab import modelnames
    return modelnames


def make(raw: str | None, model: str | None = None) -> str | None:
    """Canonical make, or None when there is nothing to canonicalise. `model` places Copart's ambiguous MERC (Mercury, not Mercedes)."""
    return _names().make(raw, model)


@lru_cache(maxsize=1)
def _car_makes() -> frozenset:
    from demandlab.vinprice.targets.auction import CAR_MAKES
    return frozenset(CAR_MAKES)


def is_car(canonical_make: str | None) -> tuple[bool, str]:
    """(is it a passenger car this system prices, why not). The library's list decides; the text is the library's own sentence for a refused make."""
    if not canonical_make:
        return False, "no make recorded"
    if str(canonical_make) in _car_makes():
        return True, ""
    return False, f"make {canonical_make!r} is not a passenger car this system prices"


def mileage(raw: object) -> float | None:
    """An odometer text as miles, or None when it is not a reading (same rule as demand-lab's `vinprice.estimate._miles`).

    The first number is the reading ('4,466 mi 7,187 km' is 4,466 miles); a text in km alone is converted; 0 and 1 are not readings (IAAI writes '1 mi'
    when it has none). A car with no odometer reading is not a car with no miles on it, so anything without digits is None, never zero.
    """
    if raw is None:
        return None
    s = str(raw).lower()
    m = re.search(r"\d[\d,]*(?:\.\d+)?", s)
    if not m:
        return None
    try:
        v = float(m.group().replace(",", ""))
    except ValueError:
        return None
    if "km" in s and "mi" not in s:
        v = v / MILES_TO_KM
    return v if 1 < v < 1_000_000 else None


def to_km(miles: float | None) -> float | None:
    return None if miles is None else round(miles * MILES_TO_KM)


def _case_part(p: str) -> str:
    """One hyphen-separated piece of a model name: short codes stay upper case (RAV4, CR-V, F150), words are capitalised (Camry)."""
    if not p:
        return p
    if any(ch.isdigit() for ch in p) and len(p) <= 5:
        return p.upper()
    if len(p) <= 3 and p.isalpha():
        return p.upper()
    return p.capitalize()


def display(s: str | None) -> str | None:
    """Title case that leaves model codes alone."""
    if not s:
        return s
    return " ".join("-".join(_case_part(p) for p in word.split("-")) for word in str(s).split(" "))


def _map_index() -> dict:
    """The generation map's index, or {} where the reference data is not on this host."""
    try:
        from demandlab.vinprice.targets import resale as R
        return _names().generation_index(str(R._default_reference()))
    except Exception:  # noqa: BLE001
        return {}


def model(raw: str | None, make: str | None = None, year: int | None = None) -> str | None:
    """The model name both the card and the headline price, in the sales' or the map's own spelling.

    The card (demand-lab's estimate) takes this name as the car's model and finds its unit again with `resale.unit_for`, so the rule is that the name
    must lead back to the unit the auction's own spelling leads to. It is read off that unit: `unit_for(make, raw, year)` gives the generation unit or the
    whole-model unit of the sales file, and the name is that unit's, less the make and generation ('Santa Fe Sport', 'CR-V', 'S-Class'). Where the unit's name
    does not lead back to the same unit (a carry-over such as a 2016 'Malibu Limited', which is the Gen 8 body) or nothing is found, the auction's spelling
    is kept, title-cased. Without `make`, or without the library's data on this host, the noise is stripped and the result title-cased.
    """
    if not raw:
        return None
    s = re.sub(r"\s+", " ", re.sub(r"[_/]+", " ", str(raw))).strip()
    stripped = re.sub(r"\s+", " ", _MODEL_NOISE.sub(" ", s)).strip()
    if not make:
        return display(stripped or s)
    names = _names()
    try:
        from demandlab.vinprice.targets import resale as R
        idx = _map_index()
        if not idx:
            raise LookupError("no generation map on this host")
        unit = R.unit_for(make, s, year)[0]
        sold = set(R._sold_whole_units().values())
    except Exception:  # noqa: BLE001
        return display(stripped or s)

    def name_of(u: str) -> str | None:
        n = re.sub(r"\s*\[.*\]$", "", u)
        return n[len(str(make)) + 1:] if n.upper().startswith(str(make).upper() + " ") else None

    def leads_back(m: str) -> bool:
        return R.unit_for(make, m, year)[0] == unit

    if unit is None:
        # A gap year (or no year): the map's spelling of the model.
        found = names.map_unit(make, s, year, idx)
        cand = name_of(found["name"]) if found["name"] else None
        return cand if cand and leads_back(cand) else display(s)
    if "[" in unit or unit in sold:
        cand = name_of(unit)
        if cand and leads_back(cand):
            return cand
        # A carry-over keeps its suffix, after the unit's own spelling of the model ('Santa Fe XL', not title case's 'Santa FE XL').
        words = s.split(" ")
        for k in range(1, len(words)):
            if cand and names.norm(" ".join(words[:k])) == names.norm(cand):
                longer = f"{cand} {display(' '.join(words[k:]))}"
                if leads_back(longer):
                    return longer
                break
    return display(s)
