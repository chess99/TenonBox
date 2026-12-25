import { projectModules } from './project.ts'

// 表使用 SQL 名称。operations 只包含领域注册表中的操作，独立 HTTP 动作另列。
// files 只登记独占文件，shared 中的文件在任意使用方已安装时随之分发。
export const core = {
  tables: [
    'tenon_meta', 'schema_migrations', 'tenon_limits', 'app_config', 'credentials', 'users', 'signup_origins', 'workspaces', 'workspace_members',
    'identity_invitations', 'identity_challenges', 'identity_sessions', 'identity_accounts', 'identity_verifications', 'verification_codes', 'roles', 'user_roles', 'idempotency_receipts', 'audit_logs',
    'outbox_deliveries', 'timeline_events', 'inbox_messages',
  ],
  operations: [
    'system.signup', 'workspace.read', 'admin.read', 'site.health', 'notification.read', 'my.notifications', 'my.timeline',
    'admin.accounts', 'admin.roles', 'admin.activity', 'admin.users', 'admin.timeline', 'audit.list', 'delivery.list',
  ],
}

export type ModuleSpec = {
  deps: string[]
  tables: string[]
  operations: string[]
  platformActions?: string[]
  routes: string[]
  settlement?: { plans?: string[]; recorded?: 'commission' }
  shared?: string[]
  files: string[]
  npmDeps: string[]
}

