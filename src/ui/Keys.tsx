import { useEffect, useState } from 'react'
import { historySize } from '../domain/model'
import { Busy, Pager, Retry, useRemote, type Agent, Copy, Empty, Layout, Modal, Send, stamp, useUi, values } from './common'

export function Keys() {
  const {
    state,
    t,
    run,
  } = useUi()
  const [page, turn] = useState(0)
  const [status, filter] = useState('')
  const result = useRemote<{ items: Agent[]; total: number }>('actions/my.agents',
    { status: status || undefined, limit: historySize, offset: page * historySize }, state)
  const agents = result.value?.items
  useEffect(() => {
    if (page && agents && !agents.length) turn(page - 1)
  }, [agents, page])
  const [ops, set] = useState<{ name: string; approval?: boolean }[]>([]),
    [token, reveal] = useState('')
  useEffect(() => {
    void fetch('/api/operations')
      .then((r) => r.json())
      .then(set)
      .catch(() => set([]))
  }, [])
  return (
    <Layout title={t('访问令牌', 'API keys')}>
      <form
        className="card stack"
        onSubmit={(e) => {
          const form = e.currentTarget,
            { name, days } = values(e)
          const scopes = new FormData(form).getAll('scope')
          void run('agent.create', { name, scopes, expiresInDays: +days }, (r) => {
            form.reset()
            filter('')
            turn(0)
            reveal(r.token!)
          })
        }}
      >
        <label>
          {t('令牌名称', 'Token name')}
          <input name="name" required />
        </label>
        <label>
          {t('有效期（天）', 'Valid for (days)')}
          <input name="days" type="number" min="1" max="365" required defaultValue="90" />
        </label>
        <small>
          {t('选择授权范围。带 * 的操作需要人工审批。', 'Select scopes. An asterisk indicates manual approval.')}
        </small>
        <div className="scope">
          {ops.map((op) => (
            <label key={op.name}>
              <input type="checkbox" value={op.name} name="scope" />
              {op.name}
              {op.approval ? ' *' : ''}
            </label>
          ))}
        </div>
        <Send disabled={!ops.length}>{t('创建令牌', 'Create key')}</Send>
      </form>
      <div className="row">
        <h2>{t('我的令牌', 'My keys')}</h2>
        <select aria-label={t('令牌状态', 'Key status')} value={status} onChange={e => {
          filter(e.target.value)
          turn(0)
        }}>
          <option value="">{t('全部状态', 'All statuses')}</option>
          <option value="active">{t('生效中', 'Active')}</option>
          <option value="revoked">{t('已撤销', 'Revoked')}</option>
          <option value="expired">{t('已过期', 'Expired')}</option>
        </select>
      </div>
      {result.error ? <Retry {...result} /> : !agents ? <Busy /> : !agents.length && <Empty />}
      {agents?.map((agent) => (
        <div className="card" key={agent.id}>
          <div className="row">
            <b>{agent.name}</b>
            {agent.revokedAt ? (
              <small>{t('已撤销', 'Revoked')}</small>
            ) : (
              <button
                onClick={() =>
                  confirm(t('确定撤销令牌？', 'Revoke this key?')) && run('agent.revoke', { id: agent.id })
                }
              >
                {t('撤销', 'Revoke')}
              </button>
            )}
          </div>
          {agent.expiresAt && (
            <small>
              {agent.expiresAt <= Date.now() ? t('已过期', 'Expired') : t('有效期至', 'Expires')} {stamp(agent.expiresAt)}
            </small>
          )}
          <small>{agent.scopes.join(' · ')}</small>
        </div>
      ))}
      <Pager label={t('访问令牌', 'API keys')} page={page} turn={turn}
        more={(page + 1) * historySize < (result.value?.total ?? 0)} loading={!agents && !result.error} />
      {token && (
        <Modal title={t('令牌仅显示一次', 'Shown only once')} close={() => reveal('')}>
          <code>{token}</code>
          <Copy value={token} />
        </Modal>
      )}
    </Layout>
  )
}
