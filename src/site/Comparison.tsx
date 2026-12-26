import { useState } from 'react'
import { ChevronsLeftRight } from 'lucide-react'
import { useUi } from '../ui/common'

export function fileSize(bytes: number) {
  return bytes >= 1_000_000 ? (bytes / 1_000_000).toFixed(2) + ' MB' : Math.max(1, Math.round(bytes / 1000)) + ' KB'
}

type Source = {url: string; bytes: number}

export function Comparison({before, after, alt, className = ''}: {
  before: Source; after: Source; alt: string; className?: string
}) {
  const { t } = useUi()
  const [position, move] = useState(48)
  const label = 'absolute top-4 rounded-full bg-black/70 px-3 py-1.5 text-[12px] font-semibold text-white backdrop-blur-sm sm:top-5'
  return (
    <div className={'isolate select-none overflow-hidden bg-muted focus-within:ring-2 focus-within:ring-ring focus-within:ring-offset-4 focus-within:ring-offset-background ' + className}>
      <img className="absolute inset-0 size-full object-contain" draggable={false} src={after.url} alt={alt} style={{clipPath:'inset(0 0 0 '+position+'%)'}}/>
      <img className="absolute inset-0 size-full object-contain" draggable={false} src={before.url} alt=""
        style={{ clipPath: 'inset(0 ' + (100-position) + '% 0 0)' }} />
      <div aria-hidden className="pointer-events-none absolute inset-y-0 w-0.5 -translate-x-1/2 bg-white shadow-[0_0_6px_#1114]" style={{left:'clamp(1px,'+position+'%,calc(100% - 1px))'}}>
        <span className="absolute top-1/2 left-1/2 grid size-10 -translate-1/2 place-content-center rounded-full bg-white text-zinc-900 shadow-lg">
          <ChevronsLeftRight className="size-5" />
        </span>
      </div>
      <span className={label + ' left-4 sm:left-5'}>{t('原图', 'Before')} · {fileSize(before.bytes)}</span>
      <span className={label + ' right-4 sm:right-5'}>{t('压缩后', 'After')} · {fileSize(after.bytes)}</span>
      <input type="range" min={0} max={100} step={1} value={position}
        aria-label={t('拖动比较原图和压缩结果','Drag to compare before and after')}
        aria-valuetext={t('原图占 ', 'Original ') + position + '%'}
        onChange={e => move(e.currentTarget.valueAsNumber)}
        className="absolute inset-0 m-0 size-full cursor-ew-resize touch-pan-y opacity-0" />
    </div>
  )
}
