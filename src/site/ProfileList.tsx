import { useState } from 'react'
import { Bookmark, Plus, Trash2 } from 'lucide-react'
import { Button } from '../components/ui/button'
import { Input } from '../components/ui/input'
import { useConfirmation } from '../components/ui/confirmation'
import { enabled, product } from '../product'
import { Busy, Retry, useRemote, useUi } from '../ui/common'
import { Link } from '../ui/navigation'
import { profilePrice, type ImageProfile, type Output } from './profiles'

export function ProfileList({value, apply}: {value: Output; apply: (settings: Output) => void}) {
  const {state:{data,user,providers}, t, run, notify, busy} = useUi('imageProfile.save','imageProfile.remove')
  const result = useRemote<{items: ImageProfile[]}>(user ? 'actions/imageProfile.list' : '', {}, user?.id)
  const [name, rename] = useState('')
  const [adding, expand] = useState(false)
  const ask = useConfirmation()
  const price = profilePrice()
  const locked = price > (data.balance ?? 0) || (enabled('billing') && !!product.lifetime &&
    data.membership?.status !== 'active' && data.lifetimeOrder?.status !== 'paid')
  return <section aria-labelledby="exports-title" className="grid gap-3 border-t border-border pt-5">
    <div className="flex items-center justify-between gap-2">
      <h2 id="exports-title" className="flex items-center gap-2 text-base font-semibold">
        <Bookmark className="size-4" aria-hidden/>{t('云端预设','Export profiles')}
      </h2>
      {user && !adding && !locked && <Button variant="ghost" size="sm" disabled={busy} onClick={()=>expand(true)}>
        <Plus aria-hidden/>{t('新建','New')}
      </Button>}
    </div>
    {!user ? <Link className="text-sm font-medium text-accent-foreground hover:underline" to="/sign-in" search={{callbackUrl:'/compress'}}>
      {t('登录后跨设备保存设置','Sign in to save settings across devices')}
    </Link> : <>
      {!result.value && !result.error && <Busy/>}
      {result.error && <Retry error={result.error} reload={result.reload}/>}
      {result.value?.items.map(({id,name,format,quality,maxEdge}) =>
        <div className="flex min-w-0 items-center gap-2" key={id}>
          <button type="button" className="min-w-0 flex-1 cursor-pointer rounded-control py-1 text-left hover:text-accent-foreground"
            onClick={()=>{apply({format,quality,maxEdge});notify(t('已应用预设','Profile applied'))}}>
            <span className="block truncate font-semibold">{name}</span>
            <small className="text-muted-foreground">{format.toUpperCase()} · {quality}% · {maxEdge ? maxEdge+' px' : t('原尺寸','Original size')}</small>
          </button>
          <Button size="icon" variant="ghost" aria-label={t('删除预设 ','Delete profile ')+name} disabled={busy}
            onClick={async()=>{if(await ask(t('删除预设“'+name+'”？','Delete “'+name+'”?'))) await run('imageProfile.remove',{id},result.reload)}}>
            <Trash2 aria-hidden/>
          </Button>
        </div>)}
      {locked && providers.salesPaused ? <p className="text-sm text-muted-foreground">
        {t('暂时无法购买新方案。你仍可使用已保存的预设。','New purchases are paused. You can still use saved profiles.')}
      </p> : locked ? <Link to="/pricing" className="text-sm font-medium text-accent-foreground hover:underline">
        {price ? t('余额不足，查看积分方案','Get credits to save a profile') : t('开通会员后保存','View membership options')}
      </Link> : adding ? <form className="grid gap-3" onSubmit={e=>{
        e.preventDefault()
        if (busy || !name.trim()) return
        void run('imageProfile.save',{...value, name:name.trim(), expectedCost:price},()=>{
          result.reload()
          expand(false)
          rename('')
          notify(t('已保存预设','Profile saved'))
        })
      }}>
        <Input autoFocus aria-label={t('预设名称','Profile name')} placeholder={t('预设名称','Profile name')}
          value={name} maxLength={40} onChange={event=>rename(event.target.value)} required disabled={busy}/>
        <p className="text-sm text-muted-foreground">{t('只保存参数，图片不会上传。','Only settings are saved. Images stay on your device.')}</p>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" disabled={busy || !name.trim()}>{price
            ? t('保存并使用 '+price+' 积分','Save for '+price+' credits')
            : t('保存预设','Save profile')}</Button>
          <Button variant="ghost" disabled={busy} onClick={()=>expand(false)}>{t('取消','Cancel')}</Button>
        </div>
      </form> : result.value?.items.length === 0 && <p className="text-sm text-muted-foreground">{t('保存常用设置，下次一键应用。','Save a setup to use it again in one click.')}</p>}
    </>}
  </section>
}
