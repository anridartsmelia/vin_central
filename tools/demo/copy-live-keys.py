#!/usr/bin/env python3
"""Copy the paid provider keys from the LIVE vin-central backend env into the demo env. HOST ONLY; run by the USER:
   ssh $VIN_HOST python3 - < tools/demo/copy-live-keys.py   (then restart the demo Nest so it reads them)

Reads (never writes) ~/VIN-Intelligence-Platform-Docs/apps/backend/.env (and, for the Anthropic key only if it is not
there, ~/vin-demand-lab/backend/.env). Writes ~/platform/env/demo-api.env (mode 600) after a mode-600 backup.
Prints key NAMES, counts and the file mode only - never a value.
"""
import os, re, stat, sys, time, tempfile

HOME = os.path.expanduser('~')
LIVE = os.path.join(HOME, 'VIN-Intelligence-Platform-Docs/apps/backend/.env')
LAB = os.path.join(HOME, 'vin-demand-lab/backend/.env')
DST = os.path.join(HOME, 'platform/env/demo-api.env')
BACKUPS = os.path.join(HOME, 'platform/rollback/env-backups')

SECRETS = ['APIAUCTIONS_API_TOKEN', 'CARFAX_USER', 'CARFAX_PASSWORD']
ANTHROPIC = ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN']
CONFIG = ['APIAUCTIONS_BASE_URL', 'CARFAX_BASE_URL', 'CARFAX_POLL_INTERVAL_MS', 'CARFAX_MAX_POLLS', 'NHTSA_BASE_URL']
LINE = re.compile(r'^\s*(?:export\s+)?([A-Za-z_][A-Za-z0-9_]*)\s*=(.*)$')


def parse(path):
    """dotenv-style: KEY=VALUE, optional export, surrounding quotes stripped, unquoted ' #comment' stripped."""
    out = {}
    with open(path, encoding='utf-8', errors='strict') as f:
        for raw in f:
            raw = raw.rstrip('\r\n')
            if not raw.strip() or raw.lstrip().startswith('#'):
                continue
            m = LINE.match(raw)
            if not m:
                continue
            k, v = m.group(1), m.group(2).strip()
            if len(v) >= 2 and v[0] == v[-1] and v[0] in '"\'':
                v = v[1:-1]
            else:
                v = re.split(r'\s+#', v, maxsplit=1)[0].strip()
            out[k] = v
    return out


def main():
    if stat.S_IMODE(os.stat(DST).st_mode) != 0o600:
        sys.exit('demo-api.env is not mode 600; refusing')
    live = parse(LIVE)
    want = {}
    found, missing = [], []
    for k in SECRETS:
        if live.get(k, ''):
            want[k] = live[k]; found.append(k)
        else:
            missing.append(k)
    anth = next((k for k in ANTHROPIC if live.get(k, '')), None)
    anth_src = 'live vin-central .env'
    src_vals = live
    if anth is None and os.path.exists(LAB):
        lab = parse(LAB)
        anth = next((k for k in ANTHROPIC if lab.get(k, '')), None)
        anth_src, src_vals = 'vin-demand-lab backend .env', lab
    if anth:
        want[anth] = src_vals[anth]; found.append(f'{anth} (from {anth_src})')
    else:
        missing.append('ANTHROPIC_API_KEY/ANTHROPIC_AUTH_TOKEN')
    for v in want.values():
        if '\n' in v or '\r' in v:
            sys.exit('a value contains a newline; refusing (name not shown)')

    with open(DST, encoding='utf-8') as f:
        lines = f.read().splitlines()
    have = {}
    for i, l in enumerate(lines):
        m = LINE.match(l)
        if m and m.group(1) not in have:
            have[m.group(1)] = (i, m.group(2).strip())

    cfg_copied, cfg_kept, cfg_absent = [], [], []
    for k in CONFIG:
        if k in have and have[k][1]:
            cfg_kept.append(k)
        elif live.get(k, ''):
            want[k] = live[k]; cfg_copied.append(k)
        else:
            cfg_absent.append(k)

    # backup (mode 600) before any change
    os.makedirs(BACKUPS, mode=0o700, exist_ok=True)
    stamp = time.strftime('%Y%m%dT%H%M%SZ', time.gmtime())
    bak = os.path.join(BACKUPS, f'demo-api.env.{stamp}.before-golive')
    fd = os.open(bak, os.O_WRONLY | os.O_CREAT | os.O_EXCL, 0o600)
    with os.fdopen(fd, 'w', encoding='utf-8') as b, open(DST, encoding='utf-8') as s:
        b.write(s.read())

    for k, v in want.items():
        if k in have:
            lines[have[k][0]] = f'{k}={v}'
        else:
            lines.append(f'{k}={v}')
    old = os.umask(0o077)
    try:
        tfd, tmp = tempfile.mkstemp(dir=os.path.dirname(DST), prefix='.demo-api.env.')
        with os.fdopen(tfd, 'w', encoding='utf-8') as t:
            t.write('\n'.join(lines) + '\n')
        os.chmod(tmp, 0o600)
        os.replace(tmp, DST)
    finally:
        os.umask(old)
    want.clear(); live.clear()

    print('copied (secret key names):', ', '.join(found) or 'none')
    print('not found in the live env:', ', '.join(missing) or 'none')
    print('config copied:', ', '.join(cfg_copied) or 'none', '| already set in demo:', ', '.join(cfg_kept) or 'none',
          '| absent in live (code default applies):', ', '.join(cfg_absent) or 'none')
    print('backup:', bak, 'mode', oct(stat.S_IMODE(os.stat(bak).st_mode))[2:])
    print('demo-api.env mode', oct(stat.S_IMODE(os.stat(DST).st_mode))[2:])


if __name__ == '__main__':
    main()
