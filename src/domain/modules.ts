import { validateDomainModules, type TenonModule, type Services } from './module.ts'
import { projectDomain } from './project.ts'
import billing from '../modules/billing/domain.ts'
import affiliate from '../modules/affiliate/domain.ts'
import agents from '../modules/agents/domain.ts'
import ai from '../modules/ai/domain.ts'
import content from '../modules/content/domain.ts'
import showcase from '../modules/showcase/domain.ts'
import support from '../modules/support/domain.ts'

export const domainModules: readonly TenonModule[] = [billing, affiliate, agents, ai, content, showcase, support, ...projectDomain]
validateDomainModules(domainModules)
export const services: Partial<Services> = {}
for (const module of domainModules) {
  for (const key of Object.keys(module.services ?? {}))
    if (key in services) throw Error('重复注册领域服务 ' + key)
  Object.assign(services, module.services)
}
