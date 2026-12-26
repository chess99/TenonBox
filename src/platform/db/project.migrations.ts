import type { ProjectMigration } from './migrations.ts'

// 新项目从 v1 开始。已有库逐版登记变更前的列和固定 SQL，见 docs/databases.md。
export const projectMigrations: readonly ProjectMigration[] = []
