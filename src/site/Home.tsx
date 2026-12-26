import { ArrowRight, ArrowDownRight, ChevronDown, ImagePlus, LockKeyhole, ScanLine, SlidersHorizontal } from 'lucide-react'
import { enabled, product } from '../product'
import { Link } from '../ui/navigation'
import { paymentOptions, useUi } from '../ui/common'
import { buttonVariants } from '../components/ui/button'
import { Comparison, fileSize } from './Comparison'
import { home, sample } from './content'
import { profilePrice } from './profiles'

const cta = buttonVariants({ variant:'secondary', className:'min-h-[52px] gap-3 rounded-xl px-4 text-base sm:px-6' })
const heading = 'text-[clamp(28px,3vw,42px)] font-bold leading-tight tracking-[-0.04em]'

function Hero() {
  const {t} = useUi()
  const {original, optimized, originalBytes, optimizedBytes, width, height, alt} = sample
  const saved = Math.round((1 - optimizedBytes/originalBytes)*100)
  return (
    <section data-block="hero" className="grid items-center gap-10 pt-[clamp(48px,6.8vw,98px)] pb-[clamp(42px,6vw,88px)] min-[960px]:grid-cols-[0.81fr_1fr] xl:gap-16">
      <div className="max-[959px]:mx-auto max-[959px]:text-center">
        <p className="mb-6 inline-flex items-center gap-2.5 text-sm font-semibold text-muted-foreground">
          <span className="size-2 rounded-full bg-mark" aria-hidden />
          {t('在线图片压缩','Image compressor')}
        </p>
        <h1 className="text-[clamp(34px,9.2vw,70px)] leading-[1.08] font-extrabold tracking-[-0.056em] min-[960px]:text-[clamp(44px,4.65vw,66px)] [html[lang=zh-CN]_&]:leading-[1.18] [html[lang=zh-CN]_&]:tracking-[-0.038em]">
          {t(...home.headline[0])}<br/>
          <span className="text-accent-foreground">{t(...home.headline[1])}</span>
        </h1>
        <p className="mt-6 max-w-[44ch] text-[clamp(16px,1.35vw,19px)] leading-[1.65] text-pretty text-muted-foreground max-[959px]:mx-auto">
          {t(...home.description)}
        </p>
        <div className="mt-8 flex flex-wrap items-center gap-x-4 gap-y-3 max-[959px]:justify-center sm:gap-x-6">
          <Link to="/compress" className={cta}><ImagePlus aria-hidden/>{t('开始压缩','Compress images')}</Link>
          <Link to="/compress" search={{sample:'coast'}} className="inline-flex min-h-11 items-center gap-2 font-semibold hover:text-accent-foreground">
            {t('试用示例图','Try the sample')}<ArrowRight className="size-4" aria-hidden/>
          </Link>
        </div>
        <p className="mt-4 text-sm text-muted-foreground">{t('无需注册 · 支持 JPG、PNG 和 WebP','No sign-up needed · JPG, PNG, WebP')}</p>
      </div>
      <figure className="relative mx-auto w-full max-w-3xl">
        <Comparison before={{url:original,bytes:originalBytes}} after={{url:optimized,bytes:optimizedBytes}}
          alt={t(...alt)} className="relative aspect-[3/2] rounded-[20px] shadow-[0_16px_36px_-18px_rgba(21,43,40,.3)]" />
        <figcaption className="mt-4 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm text-muted-foreground">
          <span className="flex items-center gap-2 font-medium tabular-nums">
            JPEG <ArrowRight aria-hidden className="size-4"/> WebP <span className="mx-1">·</span> {width} × {height}
          </span>
          <span className="inline-flex items-center gap-1 font-semibold text-success">
            <ArrowDownRight className="size-4" aria-hidden/>
            {t('减少 ' + saved + '%',saved + '% smaller')} · {fileSize(originalBytes-optimizedBytes)}
          </span>
        </figcaption>
      </figure>
    </section>
  )
}

function Features() {
  const {t} = useUi()
  const items = [
    [LockKeyhole, t('照片留在本机','Private by default'),t('即使登录后，图片也只在当前浏览器里处理。','Even when signed in, your images stay on this device.')],
    [SlidersHorizontal, t('按需要调整','Fine-tune the file'),t('调整画质和最长边。用 WebP 保留透明背景，或导出 JPEG。','Set the quality and maximum size. Keep transparency with WebP or export a JPEG.')],
    [ScanLine, t('下载前可比较','Check the result'),t('拖动分隔线对比画面，核对尺寸与文件大小后再下载。','Slide between versions and check the dimensions and file size before downloading.')],
  ] as const
  return (
    <section data-block="features" aria-label={t('压缩功能','Features')} className="grid gap-7 border-y border-border py-10 sm:grid-cols-3 lg:gap-14 lg:py-14">
      {items.map(([Icon,title,detail]) => (
        <div key={title} className="flex items-start gap-4 md:block">
          <Icon className="size-6 shrink-0 text-accent-foreground md:mb-4" aria-hidden strokeWidth={1.7}/>
          <div><h2 className="mb-2 text-xl font-bold tracking-tight">{title}</h2>
            <p className="max-w-[42ch] text-base leading-relaxed text-pretty text-muted-foreground">{detail}</p>
          </div>
        </div>
      ))}
    </section>
  )
}

