---
name: tenon-business-module
description: 为 TenonBox 新增业务模块或 Drizzle 表，设计权限、持久化和数据迁移。
---

# 新增业务模块

## 项目自有模块

1. 在 `src/contracts/project.json` 声明名称、结构版本、依赖、操作、表名和页面。详见[自有模块示例](../../docs/product.md#自有业务模块)。
2. 从 [导出预设](../../docs/product.md#示例业务) 了解一次完整写入。在 `src/domain/project.ts` 的 `ProjectState` 声明事务内需要的数据，并在同文件注册操作。`src/platform/project.ts` 注入查询与写入策略，`src/ui/project.ts` 注册可选页面。自定义逻辑可以按层放在 `src/modules/<自有模块名>/`，从对应的项目入口导入。纯领域禁止导入 UI、服务端和数据库代码。
3. 从 `src/platform/db/columns.sqlite.ts` 使用共享列构建器，在 `src/platform/db/project.sqlite.ts` 导出 Drizzle 表，执行 `npm run db:generate`。将生成的 PG 文件一同提交。表定义支持通过相对路径或 `@/` 从子目录重导出。变更表结构前用 `npm run db -- status` 留存 `projectFields`，在 `src/platform/db/project.migrations.ts` 逐版保存来源列和 SQL，核对空库与已有库。公开页面、可委派分区和列表分别在 `publicPages`、`delegations`、`lists` 声明。使用独立副本核验增量、查询、权限撤销和升级。
4. 通过 `operation` 明确角色、归属、参数和审批。`prepare` 在同一事务里读取记录及归属，`bind` 注册追加和保存规则。手动 SQL 使用参数绑定与预期行数保护。所有外部 I/O 均在事务外执行，支付只认已核验的服务端回执。
5. 运行 `npm run db -- migrate --dry-run` 查看待执行项，迁移后用 `npm run db -- status` 确认项目表属于 `installedTables`。在本机沙盒运行迁移、加密备份和空库恢复。仅使用 `withSchema` 临时装载的外部表仍要单独备份。

## 修改已有业务

在 `src/modules/<模块名>/` 找到对应实现和单测。页面、领域规则、服务端读写和检索分别从 `ui.tsx`、`domain.ts`、`store.ts`、`search.ts` 接入。模块内的 `domain/model.ts` 定义记录，`domain/view.ts` 仅投影允许公开的字段。检索通过 `ModuleStore.search` 接入，文件端点声明 `mediaPaths`。收费操作参考 `src/platform/project.ts` 与计费模块的 `loadWallet`。按需修改 `src/contracts/modules.ts` 的操作、表、路由及跨模块依赖。普通源码和测试直接增删。详见[模块边界](../../docs/product.md#模块边界)。

运行 `npm run check:arch`、`npm run typecheck`、`npm test` 和两个目标的构建。自有业务入口的回归使用 `node tests/project-module.mjs`，同时核对开关变化前后的权限和历史记录。
