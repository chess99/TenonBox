import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'

export { dispatch, instance, origin, settings } from '../shared/server.ts'

export async function asset(name: 'tenon.svg' | 'social.svg' | 'robots.txt') {
  const bytes = await readFile(resolve(process.cwd(), '../../public', name))
  return new Response(new Uint8Array(bytes), { headers: {
    'content-type': name.endsWith('.svg') ? 'image/svg+xml' : 'text/plain; charset=utf-8',
    'cache-control': 'public, max-age=600',
  } })
}
