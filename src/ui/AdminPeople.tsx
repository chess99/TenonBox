import { useState } from 'react'
import { Gift, Coins } from 'lucide-react'
import { AdminList, Table } from './AdminList'
import { MemberFields } from './AdminCommerce'
import { enabled } from '../product'
import {
  Copy,
  Modal,
  Send,
  Status,
  date,
  stamp,
  money,
  useUi,
  values,
  type User,
  type Order,
  type Entry,
  type State,
} from './common'

type Event = State['data']['timeline'][number]
type Person = Pick<User, 'id' | 'name' | 'role' | 'verified' | 'createdAt'> & { maskedEmail: string }
type Job = Entry & { kind: string; cost: number; provider?: string; finishedAt?: number }
type Activity = 'ai.tasks' | 'billing.orders' | 'billing.payments' | 'billing.refunds'

export function History({ events, inspect = false }: { events: Event[]; inspect?: boolean }) {
  const {
    state: { admin },
  } = useUi()
  const [id, select] = useState('')
  const target = admin?.users.find((u) => u.id === id)
  return (
    <div className="activity">
      {events.map((item) => (
        <div key={item.id}>
          <i />
          <div>
            {item.body}
            <small>
              {inspect && (
                <>
                  <button className="plain accent" onClick={() => select(item.userId)}>
                    {admin?.users.find((u) => u.id === item.userId)?.name ?? item.userId}
                  </button>{' '}
                  ·{' '}
                </>
              )}
              {stamp(item.createdAt)}
            </small>
          </div>
        </div>
      ))}
      {target && <UserDetails target={target} close={() => select('')} />}
    </div>
  )
}
export function Records({ operation, userId }: { operation: Activity; userId?: string }) {
  const {
    t,
    run,
    state: { admin, sandbox, data },
  } = useUi()
  const dataOrder = (id: string) => data.admin?.orders.find((o) => o.id === id)
  const transactions = operation !== 'ai.tasks'
  const labels = transactions
    ? operation === 'billing.orders'
      ? ['pending', 'paid', 'refunded']
      : operation === 'billing.payments'
        ? ['paid', 'refunded']
        : undefined
    : ['pending', 'succeeded', 'failed']
  const [detail, open] = useState<Order | Job>()
  const [person, select] = useState(userId ?? '')
  const who = (uid: string) => admin?.users.find((u) => u.id === uid)
  return (
    <>
      {admin && !userId && (
        <label className="account-filter">
          <select
            value={person}
            aria-label={t('筛选用户', 'Filter by user')}
            onChange={(e) => select(e.target.value)}
          >
            <option value="">{t('所有用户', 'All users')}</option>
            {admin!.users.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name} · {u.email}
              </option>
            ))}
          </select>
        </label>
      )}
      <AdminList<Order | Job>
        key={person + operation}
        operation={operation}
        userId={person || undefined}
        labels={labels}
        placeholder={
          transactions
            ? t('搜索订单号、商品编号或支付渠道', 'Search order ID, plan ID or provider')
            : t('搜索任务编号、类型或模型', 'Search ID, task type or provider')
        }
        render={(page) => (
          <Table
            columns={[
              transactions ? t('订单', 'Order') : t('生成任务', 'Task'),
              t('用户', 'User'),
              transactions ? t('金额', 'Amount') : t('积分', 'Credits'),
              t('状态', 'Status'),
              t('时间', 'Time'),
            ]}
            rows={page.map((row) => {
              const order = 'planId' in row
              const at = order
                ? operation === 'billing.refunds'
                  ? row.refundedAt
                  : operation === 'billing.payments'
                    ? row.paidAt
                    : undefined
                : row.finishedAt
              return [
                <div>
                  <button className="plain accent" onClick={() => open(row)}>
                    {order ? row.planId : row.kind}
                  </button>
                  <small>
                    {row.id.slice(0, 8)} · {order ? row.paymentProvider || '—' : row.provider || '—'}
                  </small>
                </div>,
                <span title={row.userId}>{who(row.userId)?.name || row.userId}</span>,
                order ? money(row.amount, row.currency) : row.cost,
                <Status value={row.status} />,
                <small>{stamp(at ?? row.createdAt)}</small>,
              ]
            })}
          />
        )}
      />
      {detail && (
        <Modal
          title={transactions ? t('订单详情', 'Order details') : t('任务详情', 'Task details')}
          close={() => open(undefined)}
        >
          <div className="row">
            <code>{detail.id}</code>
            <Copy value={detail.id} />
          </div>
          <div className="row">
            {who(detail.userId)?.name ?? detail.userId}
            <Status value={detail.status} />
          </div>
          <div className="row">
            {t('创建时间', 'Created')}
            <span>{stamp(detail.createdAt)}</span>
          </div>
          {'planId' in detail ? (
            <>
              <div className="row">
                {detail.planId}
                <b>{money(detail.amount, detail.currency)}</b>
              </div>
              {dataOrder(detail.id) && (
                <div className="row">
                  {dataOrder(detail.id)?.planName ?? detail.planId}
                  <span>
                    {dataOrder(detail.id)?.credits} {t('积分', 'credits')}
                  </span>
                </div>
              )}
              {detail.paymentProvider && (
                <div className="row">
                  {t('支付渠道', 'Provider')}
                  <b>{detail.paymentProvider}</b>
                </div>
              )}
              {detail.paidAt && (
                <div className="row">
                  {t('支付时间', 'Paid')}
                  <span>{stamp(detail.paidAt)}</span>
                </div>
              )}
              {detail.refundedAt && (
                <div className="row">
                  {t('退款时间', 'Refunded')}
                  <span>{stamp(detail.refundedAt)}</span>
                </div>
              )}
              {admin && sandbox && detail.status === 'paid' && (
                <button
                  onClick={() =>
                    confirm(t('确认全额退款？', 'Refund entire order?')) &&
                    run('billing.refund', { orderId: detail.id }, () => open(undefined))
                  }
                >
                  {t('退款', 'Refund')}
                </button>
              )}
            </>
          ) : (
            <>
              <div className="row">
                {detail.kind} · {detail.provider || '—'}
                <span>
                  {detail.cost} {t('积分', 'credits')}
                </span>
              </div>
              {detail.finishedAt && (
                <div className="row">
                  {t('完成时间', 'Finished')}
                  <span>{stamp(detail.finishedAt)}</span>
                </div>
              )}
            </>
          )}
        </Modal>
      )}
    </>
  )
}