// 模块实现与单测采用模块内的相对路径。框架、命令行和集成测试在各自约定的入口目录。
type Definition = ModuleSpec & { entries: string[] }
export const entryFiles = ['domain.ts', 'store.ts', 'search.ts', 'schema.sqlite.ts', 'schema.pg.ts', 'migrations.ts', 'ui.tsx']
const definitions: Record<string, Definition> = {
  ai: {
    deps: ['billing'],
    tables: ['tasks', 'task_holds'],
    operations: [
      'ai.create', 'ai.deleteWork', 'ai.chat', 'ai.deleteChat', 'ai.finish', 'system.finish', 'ai.tasks',
      'my.tasks', 'my.conversations', 'my.conversation',
    ],
    routes: ['/', '/create', '/chat', '/studio'],
    files: [
      'config.ts', 'providers.ts',
      'domain/ai.test.ts', 'domain/generation.ts', 'domain/render.ts', 'domain/samples.ts',
      'domain/settlement.ts',
      'platform/db/holds.ts', 'platform/ai.test.ts', 'platform/chat-stream.test.ts', 'platform/chat-stream.ts',
      'providers/chat-stream.ts', 'providers/models.test.ts', 'providers/models.ts', 'providers/queue.ts',
      'providers/storage.ts',
      'ui/Admin.tsx', 'ui/Chat.tsx', 'ui/Creator.tsx', 'ui/RichAnswer.tsx', 'ui/StreamTurn.tsx',
    ],
    entries: [
      'src/routes/{-$locale}.chat.tsx', 'src/routes/{-$locale}.studio.tsx',
      'src/routes/{-$locale}.create.tsx', 'tests/ai.spec.ts',
    ],
    shared: ['src/components/blocks/admin-records.tsx', 'src/providers/http.ts', 'src/domain/art.ts'],
    npmDeps: ['remark-gfm','highlight.js'],
  },
  billing: {
    deps: [],
    tables: [
      'promotions', 'plans', 'memberships', 'subscriptions', 'orders', 'credit_batches', 'credit_ledger', 'credit_balances',
      'trial_invitations', 'redeem_campaigns', 'redeem_codes', 'redeem_claims', 'redeem_campaign_claims',
    ],
    operations: [
      'billing.checkout', 'billing.order', 'billing.pay', 'billing.cancel', 'billing.renew', 'billing.refund',
      'billing.promoQuote', 'billing.promoCreate', 'billing.promoState', 'billing.promotions', 'system.pay', 'system.refund', 'billing.plan', 'billing.settings', 'billing.gift', 'billing.plans',
      'billing.subscriptions', 'billing.creditLedger', 'billing.signupCohorts', 'billing.periodReport', 'billing.orders', 'billing.payments', 'billing.refunds', 'my.orders', 'my.ledger',
      'trial.invite', 'trial.accept', 'trial.revoke', 'my.rights', 'billing.rights',
      'credits.grant','credits.deduct', 'credits.redeem', 'redeem.create', 'redeem.list', 'redeem.campaigns', 'redeem.campaignClaims', 'redeem.campaignState', 'redeem.codeState', 'redeem.codeClaims', 'redeem.revoke',
    ],
    routes: ['/billing', '/pricing'],
    files: [
      'config.ts', 'providers.ts',
      'domain/billing.test.ts', 'domain/catalog.ts', 'domain/commerce.ts', 'domain/credits.ts',
      'domain/fulfillment.modules.ts', 'domain/fulfillment.ts', 'domain/promotions.ts',
      'domain/subscription.ts', 'domain/trial.ts',
      'platform/access.ts', 'platform/billing.test.ts', 'platform/business-insights.test.ts', 'platform/concurrency.test.ts',
      'platform/merchant-refunds.test.ts', 'platform/stripe-refunds.test.ts', 'platform/trial.test.ts',
      'platform/db/business-insights.ts', 'platform/db/period-report.ts', 'platform/db/writes.ts', 'platform/db/selection.ts',
      'providers/checkout-status.ts', 'providers/creem-amounts.ts', 'providers/creem-subscriptions.ts',
      'providers/domestic-client.ts', 'providers/domestic-refunds.ts', 'providers/domestic.test.ts',
      'providers/domestic.ts', 'providers/fixtures.ts', 'providers/gateway.ts',
      'providers/merchant-refund.ts', 'providers/payments.test.ts', 'providers/payments.ts',
      'providers/paypal.ts', 'providers/qr.ts', 'providers/refund.ts', 'providers/stripe-refunds.ts',
      'providers/subscriptions.ts',
      'ui/Admin.tsx', 'ui/AdminCommerce.tsx', 'ui/Benefits.tsx', 'ui/Billing.tsx',
      'ui/BusinessInsights.tsx', 'ui/PeriodReport.tsx', 'ui/Pricing.tsx', 'ui/PromoBuyer.tsx',
      'ui/Promotions.tsx', 'ui/Records.tsx', 'ui/Rights.tsx', 'ui/StripeRefund.tsx',
    ],
    entries: [
      'src/routes/{-$locale}.billing.tsx', 'tests/business-insights.spec.ts', 'tests/billing.spec.ts',
      'tests/stripe-refund.spec.ts', 'tests/rights.spec.ts', 'src/routes/{-$locale}.pricing.tsx',
    ],
    shared: ['src/components/blocks/admin-records.tsx', 'src/providers/http.ts'],
    npmDeps: ['qrcode-generator'],
  },
  content: {
    deps: [],
    tables: ['posts','post_works','post_revisions','post_images','post_categories'],
    operations: ['post.list', 'post.get', 'post.publish', 'post.remove'],
    // /blog 同时管辖文章详情 /blog/<slug>。
    routes: ['/cases', '/blog'],
    files: [
      'domain/content.test.ts', 'domain/posts.ts',
      'platform/content.test.ts', 'platform/editorial.test.ts', 'platform/editorial.ts',
      'platform/post-categories.ts', 'platform/publication.ts',
      'ui/CategoryCatalog.tsx', 'ui/EditorialDesk.tsx', 'ui/Journal.tsx',
    ],
    entries: [
      'tests/content.spec.ts', 'src/routes/{-$locale}.blog.index.tsx',
      'src/routes/{-$locale}.blog.$slug.tsx', 'src/routes/{-$locale}.cases.tsx',
    ],
    shared: ['src/domain/art.ts'],
    npmDeps: ['mdast-util-from-markdown'],
  },
  showcase: {
    settlement: { plans: ['submission'] },
    deps: ['billing'],
    tables: ['submissions'],
    operations: ['submission.create', 'submission.mine', 'submission.resubmit', 'submission.withdraw', 'submission.unpublish', 'submission.review', 'submission.list', 'my.submissions'],
    routes: ['/showcase'],
    files: [
      'domain/showcase.test.ts', 'domain/showcase.ts',
      'platform/showcase.test.ts',
      'ui/Admin.tsx', 'ui/ListingCover.tsx', 'ui/Showcase.tsx',
    ],
    entries: [
      'tests/showcase.spec.ts', 'src/routes/{-$locale}.showcase.tsx',
    ],
    npmDeps: [],
  },
  affiliate: {
    settlement: { recorded:'commission' },
    deps: ['billing'],
    tables: ['referrals', 'withdrawals', 'affiliate_partners', 'affiliate_channels', 'affiliate_sources', 'affiliate_payments', 'affiliate_allocations'],
    operations: ['affiliate.apply', 'affiliate.review', 'affiliate.channel', 'affiliate.channelState', 'affiliate.portal', 'affiliate.applications', 'affiliate.payoutExport', 'affiliate.lines', 'affiliate.myLines', 'affiliate.configure', 'affiliate.withdraw', 'affiliate.decide', 'affiliate.withdrawals', 'my.withdrawals'],
    routes: ['/rewards'],
    files: [
      'domain/affiliate.test.ts', 'domain/affiliate.ts',
      'platform/affiliate.test.ts',
      'platform/db/affiliate-lines.ts', 'platform/db/commissions.ts',
      'ui/Admin.tsx', 'ui/PartnerOps.tsx', 'ui/Rewards.tsx',
    ],
    entries: [
      'src/routes/{-$locale}.rewards.tsx', 'tests/affiliate.spec.ts',
    ],
    npmDeps: [],
  },
  support: {
    deps: [],
    tables: ['tickets', 'ticket_messages','ticket_files'],
    operations: ['ticket.open', 'ticket.reply', 'ticket.close', 'ticket.respond', 'ticket.resolve', 'ticket.reopen', 'ticket.reopenAny', 'ticket.list', 'my.tickets'],
    routes: ['/support'],
    files: [
      'domain/support.test.ts', 'domain/support.ts',
      'platform/support.test.ts', 'platform/ticket-files.ts',
      'ui/Admin.tsx', 'ui/Support.tsx', 'ui/TicketFiles.tsx',
    ],
    entries: [
      'src/routes/{-$locale}.support.tsx', 'tests/support.spec.ts',
    ],
    npmDeps: [],
  },
  agents: {
    deps: [],
    tables: ['service_accounts', 'agent_tokens', 'approvals'],
    operations: ['my.agents', 'agent.list', 'approval.list'],
    platformActions: ['agent.create', 'agent.revoke', 'serviceAccount.create', 'serviceAccount.rotate', 'approval.decide'],
    routes: ['/keys', '/api-explorer'],
    files: [
      'contracts/mcp-client.mjs',
      'platform/agents.test.ts', 'platform/mcp-guide.mjs', 'platform/mcp-server.mjs', 'platform/mcp.ts',
      'ui/Admin.tsx', 'ui/ApiExplorer.tsx', 'ui/Keys.tsx',
    ],
    entries: [
      'src/routes/{-$locale}.api-explorer.tsx', 'src/routes/{-$locale}.keys.tsx', 'cli/mcp-stdio.mjs',
      'cli/site-ops.mjs', 'tests/mcp-transports.mjs', 'tests/agents.spec.ts',
    ],
    npmDeps: ['@modelcontextprotocol/server', '@modelcontextprotocol/client'],
  },
}

