import type { SQL } from 'drizzle-orm'
import type { ConversationSummary, DomainState } from '../../domain/model.ts'
import type { Filter, HistoryKey } from '../../domain/query.ts'
import type { Repo } from './repo.ts'
import type { Row } from './runtime.ts'

export const likePattern = (query: string) => '%' + query.toLowerCase().replace(/[!%_]/g, '!$&') + '%'

export type SearchContext = { repo: Repo; filter: Filter & { [key:string]:unknown }; adminSession: boolean }
type Page = { total: number; items: Row[]; categories?: string[] }
type Hydrate = (repo: Repo, items: Row[], preview?: boolean) => Promise<void>
type List = {
  table: string
  fields: SQL
  match: string[]
  account?: 'email' | 'name'
  where?: SQL
  order?: SQL
  status?: (status: string) => SQL
  matchExtra?: (pattern: string) => SQL
  decode?: (row: Row) => Row
  hydrate?: Hydrate
  categories?: (repo: Repo) => Promise<string[]>
}

export function list(table: string, fields: SQL, match: string[],
  options: Omit<List, 'table' | 'fields' | 'match'> = {}): List {
  return { table, fields, match, ...options }
}

// historyRows 和 historyPage 共享归属条件。按页公开前可额外投影敏感字段。
type History = {
  source: (mine: SQL, now: number) => SQL
  fields?: SQL
  filter?: (filter: Filter) => SQL | undefined
  hydrate?: Hydrate
  project?: (row: Row) => unknown
}
export type ShowcaseItem = Pick<DomainState['submissions'][number], 'id' | 'title' | 'url' | 'body' | 'cover' | 'createdAt'>
export type Services = {
  showcase(repo: Repo, filter: Filter): Promise<{ total: number; items: ShowcaseItem[] }>
  article(repo: Repo, slug: string): Promise<(Row & { related: Row[] }) | undefined>
  conversationPage(repo: Repo, workspace: string, user: string, filter: Filter): Promise<unknown>
  conversationRows(repo: Repo, workspace: string, user: string, limit: number, offset?: number): Promise<ConversationSummary[]>
}

export type SearchModule = {
  lists?: Record<string, (context: SearchContext) => List>
  reports?: Record<string, (context: SearchContext) => Promise<Page>>
  history?: Partial<Record<HistoryKey, History>>
  services?: Partial<Services>
  accountFields?: (context: SearchContext) => SQL
}
