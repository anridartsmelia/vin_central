# ---- build stage ----
FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# ---- serve stage (nginx serves static + proxies /api to backend) ----
FROM nginx:alpine
COPY nginx.conf /etc/nginx/conf.d/default.conf
COPY --from=build /app/dist /usr/share/nginx/html
# Regenerates /config.js from $API_BASE_URL on every container start, so one
# image serves every environment. The base image runs /docker-entrypoint.d/*.sh
# automatically before nginx.
COPY docker-entrypoint.d/40-vin-config.sh /docker-entrypoint.d/40-vin-config.sh
RUN chmod +x /docker-entrypoint.d/40-vin-config.sh
ENV API_BASE_URL=/api
EXPOSE 8080
