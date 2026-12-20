import { useState } from 'react'
import { Plus, Download, Pencil } from 'lucide-react'
import { enabled } from '../product'
import { Copy, Modal, Send, date, money, useUi, values, type Plan, type RedeemCode } from './common'
import { AdminList, Table } from './AdminList'

const cents = (text: string) => Math.round(Number(text) * 100)
export function MemberFields() {
  const {
    state: { data },
    t,
  } = useUi()
  const plans = data.plans.filter((p) => p.interval !== 'once' && p.enabled !== false)
  return (
    <>
      <label>
        {t('会员套餐', 'Membership plan')}
        <select name="planId" required defaultValue="">
          <option disabled value="">
            {plans.length
              ? t('选择套餐', 'Choose plan')
              : t('当前无可用会员套餐', 'No membership plans available')}
          </option>
          {plans.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · {p.id} · {p.credits} {t('积分', 'credits')}
            </option>
          ))}
        </select>
      </label>
      <label>
        {t('会员有效期（天）', 'Membership duration (days)')}
        <input name="memberDays" type="number" min="1" max="3650" defaultValue={30} required />
      </label>
    </>
  )
}

export function Catalog() {
  const {
    state: { data },
    t,
    run,
    notify,
  } = useUi()
  const [editing, set] = useState<string>()
  const plans = data.admin!.plans ?? data.plans
  const plan = plans.find((p) => p.id === editing)
  const intervals: Record<string, string> = {
    month: t('月付', 'Monthly'),
    year: t('年付', 'Yearly'),
    once: t('一次性', 'One-time'),
  }
  return (
    <>
      <div className="row">
        <h2>{t('商品目录', 'Catalog')}</h2>
        <button className="primary" onClick={() => set('')}>
          <Plus />
          {t('新增套餐', 'New plan')}
        </button>
      </div>
      <AdminList<Plan>
        operation="billing.plans"
        placeholder={t('搜索商品名称或编号', 'Search plans or IDs')}
        render={(page) => (
          <Table
            columns={[
              t('名称', 'Name'),
              t('价格', 'Price'),
              t('周期', 'Interval'),
              t('积分', 'Credits'),
              t('状态', 'Status'),
              t('操作', 'Actions'),
            ]}
            rows={page.map((p) => [
              <div>
                <b>{p.name}</b>
                <small>{p.id}</small>
              </div>,
              <div>
                {money(p.price)}
                {p.cnyPrice ? <small>{money(p.cnyPrice, 'CNY')}</small> : null}
              </div>,
              intervals[p.interval],
              p.credits,
              <span className={p.enabled === false ? 'badge' : 'badge active'}>
                {p.enabled === false ? t('下架', 'Inactive') : t('在售', 'Active')}
              </span>,
              <button onClick={() => set(p.id)}>
                <Pencil />
                {t('编辑', 'Edit')}
              </button>,
            ])}
          />
        )}
      />
      <form
        className="card stack"
        key={[data.signupCredits, data.signupDays, data.submissionPrice].join('-')}
        onSubmit={(e) => {
          const { signupCredits, signupDays, submissionPrice } = values(e)
          void run('billing.settings', {
            signupCredits: +signupCredits,
            signupDays: +signupDays,
            submissionPrice: submissionPrice ? cents(submissionPrice) : data.submissionPrice,
          })
        }}
      >
        <h2>{t('注册与投稿', 'Signup and submissions')}</h2>
        <div className="form-grid">
          <label>
            {t('注册赠送积分', 'Signup credits')}
            <input
              type="number"
              name="signupCredits"
              required
              min="0"
              max="1000000"
              defaultValue={data.signupCredits}
            />
          </label>
          <label>
            {t('有效期（天）', 'Valid for (days)')}
            <input type="number" name="signupDays" min="1" max="3650" required defaultValue={data.signupDays} />
          </label>
          {enabled('showcase') && (
            <label>
              {t('投稿费（美元）', 'Submission fee (USD)')}
              <input
                type="number"
                min="0.01"
                step=".01"
                name="submissionPrice"
                required
                defaultValue={data.submissionPrice / 100}
              />
            </label>
          )}
        </div>
        <div>
          <Send variant="dark">{t('保存设置', 'Save settings')}</Send>
        </div>
      </form>
      {editing !== undefined && (
        <Modal close={() => set(undefined)} title={plan ? t('编辑套餐', 'Edit plan') : t('新增套餐', 'New plan')}>
          <form
            className="stack"
            onSubmit={(e) => {
              const fields = values(e)
              if (!plan && plans.some((p) => p.id === fields.id)) {
                notify(t('此商品编号已存在', 'Plan ID already exists'))
                return
              }
              void run(
                'billing.plan',
                {
                  ...fields,
                  interval: plan?.interval ?? fields.interval,
                  enabled: fields.enabled === 'yes',
                  price: cents(fields.price),
                  credits: +fields.credits,
                  cnyPrice: cents(fields.cnyPrice),
                },
                () => {
                  set(undefined)
                  notify(t('套餐已保存', 'Plan saved'))
                },
              )
            }}
          >
            <label>
              {t('套餐名称', 'Plan name')}
              <input name="name" maxLength={80} required defaultValue={plan?.name} />
            </label>
            <label>
              {t('商品编号', 'Plan ID')}
              <input
                name="id"
                placeholder="example-month"
                pattern="[a-z][a-z0-9]*(-[a-z0-9]+)*"
                maxLength={32}
                readOnly={!!plan}
                defaultValue={plan?.id}
                required
              />
            </label>
            <div className="form-grid">
              <label>
                {t('周期', 'Interval')}
                <select name="interval" disabled={!!plan} defaultValue={plan?.interval ?? 'once'}>
                  {Object.entries(intervals).map(([value, label]) => (
                    <option key={value} value={value}>
                      {label}
                    </option>
                  ))}
                </select>
              </label>
              <label>
                {t('积分', 'Credits')}
                <input name="credits" type="number" min="1" max="1000000" required defaultValue={plan?.credits} />
              </label>
              <label>
                {t('美元价格', 'USD price')}
                <input
                  name="price"
                  type="number"
                  min=".01"
                  step=".01"
                  required
                  defaultValue={plan ? plan.price / 100 : undefined}
                />
              </label>
              <label>
                {t('人民币价格', 'CNY price')}
                <input
                  name="cnyPrice"
                  type="number"
                  min="0"
                  step=".01"
                  placeholder={t('留空禁用', 'Blank to disable')}
                  defaultValue={plan?.cnyPrice ? plan.cnyPrice / 100 : undefined}
                />
              </label>
            </div>
            <label className="checkline">
              <input type="checkbox" name="enabled" value="yes" defaultChecked={plan?.enabled !== false} />
              {t('在定价页销售', 'List on pricing page')}
            </label>
            <Send>{t('保存套餐', 'Save plan')}</Send>
          </form>
        </Modal>
      )}
    </>
  )
}

