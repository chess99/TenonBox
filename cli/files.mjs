import { allModules, modules } from './modules.mjs'

export const secretPattern = /-----BEGIN (?:[A-Z]+ )*PRIVATE KEY-----|(?:sk_live_|sk-proj-|ghp_)[a-zA-Z0-9_-]{20,}/

// 正向清单。新模块须显式登记，所有源文件和目标路径都经逐级检查。
const files = {
  '': '.dockerignore .gitattributes .gitignore AGENTS.md Dockerfile LICENSE README.md index.html package-lock.json package.json playwright.config.ts tsconfig.json tsconfig.server.json vite.config.ts wrangler.jsonc',
  '.github/workflows': 'verify.yml',
  cli: 'tenonbox.mjs assemble.mjs files.mjs modules.mjs',
  docs: 'settings.md start.md next.md roles.md commerce.md content.md databases.md domestic.md contract.md domain.md platform.md presets.md providers.md cli.md deployment.md testing.md',
  public: 'tenon.svg social.svg robots.txt',
  scripts: 'dev.ts check-arch.mjs',
  'adapters/shared': 'server.ts verify.mjs',
  'adapters/start': '.gitignore package.json package-lock.json tsconfig.json vite.config.ts serve.mjs verify.mjs playwright.config.ts',
  'adapters/start/src': 'meta.ts router.tsx routes/__root.tsx routes/$.tsx routes/api.$.ts routes/sitemap[.]xml.ts',
  'adapters/next': '.gitignore package.json package-lock.json next.config.mjs tsconfig.json server.ts verify.mjs playwright.config.ts',
  'adapters/next/app': 'layout.tsx client.tsx [[...route]]/page.tsx api/[...path]/route.ts sitemap.xml/route.ts robots.txt/route.ts tenon.svg/route.ts social.svg/route.ts',
  src: 'product.ts product.json',
  'src/domain': 'affiliate.ts art.ts catalog.ts commerce.ts community.ts posts.ts support.ts credits.ts fixtures.ts fulfillment.ts fulfillment.modules.ts showcase.ts subscription.ts generation.ts domain.test.ts index.ts model.ts operation.ts queries.ts render.ts view.ts',
  'src/platform': 'backup.ts concurrency.test.ts databases.test.ts mysql.ts turso.ts actions.ts admin.ts api.ts auth.ts features.ts http.ts local.ts model.ts node.ts oauth.ts outbox.ts protocol.ts roles.ts seo.ts settings.ts settings.test.ts storage.ts worker.ts platform.test.ts storage.test.ts cli.test.ts',
  'src/platform/db': 'schema.sqlite.ts schema.pg.ts bootstrap.ts bootstrap.node.ts runtime.ts runtime.node.ts repo.ts select.ts search.ts schema.test.ts',
  'src/providers': 'http.ts index.ts models.ts queue.ts domestic.ts domestic.test.ts qr.ts payments.ts paypal.ts subscriptions.ts storage.ts types.ts providers.test.ts',
  'src/ui': 'SiteSettings.tsx Roles.tsx AdminList.tsx Admin.tsx admin.css AdminCommerce.tsx AdminPeople.tsx Help.tsx Journal.tsx Integrations.tsx ApiExplorer.tsx content.css site.json Chat.tsx Account.tsx Support.tsx Showcase.tsx Keys.tsx Rewards.tsx art.ts base.css Billing.tsx common.tsx Content.tsx Creator.tsx editor.css entry.tsx main.tsx routes.ts',
  tests: 'acceptance.mjs matrix.mjs presets.mjs workbench.spec.ts',
}
export const allowed = Object.entries(files).flatMap(([dir, names]) =>
  names.split(' ').map(name => dir ? dir + '/' + name : name))

// 综合测试、示例数据和发行验证只适用于完整产品。
const suite = new Set([
  'src/domain/domain.test.ts', 'src/domain/fixtures.ts', 'src/platform/cli.test.ts',
  'src/platform/concurrency.test.ts', 'src/platform/databases.test.ts', 'src/platform/platform.test.ts',
  'src/platform/db/schema.test.ts', 'src/platform/settings.test.ts', 'src/providers/providers.test.ts',
  'tests/presets.mjs', 'tests/matrix.mjs', 'tests/acceptance.mjs', 'tests/workbench.spec.ts',
  '.github/workflows/verify.yml',
])

export function distribution(framework, selected = allModules) {
  if (!framework) return allowed
  const excluded = new Set(allModules.filter(key => !selected.includes(key)).flatMap(key => modules[key].files))
  if (!selected.includes('ai') && !selected.includes('content')) {
    excluded.add('src/domain/art.ts')
    excluded.add('src/ui/art.ts')
  }
  if (!selected.includes('billing')) excluded.add('src/providers/http.ts')
  if (!selected.includes('affiliate')) excluded.add('src/providers/domestic.test.ts')
  return allowed.filter(name => {
    if (excluded.has(name) || (selected.length !== allModules.length && suite.has(name))) return false
    const adapter = name.startsWith('adapters/') && name.split('/')[1]
    return !adapter || adapter === framework || (adapter === 'shared' && framework !== 'vite')
  })
}
