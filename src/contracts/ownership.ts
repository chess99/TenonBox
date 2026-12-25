export type OwnershipTier = 'starter' | 'generated' | 'managed' | 'user'

export const starterFiles = [
  'src/contracts/project.json', 'src/domain/project.ts', 'src/platform/project.ts', 'src/ui/project.ts',
  'src/platform/db/project.migrations.ts', 'src/platform/db/project.sqlite.ts', 'src/platform/db/project.pg.ts',
  'src/product.json', 'src/ui/site.json', 'public/tenon.svg', 'public/social.svg', 'README.md', 'wrangler.jsonc', '.github/workflows/verify.yml',
] as const
export const generatedFiles = ['package.json', 'package-lock.json', '.tenonbox.json'] as const

export function fileOwnership(path: string, distributed: Set<string>): OwnershipTier {
  if ((starterFiles as readonly string[]).includes(path)) return 'starter'
  if ((generatedFiles as readonly string[]).includes(path)) return 'generated'
  if (distributed.has(path)) return 'managed'
  return 'user'
}
