import { useState, useEffect, useMemo } from 'react'
import { product } from '../product'
import { Link } from '@tanstack/react-router'
import {
  ArrowUpRight,
  Check,
  CircleHelp,
  Coins,
  Download,
  FileText,
  History,
  Image as Picture,
  Maximize,
  Minus,
  Music2,
  Plus,
  Shuffle,
  Sparkles,
  Video,
} from 'lucide-react'
import { image, ratios, styles } from './art'
import { useHistoryPage, Busy, Copy, Empty, Layout, Modal, Status, stamp, useUi, type Task, type State } from './common'

const names = [
  [
    '山野之间\n夕阳落在层峦深处，一群飞鸟掠过山脊。复古旅行海报，细腻的纸张颗粒。',
    'Alpine\nA red sunset over mountain ridges. A flock of birds, vintage travel print on textured paper.',
  ],
  [
    '蓝调之夜\n爵士乐节现场，钴蓝色、黑胶唱片与弯曲的五线谱。',
    'Blue Nights\nA jazz festival in cobalt blue, with a vinyl record and a flowing staff.',
  ],
  ['春日来信\n粉色背景下的几枝鲜花，明快的拼贴风格。', 'In Bloom\nCut-paper flowers on pale pink.'],
  ['引力场\n荧光黄的细线轨道，深黑色背景，几何秩序。', 'Gravity\nNeon orbits in deep space.'],
  ['橘子海\n海边日落，橘色的天空，抽象的波浪。', 'Sunset\nAbstract waves on the orange coast.'],
]
const media = [
  [Picture, '海报', 'Poster', 'image'],
  [FileText, '文案', 'Text', 'text'],
  [Music2, '音乐', 'Music', 'music'],
  [Video, '视频', 'Video', 'video'],
] as const
const samples = {
  text: ['为一场周末山野徒步活动写一段邀请函。', 'Write an invitation for a weekend hike.'],
  music: ['午后的山间漫步，平静而松弛。', 'Calm afternoon in the mountains.'],
  video: ['日落时分，山间的微光。', 'Sunset over the mountains.'],
}
const themes = [
  ['版画', 'Print'],
  ['复古', 'Retro'],
  ['花卉', 'Floral'],
  ['几何', 'Orbit'],
  ['海浪', 'Waves'],
]
const url = (value: string) =>
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(new TextDecoder().decode(new TextEncoder().encode(value)))
function thumbnailSet(language: number) {
  return names.map((n, i) => url(image(n[language], styles[i] + ':3:4')))
}
type Draft = { kind: Task['kind']; prompt: string; theme: number; ratio: string }
function save(d: Draft) {
  sessionStorage.setItem('draft', JSON.stringify(d))
}
function DownloadLink({ task }: { task: Task }) {
  const { t } = useUi()
  const local = task.output?.startsWith('/api/tasks/')
  const href =
    task.kind === 'text' ? 'data:text/plain;charset=utf-8,' + encodeURIComponent(task.output ?? '') :
      local ? task.output + '?download=1' : task.output
  return (
    <a
      className="button dark"
      download={
        product.brand +
        '-' +
        task.id +
        '.' +
        {
          text: 'txt',
          image: local ? 'svg' : 'png',
          video: local ? 'svg' : 'mp4',
          music: local ? 'wav' : 'mp3',
        }[task.kind]
      }
      href={href}
      target="_blank"
      rel="noreferrer"
    >
      <Download />
      {t('下载', 'Download')}
    </a>
  )
}
function Output({ task }: { task: Task }) {
  if (task.kind === 'text')
    return (
      <div className="prose card">
        <Copy value={task.output ?? ''} />
        {task.output}
      </div>
    )
  if (task.kind === 'music') return <audio src={task.output} controls preload="none" />
  if (task.kind === 'video' && !task.output?.startsWith('/api/tasks/')) return <video src={task.output} controls />
  return <img src={task.output} alt={task.prompt} />
}
function mediaProviders(kind: Task['kind'], providers: State['providers']) {
  if (kind === 'text') return providers?.models ?? []
  if (kind === 'image' && providers?.imageProviders) return providers.imageProviders
  return [
    ...(kind === 'image' && providers?.images ? ['openai'] : []),
    ...(providers?.replicate?.includes(kind) ? ['replicate'] : []),
  ]
}