type Campaign = { id: string; name: string; status: string; policy: string; createdAt: number; codeCount: number; claimCount: number }
type CampaignClaim = { userId: string; claimedAt: number; codeSuffix: string }

export function Codes() {
  const { t, run, notify } = useUi()
  const [review, inspect] = useState<{ input: object; credits: number; claims: number; memberDays: number; unit: number; once: boolean }>()
  const [checking, checkingNow] = useState(false)
  const label = (c: Campaign) => c.name || t('未命名批次', 'Unnamed batch') + ' · ' + c.id.slice(0, 8)
  const [open, set] = useState(false),
    [member, choose] = useState(false),
    [batch, result] = useState<string[]>([]),
    [campaignName, setCampaignName] = useState(''),
    [selected, select] = useState<Campaign>(),
    [codeCampaign, filterCodes] = useState<Campaign>()
  return (
    <>
      <div className="row">
        <small>{t('新批次默认每位用户限领一次。历史兑换码继续按原规则领取。', 'New batches default to one claim per account. Existing codes keep their original rules.')}</small>
        <button className="primary" onClick={() => { setCampaignName(''); set(true) }}>
          <Plus />
          {t('生成兑换码', 'Create codes')}
        </button>
      </div>
      <section aria-labelledby="redeem-campaigns-heading">
        <h3 id="redeem-campaigns-heading">{t('兑换活动', 'Redemption campaigns')}</h3>
        <AdminList<Campaign>
          operation="redeem.campaigns"
          placeholder={t('搜索活动名称或 ID', 'Search campaign name or ID')}
          render={(page) => <Table
            columns={[t('活动', 'Campaign'), t('领取规则', 'Claim rule'), t('码数 / 领取次数', 'Codes / claims'), t('状态', 'Status'), t('操作', 'Actions')]}
            rows={page.map(c => [
              <div>{label(c)}<br /><small>{date(c.createdAt)}</small></div>,
              c.policy === 'once' ? t('每人每活动一次', 'Once per account per campaign') : t('每人每码一次', 'Once per account per code'),
              c.codeCount + ' / ' + c.claimCount,
              c.status === 'active' ? t('未暂停', 'Not paused') : t('已暂停', 'Paused'),
              <div className="group">
                <button onClick={() => filterCodes(c)}>{t('查看码', 'View codes')}</button>
                <button onClick={() => select(c)}>{t('领取记录', 'Claims')}</button>
                <button onClick={() => void run('redeem.campaignState',
                  { id: c.id, status: c.status === 'active' ? 'paused' : 'active' })}>
                  {c.status === 'active' ? t('暂停领取', 'Pause claims') : t('恢复领取', 'Resume claims')}
                </button>
              </div>,
            ])}
          />}
        />
      </section>
      {selected && <Modal title={label(selected) + ' · ' + t('领取记录', 'Claims')} close={() => select(undefined)}>
        <AdminList<CampaignClaim>
          operation="redeem.campaignClaims"
          campaignId={selected.id}
          placeholder={t('搜索账户 ID 或码尾号', 'Search account ID or code suffix')}
          render={page => <Table
            columns={[t('账户 ID', 'Account ID'), t('领取时间', 'Claimed at'), t('兑换码尾号', 'Code suffix')]}
            rows={page.map(c => [c.userId, new Date(c.claimedAt).toLocaleString(), c.codeSuffix])}
          />}
        />
      </Modal>}
      <section aria-labelledby="redeem-codes-heading">
        <h3 id="redeem-codes-heading">{t('兑换码', 'Redemption codes')}</h3>
        {codeCampaign && <div className="row">
          <small>{label(codeCampaign)}</small>
          <button onClick={() => filterCodes(undefined)}>{t('查看全部兑换码', 'Show all codes')}</button>
        </div>}
        <AdminList<RedeemCode>
          key={codeCampaign?.id}
          campaignId={codeCampaign?.id}
          operation="redeem.list"
          placeholder={t('搜索兑换码或商品编号', 'Search codes or plan IDs')}
          render={(page) => (
            <Table
              columns={[
                t('兑换码', 'Code'),
                t('权益', 'Benefit'),
                t('已用 / 限额', 'Used / limit'),
                t('到期日', 'Expires'),
              ]}
              rows={page.map((c) => [
                <div className="group">
                  <code>{c.code}</code>
                  <Copy value={c.code} />
                </div>,
                c.planId
                  ? c.planId + ' · ' + c.memberDays + t(' 天', ' days') + ' · ' + c.amount + t(' 积分', ' credits')
                  : c.amount + t(' 积分', ' credits'),
                c.used + ' / ' + c.limit,
                date(c.expiresAt),
              ])}
            />
          )}
        />
      </section>
      {open && (
        <Modal title={t('生成兑换码', 'Create codes')} close={() => set(false)}>
          <form
            className="stack"
            onSubmit={async (e) => {
              const { amount, days, limit, count, planId, memberDays, campaignPolicy } = values(e)
              const input = { ...(member ? { planId, memberDays: +memberDays } : { amount: +amount }),
                days: +days, limit: +limit, count: +count, campaignPolicy,
                ...(campaignName.trim() && { campaignName: campaignName.trim() }) }
              checkingNow(true)
              try {
                const response = await fetch('/api/actions/redeem.create', {
                  method: 'POST', headers: { 'Content-Type': 'application/json', 'X-Preview': 'true' },
                  body: JSON.stringify(input),
                })
                const reply = await response.json()
                if (!response.ok) throw Error(reply.error || 'HTTP ' + response.status)
                inspect({ input, ...reply.quote.gross, unit: reply.quote.credits, once: campaignPolicy === 'once' })
                set(false)
              } catch (err) { notify(err instanceof Error ? err.message : t('预览失败', 'Preview failed')) }
              finally { checkingNow(false) }
            }}
          >
            <label>
              {t('活动名称（可选）', 'Campaign name (optional)')}
              <input value={campaignName} maxLength={80} onChange={e => setCampaignName(e.target.value)} />
            </label>
            <label>
              {t('领取规则', 'Claim rule')}
              <select name="campaignPolicy" defaultValue="once">
                <option value="once">{t('每人每活动一次', 'Once per account per campaign')}</option>
                <option value="per-code">{t('每人每码一次', 'Once per account per code')}</option>
              </select>
            </label>
            <label>
              {t('权益类型', 'Benefit')}
              <select onChange={(e) => choose(e.target.value === 'plan')} value={member ? 'plan' : 'credits'}>
                <option value="credits">{t('积分', 'Credits')}</option>
                <option value="plan">{t('会员', 'Membership')}</option>
              </select>
            </label>
            {member ? (
              <MemberFields />
            ) : (
              <label>
                {t('每次兑换积分', 'Credits per redemption')}
                <input name="amount" type="number" min="1" required />
              </label>
            )}
            <div className="form-grid">
              <label>
                {t('生成数量', 'Batch size')}
                <input name="count" type="number" min="1" max="100" defaultValue={1} required />
              </label>
              <label>
                {t('每码可用次数', 'Uses per code')}
                <input name="limit" type="number" min="1" max="100000" defaultValue={1} required />
              </label>
            </div>
            <label>
              {t('兑换期限（天）', 'Code lifetime (days)')}
              <input name="days" type="number" min="1" max="3650" defaultValue={30} required />
            </label>
            <small>{t('每批上限：100 万积分、36,500 会员天。', 'Per batch: up to 1,000,000 credits and 36,500 membership days.')}</small>
            <button className="primary" disabled={checking}>{t('预览整批权益', 'Preview batch')}</button>
          </form>
        </Modal>
      )}
      {review && <Modal title={t('确认批次额度', 'Review batch limits')} close={() => inspect(undefined)}>
        <p>{review.once ? t('每人整个批次限领一次。', 'One claim per account across this batch.') :
          t('每个账户可领取多个不同的码。', 'Each account may claim several different codes.')}</p>
        <dl><dt>{t('最多领取次数', 'Maximum claims')}</dt><dd>{review.claims.toLocaleString()}</dd>
          <dt>{t('最多发放积分', 'Maximum credits')}</dt><dd>{review.credits.toLocaleString()}</dd>
          <dt>{t('会员总天数上限', 'Maximum membership days')}</dt><dd>{review.memberDays.toLocaleString()}</dd></dl>
        <button className="primary" onClick={() => void run('redeem.create', { ...review.input, expectedCredits: review.unit }, r => {
          inspect(undefined); result(r.codes ?? [r.code!])
        })}>{t('确认生成', 'Generate codes')}</button>
      </Modal>}
      {batch.length > 0 && (
        <Modal
          title={t('已生成 ' + batch.length + ' 个兑换码', batch.length + ' codes created')}
          close={() => result([])}
        >
          <textarea className="batch-output" readOnly rows={8} value={batch.join('\n')} />
          <div className="group">
            <Copy value={batch.join('\n')} />
            <a
              className="button dark"
              href={'data:text/plain;charset=utf-8,' + encodeURIComponent(batch.join('\n'))}
              download="codes.txt"
            >
              <Download />
              {t('下载此批次', 'Download batch')}
            </a>
          </div>
        </Modal>
      )}
    </>
  )
}

