import { useState } from 'react'
import { money, useRemote, useUi } from './common'
import { Table } from './AdminList'

export function usePeriod() {
  const {t} = useUi()
  const asDate=(n:number)=>new Date(n+8*3600_000).toISOString().slice(0,10)
  const [start,setStart]=useState(()=>asDate(Date.now()-7*86400_000)),[end,setEnd]=useState(()=>asDate(Date.now()-86400_000))
  const [zone,setZone]=useState('Asia/Shanghai')
  const fields=<div className="form-grid">
    <label>{t('开始日期','Start date')}<input type="date" value={start} max={end} onChange={e=>setStart(e.target.value)} required/></label>
    <label>{t('结束日期（含）','End date (inclusive)')}<input type="date" min={start} value={end} onChange={e=>setEnd(e.target.value)} required/></label>
    <label>{t('时区','Time zone')}<select value={zone} onChange={e=>setZone(e.target.value)}>
      <option value="Asia/Shanghai">{t('北京时间 (UTC+8)','Beijing (UTC+8)')}</option><option>UTC</option>
    </select></label>
  </div>
  return {fields, input:{start,end,zone}, valid:!!start&&!!end&&start<=end}
}
type Currency='USD'|'CNY'
type Totals={payments:number;refunds:number;buyers:number;paid:number;refunded:number;net:number;netCommission:number;afterCommission:number}
type Period={start:string;end:string;registrations:number;origins:{measured:number;groups:Record<string,{label:string;count:number}[]>};currencies:Record<Currency,Totals>}
type Report={zone:string;current:Period;previous:Period;contributionKnown:boolean;comparison:{currency:Currency;netChange:number;netChangePct:number|null;signals:string[]}[]}
export function PeriodReport() {
  const {t,state}=useUi(), {fields,input,valid}=usePeriod()
  const {value:r,error,reload}=useRemote<Report>(valid?'actions/billing.periodReport':'',input,state)
  return <article className="card stack"><h2>{t('期间经营报表','Period report')}</h2>
    {fields}
    <small>{t('按付款和全额退款各自的入账日计算。比较期为紧邻之前的等长期间，金额按原币种分列。','Payments and full refunds count on their own local posting dates. Comparison is the preceding window of equal length; currencies stay separate.')}</small>
    {error&&<p role="alert">{error.message} <button onClick={reload}>{t('重试','Retry')}</button></p>}
    {r&&<><p>{r.current.start} → {r.current.end} · {r.zone} · {t('注册人数','Signups')} {r.current.registrations}<br/>
      <small>{t('对比','Compared with')} {r.previous.start} → {r.previous.end} · {t('注册人数','Signups')} {r.previous.registrations}</small></p>
      <Table columns={[t('币种','Currency'),t('付款 / 人数','Payments / buyers'),t('收款额','Gross paid'),t('退款笔数 / 金额','Refunds / amount'),t('净收款','Net receipts'),t('较上期','Vs prior net'),t('净佣金成本','Net commission')]}
        rows={r.comparison.map(c=>{const b=r.current.currencies[c.currency], m=(x:number)=>money(x,c.currency)
          return [c.currency,b.payments+' / '+b.buyers,m(b.paid),b.refunds+' / '+m(b.refunded),m(b.net),
            m(c.netChange)+(c.netChangePct===null?'':' ('+c.netChangePct.toFixed(1)+'%)'),r.contributionKnown?m(b.netCommission):t('未启用','Not enabled')]
        })}/>
      <details><summary>{t('注册来源（用户自愿开启）','Signup sources (opt-in)')} · {r.current.origins.measured} / {r.current.registrations}</summary>
        <small>{t('分母包含全部注册。每项列出前 10 类，未开启统计及历史账户不补录。','Denominator includes all signups. Top 10 per dimension; no backfill for unmeasured or historical signups.')}</small>
        <Table columns={[t('维度','Dimension'),t('来源与人数','Category / signups')]} rows={Object.entries(r.current.origins.groups).map(([k,items])=>[
          ({source:t('推广来源','UTM source'),medium:t('推广媒介','UTM medium'),campaign:t('推广活动','UTM campaign'),referrer:t('来路类别','Referrer type'),country:t('国家代码','Country code')} as Record<string,string>)[k],
          items.map(v=>v.label+' ('+v.count+')').join(', ') || '0'])}/></details>
      {r.comparison.flatMap(c=>c.signals.map(s=><p key={c.currency+s} role="status">{c.currency} · {s==='refunds-exceed-payments'?t('本期退款额高于收款额','Refunds exceeded receipts this period'):t('上期有收款，本期尚无收款','Payments in the prior period, none in this one')}</p>))}
      <small>{t('净收款 = 收款 − 退款。佣金按计提减冲回单列，打款不重复计费。支付手续费、模型和托管成本、税费未采集，不能据此计算利润。','Net receipts = paid minus refunded. Commission is accrued less reversed, not counted again at payout. Processing, model and hosting costs and taxes are not recorded; profit is unknown.')}</small>
    </>}
  </article>
}
