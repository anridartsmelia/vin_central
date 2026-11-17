#!/usr/bin/env python3
"""tools/gen-common.py - loader and checks shared by tools/gen-host.py and tools/gen-helm-values.py.

RUNS ON THE GPU HOST ONLY (the standing order: nothing executes on the laptop). It is loaded by path
(importlib), not imported by name, because the file name has a hyphen.

What it knows
  - deploy/services.yaml: the one manifest of every platform service (see the header of that file).
  - deploy/CONFIG.md: the committed list of env key NAMES per service. The manifest must list exactly those names.
  - tools/stage/ports.env the live and stage port map (live ports are frozen).

It never reads, prints or stores a secret VALUE. The one function that opens a host env file (env_file_report) keeps key
names and two booleans (present, non-empty) and discards every value in the same statement.
"""
import copy
import hashlib
import os
import platform
import re
import sys

ALLOWED_SERVICE_ROLES = {"api", "estimate", "tailer", "supervisor", "redirector", "edge-guard"}
ALLOWED_JOB_ROLES = {"batch", "gpu"}
KEY_RE = re.compile(r"^[A-Z][A-Z0-9_]*\*?$")
KNOWN_VOLUMES = {"data-root", "dealers-data"}
BRACE_RE = re.compile(r"\{([A-Za-z_][A-Za-z0-9_]*)\}")


def require_host():
    if platform.system() != "Linux":
        sys.stderr.write("refusing to run here: the generators run on the GPU host only (ssh to 10.36.0.14 first)\n")
        sys.exit(2)


def load_yaml(path):
    try:
        import yaml
    except ImportError:
        sys.stderr.write("PyYAML is required (the host's python3 has it; or ~/platform/scratch/venv-contracts/bin/python)\n")
        sys.exit(2)
    with open(path, "r", encoding="utf-8") as f:
        return yaml.safe_load(f)


def repo_root_of(manifest_path):
    return os.path.dirname(os.path.dirname(os.path.abspath(manifest_path)))


def sha256_file(path):
    h = hashlib.sha256()
    with open(path, "rb") as f:
        for chunk in iter(lambda: f.read(65536), b""):
            h.update(chunk)
    return h.hexdigest()


def parse_ports_env(path):
    """KEY=VALUE or KEY="V" lines of tools/stage/ports.env -> dict of strings (comments stripped)."""
    out = {}
    if not os.path.isfile(path):
        return out
    with open(path, "r", encoding="utf-8") as f:
        for line in f:
            line = line.split("#", 1)[0].strip()
            if "=" not in line:
                continue
            k, v = line.split("=", 1)
            out[k.strip()] = v.strip().strip('"')
    return out


