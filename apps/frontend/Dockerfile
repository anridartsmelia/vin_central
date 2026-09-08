# ---- build stage ----
FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build
# CI fetches .env from Vault into the build context; it may also be absent
# (e.g. a local build). Normalise it to a file that always exists so the
# runtime stage can COPY it unconditionally — a COPY glob matching nothing
# fails the build.
RUN cp .env /vin.env 2>/dev/null || : > /vin.env

# ---- serve stage (nginx serves static + optionally proxies /api) ----
FROM nginx:alpine
# Rendered to /etc/nginx/conf.d/default.conf at startup by the base image's
# 20-envsubst-on-templates.sh.
COPY templates/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html
COPY --from=build /vin.env /etc/nginx/vin.env
# 05-vin-env.envsh is SOURCED before envsubst and loads /etc/nginx/vin.env;
# 40-vin-config.sh then writes /config.js for the browser.
COPY docker-entrypoint.d/ /docker-entrypoint.d/
RUN chmod +x /docker-entrypoint.d/40-vin-config.sh

# Defaults live in 05-vin-env.envsh, NOT as ENV here: an ENV default would
# always be set and would therefore always win over the baked .env.
#
# API_BASE_URL      where the browser sends API calls. Absolute URL = direct to
#                   the backend (needs FRONTEND_ORIGIN set there for CORS);
#                   "/api" = same-origin, proxied via BACKEND_UPSTREAM.
# BACKEND_UPSTREAM  host:port of the backend Service, same-origin proxy only.
#                   Must match the real Service name, e.g. vincentralbackend-cai:3001.

# Restrict envsubst to our own variables so nginx's $host, $remote_addr,
# $request_uri and $uri are left alone.
ENV NGINX_ENVSUBST_FILTER=^(BACKEND_UPSTREAM|NGINX_LOCAL_RESOLVERS)$

EXPOSE 8080
