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
COPY package*.json ./
RUN npm ci --omit=dev && npm cache clean --force
COPY --from=build /app/dist ./dist
# CI template passes --build-arg ENV_FILE=$CI_PROJECT_DIR/.env (absolute runner
# path). COPY cannot use that; the Vault file is always `.env` in the context.
ARG ENV_FILE=.env
# .env.example keeps local `docker build` working when Vault has not written .env.
COPY .env.example ./
COPY .env* ./
RUN if [ ! -f .env ]; then mv .env.example .env; else rm -f .env.example; fi
EXPOSE 8080
CMD ["node", "dist/main.js"]