class Manifest:
    def __init__(self, path):
        self.path = os.path.abspath(path)
        self.root = repo_root_of(self.path)
        self.sha = sha256_file(self.path)
        self.raw = load_yaml(self.path)
        self.errors = []
        if not isinstance(self.raw, dict) or self.raw.get("schema") != 1:
            self.errors.append("manifest: schema must be 1")
            self.raw = {"environments": {}, "services": {}}
        self.environments = self.raw.get("environments") or {}
        self.external = self.raw.get("external") or {}
        self.services = self._expand(self.raw.get("services") or {})
        ports = parse_ports_env(os.path.join(self.root, "tools", "stage", "ports.env"))
        self.live_ports = set(ports.get("LIVE_PORTS", "3001 5190 5173 5180 8099 8110 8600 5432").split())
        self.stage_app_ports = set(ports.get("STAGE_APP_PORTS", "3101 3102 8199 3201 8299").split())

    # ---- expansion of `extends` --------------------------------------------------------------------------------
    def _expand(self, services):
        out = {}
        for name, svc in services.items():
            if "extends" in svc:
                parent = services.get(svc["extends"])
                if parent is None:
                    self.errors.append("service %s extends unknown service %s" % (name, svc["extends"]))
                    out[name] = svc
                    continue
                merged = copy.deepcopy(parent)
                for k, v in svc.items():
                    if k in ("extends", "env_overrides"):
                        continue
                    merged[k] = copy.deepcopy(v)
                for key, over in (svc.get("env_overrides") or {}).items():
                    hit = [e for e in merged.get("env", []) if e.get("name") == key]
                    if not hit:
                        self.errors.append("service %s: env_overrides names %s, which %s does not have" % (name, key, svc["extends"]))
                        continue
                    st = hit[0].setdefault("static", {})
                    st.update(over)
                merged["extended_from"] = svc["extends"]
                out[name] = merged
            else:
                out[name] = copy.deepcopy(svc)
        return out

    # ---- environment helpers -----------------------------------------------------------------------------------
    def env_def(self, envname):
        return self.environments.get(envname)

    def env_vars(self, envname):
        """Template variables of one environment: every scalar field except structure words."""
        d = self.environments.get(envname) or {}
        skip = {"kind", "renderable", "reason", "live_ports_ok", "namespace", "vault_env", "web_host"}
        return {k: v for k, v in d.items() if k not in skip}

    def kind_of(self, envname):
        return (self.environments.get(envname) or {}).get("kind")

    def resolve_template(self, value, envname, where):
        """Replace {name} with the environment's variable. {HOME} stays (the launcher turns it into $HOME).
        Returns (string, error-or-None)."""
        vars_ = self.env_vars(envname)

        def sub(m):
            key = m.group(1)
            if key == "HOME":
                return m.group(0)
            if key not in vars_:
                raise KeyError(key)
            if vars_[key] is None:
                raise KeyError(key + " (null in " + envname + ")")
            return str(vars_[key])

        try:
            return BRACE_RE.sub(sub, str(value)), None
        except KeyError as e:
            return None, "%s: unknown or unset template variable {%s} for environment %s" % (where, e.args[0], envname)

    def static_value(self, entry, envname, where="env"):
        """Most specific static value of an env entry for one environment: exact environment, its kind, all.
        Returns (value-or-None, error-or-None)."""
        st = entry.get("static") or {}
        kind = self.kind_of(envname)
        for key in (envname, kind, "all"):
            if key in st:
                return self.resolve_template(st[key], envname, "%s %s" % (where, entry.get("name")))
        return None, None

    @staticmethod
    def entry_applies(entry, kind):
        envs = entry.get("envs")
        return envs is None or kind in envs

    def host_enabled(self, svc, envname):
        h = svc.get("host")
        if not h:
            return False
        en = h.get("enabled", True)
        if isinstance(en, dict):
            return bool(en.get(envname, True))
        return bool(en)

    def host_port(self, svc, envname):
        h = svc.get("host") or {}
        return (h.get("ports") or {}).get(envname)


# ---- CONFIG.md -------------------------------------------------------------------------------------------------
def _cells(line):
    parts = [c.strip() for c in line.strip().strip("|").split("|")]
    return parts


def _tokens(cell):
    return [t for t in re.findall(r"`([A-Za-z0-9_*\-.]+)`", cell) if KEY_RE.match(t)]


def parse_config_md(path):
    """Return {'groups': {group: set(names)}, 'cookies': set(names), 'hostfiles': {file: set(names)}}.
    Groups: api, models, estimate, batch, gpu, tailer, scrape, web. Only names are read."""
    groups = {}
    cookies = set()
    hostfiles = {}
    section = None
    with open(path, "r", encoding="utf-8") as f:
        lines = f.read().splitlines()
    for line in lines:
        m = re.match(r"^##\s+(\d+)\.", line)
        if m:
            section = int(m.group(1))
            continue
        if not line.startswith("|"):
            continue
        cells = _cells(line)
        if not cells or set(cells[0]) <= set("- :"):
            continue
        first = cells[0]
        if first in ("Key", "Worker", "Environment", "File"):
            continue
        if section == 1 and len(cells) >= 3:
            for t in re.findall(r"`([^`]+)`", cells[2]):
                cookies.add(t)
        elif section in (2, 3, 6):
            g = {2: "api", 3: "models", 6: "web"}[section]
            groups.setdefault(g, set()).update(_tokens(first))
        elif section == 4 and len(cells) >= 4:
            name = first.lower()
            for g in ("estimate", "batch", "gpu", "tailer", "scrape"):
                if name.startswith(g):
                    toks = _tokens(cells[3])
                    if toks:
                        groups.setdefault(g, set()).update(toks)
                    elif "same as batch" in cells[3].lower():
                        groups["_gpu_same_as_batch"] = True
        elif section == 7 and len(cells) >= 2:
            fm = re.findall(r"`([^`]+\.env)`", first)
            if fm:
                hostfiles.setdefault(fm[0], set()).update(_tokens(cells[1]))
    if groups.pop("_gpu_same_as_batch", False):
        groups["gpu"] = set(groups.get("batch", set()))
    return {"groups": groups, "cookies": cookies, "hostfiles": hostfiles}


