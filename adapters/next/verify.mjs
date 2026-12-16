import { verify } from '../shared/verify.mjs'

await verify('Next.js', port => ['node_modules/next/dist/bin/next', 'start', '-H', '127.0.0.1', '-p', port])
