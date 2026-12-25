import { templateVersion } from '../contracts/version.mjs'
import { enabled, product } from '../product.ts'
import { available } from './features.ts'
import { operations } from '../domain/index.ts'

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
    openapi: '3.1.0', info: { title: product.brand, version: templateVersion }, paths,
    ...(enabled('agents') && {
      components: { securitySchemes: { bearer: { type: 'http', scheme: 'bearer' } } }, security: [{ bearer: [] }],
    }),
  })
}