const progressText: Record<string, [string,string]> = {
  dispatching: ['正在向生成服务提交', 'Submitting to the provider'],
  provider_running: ['已提交，等待服务商完成生成', 'Submitted. Waiting for the provider.'],
  checking_status: ['正在查询生成进度', 'Checking provider status'],
  status_network: ['进度查询未连通，将自动重查', 'Could not reach the provider. Will check again.'],
  status_timeout: ['进度查询超时，将自动重查', 'Status check timed out. Will check again.'],
  status_throttled: ['进度查询受限，将稍后重查', 'Status check rate-limited. Will check again.'],
  status_unavailable: ['进度服务暂不可用，将自动重查', 'Status service unavailable. Will check again.'],
  downloading: ['生成已完成，正在下载作品', 'Generated. Downloading your file.'],
  download_timeout: ['作品下载超时，将自动重试下载', 'File download timed out. Will retry the download.'],
  download_throttled: ['作品下载受限，将稍后重试下载', 'File download rate-limited. Will retry the download.'],
  download_unavailable: ['文件服务暂不可用，将自动重试下载', 'File host unavailable. Will retry the download.'],
  legacy_inflight: ['升级前处理中，交付结果待核实', 'Work started before upgrade. Delivery needs verification.'],
  storing: ['正在等待文件保存确认', 'Waiting for file storage confirmation'],
  configuration_missing: ['等待站点恢复生成或存储配置', 'Waiting for the site to restore provider or storage settings'],
  storage_unconfirmed: ['未确认文件保存成功，预占已释放', 'File storage was not confirmed. The credit hold was released.'],
  dispatch_unconfirmed: ['未确认提交成功，未再次生成', 'Submission was not confirmed. No new job was sent.'],
  status_invalid: ['无法确认服务商返回的进度', 'The provider status could not be confirmed.'],
  provider_failed: ['服务商未返回可交付的结果', 'The provider did not return a usable result.'],
  download_address: ['服务商返回的文件地址未通过校验', 'The provider returned an invalid file address.'],
  download_unconfirmed: ['文件传输中断，未重新下载', 'File transfer was interrupted and was not retried.'],
  download_rejected: ['文件服务未提供可下载的作品', 'The file host did not provide a downloadable result.'],
  download_oversized: ['文件超出大小限制', 'The file exceeds the size limit.'],
  download_format: ['下载的文件格式不受支持', 'The downloaded file format is unsupported.'],
  download_invalid: ['未能安全下载有效作品', 'A valid file could not be downloaded safely.'],
  timed_out: ['生成已超时，预占已释放', 'The task timed out. The credit hold was released.'],
  cancelled: ['任务已取消', 'Task cancelled'],
}
function TaskFailure({task}: {task: Task}) {
  const {t} = useUi()
  const message = progressText[task.progress ?? '']
  return <>{message ? t(...message) : task.error || t('生成失败', 'Generation failed')}</>
}

