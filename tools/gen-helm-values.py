#!/usr/bin/env python3
"""tools/gen-helm-values.py - render Kubernetes values DRAFTS and the DevOps table from deploy/services.yaml.

RUNS ON THE GPU HOST ONLY (the standing order: nothing executes on the laptop). It writes only under --out.

IMPORTANT about the output. DevOps's "cai" chart is not in this repository and its values schema is unknown to us
(an open question for DevOps). The key names in the generated files are DESCRIPTIVE, not the chart's: they
say what each workload needs, so DevOps can map them onto the chart. Nothing generated here is ever sent without
decision D8, and no file of DevOps's is edited.

Usage
  gen-helm-values.py --check                         validate the manifest (same checks as gen-host.py --check)
  gen-helm-values.py --env k8s-test --out DIR        values-<release>.<env>.yaml for every workload ('all' = both environments)
  gen-helm-values.py --doc-table                     the markdown table of workloads and resources (stdout)
  gen-helm-values.py --check-doc DOCUMENT.md
                                                     the table in the document equals the generated one, the required
                                                     topics are present, and no secret-looking assignment appears

Secrets: the files carry key NAMES only (vault.secretKeys, vault.configKeys). A static value appears only for a non-secret
key whose value the plan fixes. The Vault path is test|prod/vin-central/<app>; the secret inside it must be named ".env"
(a dotenv body), which is the contract of the existing projects.
"""
import argparse
import importlib.util
import os
import re
import sys

HERE = os.path.dirname(os.path.abspath(__file__))


def _load_common():
    spec = importlib.util.spec_from_file_location("gen_common", os.path.join(HERE, "gen-common.py"))
    mod = importlib.util.module_from_spec(spec)
    spec.loader.exec_module(mod)
    return mod


C = _load_common()

TABLE_BEGIN = "<!-- BEGIN GENERATED: workloads-table (tools/gen-helm-values.py --doc-table) -->"
TABLE_END = "<!-- END GENERATED: workloads-table -->"

REQUIRED_TOPICS = [
    ("NOT SENT", "the draft banner (decision D8)"),
    ("vin_central_models", "the fourth project"),
    ("ClusterIP", "models is ClusterIP"),
    ("NetworkPolicy", "network policy"),
    ("GPU", "GPU pool"),
    ("ReadWriteMany", "shared volume for the data root"),
    ("10.25.0.114", "ClickHouse egress"),
    ("PITR", "point-in-time recovery"),
    ("1 GB", "database size floor"),
    ("deploy/db/bootstrap", "DBA-run role bootstrap"),
    ("rebuild", "key rotation means rebuilding both images"),
    ("RabbitMQ", "withdrawn ask"),
    ("pgvector", "withdrawn ask"),
    ("Google Drive", "withdrawn ask"),
    ("SCHEDULER_ENABLED", "scheduler default question"),
    ("probe", "probe defaults question"),
    ("replica", "replica defaults question"),
    ("include", "CI include"),
]

SECRET_ASSIGN = re.compile(r"\b[A-Z][A-Z0-9_]*(PASSWORD|SECRET|TOKEN|PRIVATE_KEY|API_KEY)\b\s*[=:]\s*[\"']?[A-Za-z0-9+/_\-]{6,}")


def release_of(man, svc_name):
    s = man.services.get(svc_name) or {}
    k = s.get("k8s") or {}
    return k.get("release")


