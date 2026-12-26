FROM node:22-bookworm-slim AS build
WORKDIR /app
COPY package*.json ./
RUN npm ci
COPY . .
RUN npm run build

# 部署时用同一版本的迁移镜像准备数据库。运行镜像只包含服务产物。
FROM build AS migrate
ENV NODE_ENV=production TENON_DATA_DIR=/data
RUN mkdir -p /data && chown node:node /data
USER node
ENTRYPOINT ["node", "src/platform/backup.ts"]
CMD ["status"]

FROM node:22-bookworm-slim
WORKDIR /app
ENV NODE_ENV=production NITRO_HOST=0.0.0.0 NITRO_PORT=3000 TENON_DATA_DIR=/data
RUN mkdir -p /data && chown node:node /data
# Nitro 随产物复制运行时依赖；最终镜像不包含源码、开发依赖和测试数据。
COPY --from=build /app/.output ./.output
USER node
VOLUME ["/data"]
EXPOSE 3000
CMD ["node", ".output/server/index.mjs"]
