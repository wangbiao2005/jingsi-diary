# ── 构建阶段：安装 better-sqlite3 原生依赖 ──
FROM node:20-alpine AS builder
RUN apk add --no-cache python3 make g++
WORKDIR /app
COPY package*.json ./
RUN npm ci --only=production

# ── 运行阶段 ──
FROM node:20-alpine
RUN apk add --no-cache tini
WORKDIR /app

COPY --from=builder /app/node_modules ./node_modules
COPY . .

# 创建必要目录
RUN mkdir -p uploads logs backups

# 非 root 用户运行
RUN addgroup -S app && adduser -S app -G app \
    && chown -R app:app /app
USER app

EXPOSE 3000

# 使用 tini 作为 PID 1，正确转发信号
ENTRYPOINT ["/sbin/tini", "--"]
CMD ["node", "server.js"]
