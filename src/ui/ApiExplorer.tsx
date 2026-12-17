import { useEffect, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowUpRight, Play } from 'lucide-react'
import { Busy, Copy, Layout, useUi } from './common'

type Schema = {
  required: string[]
  properties: Record<string, { type: string; enum?: string[]; minimum?: number }>
}
type Operation = { name: string; description: string; schema: Schema; write: boolean; approval?: boolean }

function example(schema: Schema) {
  return JSON.stringify(
    Object.fromEntries(
      schema.required.map((key) => {
        const rule = schema.properties[key]
        return [key, rule.enum?.[0] ?? rule.minimum ?? (rule.type === 'boolean' ? false : '')]
      }),
    ),
    null,
    2,
  )
}
function Shell({ command }: { command: string }) {
  return (
    <div className="shell">
      <pre>{command}</pre>
      <Copy value={command} />
    </div>
  )
}

function Request({ op }: { op: Operation }) {
  const {
    t,
    origin,
    state: { user },
  } = useUi()
  const [draft, set] = useState(example(op.schema)),
    [sending, busy] = useState(false),
    [response, show] = useState('')
  const endpoint = '/api/actions/' + op.name
  const curl = `curl -X POST "${origin + endpoint}" -H "Authorization: Bearer $TENON_KEY" -H "Content-Type: application/json" -H "X-Preview: true" -d '${draft.replaceAll("'", "'\\''")}'`
  async function preview() {
    let body: unknown
    try {
      body = JSON.parse(draft)
      if (!body || typeof body !== 'object' || Array.isArray(body)) throw Error()
    } catch {
      show(t('请输入有效的 JSON 对象', 'Enter a valid JSON object'))
      return
    }
    busy(true)
    try {
      // 仅对服务器声明的业务操作进行预览，不开放自定义请求地址或请求头。
      if (!/^[a-z][A-Za-z]+\.[A-Za-z]+$/.test(op.name)) throw Error(t('未知操作', 'Unknown operation'))
      const result = await fetch(endpoint, {
        method: 'POST',
        redirect: 'error',
        headers: {
          'Content-Type': 'application/json',
          'X-Preview': 'true',
          'Idempotency-Key': crypto.randomUUID(),
        },
        body: JSON.stringify(body),
      })
      const json = await result.json()
      show(
        JSON.stringify(
          json,
          (_, v) => (typeof v === 'string' && v.length > 2000 ? v.slice(0, 2000) + '…' : v),
          2,
        ).slice(0, 30000),
      )
    } catch (e) {
      show((e as Error).message)
    } finally {
      busy(false)
    }
  }
  return (
    <div className="stack">
      <div className="group">
        <code>POST {endpoint}</code>
        <Copy value={origin + endpoint} />
      </div>
      <p>{op.description}</p>
      {op.approval && (
        <small>{t('令牌执行此操作时需要审批。', 'API key requests require approval for this operation.')}</small>
      )}
      <details>
        <summary>{t('参数结构', 'Request schema')}</summary>
        <Shell command={JSON.stringify(op.schema, null, 2)} />
      </details>
      <label>
        {t('请求体', 'Request body')} · JSON
        <textarea
          rows={5}
          spellCheck={false}
          maxLength={10000}
          value={draft}
          onChange={(e) => {
            set(e.target.value)
            show('')
          }}
        />
      </label>
      <Shell command={curl} />
      <div className="row">
        <small>
          {t('预览使用当前账户权限，不会保存更改。', 'Preview uses your session without saving changes.')}
        </small>
        {user ? (
          <button className="primary" onClick={preview} disabled={sending}>
            {sending ? <Busy /> : <Play />}
            {t('预览请求', 'Preview request')}
          </button>
        ) : (
          <Link className="button primary" to="/login">
            {t('登录后预览', 'Log in to preview')}
          </Link>
        )}
      </div>
      {response && (
        <div role="status">
          <Shell command={response} />
        </div>
      )}
    </div>
  )
}
export function ApiExplorer() {
  const {
    origin,
    state: { user },
    t,
  } = useUi()
  const [ops, set] = useState<Operation[]>([]),
    [name, choose] = useState('workspace.read'),
    [error, fail] = useState('')
  useEffect(() => {
    const controller = new AbortController()
    async function load() {
      // 访客只读用户级 OpenAPI，登录后按当前账户的权限筛选。
      const result = await fetch(user ? '/api/operations' : '/api/openapi.json', { signal: controller.signal })
      const items = await result.json()
      if (!result.ok) throw Error(items.error)
      if (user) set(items)
      else {
        type Path = {
          post: {
            operationId: string
            summary: string
            parameters: { name: string; required: boolean }[]
            'x-role': string
            'x-requires-approval': boolean
            requestBody: { content: { 'application/json': { schema: Schema } } }
          }
        }
        set(
          Object.values(items.paths as Record<string, Path>)
            .map((p) => p.post)
            .filter((p) => p['x-role'] === 'user')
            .map((p) => ({
              name: p.operationId,
              description: p.summary,
              approval: p['x-requires-approval'],
              schema: p.requestBody.content['application/json'].schema,
              write: p.parameters.some(param => param.name === 'Idempotency-Key' && param.required),
            })),
        )
      }
    }
    void load().catch((e) => {
      if (!controller.signal.aborted) fail(e.message)
    })
    return () => controller.abort()
  }, [user?.id])
  const selected = ops.find((o) => o.name === name) || ops[0]
  const call = JSON.stringify(
    { jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name: 'workspace.read', arguments: {} } },
    null,
    2,
  )
  return (
    <Layout
      title={t('API 控制台', 'API console')}
      action={
        <div className="group">
          <a className="button" href="/api/openapi.json">
            OpenAPI
            <ArrowUpRight />
          </a>
          <Link className="button dark" to="/keys">
            {t('管理令牌', 'Manage keys')}
          </Link>
        </div>
      }
    >
      <section className="card stack api-explorer">
        {error ? (
          <p>{error}</p>
        ) : selected ? (
          <>
            <label>
              {t('可用操作', 'Available operations')}
              <select value={selected.name} onChange={(e) => choose(e.target.value)}>
                {ops.map((op) => (
                  <option key={op.name}>{op.name}</option>
                ))}
              </select>
            </label>
            <Request key={selected.name} op={selected} />
          </>
        ) : (
          <p>{t('通过 OpenAPI 查看操作和参数。', 'See OpenAPI for operations and parameters.')}</p>
        )}
      </section>
      <article className="card stack">
        <div className="row">
          <h2>MCP</h2>
          <Link to="/help" className="accent">
            {t('帮助中心', 'Help center')} →
          </Link>
        </div>
        <p>
          {t(
            '在客户端配置 HTTP 端点和 Bearer 令牌。下面的 JSON-RPC 请求需要 workspace.read 权限。',
            'Configure an HTTP endpoint and a Bearer token. This JSON-RPC example requires workspace.read.',
          )}
        </p>
        <Shell command={origin + '/api/mcp'} />
        <Shell command={call} />
      </article>
    </Layout>
  )
}
