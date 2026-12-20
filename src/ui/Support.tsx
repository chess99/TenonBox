import { useHistoryPage, Empty, Layout, Send, Status, stamp, useUi, values, type Ticket } from './common'

import { TicketFiles } from './TicketFiles'

export function Support() {
  const { t } = useUi()
  const tickets = useHistoryPage('tickets', t('我的工单', 'My tickets'))
  return (
    <Layout title={t('支持工单', 'Support')}>
      <Tickets tickets={tickets.items} onOpen={tickets.first} />
      {tickets.pager}
    </Layout>
  )
}

export function Tickets({
  tickets,
  onOpen,
  admin = false,
  delegated = false,
}: {
  tickets: Ticket[]
  onOpen?: () => void
  admin?: boolean
  delegated?: boolean
}) {
  const { state, run, t, notify } = useUi()
  const canReply = !delegated || state.permissions?.includes('ticket.respond')
  const canClose = !delegated || state.permissions?.includes('ticket.resolve')
  return (
    <>
      {!admin && (
        <form
          className="card stack"
          onSubmit={(e) => {
            const form = e.currentTarget
            void run('ticket.open', values(e), () => {
              form.reset()
              onOpen?.()
              notify(t('工单已提交', 'Ticket opened'))
            })
          }}
        >
          <label>
            {t('主题', 'Subject')}
            <input
              name="subject"
              maxLength={200}
              placeholder={t('简要说明遇到的问题', 'Briefly describe the issue')}
              required
            />
          </label>
          <label>
            {t('问题描述', 'Message')}
            <textarea
              name="body"
              rows={5}
              maxLength={4000}
              placeholder={t(
                '可附上订单编号、操作步骤和错误提示。请勿提供密码或令牌。',
                'Include the order ID, steps and any errors. Leave out passwords and tokens.',
              )}
              required
            />
          </label>
          <Send>{t('提交工单', 'Open ticket')}</Send>
        </form>
      )}
      {!admin && tickets.length > 0 && <h2>{t('我的工单', 'My tickets')}</h2>}
      {tickets.map(({ subject, status, messages, id, userId, email }) => (
        <details className="card" key={id}>
          <summary>
            {subject} <Status value={status} /> {delegated && <small>{id}</small>}{' '}
            {admin && email}
          </summary>
          <div className="stack">
            {messages.map((m, i) => (
              <article key={i} className={m.userId === userId ? 'request' : 'reply'}>
                <small>
                  {m.userId === userId ? t('用户', 'User') : t('客服', 'Support')} · {stamp(m.createdAt)}
                </small>
                <div className="prose">{m.body}</div>
              </article>
            ))}
            {(!delegated || canReply) && <TicketFiles id={id} writable={status==='open'}/>}
            {status === 'open' && (canReply || canClose) && (
              <form
                className="stack"
                onSubmit={(e) => {
                  const form = e.currentTarget
                  if (canReply)
                    void run(delegated ? 'ticket.respond' : 'ticket.reply', { ...values(e), id }, () =>
                      form.reset(),
                    )
                }}
              >
                {canReply && (
                  <textarea
                    name="body"
                    maxLength={4000}
                    placeholder={t('回复此工单…', 'Reply to this ticket…')}
                    aria-label={t('回复内容', 'Reply')}
                    required
                  />
                )}
                <div className="group">
                  <>{canReply && <Send>{t('回复', 'Reply')}</Send>}</>
                  {canClose && (
                    <button
                      type="button"
                      onClick={() => run(delegated ? 'ticket.resolve' : 'ticket.close', { id })}
                    >
                      {t('关闭工单', 'Close ticket')}
                    </button>
                  )}
                </div>
              </form>
            )}
          </div>
        </details>
      ))}
      {admin && !tickets.length && <Empty />}
    </>
  )
}