export function Finish({ task }: { task: Task }) {
  const {
    run,
    t,
    state: { sandbox, providers },
    busy,
    refresh,
  } = useUi()
  const { id } = task
  const provider = task.provider || mediaProviders(task.kind, providers)[0]
  const polling = !sandbox && !!task.provider && ['replicate', 'fal', 'kie'].includes(task.provider)
  useEffect(() => {
    if (!polling || busy || task.status !== 'pending') return
    const timer = setTimeout(() => void refresh(), 5000)
    return () => clearTimeout(timer)
  }, [task, polling, busy, refresh])
  return sandbox ? (
    <div className="group">
      <button disabled={busy} onClick={() => run('ai.finish', { taskId: id, success: true })}>
        {t('完成生成', 'Finish')}
      </button>
      <button disabled={busy} onClick={() => run('ai.finish', { taskId: id, success: false })}>
        {t('模拟失败', 'Simulate failure')}
      </button>
    </div>
  ) : (
    <div className="group">
      {polling && <small role="status">{t(...(progressText[task.progress ?? ''] ?? progressText.checking_status))}</small>}
      <button onClick={refresh}>{t('刷新', 'Refresh')}</button>
      {!task.provider && <button disabled={busy || !provider} onClick={() => run('ai/run', { taskId: id, provider })}>
        {t('提交生成', 'Submit to provider')}
      </button>}
    </div>
  )
}
export function Creator() {
  const {
    en,
    t,
    state: { data, user, sandbox, providers },
    login,
    run,
    busy,
  } = useUi()
  const idx = Number(en)
  const thumbnails = useMemo(() => thumbnailSet(idx), [idx])
  const [{ kind, prompt, theme, ratio }, update] = useState<Draft>({
    kind: 'image', prompt: names[0][idx], theme: 0, ratio: ratios[0],
  })
  useEffect(() => {
    const saved = sessionStorage.getItem('draft')
    if (saved) update(JSON.parse(saved))
  }, [])
  const [zoom, setZoom] = useState(1),
    [large, expand] = useState(false),
    [taskId, select] = useState(''),
    [drawing, draw] = useState(false)
  const [debounced, set] = useState(prompt)
  useEffect(() => {
    const timer = setTimeout(() => set(prompt), 280)
    return () => clearTimeout(timer)
  }, [prompt])
  const style = styles[theme] + ':' + ratio
  const preview = useMemo(() => url(image(debounced.trim(), style)), [debounced, style])
  const task = data.tasks.find((x) => x.id === taskId)
  const poster = kind === 'image'
  const choose = (patch: Partial<Draft>) => {
    const draft = { kind, prompt, theme, ratio, ...patch }
    save(draft)
    update(draft)
    select('')
  }
  useEffect(() => {
    const example = poster ? names[theme] : samples[kind]
    if (!taskId && example.includes(prompt) && example[idx] !== prompt) choose({ prompt: example[idx] })
  }, [idx])
  const models = mediaProviders(kind, providers)
  const [preferred, chooseProvider] = useState('')
  const provider = models.includes(preferred) ? preferred : models[0]
  const enabled = sandbox || Boolean(provider)
  const cost = data.costs[kind],
    low = Boolean(user) && data.balance < cost
  const generate = async () => {
    if (!user) {
      save({ kind, prompt, theme, ratio })
      login('/')
      return
    }
    if (matchMedia('(max-width:800px)').matches) window.scrollTo({ top: 0, behavior: 'smooth' })
    draw(true)
    let id: string | undefined
    await run('ai.create', { kind, prompt: prompt.trim(), style: poster ? style : undefined }, (result) => {
      id = result.taskId
      select(id!)
    })
    if (id) {
      if (sandbox) await run('ai.finish', { taskId: id, success: true })
      else await run('ai/run', { taskId: id, provider })
    }
    draw(false)
  }
  const label = media.find((m) => m[3] === kind)!
  const Icon = label[0]
  const current = task?.output ? (
    <Output task={task} />
  ) : poster ? (
    <img src={preview} alt={debounced} />
  ) : (
    <div className="empty stack">
      <Icon size={38} />
      {t('生成结果将在此显示', 'Your output will appear here')}
    </div>
  )
  const controls = (
    <>
      {task?.output && <DownloadLink task={task} />}
      <Link className="button" to="/studio">
        <History />
        {t('作品库', 'Library')}
      </Link>
    </>
  )
  return (
    <main className="editor">
      <aside className="controls" inert={drawing}>
        <h1>{t('AI 创作台', 'AI Studio')}</h1>
        <div className="segments">
          {media.map(([Symbol, zh, english, type]) => (
            <button
              key={type}
              aria-pressed={kind === type}
              onClick={() => {
                if (type !== kind) {
                  sessionStorage.setItem('prompt-' + kind, prompt)
                  choose({
                    kind: type,
                    prompt:
                      sessionStorage.getItem('prompt-' + type) ??
                      (type === 'image' ? names[theme][idx] : samples[type][idx]),
                  })
                  setZoom(1)
                }
              }}
            >
              <Symbol />
              {t(zh, english)}
            </button>
          ))}
        </div>
        <div className="field">
          <div className="row">
            <label htmlFor="prompt">{t('创作描述', 'Prompt')}</label>
            {poster && (
              <button
                className="plain"
                onClick={() => {
                  const i = (theme + 1 + Math.floor(Math.random() * 4)) % 5
                  choose({ theme: i, prompt: names[i][idx] })
                }}
              >
                <Shuffle />
                {t('换个灵感', 'Inspire me')}
              </button>
            )}
          </div>
          <div className="prompt">
            <textarea
              id="prompt"
              maxLength={1000}
              value={prompt}
              onChange={(e) => choose({ prompt: e.target.value })}
              placeholder={t('描述你的创意…', 'Describe your idea…')}
            />
            <div className="row minor">
              {poster ? (
                <span>
                  <CircleHelp size={13} />
                  {t('首行作为标题，最多 24 字', 'Title on first line (24 chars)')}
                </span>
              ) : (
                <span />
              )}
              <span>{prompt.length} / 1000</span>
            </div>
          </div>
        </div>
        {poster && (
          <>
            <div className="field">
              <span className="label">{t('视觉风格', 'Style')}</span>
              <div className="themes">
                {themes.map(([zh, english], i) => (
                  <button
                    key={zh}
                    aria-pressed={i === theme}
                    onClick={() =>
                      choose({ theme: i, ...(names.flat().includes(prompt) ? { prompt: names[i][idx] } : {}) })
                    }
                  >
                    <img alt="" src={thumbnails[i]} />
                    {i === theme && <Check size={14} />}
                    {t(zh, english)}
                  </button>
                ))}
              </div>
            </div>
            <div className="field">
              <span className="label">{t('画面比例', 'Aspect ratio')}</span>
              <div className="ratios">
                {ratios.map((r) => (
                  <button key={r} aria-pressed={ratio === r} onClick={() => choose({ ratio: r })}>
                    <i
                      style={{
                        aspectRatio: r.replace(':', '/'),
                        ...(r === '3:4' ? { height: 16 } : { width: 17 }),
                      }}
                    />
                    {r}
                  </button>
                ))}
              </div>
            </div>
          </>
        )}
        {!sandbox && models.length > 1 && (
          <label>
            {t('生成服务', 'Provider')}
            <select value={provider} onChange={(e) => chooseProvider(e.target.value)}>
              {models.map((m) => (
                <option key={m}>{m}</option>
              ))}
            </select>
          </label>
        )}
        <div className="generate">
          {!enabled ? (
            <button className="dark" disabled>
              {t('暂未开放此类型', 'Unavailable for this format')}
            </button>
          ) : low ? (
            <Link className="button primary" to="/pricing">
              {t('积分不足，前往充值', 'Get more credits')}
              <ArrowUpRight />
            </Link>
          ) : (
            <button className="primary" onClick={generate} disabled={!prompt.trim() || drawing || busy}>
              {drawing ? <Busy /> : <Sparkles />}
              {drawing ? t('生成中…', 'Creating…') : t('生成' + label[1], 'Create ' + label[2].toLowerCase())}
              <span>
                <Coins />
                {cost}
              </span>
            </button>
          )}
          <small>
            {user
              ? t('可用 ' + data.balance + ' 积分', data.balance + ' credits available')
              : data.signupCredits > 0
                ? t(
                    '注册即送 ' + data.signupCredits + ' 积分',
                    'Get ' + data.signupCredits + ' credits when you sign up',
                  )
                : t('登录后生成', 'Sign in to generate')}
          </small>
        </div>
      </aside>
      <section className="stage">
        <div className="row topbar">
          <span className="indicator">
            {task?.output
              ? t('已保存', 'Saved')
              : sandbox
                ? t('本地预览 · 沙盒', 'Local preview · Sandbox')
                : t('预览', 'Preview')}
          </span>
          <div className="group">{controls}</div>
        </div>
        <div className="canvas" style={{ transform: 'scale(' + zoom + ')' }}>
          {drawing ? (
            <Busy />
          ) : task?.status === 'pending' ? (
            <Finish task={task} />
          ) : task?.status === 'failed' ? (
            <div className="card"><TaskFailure task={task} /></div>
          ) : (
            current
          )}
        </div>
        {poster && (
          <div className="toolbar">
            <button
              className="icon"
              title={t('缩小', 'Zoom out')}
              disabled={zoom <= 0.5}
              onClick={() => setZoom(zoom - 0.125)}
            >
              <Minus />
            </button>
            <button className="plain" title={t('适应画布', 'Fit canvas')} onClick={() => setZoom(1)}>
              {Math.round(zoom * 100)}%
            </button>
            <button
              className="icon"
              title={t('放大', 'Zoom in')}
              disabled={zoom >= 2}
              onClick={() => setZoom(zoom + 0.125)}
            >
              <Plus />
            </button>
            <i />
            <button className="icon" title={t('查看大图', 'Expand')} onClick={() => expand(true)}>
              <Maximize />
            </button>
          </div>
        )}
      </section>
      {large && (
        <Modal wide title={t('作品预览', 'Preview')} close={() => expand(false)}>
          <div className="view">{current}</div>
        </Modal>
      )}
    </main>
  )
}

