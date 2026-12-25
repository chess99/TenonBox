import type { SQL } from 'drizzle-orm'
import type { Selection } from './db/select.ts'
import type { Repo, UnitOfWork } from './db/repo.ts'
import type { Input, SelectedRecords, Settings } from './model.ts'
import type { RelationalDb } from './storage.ts'
import type { FileStores } from './media-files.ts'

export type HttpContext = {
  store: RelationalDb; env: Settings; req: Request; path: string; url: URL; files: FileStores
  defer?: (job: Promise<void>) => void
}
export type PlatformCommand = (ctx: {
  s: SelectedRecords; user: SelectedRecords['users'][number]; input: Input; env: Settings
  name: string; digest: string; token: string
  permitted: typeof import('./actions.ts').permitted
  decide: (s: SelectedRecords, env: Settings, input: Input, user: SelectedRecords['users'][number]) => unknown
}) => {result:unknown; event?:string; cache?:Input}
export interface ModuleStore {
  commands?: Record<string, PlatformCommand>
  name: string
  prepare?(q: Selection, name: string, input: Input, actor: string): Promise<void>
  persist?(q: Selection): Promise<void>
  bind?(s: SelectedRecords, unit: UnitOfWork, now: number): void
  summary?: SQL[]
  reports?: string[]
  query?(repo: Repo, name: string, raw: unknown, now: number, userId:string): Promise<unknown>
  route?(ctx: HttpContext): Promise<Response | undefined>
  post?(ctx: HttpContext, input: Input): Promise<Response | undefined>
  hasStorage?(env: Settings): boolean
  hasBucket?(env: Settings): boolean
}
