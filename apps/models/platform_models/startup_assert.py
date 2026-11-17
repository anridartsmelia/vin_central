"""Startup assert for every Python process of the platform that imports the demand-lab library.

Why it exists. On the GPU host the live venv has `demandlab` installed as an EDITABLE project that points at
~/vin-demand-lab/backend, and `demandlab.config` computes DATA_DIR = BACKEND_DIR / "data" with no environment override.
A venv rebuilt from a plain `pip freeze` would carry that pointer, and every stage process would then read and WRITE its
data, fit pickles, caches and .lock files in the LIVE tree. The platform therefore imports the library from a staged copy
(~/platform/releases/<label>/lab/backend/demandlab, found through PYTHONPATH) whose `backend/data` is a SYMLINK to the stage
data root (~/platform/data), and this module refuses to let a process run in any other arrangement.

The assert, in the words of the plan (section 9):

    demandlab.__file__ resolves under <platform>/releases, and
    os.path.realpath(demandlab.config.DATA_DIR) starts with <platform>/data, else exit.

It also fails when the library is installed as a distribution in the environment (an editable install is exactly the
failure above, and a normal install would hide which copy is imported), and when the other directories the library derives
from DATA_DIR (snapshots, reference) leave the stage data root.

Use, first thing in every entry point (before anything reads or writes data):

    from platform_models import startup_assert
    startup_assert.enforce()

or from a shell:  python -m platform_models.startup_assert   (exit 0 when it holds, 78 when it does not)

The trusted roots are FIXED: <account home>/platform/releases and <account home>/platform/data, where the account home comes from
the password database, not from $HOME and not from any other environment variable (review finding: one variable used to be enough
to move both roots onto the live tree and make the assert pass). A test or a pod with a different layout passes the roots as
ARGUMENTS of problems() / enforce(), which no environment can do. In every case a library or data path that resolves under a
LIVE tree (the demo's trees, the live Postgres directory, the backups) is refused, whatever the roots say.

Three more arrangements are refused, because each makes a staged process read or write the live system without touching a
path the checks above look at (review finding: the staged lab library used to fall back to the LIVE vin-central .env):
  - dealers.lots.dsn() or dealers.export.default_env_file() would read <account home>/VIN-Intelligence-Platform-Docs/apps/backend/.env.
    Every staged service therefore sets VIN_CENTRAL_HOME and VINCENTRAL_ENV to a place without that file (deploy/services.yaml);
  - an explicit VIN_CENTRAL_DSN or DATABASE_URL names the live Postgres port (5432) on this host;
  - the process would read a .env named by VIN_CENTRAL_HOME / VINCENTRAL_ENV that lies inside a live tree.

The module needs only the standard library and imports `demandlab` itself, so it checks the module that will really be used.
It prints paths and key NAMES, never environment values (a DSN is only parsed for its port).
"""
from __future__ import annotations

import importlib
import importlib.metadata
import os
import pwd
import sys
from pathlib import Path
from urllib.parse import urlparse

#: sysexits EX_CONFIG: the process is configured in a way that must not run.
EXIT_CODE = 78

#: names under the account home that are the LIVE system on the GPU host: never a library, data or env source for a staged process
LIVE_TREE_NAMES = ("vin-demand-lab", "vin-oracle", "VIN-Intelligence-Platform-Docs", "pgdata", "backups", "logs")
LIVE_PG_PORT = 5432


def account_home() -> str:
    """The real home directory of the account running the process (password database; $HOME can be set by anyone)."""
    try:
        return os.path.realpath(pwd.getpwuid(os.getuid()).pw_dir)
    except KeyError:  # a container user without a passwd entry: fall back to $HOME, the live-tree denylist then has nothing to match
        return os.path.realpath(str(Path.home()))


def live_trees() -> list[str]:
    home = account_home()
    return [os.path.realpath(os.path.join(home, n)) for n in LIVE_TREE_NAMES]


def roots() -> tuple[str, str]:
    """(releases root, stage data root), both as real paths. Fixed: no environment variable moves them."""
    home = Path(account_home()) / "platform"
    return os.path.realpath(home / "releases"), os.path.realpath(home / "data")


def _inside(path: str, root: str) -> bool:
    """True when `path` is `root` or lies below it. Component-wise, so /a/data2 is not inside /a/data."""
    root = root.rstrip(os.sep)
    return path == root or path.startswith(root + os.sep)


def _editable_installs() -> list[str]:
    """Why the environment looks like a plain-pip-freeze rebuild: demandlab installed as a distribution or by an editable finder."""
    found: list[str] = []
    try:
        d = importlib.metadata.distribution("demandlab")
        direct = (d.read_text("direct_url.json") or "").replace(" ", "")
        kind = "editable install" if '"editable":true' in direct else "installed distribution"
        found.append(f"demandlab is an {kind} in this environment ({d.locate_file('')}); it must be found by PYTHONPATH only")
    except importlib.metadata.PackageNotFoundError:
        pass
    for finder in sys.meta_path:
        mod = getattr(finder, "__module__", "") or ""
        if mod.startswith("__editable__") and "demandlab" in mod:
            found.append(f"an editable-install import hook ({mod}) is active")
    return found


def _live_hit(path: str) -> str | None:
    """The live tree `path` lies in, or None."""
    real = os.path.realpath(path)
    for t in live_trees():
        if _inside(real, t):
            return t
    return None


