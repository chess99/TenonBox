import { Check } from 'lucide-react'
import { enabled, product } from '../product'
import { PlanOptions } from '../modules/billing/ui/Pricing'
import { useUi } from '../ui/common'
import { Link } from '../ui/navigation'
import { profilePrice } from './profiles'

export function Pricing() {
  const {t,state:{data,sandbox,user,providers}} = useUi()
  const price = profilePrice()
  const imageCost = data.costs?.image
  return (
    <main className="mx-auto grid w-full max-w-[1180px] gap-9 px-5 pt-12 pb-20 sm:px-10 sm:pt-16">
      <header className="mx-auto grid max-w-3xl gap-4 text-center">
        <h1 className="text-5xl leading-tight font-extrabold tracking-[-0.04em]">{t('定价','Pricing')}</h1>
        <p className="text-lg leading-relaxed text-pretty text-muted-foreground">
          {price > 0 ? t('压缩和下载免费。每保存一份云端预设使用 '+price+' 积分，重复使用不扣费。',
             'Compress and download for free. Saving a cloud profile costs '+price+' credits. Reuse it as often as you like.') :
             t('一次购买，在不同设备上保存和使用导出预设。','Save and reuse your export profiles across devices with a one-time purchase.')}
        </p>
        {!product.lifetime && !user && (data.signupCredits ?? 0)>0 &&
          <p className="font-medium text-accent-foreground">{t('注册赠送 '+data.signupCredits+' 积分，有效期 '+data.signupDays+' 天。','New accounts get '+data.signupCredits+' credits for '+data.signupDays+' days.')}</p>}
      </header>
      <PlanOptions benefits={p=><>
        {price>0 && p.credits>=price && <li><Check aria-hidden/>{t(
          '可保存 '+Math.floor(p.credits/price)+' 次预设',
          Math.floor(p.credits/price)+' profile saves'
        )}</li>}
        {!product.lifetime && enabled('ai') && imageCost !== undefined && imageCost>0 && <li><Check aria-hidden/>{t(
          '或生成 '+Math.floor(p.credits/imageCost)+' 张海报',
          'Or '+Math.floor(p.credits/imageCost)+' posters'
        )}</li>}
      </>}/>
      {sandbox && !providers.salesPaused && <p className="text-center text-sm text-muted-foreground">
        {t('沙盒环境，付款仅作模拟，不会扣款。','Payments are simulated in this sandbox.')}
      </p>}
      <div className="flex flex-wrap items-center justify-center gap-3 border-t border-border pt-7">
        <Link className="font-semibold text-accent-foreground hover:underline" to="/compress">{t('免费压缩图片','Compress an image for free')}</Link>
        {user && <Link className="font-semibold hover:underline" to="/settings/billing">{product.lifetime ? t('会员与账单','Membership & billing') : t('管理订阅','Manage billing')}</Link>}
      </div>
    </main>
  )
}