def build_values(man, envname, svc_name, svc):
    k = svc["k8s"]
    ed = man.env_def(envname)
    static_env, secret_keys, config_keys = {}, [], []
    for e in svc.get("env") or []:
        if not C.Manifest.entry_applies(e, "k8s"):
            continue
        if e.get("family"):
            secret_keys.append(e["name"])
            continue
        v, err = man.static_value(e, envname, "service %s" % svc_name)
        if err:
            raise SystemExit(err)
        if v is not None:
            static_env[e["name"]] = v
        elif e.get("secret"):
            secret_keys.append(e["name"])
        else:
            config_keys.append(e["name"])
    r = k["resources"]
    res = {"requests": {"cpu": r["cpu_request"], "memory": r["memory_request"]},
           "limits": {"cpu": r["cpu_limit"], "memory": r["memory_limit"]}}
    if r.get("gpu"):
        res["limits"]["nvidia.com/gpu"] = int(r["gpu"])
    ingress = k.get("ingress")
    if svc_name == "web":
        ing = {"enabled": True, "host": ed.get("web_host")}
    elif ingress == "existing":
        ing = {"enabled": "existing (see question Q6)", "note": "the backend ingress exists today; the browser path is the web image's /api/ proxy"}
    else:
        ing = {"enabled": False}
    out = {
        "release": k["release"],
        "name": k["name"],
        "environment": envname,
        "namespace": ed.get("namespace"),
        "project": k["project"],
        "image": {"context": k["image_context"], "tag": "set by CI to the commit sha (never latest)",
                  "sameImageAs": ("vincentralmodels" if svc_name in ("estimate", "batch", "gpu", "tailer") else None)},
        "workload": {
            "kind": k["workload"],
            "replicas": k["replicas"],
            "command": k.get("command"),
            "containerPort": k.get("port"),
            "nodePool": k["node_pool"],
            "terminationGracePeriodSeconds": k.get("termination_grace_s"),
            "queue": svc.get("queue"),
            "platformRole": svc.get("role"),
        },
        "service": ({"type": k.get("service_type", "ClusterIP"), "port": k.get("port")} if k.get("port") else None),
        "ingress": ing,
        "resources": res,
        "resourcesBasis": r["basis"],
        "probes": k.get("probes"),
        "env": static_env,
        "vault": {
            "path": "%s/%s" % (ed.get("vault_env"), k["vault_path"]),
            "secretNameInKv": ".env",
            "secretKeys": sorted(secret_keys),
            "configKeys": sorted(config_keys),
            "note": "names only; the values live in Vault and are baked into the image at build time, so a change means a rebuild",
        },
        "volumes": [],
        "networkPolicy": network_policy(man, svc_name, svc),
    }
    for vol in k.get("volumes") or []:
        if vol == "data-root":
            out["volumes"].append({"name": "data-root", "mountPath": ed.get("data_root"), "accessMode": "ReadWriteMany",
                                   "sizeProposal": "50Gi", "note": "POSIX semantics required: atomic rename, flock, mmap"})
        if vol == "dealers-data":
            out["volumes"].append({"name": "dealers-data", "mountPath": "%s/dealers" % ed.get("data_root"), "accessMode": "ReadWriteMany",
                                   "sizeProposal": "5Gi", "note": "dealer PII: mounted into batch and gpu pods only; mode 0700 inside"})
    if k.get("note"):
        out["note"] = k["note"]
    return out


def network_policy(man, svc_name, svc):
    k = svc["k8s"]
    ing = []
    for src in k.get("network_ingress_from") or []:
        rel = release_of(man, src)
        if rel:
            ing.append({"fromInstance": rel, "port": k.get("port")})
    eg = [{"to": "kube-dns", "ports": ["53/udp", "53/tcp"]}]
    needs_db = svc_name in ("api", "models", "estimate", "batch", "gpu", "tailer")
    if needs_db:
        eg.append({"to": "managed PostgreSQL (address and port from DevOps)", "ports": ["5432/tcp"]})
    if svc_name in ("models", "estimate", "batch", "gpu", "scrape", "web"):
        eg.append({"toInstance": "vincentralbackend", "ports": ["8080/tcp"]})
    if svc_name == "api":
        eg.append({"toInstance": "vincentralmodels", "ports": ["8080/tcp"]})
    for ex in k.get("egress_extra") or []:
        spec = man.external.get(ex) or {}
        eg.append({"to": "%s/32" % spec.get("host"), "ports": ["%s/tcp" % spec.get("port")], "note": spec.get("access")})
    hosts = k.get("egress_hosts")
    if k.get("egress_hosts_from"):
        hosts = (man.external.get(k["egress_hosts_from"]) or {}).get("hosts")
    if hosts:
        eg.append({"toHosts": list(hosts), "ports": ["443/tcp"]})
    return {"defaultDenyIngress": True, "defaultDenyEgress": True, "ingress": ing, "egress": eg}


def dump_values(man, envname, svc_name, data):
    import yaml
    header = [
        "# GENERATED by tools/gen-helm-values.py from deploy/services.yaml (manifest sha256 %s). DO NOT EDIT; regenerate." % man.sha[:16],
        "# %s, %s. DRAFT values, NOT SENT (decision D8). Key names are DESCRIPTIVE: the cai chart's schema is unknown to us (Q1)." % (svc_name, envname),
        "# Secrets: names only (vault.secretKeys). No value is in this file, and none may ever be.",
    ]
    body = yaml.safe_dump(data, sort_keys=False, default_flow_style=False, allow_unicode=True, width=120)
    return "\n".join(header) + "\n" + body


def doc_table(man):
    rows = ["| Workload | Release (chart name) | Replicas | CPU request / limit | Memory request / limit | GPU | Node pool | Port | Ingress | Basis of the figures |",
            "| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |"]
    for name, svc in man.services.items():
        k = svc.get("k8s")
        if not k or svc.get("smoke"):
            continue
        r = k["resources"]
        ing = k.get("ingress")
        ing_txt = "public" if ing is True else ("existing" if ing == "existing" else "none")
        rows.append("| %s | %s | %s | %s / %s | %s / %s | %s | %s | %s | %s | %s |" % (
            name, k["name"], k["replicas"], r["cpu_request"], r["cpu_limit"], r["memory_request"], r["memory_limit"],
            r.get("gpu", "-"), k["node_pool"], k.get("port") or "-", ing_txt, r["basis"]))
    return "\n".join(rows)