function UserDetails({ target, close }: { target: User; close: () => void }) {
  const {
    state: { user },
    t,
    run,
    notify,
  } = useUi()
  const [tab, select] = useState('history')
  const tabs = [
    ['history', t('时间线', 'Timeline')],
    ...(enabled('billing') ? [['orders', t('订单', 'Orders')]] : []),
    ...(enabled('ai') ? [['tasks', t('任务', 'Tasks')]] : []),
  ]
  function done() {
    notify(t('权益已发放', 'Benefits granted'))
    select('history')
  }
  return (
    <Modal wide close={close} title={target.name}>
      <div className="row">
        <div>
          {target.email}
          <small>{target.id}</small>
        </div>
        <Copy value={target.id} />
      </div>
      <div className="group break">
        {enabled('billing') && (
          <>
            <button className="dark" onClick={() => select('credits')}>
              <Coins />
              {t('发放积分', 'Grant credits')}
            </button>
            <button onClick={() => select('member')}>
              <Gift />
              {t('赠送会员', 'Gift membership')}
            </button>
          </>
        )}
        {target.id !== user?.id && (
          <>
            <button
              onClick={() =>
                confirm(
                  t(
                    '确认变更此账户权限？现有令牌与会话将失效。',
                    'Change role and revoke active sessions and keys?',
                  ),
                ) && run('user.update', { id: target.id, role: target.role === 'admin' ? 'user' : 'admin' })
              }
            >
              {target.role === 'admin' ? t('取消管理员', 'Remove admin') : t('设为管理员', 'Make admin')}
            </button>
            <button
              onClick={() =>
                confirm(
                  t(
                    '确认变更账户状态？现有令牌与会话将失效。',
                    'Change status and revoke active sessions and keys?',
                  ),
                ) && run('user.update', { id: target.id, disabled: !target.disabledAt })
              }
            >
              {target.disabledAt ? t('启用', 'Enable') : t('禁用', 'Disable')}
            </button>
          </>
        )}
      </div>
      <nav className="tabs">
        {tabs.map(([id, label]) => (
          <button key={id} className={id === tab ? 'chosen' : ''} onClick={() => select(id)}>
            {label}
          </button>
        ))}
      </nav>
      {tab === 'history' ? (
        <AdminList<Event>
          operation="admin.timeline"
          userId={target.id}
          pageSize={5}
          render={(items) => <History events={items} />}
        />
      ) : tab === 'credits' ? (
        <form
          className="stack"
          onSubmit={(e) => {
            const { amount, days, reason } = values(e)
            void run(
              'credits.grant',
              { userId: target.id, amount: +amount, days: days ? +days : undefined, reason: reason || undefined },
              done,
            )
          }}
        >
          <label>
            {t('积分', 'Credits')}
            <input name="amount" type="number" min="1" max="1000000" required />
          </label>
          <label>
            {t('有效期（天）', 'Valid for (days)')}
            <input name="days" type="number" min="1" max="3650" />
          </label>
          <label>
            {t('原因', 'Reason')}
            <input name="reason" maxLength={200} />
          </label>
          <Send>{t('确认发放', 'Confirm grant')}</Send>
        </form>
      ) : tab === 'member' ? (
        <form
          className="stack"
          onSubmit={(e) => {
            const { planId, memberDays } = values(e)
            if (
              confirm(
                t('确认赠送会员并发放完整套餐积分？', 'Grant this membership and its full credit allowance?'),
              )
            )
              void run('billing.gift', { userId: target.id, planId, memberDays: +memberDays }, done)
          }}
        >
          <MemberFields />
          <Send>{t('确认赠送', 'Confirm gift')}</Send>
        </form>
      ) : (
        <Records operation={tab === 'tasks' ? 'ai.tasks' : 'billing.orders'} userId={target.id} />
      )}
    </Modal>
  )
}
export function People() {
  const {
    state: { admin },
    t,
  } = useUi()
  const [id, select] = useState('')
  const target = admin!.users.find((u) => u.id === id)
  return (
    <>
      <AdminList<Person>
        operation="admin.users"
        placeholder={t('搜索昵称、编号或完整邮箱', 'Search by name, ID or full email')}
        labels={['verified', 'unverified']}
        render={(page) => (
          <Table
            columns={[
              t('用户', 'User'),
              t('角色', 'Role'),
              t('账户状态', 'Account status'),
              t('注册日期', 'Joined'),
              t('操作', 'Actions'),
            ]}
            rows={page.map((u) => [
              <div>
                <button className="plain" onClick={() => select(u.id)}>
                  {u.name}
                </button>
                <small>{u.maskedEmail}</small>
              </div>,
              u.role === 'admin' ? t('管理员', 'Admin') : t('用户', 'User'),
              <Status
                value={
                  admin!.users.find((entry) => entry.id === u.id)?.disabledAt
                    ? 'disabled'
                    : u.verified
                      ? 'verified'
                      : 'unverified'
                }
              />,
              date(u.createdAt),
              <button onClick={() => select(u.id)}>{t('查看详情', 'Details')}</button>,
            ])}
          />
        )}
      />
      {target && <UserDetails target={target} close={() => select('')} />}
    </>
  )
}
