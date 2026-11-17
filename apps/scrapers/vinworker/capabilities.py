"""What a worker may claim: capability names, and the one rule that keeps AutoHelperBot off the cluster.

A job carries the capabilities it needs (`scrape.<source>`, and `office-vpn` for AutoHelperBot, whose site is
reachable only from the office network). A worker advertises what it can do when it claims. The backend hands a
job only to a worker whose advertised set CONTAINS every capability the job needs (job.capabilities <@ worker's,
the same test `ops.claim` uses); this module is the worker's half of that agreement.

Two rules are enforced here, at startup and again on every claimed job:

  1. `office-vpn` is advertised only when the operator says so (OFFICE_VPN=true). It is never inferred from the
     host name, the network or the sources, so a pod that merely has the AutoHelperBot credentials cannot
     advertise it by accident.
  2. `scrape.autohelperbot` is never advertised without `office-vpn`, and a job for the autohelperbot source is
     treated as needing `office-vpn` even when the backend forgot to list it.

Pure functions, no I/O: everything here is unit-tested without a network.
"""
from __future__ import annotations

import re
from typing import Iterable, List, Optional, Tuple

OFFICE_VPN = "office-vpn"
SCRAPE_PREFIX = "scrape."

# Names must match the backend's SCRAPE_SOURCES (entities/scrape-job.entity.ts) and the handler registry.
SOURCES: Tuple[str, ...] = ("myauto", "copart", "iaai", "autohelperbot")
# Sources any machine with the credentials can run. AutoHelperBot is the one that needs the office VPN.
SOURCES_ANYWHERE: Tuple[str, ...] = ("myauto", "copart", "iaai")
SOURCES_NEEDING_VPN = frozenset({"autohelperbot"})

# Same alphabet as ops.job.queue and the plan's capability names: lower-case, digits, '.', '_', '-'.
_NAME = re.compile(r"^[a-z0-9][a-z0-9._-]{0,39}$")


class CapabilityError(ValueError):
    """The configured capabilities or sources are inconsistent; the worker must not start."""


def source_capability(source: str) -> str:
    return SCRAPE_PREFIX + source


def split_list(text: Optional[str]) -> List[str]:
    """'a, b ,c' -> ['a', 'b', 'c']; empty and None give []."""
    return [p.strip().lower() for p in (text or "").replace(";", ",").split(",") if p.strip()]


def _clean(names: Iterable[str]) -> Tuple[str, ...]:
    out = []
    for n in names:
        if not isinstance(n, str) or not _NAME.match(n):
            raise CapabilityError(f"bad capability name {n!r} (lower-case letters, digits, '.', '_', '-'; at most 40)")
        out.append(n)
    return tuple(sorted(set(out)))


def check_invariants(caps: Iterable[str]) -> Tuple[str, ...]:
    """Validate a capability set and return it sorted and de-duplicated."""
    cleaned = _clean(caps)
    if source_capability("autohelperbot") in cleaned and OFFICE_VPN not in cleaned:
        raise CapabilityError(
            "scrape.autohelperbot requires the office-vpn capability (set OFFICE_VPN=true on the office-VPN "
            "machine only, or drop autohelperbot from SOURCES / CAPABILITIES)")
    return cleaned


def derive(sources: Optional[str] = None, office_vpn: bool = False, explicit: Optional[str] = None) -> Tuple[str, ...]:
    """The capabilities this worker advertises.

    explicit  CAPABILITIES env (comma list): used as given, after validation. Wins over everything else.
    sources   SOURCES env (comma list): the scrape sources this worker serves. Default: myauto, copart, iaai, and
              autohelperbot only when office_vpn is true. Naming autohelperbot here without office_vpn is an error,
              not a silent drop: the operator asked for something this machine cannot do.
    office_vpn  OFFICE_VPN env: the machine is on the office VPN.
    """
    if explicit and explicit.strip():
        return check_invariants(split_list(explicit))

    if sources and sources.strip():
        chosen = split_list(sources)
        unknown = [s for s in chosen if s not in SOURCES]
        if unknown:
            raise CapabilityError(f"unknown source(s) {', '.join(unknown)} (known: {', '.join(SOURCES)})")
    else:
        chosen = list(SOURCES_ANYWHERE) + (["autohelperbot"] if office_vpn else [])

    needs_vpn = [s for s in chosen if s in SOURCES_NEEDING_VPN]
    if needs_vpn and not office_vpn:
        raise CapabilityError(f"source(s) {', '.join(needs_vpn)} need the office VPN, but OFFICE_VPN is not true")

    caps = [source_capability(s) for s in chosen]
    if office_vpn:
        caps.append(OFFICE_VPN)
    return check_invariants(caps)


def sources_for(caps: Iterable[str]) -> Tuple[str, ...]:
    """Sources a capability set can run (scrape.<source> present)."""
    have = set(caps)
    return tuple(s for s in SOURCES if source_capability(s) in have)


def required_for(job: dict) -> frozenset:
    """Everything this job needs from a worker.

    The backend lists the capabilities on the job; the worker adds the two it knows for certain: the source's own
    capability, and office-vpn for AutoHelperBot. A backend that omits them (an old one, or a bug) therefore cannot
    make the worker run a job it must not run.
    """
    need = set()
    listed = job.get("capabilities")
    if isinstance(listed, (list, tuple)):
        need.update(str(c) for c in listed)
    source = job.get("source")
    if isinstance(source, str) and source:
        need.add(source_capability(source))
        if source in SOURCES_NEEDING_VPN:
            need.add(OFFICE_VPN)
    return frozenset(need)


def missing_for(job: dict, have: Iterable[str]) -> List[str]:
    """Capabilities the job needs that this worker did not advertise (empty list: fine to run)."""
    return sorted(required_for(job) - set(have))
