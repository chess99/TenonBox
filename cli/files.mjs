// 正向清单。新模块须显式登记，所有源文件和目标路径都经逐级检查。
const files = {
  '': '.dockerignore .gitattributes .gitignore AGENTS.md Dockerfile LICENSE README.md index.html package-lock.json package.json playwright.config.ts tsconfig.json tsconfig.server.json vite.config.ts wrangler.jsonc',
  '.github/workflows': 'verify.yml',
  cli: 'tenonbox.mjs files.mjs modules.mjs',
  docs: 'settings.md start.md next.md roles.md commerce.md content.md databases.md domestic.md contract.md domain.md platform.md presets.md providers.md cli.md deployment.md testing.md',
  public: 'tenon.svg social.svg robots.txt',
  scripts: 'dev.ts check-arch.mjs',
  'adapters/shared': 'server.ts verify.mjs',
  'adapters/start': '.gitignore package.json package-lock.json tsconfig.json vite.config.ts serve.mjs verify.mjs playwright.config.ts',
  'adapters/start/src': 'meta.ts router.tsx routes/__root.tsx routes/$.tsx routes/api.$.ts routes/sitemap[.]xml.ts',
  'adapters/next': '.gitignore package.json package-lock.json next.config.mjs tsconfig.json server.ts verify.mjs playwright.config.ts',
  'adapters/next/app': 'layout.tsx client.tsx [[...route]]/page.tsx api/[...path]/route.ts sitemap.xml/route.ts robots.txt/route.ts tenon.svg/route.ts social.svg/route.ts',
  src: 'product.ts product.json',
  'src/domain': 'affiliate.ts art.ts catalog.ts commerce.ts community.ts credits.ts fixtures.ts fulfillment.ts fulfillment.modules.ts showcase.ts subscription.ts generation.ts domain.test.ts index.ts model.ts operation.ts queries.ts render.ts view.ts',
  'src/platform': 'backup.ts concurrency.test.ts databases.test.ts mysql.ts turso.ts actions.ts admin.ts api.ts auth.ts features.ts http.ts local.ts model.ts node.ts oauth.ts outbox.ts protocol.ts roles.ts seo.ts settings.ts settings.test.ts storage.ts worker.ts platform.test.ts storage.test.ts cli.test.ts',
  'src/platform/db': 'schema.sqlite.ts schema.pg.ts bootstrap.ts bootstrap.node.ts runtime.ts runtime.node.ts repo.ts select.ts search.ts schema.test.ts',
  'src/providers': 'http.ts index.ts models.ts queue.ts domestic.ts domestic.test.ts qr.ts payments.ts paypal.ts subscriptions.ts storage.ts types.ts providers.test.ts',
  'src/ui': 'SiteSettings.tsx Roles.tsx AdminList.tsx Admin.tsx admin.css AdminCommerce.tsx AdminPeople.tsx Help.tsx Journal.tsx Integrations.tsx ApiExplorer.tsx content.css site.json Chat.tsx Account.tsx art.ts base.css Billing.tsx common.tsx Content.tsx Creator.tsx editor.css entry.tsx main.tsx routes.ts',
  tests: 'acceptance.mjs matrix.mjs presets.mjs workbench.spec.ts',
}
export const allowed = Object.entries(files).flatMap(([dir, names]) =>
  names.split(' ').map(name => dir ? dir + '/' + name : name))

export function distribution(framework) {
  if (!framework) return allowed
  return allowed.filter(name => {
    const adapter = name.startsWith('adapters/') && name.split('/')[1]
    return !adapter || adapter === framework || (adapter === 'shared' && framework !== 'vite')
  })
}