export function Studio() {
  const { go, t } = useUi()
  const { items: tasks, pager, loading } = useHistoryPage('tasks', t('作品库', 'Library'))
  const [id, set] = useState('')
  const task = tasks.find((x) => x.id === id)
  return (
    <Layout
      title={t('作品库', 'Library')}
      action={
        <Link to="/" className="button primary">
          <Plus />
          {t('新建作品', 'New work')}
        </Link>
      }
    >
      {!tasks.length && !loading ? (
        <Empty>{t('还没有作品，创建一份海报吧。', 'Try making your first poster.')}</Empty>
      ) : (
        <div className="gallery">
          {tasks.map((item) => {
            const [Symbol, zh, english] = media.find((m) => m[3] === item.kind)!
            return (
              <button key={item.id} className="card stack" onClick={() => set(item.id)}>
                <div className="thumb">
                  {item.kind === 'image' && item.output ? <img loading="lazy" src={item.output} alt="" /> : <Symbol size={32} />}
                </div>
                <b>{item.prompt.split('\n')[0]}</b>
                <div className="row">
                  <span>{t(zh, english)}</span>
                  <Status value={item.status} />
                </div>
              </button>
            )
          })}
        </div>
      )}
      {pager}
      {task && (
        <Modal wide close={() => set('')} title={stamp(task.createdAt)}>
          {task.output && (
            <div className="view">
              <Output task={task} />
            </div>
          )}
          <div className="prose">{task.prompt}</div>
          {task.status === 'failed' && <p><TaskFailure task={task} /></p>}
          <div className="group">
            {task.status === 'pending' && <Finish task={task} />} {task.output && <DownloadLink task={task} />}
            <button
              onClick={() => {
                save({
                  kind: task.kind,
                  prompt: task.prompt,
                  theme: Math.max(
                    0,
                    styles.findIndex((v) => task.style?.startsWith(v)),
                  ),
                  ratio: ratios.find((r) => task.style?.endsWith(r)) || ratios[0],
                })
                go('/')
              }}
            >
              {t('再次编辑', 'Remix')}
            </button>
          </div>
        </Modal>
      )}
    </Layout>
  )
}