def live_leaks(environ: dict[str, str] | None = None) -> list[str]:
    """Ways a staged process would reach the LIVE vin-central although the library path and data dir are right.

    Mirrors the lookups of demandlab.dealers.lots.dsn() and demandlab.dealers.export.default_env_file(), which fall back to
    <home>/VIN-Intelligence-Platform-Docs/apps/backend/.env (the live backend's file, with the live DATABASE_URL) when
    VIN_CENTRAL_DSN, DATABASE_URL, VIN_CENTRAL_HOME and VINCENTRAL_ENV are all absent. Values are never printed."""
    env = os.environ if environ is None else environ
    home = account_home()
    live_central = os.path.join(home, "VIN-Intelligence-Platform-Docs")
    out: list[str] = []
    explicit = False
    for key in ("VIN_CENTRAL_DSN", "DATABASE_URL"):
        val = env.get(key)
        if not val:
            continue
        explicit = True
        try:
            port = urlparse(val).port
        except ValueError:
            port = None
        host = (urlparse(val).hostname or "") if "://" in val else ""
        if port == LIVE_PG_PORT and host in ("localhost", "127.0.0.1", "::1", ""):
            out.append(f"{key} names the live Postgres port {LIVE_PG_PORT} on this host (the stage cluster is 5434)")
    central_home = env.get("VIN_CENTRAL_HOME") or live_central
    dsn_env = os.path.join(central_home, "apps", "backend", ".env")
    if not explicit and os.path.exists(dsn_env):
        hit = _live_hit(dsn_env)
        out.append(f"dealers.lots.dsn() would read {dsn_env}"
                   + (f" (inside the live tree {hit})" if hit else "")
                   + ": set VIN_CENTRAL_HOME to a directory without apps/backend/.env (deploy/services.yaml sets it for every staged service)")
    elif env.get("VIN_CENTRAL_HOME") and _live_hit(env["VIN_CENTRAL_HOME"]):
        out.append(f"VIN_CENTRAL_HOME points into the live tree {_live_hit(env['VIN_CENTRAL_HOME'])}")
    env_file = env.get("VINCENTRAL_ENV") or os.path.join(live_central, "apps", "backend", ".env")
    if env.get("VINCENTRAL_ENV"):
        env_file = os.path.expanduser(env_file)
    if _live_hit(env_file) and (os.path.exists(env_file) or env.get("VINCENTRAL_ENV")):
        out.append(f"dealers.export.default_env_file() would be {env_file}, inside the live tree {_live_hit(env_file)}"
                   + ("" if env.get("VINCENTRAL_ENV") else ": set VINCENTRAL_ENV to a path outside the live trees (deploy/services.yaml does)"))
    return out


def problems(releases: str | None = None, data: str | None = None, environ: dict[str, str] | None = None) -> list[str]:
    """Every reason this process must not run; an empty list means the arrangement is the staged one.

    `releases` and `data` replace the fixed roots (tests); no environment variable can."""
    rel_root, data_root = roots()
    rel_root = os.path.realpath(releases) if releases else rel_root
    data_root = os.path.realpath(data) if data else data_root
    out: list[str] = []
    for what, root in (("releases root", rel_root), ("data root", data_root)):
        hit = _live_hit(root)
        if hit:
            out.append(f"the {what} {root} lies inside the live tree {hit}")
    out.extend(live_leaks(environ))
    try:
        demandlab = importlib.import_module("demandlab")
        config = importlib.import_module("demandlab.config")
    except Exception as e:  # noqa: BLE001 - the reason is the message
        out.append(f"demandlab cannot be imported ({type(e).__name__}: {e}); PYTHONPATH must name <platform>/releases/<label>/lab/backend")
        return out
    lib = os.path.realpath(getattr(demandlab, "__file__", "") or "")
    if lib and _live_hit(lib):
        out.append(f"demandlab is imported from the live tree {_live_hit(lib)} ({lib})")
    if not _inside(lib, rel_root):
        out.append(f"demandlab is imported from {lib or '(unknown)'}, which is not under {rel_root} (the staged lab copy)")
    for attr in ("DATA_DIR", "SNAPSHOT_DIR", "REFERENCE_DIR"):
        p = getattr(config, attr, None)
        if p is None:
            out.append(f"demandlab.config.{attr} is missing")
            continue
        real = os.path.realpath(p)
        if _live_hit(real):
            out.append(f"demandlab.config.{attr} = {p} resolves into the live tree {_live_hit(real)}")
        if not _inside(real, data_root):
            out.append(f"demandlab.config.{attr} = {p} resolves to {real}, which is not under {data_root} (the stage data root)")
    out.extend(_editable_installs())
    return out


def enforce(releases: str | None = None, data: str | None = None) -> None:
    """Exit the process (code 78) with the reasons on stderr unless the staged arrangement holds."""
    bad = problems(releases, data)
    if bad:
        print("startup assert FAILED: this process would not run on the staged library and the stage data root:", file=sys.stderr)
        for line in bad:
            print(f"  - {line}", file=sys.stderr)
        raise SystemExit(EXIT_CODE)


def main() -> int:
    bad = problems()
    rel_root, data_root = roots()
    if bad:
        print("startup assert FAILED:")
        for line in bad:
            print(f"  - {line}")
        return EXIT_CODE
    lib = os.path.realpath(sys.modules["demandlab"].__file__)
    cfg = sys.modules["demandlab.config"]
    print(f"startup assert ok: demandlab {lib} (under {rel_root}); DATA_DIR {os.path.realpath(cfg.DATA_DIR)} (under {data_root})")
    return 0


if __name__ == "__main__":
    sys.exit(main())