# ---- validation ------------------------------------------------------------------------------------------------
def looks_like_credential(value):
    v = str(value)
    if "-----BEGIN" in v:
        return True
    if re.match(r"^[a-z][a-z0-9+.\-]*://[^/\s:@]+:[^/\s@]+@", v):
        return True
    if re.fullmatch(r"[A-Za-z0-9+/=_\-]{32,}", v) and not re.fullmatch(r"[a-z\-]+", v):
        return True
    return False


def validate(man, config_md_path, check_names=True):
    """Return a list of (ok: bool, message). Never raises on a bad manifest, reports it."""
    res = []

    def ok(msg):
        res.append((True, msg))

    def bad(msg):
        res.append((False, msg))

    for e in man.errors:
        bad(e)
    if not man.services:
        bad("manifest has no services")
        return res

    # environments
    for en, d in man.environments.items():
        if d.get("kind") not in ("host", "k8s"):
            bad("environment %s: kind must be host or k8s" % en)
    if "stage" not in man.environments:
        bad("environment stage is missing")
    ok("environments: %s" % ", ".join(sorted(man.environments)))

    cookie_names = [d.get("cookie_name") for d in man.environments.values()]
    if len(set(cookie_names)) != len(cookie_names):
        bad("cookie names are not distinct per environment: %s" % cookie_names)
    else:
        ok("cookie names distinct per environment (%d)" % len(cookie_names))

    cfg = parse_config_md(config_md_path) if (config_md_path and os.path.isfile(config_md_path)) else None
    if cfg is None:
        bad("deploy/CONFIG.md not found at %s" % config_md_path)
    else:
        if set(c for c in cookie_names if c) == cfg["cookies"]:
            ok("cookie names equal deploy/CONFIG.md section 1 (%s)" % ", ".join(sorted(cfg["cookies"])))
        else:
            bad("cookie names differ from deploy/CONFIG.md section 1: manifest %s, config %s" % (sorted(cookie_names), sorted(cfg["cookies"])))

    all_ports = {}
    for name, svc in man.services.items():
        where = "service %s" % name
        role = svc.get("role")
        if role is not None and role not in (ALLOWED_SERVICE_ROLES | ALLOWED_JOB_ROLES):
            bad("%s: role %r is not an allow-listed VIN_PLATFORM_ROLE" % (where, role))
        if svc.get("heavy") and role not in ("api", "estimate", "batch", "gpu"):
            bad("%s: heavy services must carry role api, estimate, batch or gpu" % where)
        if role in ALLOWED_JOB_ROLES:
            h = svc.get("host") or {}
            if int(h.get("nice", 0)) < 10 or h.get("cpus") != "8-39":
                bad("%s: batch and gpu run at nice >= 10 on cores 8-39 (plan section 4)" % where)
        if role in ("api", "estimate", "tailer"):
            h = svc.get("host") or {}
            if h and h.get("cpus") not in (None, "0-7"):
                bad("%s: api, estimate and tailer are pinned to cores 0-7 (plan section 4)" % where)

        env = svc.get("env") or []
        names = [e.get("name") for e in env]
        if len(set(names)) != len(names):
            bad("%s: duplicate env names" % where)
        for e in env:
            n = e.get("name")
            if not n or not KEY_RE.match(n):
                bad("%s: env name %r is not an UPPER_CASE key name" % (where, n))
                continue
            if "secret" not in e or "required" not in e:
                bad("%s: env %s needs both `secret` and `required`" % (where, n))
            if e.get("secret") and e.get("static"):
                bad("%s: secret key %s must carry no static value" % (where, n))
            for env_key, val in (e.get("static") or {}).items():
                if looks_like_credential(val):
                    bad("%s: static value of %s looks like a credential" % (where, n))
            if e.get("blank_on") and not e.get("required"):
                bad("%s: %s has blank_on but is not required" % (where, n))
        # static values must resolve in every environment that renders this service
        for en, d in man.environments.items():
            if not d.get("renderable"):
                continue
            kind = d.get("kind")
            if kind == "host" and not man.host_enabled(svc, en) and not svc.get("host"):
                continue
            if kind == "k8s" and not svc.get("k8s"):
                continue
            for e in env:
                if not Manifest.entry_applies(e, kind):
                    continue
                v, err = man.static_value(e, en, where)
                if err:
                    bad(err)

        # host section
        h = svc.get("host")
        if h:
            for k in ("command", "workdir", "cpus", "nice", "numprocs", "stop_wait_s", "start_secs"):
                if k not in h:
                    bad("%s: host.%s is missing" % (where, k))
            if h.get("python") is not None and role is None:
                bad("%s: python services need a role" % where)
            for en, p in (h.get("ports") or {}).items():
                d = man.environments.get(en)
                if d is None:
                    bad("%s: host.ports names unknown environment %s" % (where, en))
                    continue
                p = str(p)
                if not d.get("live_ports_ok") and p in man.live_ports:
                    bad("%s: port %s in environment %s is a LIVE demo port" % (where, p, en))
                if en == "stage" and p not in man.stage_app_ports:
                    bad("%s: stage port %s is not one of the stage application ports %s" % (where, p, sorted(man.stage_app_ports)))
                if (en, p) in all_ports:
                    bad("%s: port %s in %s is also used by %s" % (where, p, en, all_ports[(en, p)]))
                all_ports[(en, p)] = name
                port_entry = [e for e in env if e.get("name") == "PORT"]
                if port_entry:
                    v, _ = man.static_value(port_entry[0], en, where)
                    if v is not None and str(v) != p:
                        bad("%s: PORT resolves to %s in %s but host.ports says %s" % (where, v, en, p))
            for e in env:
                if e.get("name") == "VIN_PLATFORM_ROLE":
                    v, _ = man.static_value(e, "stage", where)
                    if v != role:
                        bad("%s: VIN_PLATFORM_ROLE static value %r must equal role %r" % (where, v, role))
                if e.get("name") == "HOST":
                    v, _ = man.static_value(e, "stage", where)
                    if v is not None and v != "127.0.0.1":
                        bad("%s: HOST on stage must be 127.0.0.1 (plan rule 10), got %s" % (where, v))
                if e.get("name") == "VIN_ORACLE_URL":
                    v, _ = man.static_value(e, "stage", where)
                    if v is not None:
                        pm = re.search(r":(\d+)(/|$)", v)
                        if not pm or pm.group(1) in man.live_ports:
                            bad("%s: VIN_ORACLE_URL on stage must point at a closed non-live port, got port %s" % (where, pm.group(1) if pm else "none"))
                if e.get("name") == "DATA_ROOT":
                    v, _ = man.static_value(e, "stage", where)
                    if v is not None and v != "{HOME}/platform/data":
                        bad("%s: DATA_ROOT on stage must be {HOME}/platform/data, got %s" % (where, v))
                if e.get("name") == "DB_SYNC":
                    for en in man.environments:
                        v, _ = man.static_value(e, en, where)
                        if v is not None and v != "false":
                            bad("%s: DB_SYNC must be false everywhere" % where)
            if h.get("python") is not None and not svc.get("smoke") and not svc.get("fixture"):
                # review finding: the lab library's dealers code falls back to the LIVE vin-central .env and Postgres unless both are set
                for key in ("VIN_CENTRAL_HOME", "VINCENTRAL_ENV"):
                    ent = [e for e in env if e.get("name") == key]
                    if not ent:
                        bad("%s: %s must be set on stage (static value under {HOME}/platform): the lab library otherwise reads the LIVE vin-central .env" % (where, key))
                        continue
                    v, _ = man.static_value(ent[0], "stage", where)
                    if v is None or not v.startswith("{HOME}/platform/") or ".." in v:
                        bad("%s: %s on stage must be a static value under {HOME}/platform/, got %r" % (where, key, v))
            if svc.get("smoke") and (h.get("env_file") or any(e.get("secret") for e in env)):
                bad("%s: the smoke program must read no env file and no secret" % where)

        # k8s section
        k = svc.get("k8s")
        if k:
            for key in ("release", "name", "project", "vault_path", "workload", "replicas", "resources", "node_pool", "image_context"):
                if key not in k:
                    bad("%s: k8s.%s is missing" % (where, key))
            if k.get("name") and k.get("release") and k["name"] != "%s-cai" % k["release"]:
                bad("%s: k8s.name must be <release>-cai (got %s for release %s)" % (where, k.get("name"), k.get("release")))
            if k.get("port") not in (None, 8080):
                bad("%s: the cai chart serves 8080 only; k8s.port is %s" % (where, k.get("port")))
            if name not in ("web", "api") and k.get("ingress") not in (False, None):
                bad("%s: only the web image (and the existing backend ingress) may have an ingress" % where)
            if name == "models" and (k.get("ingress") is not False or k.get("service_type") != "ClusterIP"):
                bad("models must be ClusterIP with no ingress")
            for vol in k.get("volumes") or []:
                if vol not in KNOWN_VOLUMES:
                    bad("%s: unknown volume %s" % (where, vol))
            r = k.get("resources") or {}
            for key in ("cpu_request", "cpu_limit", "memory_request", "memory_limit", "basis"):
                if key not in r:
                    bad("%s: k8s.resources.%s is missing" % (where, key))
            if k.get("gpu") and r.get("gpu") != k.get("gpu"):
                bad("%s: gpu count must match in k8s.gpu and resources.gpu" % where)
            if k.get("gpu") and k.get("node_pool") != "gpu":
                bad("%s: a GPU workload belongs on node_pool gpu" % where)
            for src in k.get("network_ingress_from") or []:
                if src not in man.services:
                    bad("%s: network_ingress_from names unknown service %s" % (where, src))
            for ex in k.get("egress_extra") or []:
                if ex not in man.external:
                    bad("%s: egress_extra names unknown external %s" % (where, ex))
            if k.get("egress_extra") and name not in ("batch", "gpu"):
                bad("%s: only batch and gpu pods may reach ClickHouse" % where)

    if not any(not ok_ for ok_, _ in res):
        ok("manifest structure, ports, roles, static values and secrets rules")

    # names against deploy/CONFIG.md
    if check_names and cfg is not None:
        group_of = {"api-replica2": "api"}
        for name, svc in man.services.items():
            if svc.get("smoke") or svc.get("fixture"):
                continue   # test fixtures are not platform services: no key list in deploy/CONFIG.md
            g = group_of.get(name, name)
            want = cfg["groups"].get(g)
            if want is None:
                bad("deploy/CONFIG.md has no key list for %s" % g)
                continue
            have = set(e.get("name") for e in (svc.get("env") or []))
            if have == want:
                ok("env key names of %s equal deploy/CONFIG.md (%d names)" % (name, len(have)))
            else:
                bad("env key names of %s differ from deploy/CONFIG.md: only in manifest %s; only in CONFIG.md %s"
                    % (name, sorted(have - want), sorted(want - have)))
    return res


