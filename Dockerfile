# ---- 构建阶段 ----
FROM node:22-alpine AS builder
WORKDIR /app
COPY package*.json ./
RUN npm ci --no-audit --no-fund
COPY . .
RUN node scripts/build.mjs

# ---- 运行阶段 ----
FROM node:22-alpine
WORKDIR /app
ENV NODE_ENV=production \
    HOST=0.0.0.0 \
    PORT=4173 \
    DATA_DIR=/data
# server/index.mjs 依赖 fflate（docx / epub 解压），必须安装生产依赖
COPY package.json package-lock.json ./
RUN npm ci --omit=dev --no-audit --no-fund
COPY --from=builder /app/server ./server
COPY --from=builder /app/web ./web
RUN mkdir -p /data
VOLUME ["/data"]
EXPOSE 4173
CMD ["node", "server/index.mjs"]
