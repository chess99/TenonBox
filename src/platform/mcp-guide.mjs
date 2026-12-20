export const skillUri = 'tenonbox://guides/agent'
export const skill = `---
name: tenonbox-agent
description: Read a TenonBox site or request a scoped business operation through its MCP server.
---

# Connect

Use the site operator's exact HTTPS origin. The HTTP endpoint is **POST /api/mcp**.
For local stdio run **node cli/mcp-stdio.mjs**, setting TENONBOX_SITE and TENONBOX_TOKEN in the process environment.
Never paste the token into prompts, a URL, command arguments or tool inputs. Connect to one site per process.

# Operate

1. List tools on this connection. Its bearer credential has an explicit scope and can expire, rotate or be revoked.
2. For any write tool, include idempotencyKey and set preview: true in its arguments for a dry run. X-Preview: true (HTTP) and params._meta.preview are also accepted. A preview has no persistent effect.
3. If the operator authorizes the actual request, send idempotencyKey in the tool arguments. HTTP Idempotency-Key or params._meta.idempotencyKey also work; never mix conflicting keys. Reuse the same key only for retrying the same arguments.
4. A pending approvalId is a request, not a completed business action. The human must review in the site. This server cannot approve its own request. Do not retry it as a new action.
5. Report only what the server returned. On scope loss or unknown completion, stop and verify instead of guessing.

Public instructions contain no site secrets. Discovery and execution are separate permission checks.
`