// @module affiliate
export function Commission() {
  const {
    state: {
      data: {
        affiliate: { policy },
      },
    },
    run,
    t,
  } = useUi()
  const [mode, set] = useState(policy?.mode ?? 'all')
  if (!policy) return null
  return (
    <form
      className="card stack"
      onSubmit={(e) => {
        const { rate, freezeDays, firstN, minimum } = values(e)
        void run('affiliate.configure', {
          basisPoints: cents(rate),
          mode,
          firstN: firstN ? +firstN : policy.firstN,
          freezeDays: +freezeDays,
          minimum: cents(minimum),
        })
      }}
    >
      <h2>{t('佣金规则', 'Referral policy')}</h2>
      <div className="form-grid">
        <label>
          {t('美元订单返佣比例（%）', 'USD commission (%)')}
          <input
            name="rate"
            type="number"
            step=".01"
            min="0"
            max="100"
            required
            defaultValue={policy.basisPoints / 100}
          />
        </label>
        <label>
          {t('适用订单', 'Eligible orders')}
          <select value={mode} onChange={(e) => set(e.target.value)}>
            <option value="all">{t('全部订单', 'All orders')}</option>
            <option value="first">{t('首单', 'First order')}</option>
            <option value="firstN">{t('前 N 单', 'First N orders')}</option>
          </select>
        </label>
        {mode === 'firstN' && (
          <label>
            {t('订单数量', 'Order count')}
            <input name="firstN" type="number" min="1" max="1000" required defaultValue={policy.firstN} />
          </label>
        )}
        <label>
          {t('冻结期（天）', 'Hold (days)')}
          <input name="freezeDays" type="number" min="0" max="365" required defaultValue={policy.freezeDays} />
        </label>
        <label>
          {t('最低提现额（美元）', 'Payout minimum (USD)')}
          <input
            name="minimum"
            type="number"
            min=".01"
            max="100000"
            step=".01"
            required
            defaultValue={policy.minimum / 100}
          />
        </label>
      </div>
      <div>
        <Send variant="dark">{t('保存规则', 'Save policy')}</Send>
      </div>
    </form>
  )
}
// @end