def check_doc(man, path):
    problems = []
    if not os.path.isfile(path):
        return ["document not found: %s" % path]
    text = open(path, "r", encoding="utf-8").read()
    if TABLE_BEGIN not in text or TABLE_END not in text:
        problems.append("the generated table markers are missing")
    else:
        got = text.split(TABLE_BEGIN, 1)[1].split(TABLE_END, 1)[0].strip()
        want = doc_table(man).strip()
        if got != want:
            problems.append("the table in the document differs from `gen-helm-values.py --doc-table` (regenerate it)")
    for needle, why in REQUIRED_TOPICS:
        if needle.lower() not in text.lower():
            problems.append("topic missing: %r (%s)" % (needle, why))
    for name, svc in man.services.items():
        k = svc.get("k8s")
        if k and not svc.get("smoke") and k["name"] not in text:
            problems.append("workload %s is not mentioned in the document" % k["name"])
    for i, line in enumerate(text.splitlines(), 1):
        if SECRET_ASSIGN.search(line):
            problems.append("line %d looks like a secret assignment" % i)
    low = text.lower()
    # the withdrawn asks must be marked as withdrawn, never requested
    for needle in ("rabbitmq", "pgvector", "google drive"):
        idx = [m.start() for m in re.finditer(needle, low)]
        if idx and not any("no longer" in low[max(0, i - 600): i + 600] or "withdraw" in low[max(0, i - 600): i + 600] for i in idx):
            problems.append("%s is mentioned but never marked withdrawn" % needle)
    return problems


def main():
    C.require_host()
    ap = argparse.ArgumentParser(description="Render Kubernetes values drafts from deploy/services.yaml")
    ap.add_argument("--manifest", default=None)
    ap.add_argument("--config-md", default=None)
    ap.add_argument("--env", default="all")
    ap.add_argument("--out", default=None)
    ap.add_argument("--check", action="store_true")
    ap.add_argument("--doc-table", action="store_true")
    ap.add_argument("--check-doc", default=None, metavar="FILE")
    args = ap.parse_args()

    root = os.path.dirname(HERE)
    man = C.Manifest(args.manifest or os.path.join(root, "deploy", "services.yaml"))
    config_md = args.config_md or os.path.join(root, "deploy", "CONFIG.md")

    if args.check:
        res = C.validate(man, config_md)
        fails = 0
        for ok, msg in res:
            print(("PASS  " if ok else "FAIL  ") + msg)
            fails += 0 if ok else 1
        print("gen-helm-values --check: %d check(s), %d failing" % (len(res), fails))
        return 1 if fails else 0

    if args.doc_table:
        print(doc_table(man))
        return 0

    if args.check_doc:
        problems = check_doc(man, args.check_doc)
        for p in problems:
            print("FAIL  %s" % p)
        print("gen-helm-values --check-doc: %s" % ("%d problem(s)" % len(problems) if problems else "the document is consistent with the manifest"))
        return 1 if problems else 0

    if not args.out:
        sys.stderr.write("gen-helm-values: --out DIR is required\n")
        return 2
    bad = [m for ok, m in C.validate(man, config_md) if not ok]
    if bad:
        for m in bad:
            sys.stderr.write("FAIL  %s\n" % m)
        sys.stderr.write("gen-helm-values: REFUSED: the manifest does not pass --check\n")
        return 1
    envs = [n for n, d in man.environments.items() if d.get("kind") == "k8s" and d.get("renderable")]
    if args.env != "all":
        if args.env not in envs:
            sys.stderr.write("gen-helm-values: %s is not a renderable k8s environment (%s)\n" % (args.env, ", ".join(envs)))
            return 2
        envs = [args.env]
    out = os.path.abspath(os.path.expanduser(args.out))
    os.makedirs(out, exist_ok=True)
    n = 0
    for envname in envs:
        for name, svc in man.services.items():
            if not svc.get("k8s") or svc.get("smoke"):
                continue
            data = build_values(man, envname, name, svc)
            p = os.path.join(out, "values-%s.%s.yaml" % (svc["k8s"]["release"], envname))
            with open(p, "w", encoding="utf-8") as f:
                f.write(dump_values(man, envname, name, data))
            n += 1
    print("gen-helm-values: wrote %d values draft(s) for %s into %s" % (n, ", ".join(envs), out))
    return 0


if __name__ == "__main__":
    sys.exit(main())
