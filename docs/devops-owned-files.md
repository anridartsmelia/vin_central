# DevOps-owned files (work package P0.6)

Written 2026-10-20. Rule 14 of the unified plan: DevOps's Dockerfile, nginx.conf,
docker-entrypoint.d and .gitlab-ci.yml, in all three apps, are copied byte for byte and are never
edited by us. What DevOps needs changed is sent to them as a request (decision D8: written, not
sent). A checksum file makes this checkable by a machine:

```
deploy/devops-owned.sha256                  the manifest (11 files, sha256, paths relative to the repository root)
tools/hygiene/check-devops-owned.sh        fails when a listed file differs, is missing, or when an unlisted DevOps file appears
tools/hygiene/gen-devops-owned.sh          rewrites the manifest (only when DevOps hands over new files)
```

## 1. The files

```
App               File                                     What it is
----------------  ---------------------------------------  --------------------------------------------------------------
apps/backend      Dockerfile                               node:20-alpine build, then runtime; copies only package*.json,
                                                           tsconfig*.json, nest-cli.json and src/; bakes in the Vault .env
                  .gitlab-ci.yml                           includes root/DevOps pipeline-templates (ref feature/vault);
                                                           ingress hosts, Vault paths, a manual pod_logs diagnostic job
                  .dockerignore                            build context filter
apps/frontend     Dockerfile                               Vite build, then nginx:alpine
                  nginx.conf                               port 8080, /api/ proxied to vincentralbackend-cai, no-cache config.js
                  docker-entrypoint.d/40-vin-config.sh     writes /config.js from API_BASE_URL at container start
                  .gitlab-ci.yml, .dockerignore            as above
apps/scrapers     Dockerfile, .gitlab-ci.yml, .dockerignore   the automation image; its CI includes the frontend template
```

The plan names four kinds of file (Dockerfile, nginx.conf, docker-entrypoint.d, .gitlab-ci.yml).
The manifest also holds the three `.dockerignore` files. They are DevOps's too: the commit
"Take DevOps's automation files verbatim, and stop carrying my annotations" restored the scrapers'
`.dockerignore` together with its Dockerfile and CI file, and a changed `.dockerignore` changes what
goes into their image. If DevOps says they are not theirs, delete the three lines from the manifest
and from both scripts' lists in the same change.

Not in the manifest, because they are ours: `vin-demand-lab/frontend/{Dockerfile,nginx.conf}`,
`vin-demand-lab/backend/{Dockerfile,Dockerfile.ai}` and everything in `vin-oracle`. DevOps does not
deploy those repositories. Also not in it: `deploy/k8s/**`, the old manifests, which the plan marks
"reference only" (P4.7), and `deploy/docker-compose*.yml`.

The files in the working tree equal HEAD (checked with `git diff HEAD`), and the host's mirror
`~/VIN-Intelligence-Platform-Docs` has the same 11 files: all eleven checksums were verified there
(read only) on 2026-10-20.

## 2. What the check does and does not prove

```
tools/hygiene/check-devops-owned.sh [REPO_ROOT]
  exit 0   all 11 files match, and no other Dockerfile, .dockerignore, .gitlab-ci.yml, nginx.conf or
           docker-entrypoint.d/* file exists under apps/backend, apps/frontend or apps/scrapers
  exit 1   a file changed (FAILED), a file is gone (FAILED open or read), or a new file appeared (NEW)
  exit 2   the manifest is missing
```

It proves our tree equals the files DevOps handed over when the manifest was written. It does not
prove those files are what DevOps runs today; to prove that, ask DevOps for the files from their
pipeline and compare their checksums with the manifest.

Tested on the host with three deliberate faults (an edited Dockerfile, an added entrypoint script,
a deleted nginx.conf): each exits 1 with a message; the clean tree exits 0.

Where it runs: by hand now. Rule 14 of the plan says CI guards it, and P6.2 requires the split to
four projects to show zero diff in these files; this package does not wire it into CI, so
whoever adds the monorepo CI check should call this script. The CI job that calls it goes into a
file of ours, not into their `.gitlab-ci.yml`.

## 3. When the check fails

1. Do not regenerate the manifest to make it pass. Find out who changed the file:
   `git log -p -- <file>` and `git diff HEAD -- <file>`.
2. If our code needs the change (a new env var, a route, a port, a file in the image context),
   revert the file to HEAD, send DevOps a request for the change, and wait for
   DevOps to change their copy.
3. When DevOps hands over new files: copy them in unchanged, run
   `tools/hygiene/gen-devops-owned.sh`, and commit the files and the manifest together with a
   message that says who sent them and when.

## 4. What the current files already tell us (for the DevOps request)

Observations read from the files; none was tested against their cluster.

- The backend image copies only `src/` (plus package files and `nest-cli.json`). Anything the
  running backend needs must live under `apps/backend/src` or be an asset rule in `nest-cli.json`.
  This is why the plan puts the SQL migrations under `src/platform-db/sql` (section 5) and why
  `apps/backend/scripts/` (such as the development-users seed) never ships in the image.
- The backend Dockerfile exposes 8080, and the frontend nginx proxies to `vincentralbackend-cai:8080`,
  while the backend and frontend `.gitlab-ci.yml` both set `APPLICATION_PORT: "3001"` and the
  scrapers CI sets it too. Whether the template reads that variable for the probe or the service
  is unconfirmed; ask in the DevOps request.
- The scrapers' CI includes `gitlab-ci-frontend-template.yml`, the frontend template, for a Python
  service; the commit that restored their files raised this already.
- The backend CI carries a manual `pod_logs` job marked temporary ("Delete this job once the outage
  is closed"). It is DevOps's to remove.
- The Vault `.env` is baked into the image at build time (`COPY .env*`), so rotating a key means
  rebuilding and redeploying the image (plan section 3, key rotation).
