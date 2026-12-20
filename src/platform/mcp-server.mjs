import { Server } from '@modelcontextprotocol/server'

import { skill, skillUri } from './mcp-guide.mjs'

/** Both transports use the official SDK for negotiation and request validation. The app's
 * own operation validator and transactional authorization remain authoritative on every call. */
export function operationServer({ list, call }) {
  const server = new Server({ name: 'tenonbox', version: '0.2.0' }, {
    capabilities: { tools: {}, resources: {} },
    instructions: 'Read tenonbox://guides/agent before submitting a write. A pending request needs human approval.',
  })
  server.setRequestHandler('tools/list', async () => ({
    tools: (await list()).map(v => ({
      name: v.name, description: v.description, inputSchema: v.schema,
      annotations: { readOnlyHint: !v.write, destructiveHint: !!v.approval || (v.role === 'admin' && v.write) },
    })).sort((a,b) => a.name < b.name ? -1 : a.name > b.name ? 1 : 0),
  }))
  server.setRequestHandler('tools/call', async ({ params }) => {
    const { name, arguments: input = {}, _meta: meta = {} } = params
    // Check current discovery, not the tool list from initialization. Do not route arbitrary
    // names (especially account, role or approval management) into platform actions.
    if (!(await list()).some(v => v.name === name)) {
      return { isError: true, content: [{ type: 'text', text: 'Operation unavailable for this credential.' }] }
    }
    const result = await call(name, input, { preview: meta.preview === true, key: meta.idempotencyKey })
    if (result.error) return { isError: true, content: [{ type: 'text', text: result.error }] }
    return { content: [{ type: 'text', text: JSON.stringify(result.value) }], ...(result.value && typeof result.value === 'object' && !Array.isArray(result.value) && {structuredContent: result.value}) }
  })
  server.setRequestHandler('resources/list', async () => ({ resources: [
    { name: 'TenonBox agent guide', uri: skillUri, mimeType: 'text/markdown', description: 'Permissions, preview, idempotency and approval.' },
  ] }))
  server.setRequestHandler('resources/read', async ({params}) => {
    if (params.uri !== skillUri) throw new Error('Unknown resource')
    return { contents: [{uri: skillUri, mimeType: 'text/markdown', text: skill}] }
  })
  return server
}
