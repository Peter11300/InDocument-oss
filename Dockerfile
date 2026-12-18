FROM node:20-alpine AS deps
WORKDIR /app
# Prisma engines 需要 OpenSSL；alpine 預設沒裝
RUN apk add --no-cache openssl
COPY package*.json ./
COPY prisma ./prisma
# 用 npm install 而非 npm ci，避免 lockfile 嚴格檢查在 transitive deps 不一致時失敗
RUN npm install --no-audit --no-fund --prefer-offline
RUN npx prisma generate

FROM node:20-alpine AS builder
WORKDIR /app
RUN apk add --no-cache openssl
COPY --from=deps /app/node_modules ./node_modules
COPY --from=deps /app/prisma ./prisma
COPY . .
ENV NEXT_TELEMETRY_DISABLED=1
RUN npm run build

FROM node:20-alpine AS runner
WORKDIR /app
RUN apk add --no-cache openssl
ENV NODE_ENV=production
ENV NEXT_TELEMETRY_DISABLED=1

RUN addgroup --system --gid 1001 nodejs
RUN adduser --system --uid 1001 nextjs

COPY --from=builder --chown=nextjs:nodejs /app/.next/standalone ./
COPY --from=builder --chown=nextjs:nodejs /app/.next/static ./.next/static
COPY --from=builder --chown=nextjs:nodejs /app/public ./public
COPY --from=builder --chown=nextjs:nodejs /app/prisma ./prisma
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/.prisma ./node_modules/.prisma
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/@prisma ./node_modules/@prisma
COPY --from=builder --chown=nextjs:nodejs /app/node_modules/prisma ./node_modules/prisma

USER nextjs
EXPOSE 3000
ENV HOSTNAME=0.0.0.0
ENV PORT=3000

# 直接用 node 跑 prisma CLI 入口，避免 npx 抓最新版（v7 已破壞 schema 格式）
CMD ["sh", "-c", "node node_modules/prisma/build/index.js migrate deploy && node server.js"]
