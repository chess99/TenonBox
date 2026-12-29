import { useEffect, useRef, useState } from 'react'
import { useLocation } from '@tanstack/react-router'
import { ArrowLeftRight, Download, ImagePlus, LockKeyhole, SlidersHorizontal, X } from 'lucide-react'
import { ClientControls } from '../components/blocks/client-controls'
import { Button, buttonVariants } from '../components/ui/button'
import { Alert } from '../components/ui/feedback'
import { Input } from '../components/ui/input'
import { Busy, useUi } from '../ui/common'
import { Comparison, fileSize } from './Comparison'
import { sample } from './content'
import { encode, openImage, type LocalImage } from './optimizer'
import { ProfileList } from './ProfileList'
import { initialOutput, edgeLimit, type Output } from './profiles'

type Preview = Omit<Awaited<ReturnType<typeof encode>>, 'blob'> & {
  url: string; bytes: number; source: LocalImage; options: Output
}

function usePreview(source: LocalImage | undefined, options: Output) {
  const [preview, setPreview] = useState<Preview>()
  const [failed, fail] = useState(false)
  useEffect(() => {
    if (!source) { setPreview(undefined); return }
    let active = true
    let url: string | undefined
    fail(false)
    const timer = setTimeout(async () => {
      try {
        const {blob, ...result} = await encode(source, options)
        if (!active) return
        url = URL.createObjectURL(blob)
        setPreview({...result, source, options, url, bytes:blob.size})
      } catch {
        if (active) fail(true)
      }
    }, 140)
    return () => {
      active = false
      clearTimeout(timer)
      if (url) URL.revokeObjectURL(url)
    }
  }, [source, options])
  return {failed, ready: preview?.source === source && preview?.options === options ? preview : undefined}
}

