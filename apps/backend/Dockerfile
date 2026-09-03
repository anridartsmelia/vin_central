# ---- build stage ----
FROM node:20-alpine AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY tsconfig*.json nest-cli.json ./
COPY src ./src
RUN npm run build

# ---- runtime stage ----
FROM node:20-alpine
WORKDIR /app
ENV NODE_ENV=production
# `.env*` is optional: CI fetches it from Vault into the build context, and
# @nestjs/config picks up /app/.env automatically. Paired with package*.json
# (which always exists) because a glob matching nothing fails the build.
# Real environment variables override anything in this file, so the same image
# also works with `envFrom` a Kubernetes Secret.
COPY package*.json .env* ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
EXPOSE 3001
CMD ["node", "dist/main.js"]
