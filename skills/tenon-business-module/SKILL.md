---
name: tenon-business-module
description: 为 TenonBox 新增可选业务模块或项目自建的 Drizzle 表；用于权限、持久化与发布清单设计。
---

# tenon-business-module

1. 先判断是项目自定义还是框架可分发模块。前者把定义与 SQL 迁移留在项目私有目录，参照 docs/databases.md；不要占用受管表名或把自建表塞入核心表。
2. 领域层定义操作、权限、输入和结果；使用服务端存储。自建表用 PostgreSQL 及 SQLite 系方言各自的表定义，按真实方言选择；关系查询用 `store.withSchema`。D1 原子写用 batch，不套用 PG 交互式事务。
3. 如果新增可分发功能，将归属写进 src/contracts/modules.ts、cli/files.mjs 和已有裁剪标记；验证启用、停用、移除、重新加装，不把功能开关当作权限。
4. 测允许、拒绝、跨账户、重放及失败不留下半写；做本地备份恢复。框架逻辑快照默认不含自建表，须显式维护额外备份线。