function PricingPreview() {
  const {t,state:{sandbox,providers,data}} = useUi()
  const plans = (data.plans ?? []).filter(plan=>plan.enabled!==false && (!product.lifetime || plan.id === product.lifetime.id))
    .map(plan=>({plan, price: paymentOptions(providers,sandbox,plan).price})).filter(row=>row.price).slice(0,3)
  if (!plans.length) return null
  return (
    <section data-block="pricing" className="grid items-start gap-8 border-b border-border py-14 md:grid-cols-[1fr_1.1fr] lg:gap-16 lg:py-20">
      <div>
        <h2 className={heading}>{t('常用设置，随时取用。','Keep your favorite settings.')}</h2>
        <p className="mt-4 max-w-[43ch] text-base leading-relaxed text-muted-foreground">
          {t('压缩和下载免费。登录后，可以保存常用的输出设置，在其他设备上继续使用。','Compress and download for free. Sign in to save export profiles and reuse them on another device.')}
          {profilePrice() > 0 && t('每次保存使用 ' + profilePrice() + ' 积分。',' Each save uses ' + profilePrice() + ' credits.')}
        </p>
        <Link to="/pricing" className="mt-5 inline-flex items-center gap-2 font-semibold text-accent-foreground hover:underline">
          {t('查看定价','See pricing')}<ArrowRight className="size-4" aria-hidden/>
        </Link>
      </div>
      <div className="divide-y divide-border">
        {plans.map(({plan,price})=><article key={plan.id} className="flex items-center justify-between gap-4 py-5 first:pt-1">
          <div>
            <h3 className="text-lg font-bold">{plan.name}</h3>
            <p className="text-sm text-muted-foreground">{product.lifetime ? t('永久版','Lifetime') : plan.credits + t(' 积分',' credits')}</p>
          </div>
          <div className="text-right"><strong className="text-2xl tracking-tight tabular-nums">{price}</strong>
            <p className="text-sm text-muted-foreground">{plan.interval === 'once' ? t('一次性','One-time') : plan.interval==='month' ? t('每月','Monthly') : t('每年','Yearly')}</p>
          </div>
        </article>)}
        {sandbox && <p className="pt-3 text-sm text-muted-foreground">{t('沙盒支付不会实际扣费。','Sandbox payments do not charge a card.')}</p>}
      </div>
    </section>
  )
}

function Questions() {
  const {t} = useUi()
  const items = [
    [t('我的图片会上传吗？','Are my images uploaded?'), t('不会。原图和处理后的文件都留在浏览器里。保存预设时，仅同步名称、格式、画质和尺寸上限。','No. Images never leave your browser. Saving a profile syncs just its name, format, quality and size limit.')],
    [t('怎样选择输出格式？','Which format should I choose?'),t('网页图片可优先使用 WebP。需要兼容老设备时选择 JPEG，透明区域会填充为白色。','Try WebP for the web. Choose JPEG for older devices, with white in place of transparency.')],
    [t('能恢复原图吗？','Does this replace the original?'),t('下载时会另存为新文件。压缩可能丢失细节和附加信息，请保留原始文件。','The download is a separate file. Keep the original for its full detail and metadata.')],
  ]
  return <section data-block="faq" className="grid gap-8 py-14 md:grid-cols-[1fr_1.1fr] lg:gap-16 lg:py-20">
    <h2 className={heading}>{t('常见问题','Questions')}</h2>
    <div>{items.map(([q,a])=><details key={q} className="group border-b border-border py-5 first:pt-1">
      <summary className="flex cursor-pointer list-none items-center justify-between gap-4 text-lg font-semibold [&::-webkit-details-marker]:hidden">
        {q}<ChevronDown aria-hidden className="size-5 shrink-0 group-open:rotate-180"/>
      </summary>
      <p className="mt-3 max-w-[60ch] text-base leading-relaxed text-muted-foreground">{a}</p>
    </details>)}</div>
  </section>
}

// 站点首页。区块可直接替换，公共导航、登录和结算由应用壳提供。
export function Home() {
  return (
    <main className="mx-auto w-full max-w-[1280px] px-5 sm:px-9 lg:px-12">
      <Hero />
      <Features />
      {enabled('billing') && <PricingPreview />}
      <Questions />
    </main>
  )
}
