// 由 scripts/generate-schema.mjs 生成，请修改对应的 SQLite 定义。
import { created, integer, ownership, table, text, uniqueIndex } from './columns.pg.ts'
import { users, workspaces } from './core.pg.ts'

const { owned } = ownership(users, workspaces)

// 只保存用户命名的导出参数，图片、文件名和本地路径不进入数据库。
export const imageProfiles = table('image_profiles', {
  ...owned(),
  name: text('name').notNull(),
  format: text('format', { enum: ['webp','jpeg'] }).notNull(),
  quality: integer('quality').notNull(),
  maxEdge: integer('max_edge').notNull(),
  createdAt: created(),
}, t => [uniqueIndex('image_profiles_name').on(t.workspaceId, t.name)])
