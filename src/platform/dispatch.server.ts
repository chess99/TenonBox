import { runtime } from './runtime.server.ts'

export async function dispatch(request: Request) {
  const { settings, handle, address } = await runtime(request)
  const url = new URL(request.url)
  const origin = settings.APP_URL ? new URL(settings.APP_URL).origin : url.origin
  let body: ArrayBuffer | undefined
  if (request.body) {
    const reader = request.body.getReader(), chunks: Uint8Array<ArrayBuffer>[] = []
    let length = 0
    while (true) {
      const { done, value } = await reader.read()
      if (done) break
      length += value.byteLength
      if (length > 256 * 1024) {
        void reader.cancel()
        return Response.json({ error: '请求体过大' }, { status: 413 })
      }
      chunks.push(new Uint8Array(value))
    }
    body = await new Blob(chunks).arrayBuffer()
  }
  return handle(new Request(origin + url.pathname + url.search, { method:request.method, headers:request.headers, body }), address)
}