export const modules: Record<string, ModuleSpec> = Object.fromEntries(
  Object.entries(definitions).map(([name, { files, entries, ...spec }]) => [name, {
    ...spec,
    files: [...entryFiles, ...files].map(file => `src/modules/${name}/${file}`).concat(entries),
  }]),
)

export const allModules = Object.keys(modules)
export const catalog: Record<string, ModuleSpec> = { ...modules }
for (const [key, spec] of Object.entries(projectModules)) {
  if (key in catalog) throw Error('项目模块与内置模块重名 ' + key)
  catalog[key] = { ...spec, files: [], npmDeps: [] }
}
export const operationOwners = new Map(Object.entries(catalog).flatMap(([key, spec]) =>
  [...spec.operations, ...spec.platformActions ?? []].map(name => [name, key] as const)))
export const tableOwners: ReadonlyMap<string, string> = new Map(Object.entries(catalog)
  .flatMap(([key, spec]) => spec.tables.map(table => [table, key])))

// 即使项目移除了实现，也要能从订单快照识别必需的履约模块。
export function settlementOwners(order: { planId:string; commission?:unknown }) {
  return Object.entries(catalog).flatMap(([key, {settlement}]) =>
    settlement?.plans?.includes(order.planId) || (settlement?.recorded && order[settlement.recorded]) ? [key] : [])
}

export function validateModules(names: readonly string[]) {
  if (!Array.isArray(names) || names.some(key => !allModules.includes(key)) || new Set(names).size !== names.length)
    throw new Error('请选择有效且不重复的模块 ' + allModules.join(', '))
  for (const dep of allModules) {
    if (names.includes(dep)) continue
    const required = names.filter(key => modules[key].deps.includes(dep))
    if (required.length) throw new Error(required.join('、') + ' 依赖 ' + dep + '，请同时移除 ' + required.join('、'))
  }
}

export function selectModules(base: readonly string[], include: readonly string[] = [], exclude: readonly string[] = []) {
  for (const key of [...include, ...exclude]) {
    if (!allModules.includes(key)) throw new Error('未知模块 ' + key)
    if (include.includes(key) && exclude.includes(key)) throw new Error('不能同时添加和排除 ' + key)
  }
  const selected = new Set(base)
  const visiting = new Set<string>()
  function add(key: string) {
    if (visiting.has(key)) throw new Error('模块依赖存在环 ' + key)
    if (!Object.hasOwn(modules, key)) throw new Error('未知模块 ' + key)
    visiting.add(key)
    if (selected.has(key)) { visiting.delete(key); return }
    for (const dep of modules[key].deps) add(dep)
    selected.add(key)
    visiting.delete(key)
  }
  include.forEach(add)
  exclude.forEach(key => selected.delete(key))
  const result = [...selected]
  validateModules(result)
  return result
}