def env_file_report(man, env_dir, envname="stage"):
    """Names-only comparison of the host env files with the manifest. Opens each file once and keeps, per key NAME, only
    whether the line exists and whether its value is non-empty. Returns a list of (ok, message). No value leaves this function."""
    res = []
    kind = man.kind_of(envname)
    prefix = (man.env_def(envname) or {}).get("env_prefix", envname)
    by_file = {}
    for name, svc in man.services.items():
        h = svc.get("host")
        if svc.get("smoke") or not h or not h.get("env_file"):
            continue
        fname, err = man.resolve_template(h["env_file"], envname, "service %s host.env_file" % name)
        if err:
            res.append((False, err))
            continue
        by_file.setdefault(fname, []).append(name)
    for fname, users in sorted(by_file.items()):
        path = os.path.join(env_dir, fname)
        if not os.path.isfile(path):
            res.append((False, "%s: env file not found (used by %s)" % (fname, ", ".join(users))))
            continue
        mode = oct(os.stat(path).st_mode & 0o777)
        if mode != "0o600":
            res.append((False, "%s: mode is %s, must be 600" % (fname, mode)))
        present = {}
        with open(path, "r", encoding="utf-8", errors="replace") as f:
            for line in f:
                s = line.rstrip("\n")
                if not s or s.lstrip().startswith("#") or "=" not in s:
                    continue
                key, _, val = s.partition("=")
                present[key.strip()] = bool(val.strip())
                del val
        allowed = set()
        for u in users:
            allowed.update(e.get("name") for e in man.services[u].get("env") or [])
        extra = sorted(k for k in present if k not in allowed)
        if extra:
            res.append((False, "%s: key names the manifest does not list for %s: %s" % (fname, "/".join(users), extra)))
        else:
            res.append((True, "%s: %d key names, all listed in the manifest for %s; mode 600" % (fname, len(present), "/".join(users))))
        # required keys of each user: satisfied by a static value, by a non-empty file value, or blank_on
        for u in users:
            svc = man.services[u]
            missing = []
            for e in svc.get("env") or []:
                if not e.get("required") or not Manifest.entry_applies(e, kind):
                    continue
                if envname in (e.get("blank_on") or []):
                    continue
                v, _ = man.static_value(e, envname)
                if v is not None:
                    continue
                if not present.get(e["name"], False):
                    missing.append(e["name"])
            if missing:
                res.append((False, "%s: %s would stop at boot, required key(s) missing or empty: %s" % (fname, u, missing)))
            else:
                res.append((True, "%s: every required key of %s is present, static or allowed blank" % (fname, u)))
    return res
