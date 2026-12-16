FROM node:24-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
# 按锁文件安装生产依赖，避免整理可选对等依赖时移除已有数据库驱动。
RUN npm run build && npm ci --omit=dev

FROM node:24-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production HOST=0.0.0.0 PORT=3000 TENON_DATA_DIR=/data
RUN mkdir -p /data && chown node:node /data
COPY --from=build /app/package*.json ./
COPY --from=build /app/dist ./dist
COPY --from=build /app/node_modules ./node_modules
USER node
VOLUME ["/data"]
EXPOSE 3000
CMD ["node", "dist/server/platform/node.js"]
