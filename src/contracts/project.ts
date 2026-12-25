import type { ModuleSpec } from './modules.ts'

// 项目自有模块的名称、依赖、表、操作与页面。只放公开元数据。
export const projectModules: Record<string, Pick<ModuleSpec,
  'tables' | 'operations' | 'platformActions' | 'routes' | 'deps'> & { version: number }> = {}
