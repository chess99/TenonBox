import { useEffect, useLayoutEffect, useRef, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowUp, Coins, Feather, Lightbulb, MessageSquare, Plus, Trash2 } from 'lucide-react'
import { historySize } from '../domain/model'
import { Busy, Copy, Modal, Retry, date, useHistoryPage, useRemote, useUi, type Task } from './common'
import { Finish } from './Creator'

type Thread = { id: string; title: string; total: number; turns: Task[] }

export function Chat() {
  const {
    state: { data, user, sandbox, providers },
    run,
    t,
    busy,
    login,
  } = useUi()
  const history = useHistoryPage('conversations', t('最近对话', 'Recent chats'))
  const [id, select] = useState('')
  const thread = useRemote<Thread>(user && id ? 'actions/my.conversation' : '', { id, limit: historySize }, data)
  const active = thread.value
  const [past, prepend] = useState<{ thread: Thread; turns: Task[] }>()
  const [loading, load] = useState<{ thread: Thread; offset: number }>()
  const turns = active && past?.thread === active ? past.turns : active?.turns ?? []
  const earlier = useRemote<Thread>(active && loading?.thread === active ? 'actions/my.conversation' : '',
    { id, limit: historySize, offset: loading?.offset }, data)
  const [prompt, set] = useState('')
  useEffect(() => {
    select(sessionStorage.getItem('chat-id') || '')
    set(sessionStorage.getItem('chat-draft') || '')
  }, [])
  const [provider, model] = useState(providers?.models[0])
  const [remove, confirm] = useState(false)
  const [sending, submit] = useState(false)
  const feed = useRef<HTMLDivElement>(null)
  const pending = (user && id && !active) || active?.turns.at(-1)?.status === 'pending'
  const anchor = useRef<number | null>(null)
  const enabled = sandbox || provider
  const low = user && data.balance < data.costs.text
  const choose = (next: string) => {
    sessionStorage.setItem('chat-id', next)
    select(next)
    set('')
    sessionStorage.removeItem('chat-draft')
  }
  useEffect(() => {
    if (thread.error?.status === 404) {
      sessionStorage.removeItem('chat-id')
      select('')
    }
  }, [thread.error])
  useLayoutEffect(() => {
    if (!active || !earlier.value || !feed.current) return
    if (earlier.value.total !== active.total) {
      load(undefined)
      thread.reload()
      return
    }
    anchor.current = feed.current.scrollHeight - feed.current.scrollTop
    prepend({ thread: active, turns: [...earlier.value.turns, ...turns] })
    load(undefined)
  }, [earlier.value])
  useLayoutEffect(() => {
    const el = feed.current
    if (el && active) el.scrollTop = el.scrollHeight - (anchor.current ?? 0)
    anchor.current = null
  }, [active, past, sending])
  async function send() {
    if (!prompt.trim() || busy || pending || sending || low || !enabled) return
    if (!user) {
      sessionStorage.setItem('chat-draft', prompt)
      login('/chat')
      return
    }
    submit(true)
    let taskId: string | undefined
    await run('ai.chat', { id: active?.id, prompt: prompt.trim() }, (r) => {
      history.first()
      choose(r.id!)
      taskId = r.taskId
    })
    if (taskId) {
      if (sandbox) await run('ai.finish', { taskId, success: true }, () => {})
      else await run('ai/run', { taskId, provider }, () => {})
    }
    submit(false)
  }
  const examples = [
    [Lightbulb, t('构思一组旅行海报标题', 'Brainstorm a set of travel poster titles')],
    [Feather, t('为独立书店撰写开业文案', 'Write a launch announcement for an independent bookshop')],
  ] as const
  return (
    <main className="chat">
      <aside className="chat-history">
        <button className="dark" disabled={sending} onClick={() => choose('')}>
          <Plus />
          {t('新建对话', 'New chat')}
        </button>
        {history.items.length > 0 && <small>{t('最近对话', 'Recent chats')}</small>}
        {history.items.map((c) => (
          <button
            key={c.id}
            className={c.id === id ? 'chosen' : ''}
            disabled={sending}
            onClick={() => choose(c.id)}
          >
            <MessageSquare />
            <span>{c.title}</span>
          </button>
        ))}
        {history.pager}
      </aside>
      <section className="chat-room">
        <div className="row">
          <h1>{active?.title || t('AI 对话', 'AI chat')}</h1>
          {active && (
            <button
              disabled={busy || pending}
              title={t('删除对话', 'Delete chat')}
              className="icon"
              onClick={() => confirm(true)}
            >
              <Trash2 />
            </button>
          )}
        </div>
        <div className="feed" ref={feed} aria-live="polite">
          {active && turns.length < active.total && (
            earlier.error ? <Retry {...earlier} /> :
              <button className="earlier" disabled={loading?.thread === active || sending}
                onClick={() => load({ thread: active, offset: turns.length })}>
                {loading?.thread === active ? <Busy /> : t('加载更早消息', 'Load earlier messages')}
              </button>
          )}
          {active ? (
            turns.map((turn) => (
              <div key={turn.id} className="turn stack">
                <div className="bubble prose">{turn.prompt}</div>
                {turn.status === 'pending' ? (
                  sending ? (
                    <Busy />
                  ) : (
                    <Finish task={turn} />
                  )
                ) : turn.output ? (
                  <article>
                    <div className="prose">{turn.output}</div>
                    <div className="group">
                      <Copy value={turn.output} />
                      <small>
                        {date(turn.createdAt)} · {turn.cost} {t('积分', 'credit')}
                      </small>
                    </div>
                  </article>
                ) : (
                  <p>{turn.error || t('生成失败，积分已释放', 'Generation failed. Credits released.')}</p>
                )}
              </div>
            ))
          ) : thread.error ? <Retry {...thread} /> : user && id ? <Busy /> : (
            <div className="start stack">
              <img width="48" src="/tenon.svg" alt="" />
              <h2>{t('从一个想法开始', 'Start with an idea')}</h2>
              {examples.map(([Icon, text]) => (
                <button key={text} onClick={() => set(text)}>
                  <Icon />
                  {text}
                </button>
              ))}
            </div>
          )}
        </div>
        <form
          className="composer"
          onSubmit={(e) => {
            e.preventDefault()
            void send()
          }}
        >
          <textarea
            value={prompt}
            maxLength={2000}
            onChange={(e) => set(e.target.value)}
            placeholder={t('输入消息…', 'Message…')}
            disabled={sending}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) {
                e.preventDefault()
                void send()
              }
            }}
          />
          <div className="row">
            <div className="group">
              {sandbox ? (
                <small>{t('本地演示 · 沙盒', 'Local sandbox')}</small>
              ) : providers.models.length ? (
                <select
                  aria-label={t('生成服务', 'Provider')}
                  value={provider}
                  onChange={(e) => model(e.target.value)}
                >
                  {providers.models.map((v) => (
                    <option key={v}>{v}</option>
                  ))}
                </select>
              ) : (
                <small>{t('服务暂未开放', 'Unavailable')}</small>
              )}
              <small>
                <Coins /> {data.costs.text}
              </small>
            </div>
            {low ? (
              <Link className="button" to="/pricing">
                {t('充值', 'Get credits')}
              </Link>
            ) : (
              <button
                title={t('发送', 'Send')}
                className="primary"
                disabled={busy || pending || sending || !enabled || !prompt.trim()}
              >
                {sending ? <Busy /> : <ArrowUp />}
              </button>
            )}
          </div>
        </form>
      </section>
      {remove && active && (
        <Modal title={t('删除对话', 'Delete chat')} close={() => confirm(false)}>
          <p>{t('对话删除后无法恢复。', 'This conversation will be permanently deleted.')}</p>
          <button
            className="dark"
            disabled={busy}
            onClick={() =>
              run('ai.deleteChat', { id: active.id }, () => {
                confirm(false)
                choose('')
              })
            }
          >
            {t('确认删除', 'Delete permanently')}
          </button>
        </Modal>
      )}
    </main>
  )
}
