import { useEffect, useState, type ReactNode } from 'react'
import { ChevronLeft, ChevronRight, Search } from 'lucide-react'
import { Busy, Empty, statusNames, useUi } from './common'

type Local<T> = { rows: T[]; search: (item: T) => string; status?: (item: T) => string }
type Remote = {
  operation:
    | 'admin.accounts'
    | 'admin.activity'
    | 'admin.roles'
    | 'submission.list' // @only showcase
    | 'affiliate.applications' | 'affiliate.lines' | 'affiliate.myLines' // @only affiliate
    | 'affiliate.withdrawals' // @only affiliate
    | 'redeem.list' // @only billing
    | 'redeem.campaigns' // @only billing
    | 'redeem.campaignClaims' // @only billing
    | 'approval.list' // @only agents
    | 'audit.list'
    | 'delivery.list'
    | 'agent.list' // @only agents
    | 'post.list' // @only content
    | 'billing.plans' // @only billing
    | 'admin.users'
    | 'admin.timeline'
    | 'ai.tasks'
    | 'ticket.list' // @only support
    // @module billing
    | 'my.rights'
    | 'billing.rights'
    | 'billing.orders'
    | 'billing.payments'
    | 'billing.refunds'
    // @end
  onCategories?: (categories: string[]) => void
  roleId?: string
  userId?: string
  campaignId?: string
}
type Page<T> = { items: T[]; total: number }
type Table<T> = (Local<T> | Remote) & {
  labels?: string[]
  placeholder?: string
  render: (page: T[]) => ReactNode
  pageSize?: number
  initial?: string
}

// 列表只允许调用只读操作。切换查询时取消前一次请求，避免旧页面覆盖新筛选。
export function AdminList<T>(props: Table<T>) {
  const { t, state } = useUi()
  const [q, search] = useState(''),
    [status, filter] = useState(props.initial ?? ''),
    [page, turn] = useState(0)
  const [remote, set] = useState<Page<T>>(),
    [error, fail] = useState(''),
    [retry, repeat] = useState(0)
  const size = props.pageSize ?? state.admin?.listPageSize ?? 10
  const operation = 'operation' in props ? props.operation : undefined
  const userId = 'operation' in props ? props.userId : undefined
  const onCategories = 'operation' in props ? props.onCategories : undefined
  const campaignId = 'operation' in props ? props.campaignId : undefined
  const roleId = 'operation' in props ? props.roleId : undefined
  const key = q.trim().toLocaleLowerCase()
  useEffect(() => {
    if (!operation) return
    const controller = new AbortController()
    fail('')
    set(undefined)
    const timer = setTimeout(
      async () => {
        try {
          const response = await fetch('/api/actions/' + operation, {
            method: 'POST',
            headers: { 'Content-Type': 'application/json', 'Idempotency-Key': crypto.randomUUID() },
            body: JSON.stringify({
              query: key || undefined,
              status: status || undefined,
              userId,
              roleId,
              campaignId,
              limit: size,
              offset: page * size,
            }),
            signal: controller.signal,
          })
          const json = await response.json()
          if (!response.ok) throw Error(json.error)
          if (!controller.signal.aborted) {
            set(json)
            if (json.categories) onCategories?.(json.categories)
          }
        } catch (err) {
          if (!controller.signal.aborted) fail((err as Error).message)
        }
      },
      key ? 225 : 0,
    )
    return () => {
      clearTimeout(timer)
      controller.abort()
    }
  }, [operation, key, status, userId, roleId, campaignId, size, page, state, retry, onCategories])
  const filtered =
    'rows' in props
      ? props.rows.filter(
          (item) =>
            (!key || props.search(item).toLocaleLowerCase().includes(key)) &&
            (!status || props.status?.(item) === status),
        )
      : undefined
  const items = filtered?.slice(page * size, (page + 1) * size) ?? remote?.items
  const total = filtered?.length ?? remote?.total
  const last = Math.max(0, Math.ceil((total ?? 0) / size) - 1)
  useEffect(() => {
    if (total !== undefined && page > last) turn(last)
  }, [page, last, total])
  return (
    <section className="records">
      {(props.placeholder || props.labels) && (
        <div className="filters">
          {props.placeholder && (
            <label className="search">
              <Search />
              <input
                type="search"
                aria-label={props.placeholder}
                placeholder={props.placeholder}
                maxLength={254}
                value={q}
                onChange={(e) => {
                  search(e.target.value)
                  turn(0)
                }}
              />
            </label>
          )}
          {props.labels && (
            <select
              value={status}
              onChange={(e) => {
                filter(e.target.value)
                turn(0)
              }}
              aria-label={t('筛选状态', 'Filter status')}
            >
              <option value="">{t('全部状态', 'All statuses')}</option>
              {props.labels.map((v) => (
                <option key={v} value={v}>
                  {t(statusNames[v] ?? v, v)}
                </option>
              ))}
            </select>
          )}
        </div>
      )}
      {error ? (
        <Empty>
          <div className="stack">
            {error}
            <button onClick={() => repeat(retry + 1)}>{t('重试', 'Retry')}</button>
          </div>
        </Empty>
      ) : !items ? (
        <Empty>
          <Busy />
        </Empty>
      ) : items.length ? (
        props.render(items)
      ) : (
        <Empty>
          {q || status ? (
            <button
              onClick={() => {
                filter('')
                search('')
                turn(0)
              }}
            >
              {t('暂无匹配记录，清除筛选', 'No matches. Clear filters')}
            </button>
          ) : undefined}
        </Empty>
      )}
      {total !== undefined && (
        <div className="pager">
          <small>{t('共 ' + total + ' 条', total + ' records')}</small>
          <div className="group">
            <button
              className="icon"
              title={t('上一页', 'Previous page')}
              disabled={!page}
              onClick={() => turn(page - 1)}
            >
              <ChevronLeft />
            </button>
            {page + 1} / {last + 1}
            <button
              className="icon"
              title={t('下一页', 'Next page')}
              disabled={page >= last}
              onClick={() => turn(page + 1)}
            >
              <ChevronRight />
            </button>
          </div>
        </div>
      )}
    </section>
  )
}
export function Table({ columns, rows }: { columns: string[]; rows: ReactNode[][] }) {
  return (
    <div className="admin-table">
      <table>
        <thead>
          <tr>
            {columns.map((c) => (
              <th key={c}>{c}</th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.map((items, i) => (
            <tr key={i}>
              {items.map((v, k) => (
                <td key={k} data-label={columns[k]}>
                  {v}
                </td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  )
}
