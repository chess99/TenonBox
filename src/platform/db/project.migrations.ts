import type { ProjectMigration } from './migrations.ts'

// 自有表的增量升级按目标版本逐步登记。add 使用数据库表名和列名。
export const projectMigrations: readonly ProjectMigration[] = []
