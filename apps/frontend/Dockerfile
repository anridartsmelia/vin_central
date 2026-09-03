# ---- build stage ----
FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---- serve stage (nginx serves static + optionally proxies /api) ----
FROM nginx:alpine
# Rendered to /etc/nginx/conf.d/default.conf at startup by the base image's
# 20-envsubst-on-templates.sh.
COPY templates/default.conf.template /etc/nginx/templates/default.conf.template
COPY --from=build /app/dist /usr/share/nginx/html
# Regenerates /config.js from $API_BASE_URL on every container start, so one
# image serves every environment. The base image runs /docker-entrypoint.d/*.sh
# automatically before nginx.
COPY docker-entrypoint.d/40-vin-config.sh /docker-entrypoint.d/40-vin-config.sh
RUN chmod +x /docker-entrypoint.d/40-vin-config.sh

# Where the browser sends API calls. Absolute URL = the browser talks to the
# backend directly (needs FRONTEND_ORIGIN set on the backend for CORS).
# "/api" = same-origin, proxied below via BACKEND_UPSTREAM.
ENV API_BASE_URL=/api
# host:port of the backend Service, used only for the same-origin proxy.
# Override to match the real Service name, e.g. vincentralbackend-cai:3001.
ENV BACKEND_UPSTREAM=backend:3001
# Restrict envsubst to our own variables so nginx's $host, $remote_addr,
# $request_uri and $uri are left alone.
ENV NGINX_ENVSUBST_FILTER=^(BACKEND_UPSTREAM|NGINX_LOCAL_RESOLVERS)$

EXPOSE 80
