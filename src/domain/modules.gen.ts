// 由 scripts/generate-modules.mjs 生成。
import { validateDomainModules, type TenonModule, type Services } from './module.ts'
import { projectDomain } from './project.ts'
import m0 from '../modules/billing/domain.ts'
import m1 from '../modules/affiliate/domain.ts'
import m2 from '../modules/agents/domain.ts'
import m3 from '../modules/ai/domain.ts'
import m4 from '../modules/content/domain.ts'
import m5 from '../modules/showcase/domain.ts'
import m6 from '../modules/support/domain.ts'
export const domainModules: readonly TenonModule[] = [m0, m1, m2, m3, m4, m5, m6, ...projectDomain]
validateDomainModules(domainModules)
export const services: Partial<Services> = {}
for (const module of domainModules) {
  for (const key of Object.keys(module.services ?? {}))
    if (key in services) throw Error('重复注册领域服务 ' + key)
  Object.assign(services, module.services)
}
