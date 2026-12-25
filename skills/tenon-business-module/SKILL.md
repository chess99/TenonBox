---
name: tenon-business-module
description: 为 TenonBox 新增可选业务模块或项目自建的 Drizzle 表；用于权限、持久化与发布清单设计。
---

# 新增业务模块

## 项目自有模块

1. 在 `src/contracts/project.json` 声明名称、结构版本、依赖、操作、表名和页面。详见[自有模块示例](../../docs/presets.md#自有业务模块)。
2. 使用 `src/domain/project.ts` 注册领域操作，`src/platform/project.ts` 注入查询与写入策略，`src/ui/project.ts` 注册可选页面。自定义逻辑可以按层放在 `src/modules/<自有模块名>/`，从对应的项目入口导入。纯领域禁止导入 UI、服务端和数据库代码。
3. 从 `src/platform/db/columns.sqlite.ts` 使用共享列构建器，在 `src/platform/db/project.sqlite.ts` 导出 Drizzle 表，执行 `node scripts/generate-schema.mjs`。将生成的 PG 文件一同提交。表定义支持通过相对路径或 `@/` 从子目录重导出。新增列时在 `src/platform/db/project.migrations.ts` 逐版登记。公开页面、可委派分区和列表分别在 `publicPages`、`delegations`、`lists` 声明。使用独立副本核验增量、查询、权限撤销和升级。
4. 通过 `operation` 明确角色、归属、参数和审批。`prepare` 在同一事务里读取记录及归属，`bind` 注册追加和保存规则。手动 SQL 使用参数绑定与预期行数保护。所有外部 I/O 均在事务外执行，支付只认已核验的服务端回执。
5. 运行 `npm run db -- migrate --dry-run`，确认项目表属于 `installedTables`。在本机沙盒运行迁移、加密备份和空库恢复。仅使用 `withSchema` 临时装载的外部表仍要单独备份。

## 可分发模块

1. 在 `src/contracts/modules.ts` 的 `definitions` 以唯一名称声明 `deps`、`tables`、`operations`、`routes` 和 `npmDeps`。`files` 写模块内相对路径，`entryFiles` 已包含的固定入口不用再写。`entries` 用项目相对路径登记专属路由、CLI 和集成测试。每个共享文件在各使用方的 `shared` 中登记。核心清单 `cli/files.mjs` 不重复列出模块文件。
2. 在 `src/modules/<模块名>/` 根目录注册各层能力。将实现和单测分别放在对应的 `domain/`、`platform/`、`ui/`、`providers/`、`contracts/` 中。可参考发行源的 `src/modules/support/`。契约只能依赖契约，领域和 UI 不得导入服务端实现。跨模块导入需声明直接依赖。详见[模块边界](../../docs/presets.md#模块边界)。
3. 运行 `node scripts/generate-schema.mjs` 和 `node scripts/generate-modules.mjs`，核对生成的注册顺序、方言表和声明一致。
4. 覆盖匿名、普通成员、受委托人员、管理员、机器令牌及撤权后的审批。验证预演无写入、重复提交只落账一次、退款与任务恢复不会重复结算。
5. 跑架构检查、类型检查、单测、Node 与 Worker 构建。用全新目录试装最小组合、停用、恢复、移除及加装。发行仓库运行 `node tests/project-module.mjs` 和 `node tests/presets.mjs`。
