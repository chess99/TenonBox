import { read } from './db/select.ts'
import { enabled, product } from '../product.ts'
import { available } from './features.ts'
import { operations } from '../domain/index.ts'
import { action, identify, permitted } from './actions.ts'
import { object, type Input, type Settings } from './model.ts'
import { HttpError, type RelationalDb } from './storage.ts'

export function openapi() {
  const paths = Object.fromEntries(operations.filter(v => available(v.name) && v.role !== 'system').map(v => [
    '/api/actions/' + v.name, {
      post: {
        operationId: v.name, summary: v.description, 'x-role': v.role, 'x-requires-approval': !!v.approval,
        parameters: [
          { name: 'Idempotency-Key', in: 'header', required: v.write, schema: { type: 'string', minLength: 1, maxLength: 128 } },
          { name: 'X-Preview', in: 'header', schema: { type: 'boolean' } },
        ],
        requestBody: { required: true, content: { 'application/json': { schema: v.schema } } },
        responses: { '200': { description: '执行结果或审批单' }, default: { description: '错误' } },
      }
    }
  ]))
  return Response.json({
    openapi: '3.1.0', info: { title: product.brand, version: '0.2.0' }, paths,
    // @module agents
    ...(enabled('agents') && {
      components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } }, security: [{ bearer: [] }],
    }),
    // @end
  })
}

// @module agents
export async function mcp(store: RelationalDb, env: Settings, req: Request, input: Input) {
  const actor = await identify(req, true)
  const state = await read(store, q => q.identity(actor), { workspaces: [] })
  const { user, agent } = actor(state)
  const { id, method, params } = input
  const reply = (result: unknown) => Response.json({ jsonrpc: '2.0', id, result })
  const fail = (code: number, message: string) => Response.json({ jsonrpc: '2.0', id: id ?? null, error: { code, message } })
  if (input.jsonrpc !== '2.0' || typeof method !== 'string') return fail(-32600, 'JSON-RPC 请求无效')
  if (id === undefined && method.startsWith('notifications/')) return new Response(null, { status: 202 })
  if (typeof id !== 'string' && typeof id !== 'number') return fail(-32600, '缺少请求编号')
  if (method === 'initialize') {
    const requested = object(params) ? params.protocolVersion : ''
    return reply({
      protocolVersion: requested === '2025-03-26' || requested === '2025-06-18' ? requested : '2025-11-25',
      capabilities: { tools: {} }, serverInfo: { name: 'tenonbox', version: '0.2.0' },
    })
  }
  if (method === 'ping') return reply({})
  if (method === 'tools/list') return reply({ tools: permitted(state, user, agent).map(v => ({
    name: v.name, description: v.description, inputSchema: v.schema,
    annotations: { readOnlyHint: !v.write, destructiveHint: !!v.approval },
  })) })
  if (method !== 'tools/call') return fail(-32601, '未知方法')
  if (!object(params) || typeof params.name !== 'string' || !object(params.arguments ?? {})) return fail(-32602, '工具参数无效')
  const meta = object(params._meta) ? params._meta : {}
  try {
    const result = await action(store, env, req, params.name, (params.arguments ?? {}) as Input,
      req.headers.get('idempotency-key') ?? meta.idempotencyKey, req.headers.get('x-preview') === 'true' || meta.preview === true)
    return reply({ content: [{ type: 'text', text: JSON.stringify(result) }], ...(object(result) && { structuredContent: result }) })
  } catch (error) {
    if (!(error instanceof HttpError)) throw error
    return reply({ isError: true, content: [{ type: 'text', text: error.message }] })
  }
}
// @end
