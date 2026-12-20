import { useState } from 'react'
import { ArrowUpRight, Plus, Search } from 'lucide-react'
import {
  Busy, Empty, Layout, Modal, Pager, Retry, Send, Status, money,
  useHistoryPage, useRemote, useUi, values, type Submission, type ShowcasePage,
} from './common'

export function Showcase() {
  const {
    state: { user, data, sandbox, providers },
    initialShowcase,
    t,
    run,
    pay,
    login,
  } = useUi()
  const [open, set] = useState(false)
  const [editing, edit] = useState('')
  const detail = useRemote<Submission>(editing ? 'actions/submission.mine' : '', { id: editing })
  const current = editing ? detail.value : undefined
  const close = () => { set(false); edit('') }
  const [query, search] = useState('')
  const [page, turn] = useState(0)
  const size = 12
  const params = new URLSearchParams({ query: query.trim(), limit: String(size), offset: String(page * size) })
  const initial = !user && !query.trim() && !page ? initialShowcase : undefined
  const remote = useRemote<ShowcasePage>(initial ? '' : 'showcase?' + params, undefined, user && data, query.trim() ? 200 : 0)
  const result = initial ? { ...remote, value: initial } : remote
  const submissions = useHistoryPage('submissions', t('我的提交', 'My submissions'))
  const domestic = (key: string) => key === 'alipay' || key === 'wechat'
  const cny = !sandbox && providers.payments.some(domestic) && providers.cnyPrices?.submission
  const usd = sandbox || providers.payments.some((p) => !domestic(p))
  const price = [usd && money(data.submissionPrice), cny && money(cny, 'CNY')].filter(Boolean).join(' / ')
  return (
    <Layout
      title={t('发现', 'Explore')}
      action={
        <button className="dark" onClick={() => (user ? set(true) : login())}>
          <Plus />
          {t('提交项目', 'Submit a project')}
        </button>
      }
    >
      <p>{price ? t('投稿审核费：', 'Listing review fee: ') + price + t('。退回修改和重新送审不重复收费。', '. No new fee for revisions or resubmission.') :
        t('在线投稿支付暂未开放。已收录的项目可正常浏览。', 'Listing payments are currently unavailable. You can still browse published projects.')}</p>
      <label className="search">
        <Search />
        <input
          type="search"
          aria-label={t('搜索项目', 'Search projects')}
          placeholder={t('搜索项目名称或简介', 'Search by project name or description')}
          maxLength={254}
          value={query}
          onChange={(e) => { search(e.target.value); turn(0) }}
        />
      </label>
      {result.error ? <Retry {...result} /> : !result.value ? <Empty><Busy /></Empty> : result.value.items.length ? (
        <div className="columns">
          {result.value.items.map((s) => (
            <article key={s.id} className="stack card">
              {['weave', 'hills', 'orbit'].includes(s.cover || '') && <div className={'listing-cover ' + s.cover} aria-hidden="true" />}
              <a target="_blank" rel="noopener noreferrer nofollow" href={s.url}>
                <h2>
                  {s.title} <ArrowUpRight />
                </h2>
              </a>
              <p>{s.body}</p>
            </article>
          ))}
        </div>
      ) : query.trim() ? (
        <Empty>
          <button onClick={() => { search(''); turn(0) }}>
            {t('没有匹配的项目，清除搜索', 'No matches. Clear search')}
          </button>
        </Empty>
      ) : (
        <Empty>{t('还没有公开项目，欢迎提交第一份作品。', 'Be the first to share a project.')}</Empty>
      )}
      <Pager label={t('公开项目', 'Public projects')} page={page} turn={turn} loading={!result.value}
        more={(page + 1) * size < (result.value?.total ?? 0)} />
      {data.submissions.length > 0 && (
        <>
          <h2>{t('我的提交', 'My submissions')}</h2>
          {submissions.items.map((s) => (
            <div className="card stack" key={s.id}>
              <b>{s.title}</b>
              <Status value={s.status} />
              {s.reviewNote && <p>{t('编辑意见', 'Editor feedback')}: {s.reviewNote}</p>}
              {['correction', 'withdrawn'].includes(s.status) && <button onClick={() => { edit(s.id); set(true) }}>
                {t('修改并送审', 'Revise and resubmit')}</button>}
              {s.status === 'approved' && <button onClick={() => confirm(t('下架后读者将看不到此项目。原订单保留。', 'Remove this listing from public view? The order is unchanged.')) &&
                run('submission.withdraw', { id: s.id, revision: s.reviewVersion ?? 0 })}>{t('下架项目', 'Take down listing')}</button>}
              {s.status === 'unpaid' && <button onClick={() => pay(s.orderId)}>{t('继续支付', 'Pay')}</button>}
            </div>
          ))}
          {submissions.pager}
        </>
      )}
      {open && (
        <Modal title={editing ? t('修改投稿', 'Revise listing') : t('提交项目', 'Submit project')} close={close}>
          {editing && !current ? detail.error ? <Retry {...detail} /> : <Busy /> : <form key={editing || 'new'}
            className="stack"
            onSubmit={(e) =>
              run(editing ? 'submission.resubmit' : 'submission.create', { ...values(e), ...(current && { id: current.id, revision: current.reviewVersion ?? 0 }) }, (r) => {
                close()
                submissions.first()
                if (r.orderId) pay(r.orderId)
              })
            }
          >
            <label>
              {t('项目名称', 'Project name')}
              <input name="title" defaultValue={current?.title} required maxLength={150} />
            </label>
            <label>
              {t('网址', 'URL')}
              <input name="url" defaultValue={current?.url} type="url" required placeholder="https://" />
            </label>
            <label>
              {t('简介', 'Description')}
              <textarea name="body" defaultValue={current?.body} required maxLength={4000} />
            </label>
            <label>{t('项目封面', 'Listing cover')}
              <select name="cover" defaultValue={current?.cover || 'none'}>
                <option value="none">{t('无封面', 'No cover')}</option>
                <option value="weave">{t('经纬', 'Weave')}</option><option value="hills">{t('远山', 'Hills')}</option>
                <option value="orbit">{t('轨道', 'Orbit')}</option>
              </select>
            </label>
            {current?.reviewNote && <p>{t('编辑意见', 'Editor feedback')}: {current.reviewNote}</p>}
            <p>
              {editing ? t('沿用原订单，无需再次付款。通过审核后才会公开。', 'Your existing order covers this revision. It stays private until approved.') : t(
                '付款后进入审核，审核通过后公开展示。',
                'Projects are reviewed after payment and listed upon approval.',
              )}
            </p>
            <Send disabled={!editing && !price}>
              {editing ? t('重新送审', 'Resubmit for review') : price
                ? t('提交并支付', 'Submit and pay') + ' ' + price
                : t('在线支付暂未开放', 'Payments unavailable')}
            </Send>
          </form>}
        </Modal>
      )}
    </Layout>
  )
}
