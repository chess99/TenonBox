import { createServerFn } from '@tanstack/react-start'
import { getRequest } from '@tanstack/react-start/server'
import { pageInfo } from '../../../src/platform/seo.ts'
import { instance, origin, settings } from '../../shared/server.ts'

export const metadata = createServerFn({ method: 'GET' })
  .validator((path: string) => {
    if (typeof path !== 'string' || path.length > 4096 || !path.startsWith('/')) throw new Error('无效页面路径')
    return path
  })
  .handler(async ({ data }) => {
    const url = new URL(origin(getRequest().headers) + data)
    const info = await pageInfo(url, (await instance()).store, settings)
    const article = info.article && { title: info.article.title, body: info.article.body }
    return { ...info, article }
  })