export function Compressor() {
  const {t} = useUi()
  const demo = useLocation({select:l=>new URLSearchParams(l.searchStr).get('sample') === 'coast'})
  const picker = useRef<HTMLInputElement>(null)
  const [source, setSource] = useState<LocalImage>()
  const [options, update] = useState<Output>(initialOutput)
  const [error, showError] = useState('')
  const [loading, setLoading] = useState(false)
  const [dragging, setDragging] = useState(false)
  const sequence = useRef(0)
  const {failed, ready} = usePreview(source, options)

  async function choose(file?: File) {
    const selection = ++sequence.current
    setLoading(true)
    showError('')
    try {
      if (!file) {
        const response = await fetch(sample.original)
        if (!response.ok) throw Error('sample')
        file = new File([await response.blob()], 'coast.jpg')
      }
      const next = await openImage(file)
      if (sequence.current !== selection) return URL.revokeObjectURL(next.url)
      setSource(next)
    } catch (cause) {
      if (sequence.current !== selection) return
      const reason = cause instanceof Error ? cause.message : ''
      showError(reason === 'size' ? t('请选择 20 MB 以内的非空文件。','Choose a non-empty file up to 20 MB.') :
        reason === 'dimensions' ? t('最长边不超过 8192 像素，图片不能超过 2400 万像素。','Use an image up to 24 megapixels and 8192 pixels per side.') :
        reason === 'sample' ? t('示例图片加载失败，请重试。','The sample could not be loaded. Try again.') :
        t('无法读取该图片，请选择静态 JPEG、PNG 或 WebP。','Choose a valid, still JPEG, PNG, or WebP image.'))
    } finally {
      if (sequence.current === selection) setLoading(false)
    }
  }

  useEffect(() => {
    if (demo) void choose()
    return () => { sequence.current++ }
  }, [demo])
  useEffect(() => {
    if (source) return () => { source.image.removeAttribute('src'); URL.revokeObjectURL(source.url) }
  }, [source])
  useEffect(() => {
    const paste = (event: ClipboardEvent) => {
      const file = event.clipboardData?.files[0]
      if (file && !(event.target instanceof HTMLInputElement)) {
        event.preventDefault()
        void choose(file)
      }
    }
    window.addEventListener('paste', paste)
    return () => window.removeEventListener('paste', paste)
  })

  const pick = () => picker.current?.click()
  const saving = ready ? Math.round((1-ready.bytes/ready.source.bytes)*100) : 0
  return <main className="mx-auto grid w-full max-w-[1240px] gap-7 px-5 pt-9 pb-20 md:px-10 md:pt-14">
    <div className="flex flex-wrap items-center justify-between gap-3">
      <h1 className="text-4xl font-bold tracking-tight">{t('图片压缩','Image compressor')}</h1>
      <p className="flex items-center gap-2 text-sm text-muted-foreground"><LockKeyhole className="size-4" aria-hidden/>
        {t('本机处理，图片不会上传','Processed on your device. No uploads.')}
      </p>
    </div>
    <noscript><p>{t('请启用 JavaScript 以在本机处理图片。','Enable JavaScript to process images on this device.')}</p></noscript>
    <ClientControls className="grid min-w-0 items-start gap-6 lg:grid-cols-[minmax(0,1fr)_22rem]">
      <input ref={picker} type="file" accept="image/jpeg,image/png,image/webp" hidden aria-label={t('图片文件','Image file')}
        onChange={event=>{const file=event.target.files?.[0];event.target.value='';if(file) void choose(file)}}/>
      <div className="grid min-w-0 gap-4" onDragOver={e=>{e.preventDefault(); setDragging(true)}}
        onDragLeave={e=>{if (!(e.relatedTarget instanceof Node) || !e.currentTarget.contains(e.relatedTarget)) setDragging(false)}}
        onDrop={e=>{
          e.preventDefault()
          setDragging(false)
          const files=e.dataTransfer.files
          if(files.length === 1) void choose(files[0])
          else showError(t('请一次选择一张图片。','Choose one image at a time.'))
        }}>
        {error && <Alert tone="danger">{error}</Alert>}
        {!source ? <div className={'grid min-h-[340px] place-items-center rounded-[22px] border-2 border-dashed px-6 py-12 text-center md:min-h-[460px] '+
            (dragging ? 'border-mark bg-accent':'border-input/50 bg-card')}>
          <div className="grid justify-items-center gap-4">
            <span className="grid size-16 place-items-center rounded-2xl bg-accent text-accent-foreground"><ImagePlus className="size-8" aria-hidden/></span>
            <h2 className="text-2xl font-bold tracking-tight">{t('拖放或粘贴一张图片','Drop or paste an image')}</h2>
            <p className="text-sm text-muted-foreground">JPG, PNG, WebP · {t('最大 20 MB','Up to 20 MB')}</p>
            <Button className="mt-2 min-h-12 px-7 text-base" disabled={loading} onClick={pick}>
              {loading ? <Busy/> : t('选择图片','Choose an image')}
            </Button>
            <Button variant="ghost" disabled={loading} onClick={()=>void choose()}>{t('试用示例图','Try the sample')}</Button>
          </div>
        </div> : <>
          <div className="flex min-w-0 flex-wrap items-center gap-3">
            <strong className="min-w-24 flex-1 truncate" title={source.name}>{source.name}</strong>
            <Button size="sm" variant="outline" disabled={loading} onClick={pick}>{loading ? <Busy/> : <ArrowLeftRight aria-hidden/>}{t('更换','Replace')}</Button>
            <Button size="icon" variant="ghost" title={t('移除图片','Remove image')} onClick={()=>{
              sequence.current++
              setLoading(false)
              showError('')
              setSource(undefined)
            }}><X aria-hidden/></Button>
          </div>
          <div className={'relative min-h-48 max-h-[min(64vh,580px)] w-full overflow-hidden rounded-card border border-border '+(dragging?'ring-2 ring-mark':'')}
            style={{aspectRatio:source.image.naturalWidth + ' / ' + source.image.naturalHeight}}>
            {ready ? <Comparison before={{url:source.url,bytes:source.bytes}} after={{url:ready.url,bytes:ready.bytes}}
                alt={t('图片压缩对比','Image comparison')} className="absolute inset-0" /> :
              <div className="absolute inset-0 grid place-items-center bg-muted">
                <img className="absolute size-full object-contain" src={source.url} alt={t('原图','Original')}/>
                {!failed && <span className="relative rounded-full bg-card p-3"><Busy/></span>}
              </div>}
          </div>
          {failed && <Alert tone="danger">{t('当前浏览器无法导出，请换一种格式或减小尺寸。','Export failed. Try a different format or a smaller size.')}</Alert>}
          {ready && <p role="status" className="flex flex-wrap items-center justify-between gap-2 tabular-nums">
            <span>{fileSize(source.bytes)} → <strong>{fileSize(ready.bytes)}</strong> · {ready.width} × {ready.height} px</span>
            {saving > 0 ? <strong className="text-success">{t('减少 '+saving+'%',saving+'% smaller')}</strong>
              : <span className="text-muted-foreground">{t('文件没有变小，可尝试降低画质。','No size reduction. Try lowering quality.')}</span>}
          </p>}
        </>}
      </div>
      <aside className="grid min-w-0 gap-6 rounded-card border border-border bg-card p-5 shadow-paper sm:p-6" aria-label={t('导出设置','Export settings')}>
        <h2 className="flex items-center gap-2 text-xl font-bold"><SlidersHorizontal aria-hidden className="size-5"/>{t('导出设置','Export settings')}</h2>
        <fieldset className="grid grid-cols-2 gap-2">
          <legend className="mb-2 font-semibold">{t('格式','Format')}</legend>
          {(['webp','jpeg'] as const).map(format=><label key={format} className="relative cursor-pointer">
            <input type="radio" name="format" value={format} checked={options.format===format}
              className="peer absolute inset-0 size-full cursor-pointer opacity-0" onChange={()=>update({...options,format})}/>
            <span className="flex min-h-11 items-center justify-center rounded-control border border-border font-medium peer-checked:border-primary peer-checked:bg-accent peer-checked:text-accent-foreground peer-focus-visible:outline-2 peer-focus-visible:outline-ring">
              {format==='jpeg'?'JPEG':'WebP'}
            </span>
          </label>)}
        </fieldset>
        {options.format==='jpeg' && <p className="-mt-4 text-sm text-muted-foreground">{t('透明部分会填充白色。','Transparent areas will be filled with white.')}</p>}
        <label className="grid gap-3">
          <span className="flex justify-between font-semibold">{t('画质','Quality')}<span className="tabular-nums">{options.quality}%</span></span>
          <input type="range" className="w-full cursor-pointer accent-primary" value={options.quality} min={1} max={100}
            onChange={event=>update({...options,quality:event.target.valueAsNumber})}/>
        </label>
        <label className="grid gap-2 font-semibold">{t('最长边','Longest side')}
          <span className="relative">
            <Input type="number" inputMode="numeric" min={1} max={edgeLimit} placeholder={t('原始尺寸','Original size')}
              className="pr-10 font-normal" value={options.maxEdge || ''} onChange={e=>
                update({...options, maxEdge:Math.min(edgeLimit, Math.max(0,Math.floor(e.target.valueAsNumber || 0)))})}/>
            <span className="absolute right-3 top-1/2 -translate-y-1/2 text-sm font-normal text-muted-foreground">px</span>
          </span>
        </label>
        {ready && !loading ? <a className={buttonVariants({className:'min-h-12 text-base'})} download={ready.name} href={ready.url}>
          <Download aria-hidden/>{t('下载图片','Download image')}
        </a> : <Button className="min-h-12 text-base" disabled><Download aria-hidden/>{t('下载图片','Download image')}</Button>}
        <ProfileList value={options} apply={update} />
      </aside>
    </ClientControls>
  </main>
}
