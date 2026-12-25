// 由 scripts/generate-schema.mjs 生成。
import type { Extension } from './migrations.ts'
import { projectModules } from '../../contracts/project.ts'
import module0 from '../../modules/affiliate/migrations.ts'
import module1 from '../../modules/agents/migrations.ts'
import module2 from '../../modules/ai/migrations.ts'
import module3 from '../../modules/billing/migrations.ts'
import module4 from '../../modules/content/migrations.ts'
import module5 from '../../modules/showcase/migrations.ts'
import module6 from '../../modules/support/migrations.ts'
export const extensions: Extension[] = [
  module0,
  module1,
  module2,
  module3,
  module4,
  module5,
  module6,
  ...Object.entries(projectModules).map(([module, { version }]) => ({module, version, name:module})),
]
