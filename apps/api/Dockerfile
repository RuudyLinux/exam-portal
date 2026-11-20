# Build from the repo root: docker build -f apps/api/Dockerfile .
FROM node:22-alpine AS base
RUN corepack enable
WORKDIR /app

FROM base AS deps
COPY package.json pnpm-lock.yaml pnpm-workspace.yaml ./
COPY apps/api/package.json ./apps/api/
COPY packages/shared/package.json ./packages/shared/
RUN pnpm install --frozen-lockfile

FROM deps AS build
COPY tsconfig.base.json ./
COPY packages/shared ./packages/shared
COPY apps/api ./apps/api
RUN pnpm --filter @exam/shared build \
 && pnpm --filter @exam/api db:generate \
 && pnpm --filter @exam/api build

FROM base AS runtime
ENV NODE_ENV=production
COPY --from=build /app/node_modules ./node_modules
COPY --from=build /app/packages ./packages
COPY --from=build /app/apps/api/node_modules ./apps/api/node_modules
COPY --from=build /app/apps/api/dist ./apps/api/dist
COPY --from=build /app/apps/api/prisma ./apps/api/prisma
COPY --from=build /app/apps/api/package.json ./apps/api/

# pg_dump and pg_restore for backups. Same major version as the database image.
RUN apk add --no-cache postgresql16-client

WORKDIR /app/apps/api
RUN mkdir -p /app/uploads /backups /exports

EXPOSE 4000
# Migrations are applied on boot so a lab install is a single command. `deploy`
# never resets data — it only applies pending migrations.
CMD ["sh", "-c", "npx prisma migrate deploy && node dist/main.js"]
