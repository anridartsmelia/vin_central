# Scraper worker — Playwright + Chromium included in the base image.
FROM mcr.microsoft.com/playwright/python:v1.47.0-jammy

WORKDIR /app

# Dependency layer (cached until requirements change).
COPY requirements.txt ./
RUN pip install --no-cache-dir -r requirements.txt

# The application: vinworker package + standalone scraper scripts.
COPY pyproject.toml worker.py ./
COPY *.py ./
COPY vinworker/ ./vinworker/
RUN pip install --no-cache-dir --no-deps -e .

# Scratch output + browser profiles. PROFILES_DIR points at /app/profiles so a
# volume can keep login sessions across restarts (see deploy/k8s/worker.yaml).
RUN mkdir -p /app/data /app/profiles

ENV HEADLESS=true \
    POLL_SECONDS=10 \
    WORKERS=1 \
    PROFILES_DIR=/app/profiles \
    HEARTBEAT_FILE=/tmp/vinworker-heartbeat

# WORKERS=N runs N parallel workers in this one container; scaling k8s
# replicas (one worker each) is the other axis — both are safe together.
CMD ["vinworker", "start"]
