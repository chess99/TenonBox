import { definePlugin } from 'nitro'
import { instance } from './runtime.node.server.ts'

// Resume persisted tasks on process startup, even before the next HTTP request.
export default definePlugin(async () => { await instance() })
