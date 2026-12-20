import { PartnerPortal, CommissionLines } from './PartnerOps'
import { useHistoryPage, Copy, Layout, Send, Status, date, money, useUi, values } from './common'

export function Rewards() {
  const {
    origin, t, en,
    state: {
      data: { referralCode, affiliate: a },
    },
    run,
  } = useUi()
  const withdrawals = useHistoryPage('withdrawals', t('提现记录', 'Payout history'))
  const { mode, basisPoints, firstN, minimum, freezeDays } = a.policy
  const eligible =
    mode === 'all'
      ? t('全部美元订单', 'all USD orders')
      : mode === 'first'
        ? t('首笔美元订单', 'the first USD order')
        : t('前 ' + firstN + ' 笔美元订单', 'the first ' + firstN + ' USD orders')
  const invite = origin + (en ? '' : '/zh') + '/register?ref=' + encodeURIComponent(referralCode)
  return (
    <Layout title={t('邀请奖励', 'Referrals')}>
      <div className="card stack">
        <h2>
          {t('邀请好友，获得 ' + basisPoints / 100 + '% 佣金', 'Earn ' + basisPoints / 100 + '% on referrals')}
        </h2>
        <p>
          {t(
            '适用于每位受邀用户的' +
              eligible +
              '。冻结期 ' +
              freezeDays +
              ' 天，满 ' +
              money(minimum) +
              ' 可提现。',
            'Applies to ' +
              eligible +
              ' per referral. Funds are held for ' +
              freezeDays +
              ' days. Minimum payout ' +
              money(minimum) +
              '.',
          )}
        </p>
        <div className="row">
          <code>{invite}</code>
          <Copy value={invite} />
        </div>
        <div className="row">
          <span>
            {t('已邀请', 'Invited')} {a.invited}
          </span>
          <span>
            {t('可提现', 'Available')} {money(a.available)}
          </span>
          <span>
            {t('冻结中', 'On hold')} {money(a.frozen)}
          </span>
          <span>
            {t('处理中', 'Pending')} {money(a.pending)}
          </span>
          <span>
            {t('已提现', 'Paid')} {money(a.paid)}
          </span>
        </div>
      </div>
      <PartnerPortal />
      <CommissionLines mine />
      <form
        className="card stack"
        onSubmit={(e) => {
          const { account, amount } = values(e)
          void run('affiliate.withdraw', { account, amount: Math.round(+amount * 100) }, withdrawals.first)
        }}
      >
        <label>
          {t('收款账户', 'Payout account')}
          <input name="account" required />
        </label>
        <label>
          {t('金额（美元）', 'Amount (USD)')}
          <input type="number" name="amount" min={minimum / 100} max={a.available / 100} step=".01" required />
        </label>
        <Send disabled={a.available < minimum}>{t('申请提现', 'Request payout')}</Send>
      </form>
      {!!withdrawals.items.length && <h2>{t('提现记录', 'Payout history')}</h2>}
      {withdrawals.items.map((w) => (
        <div className="card row" key={w.id}>
          {date(w.createdAt)} {money(w.amount)} <Status value={w.status} />
        </div>
      ))}
      {withdrawals.pager}
    </Layout>
  )
}
