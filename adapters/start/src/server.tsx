import { renderToReadableStream } from 'react-dom/server'
import { createServerEntry, createStartHandler, StartServer } from '@tanstack/react-start/server'
import { createSsrStreamResponse, getSsrStatus, transformReadableStreamWithRouter } from '@tanstack/react-router/ssr/server'
import type { RouteData } from './ssr.ts'

const fetch = createStartHandler(async ({ request, router, responseHeaders }) => {
  const stream = await renderToReadableStream(<StartServer router={router} />, {
    progressiveChunkSize: Number.POSITIVE_INFINITY,
    signal: request.signal, nonce: router.options.ssr?.nonce,
  })
  // 等待懒加载视图和 Markdown 就绪，避免无脚本浏览器只能看见 Suspense 占位。
  await stream.allReady
  const page = router.state.matches.at(-1)?.loaderData as RouteData | undefined
  const body = transformReadableStreamWithRouter(router, stream, { signal: request.signal })
  return createSsrStreamResponse(router, new Response(body, {
    status: page?.missing ? 404 : getSsrStatus(router), headers: responseHeaders,
  }))
})

export default createServerEntry({ fetch })
