import { lazy, Suspense, useEffect, useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowRight, Search } from 'lucide-react'
import { enabled, product } from '../product'
import {
  Busy, Empty, Layout, Pager, Retry, useRemote, useUi,
  type ArticleData, type PostsPage,
} from './common'
import { EditorialDesk } from './EditorialDesk'
import { image, styles } from './art'
import { visible } from './routes'
import site from './site.json'

const Markdown = lazy(() => import('react-markdown'))
const links = [
  '/',
  '/docs',
  '/help',
  '/pricing',
  '/register',
  '/blog',
  '/showcase',
  '/cases',
  '/api-explorer',
  '/changelog',
  '/support',
]
function Action({ path, label }: { path: string; label: string }) {
  return links.includes(path) && visible(path) ? (
    <Link className="accent group" to={path}>
      {label}
      <ArrowRight />
    </Link>
  ) : null
}

function Cover({ style, title }: { style: string; title: string }) {
  const src = useMemo(
    () =>
      styles.some((v) => v === style)
        ? 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(image(title, style + ':3:4'))
        : '',
    [style, title],
  )
  return src ? <img src={src} className="journal-cover" alt="" /> : null
}

export function UseCases() {
  const { t, en } = useUi()
  const lang = Number(en)
  return (
    <Layout title={t('应用案例', 'Use cases')}>
      {site.cases.map((item) => (
        <section className="card case" key={item.title[0]}>
          <Cover style={item.art} title={item.cover[lang]} />
          <div className="stack">
            <h2>{item.title[lang]}</h2>
            <p>{item.goal[lang]}</p>
            <ol>
              {item.steps.map(([zh, eng]) => (
                <li key={zh}>{t(zh, eng)}</li>
              ))}
            </ol>
            <Action path={item.path} label={item.action[lang]} />
          </div>
        </section>
      ))}
      {!site.cases.length && <Empty />}
    </Layout>
  )
}

// 只允许页面内链接、站内相对路径及完整 HTTPS 链接。文章不会自动加载图片或运行 HTML。
function safeUrl(value: string) {
  if (!value || /[\u0000-\u001f\\]/u.test(value)) return ''
  if (value.startsWith('#') || /^\/(?!\/)/.test(value)) return value
  try {
    const url = new URL(value)
    if (url.protocol === 'https:' && !url.username && !url.password) return url.href
  } catch {}
  return ''
}
export function Body({ value, previewId }: { value: string; previewId?: string }) {
  return (
    <div className="markdown">
      <Suspense fallback={<p>{value.slice(0, 150)}…</p>}>
        <Markdown
          skipHtml
          urlTransform={safeUrl}
          allowedElements={[
            'p',
            'h1',
            'h2',
            'h3',
            'h4',
            'ul',
            'ol',
            'li',
            'strong',
            'em',
            'code',
            'pre',
            'blockquote',
            'hr',
            'br',
            'a',
            'img',
          ]}
          components={{
            h1: ({ children }) => <h2>{children}</h2>,
            img: ({ alt, src }) => typeof src==='string' && /^\/api\/blog-images\/[0-9a-f-]{36}$/.test(src)
              ? <img alt={alt??''} loading="lazy" style={{maxWidth:'100%',height:'auto'}} src={previewId?'/api/editorial/'+previewId+'/images/'+src.slice(17):src}/>
              : <span>{alt}</span>,
            a: ({ href, children }) =>
              href ? (
                <a href={href} rel="noreferrer noopener nofollow">
                  {children}
                </a>
              ) : (
                <>{children}</>
              ),
          }}
        >
          {value}
        </Markdown>
      </Suspense>
    </div>
  )
}
function Published({ time }: { time: number }) {
  const { en } = useUi()
  const [local, setLocal] = useState(false)
  useEffect(() => setLocal(true), [])
  const date = new Date(time)
  return <time dateTime={date.toISOString()}>
    {date.toLocaleDateString(en ? 'en' : 'zh-CN', { timeZone: local ? undefined : 'UTC' })}
  </time>
}

export function Article({ post }: { post: ArticleData }) {
  const { t } = useUi()
  const { related } = post
  return (
    <main className="article-page stack">
      <Link to="/blog" className="accent">
        ← {t('博客', 'Blog')}
      </Link>
      <small>
        {post.category && post.category + ' · '}
        <Published time={post.createdAt} />
      </small>
      <h1>{post.title}</h1>
      {post.cover && <img alt="" style={{maxWidth:'100%',height:'auto'}} src={'/api/blog-images/'+post.cover} />}
      <article>
        <Body value={post.body} />
      </article>
      {related.length > 0 && (
        <>
          <hr />
          <h2>{t('继续阅读', 'Read more')}</h2>
          {related.map((other) => (
            <Link key={other.id} to={'/blog/' + encodeURIComponent(other.slug)}>
              {other.title} →
            </Link>
          ))}
        </>
      )}
    </main>
  )
}
export function Journal() {
  const {
    t,
    en,
    state: { admin },
    initialPosts,
  } = useUi()
  const [query, search] = useState(''),
    [category, filter] = useState('')
  const [page, turn] = useState(0)
  const size = 10
  const params = new URLSearchParams({ query: query.trim(), category, limit: String(size), offset: String(page * size) })
  const initial = !query.trim() && !category && !page ? initialPosts : undefined
  const remote = useRemote<PostsPage>(initial ? '' : 'posts?' + params, undefined, undefined, query.trim() ? 200 : 0)
  const result = initial ? { ...remote, value: initial } : remote
  const found = result.value?.items ?? []
  const [categories, setCategories] = useState<string[]>(initialPosts?.categories ?? [])
  useEffect(() => {
    if (result.value) setCategories(result.value.categories)
  }, [result.value])
  const hero = site.marketing,
    lang = Number(en)
  return (
    <Layout
      title={t('博客', 'Blog')}
      action={
        enabled('showcase') && (
          <Link className="group" to="/showcase">
            {t('发现项目', 'Explore projects')}
            <ArrowRight />
          </Link>
        )
      }
    >
      {product.preset === 'content' && hero.enabled && !query && !category && (
        <div className="journal-hero">
          <div className="stack">
            <h2>{hero.title[lang]}</h2>
            <p>{hero.summary[lang]}</p>
            <Action path={hero.path} label={hero.action[lang]} />
          </div>
          <Cover style={hero.art} title={hero.cover[lang]} />
        </div>
      )}
      <div className="journal-search">
        <label className="search">
          <Search />
          <input
            type="search"
            value={query}
            maxLength={254}
            onChange={(e) => { search(e.target.value); turn(0) }}
            placeholder={t('搜索标题或正文', 'Search posts')}
          />
        </label>
        {categories.length > 0 && (
          <select aria-label={t('分类', 'Category')} value={category} onChange={(e) => { filter(e.target.value); turn(0) }}>
            <option value="">{t('全部分类', 'All categories')}</option>
            {categories.map((v) => (
              <option key={v}>{v}</option>
            ))}
          </select>
        )}
      </div>
      {!!found.length && (
        <div className="card list">
          {found.map((p) => (
            <Link to={'/blog/' + encodeURIComponent(p.slug)} key={p.id} className="row blog-line">
              <div>
                <small>
                  {p.category && p.category + ' · '}
                  <Published time={p.createdAt} />
                </small>
                <h2>{p.title}</h2>
                <p>{p.excerpt}</p>
              </div>
              <ArrowRight />
            </Link>
          ))}
        </div>
      )}
      <Pager label={t('博客', 'Blog')} page={page} turn={turn} loading={!result.value}
        more={(page + 1) * size < (result.value?.total ?? 0)} />
      {result.error ? <Retry {...result} /> : !result.value ? <Empty><Busy /></Empty> : !found.length && (query || category) ? (
        <Empty>
          <button
            onClick={() => {
              search('')
              filter('')
              turn(0)
            }}
          >
            {t('没有匹配的文章，清除筛选', 'No results. Clear filters')}
          </button>
        </Empty>
      ) : (
        !found.length && (
          <article className="card stack">
            <h2>{t('暂无文章', 'No articles yet')}</h2>
            {admin ? (
              <Link className="accent" to="/admin">
                {t('前往管理后台发布文章', 'Publish from Admin')} →
              </Link>
            ) : (
              <Action path="/cases" label={t('阅读应用案例', 'Read use cases')} />
            )}
          </article>
        )
      )}
    </Layout>
  )
}
export function Posts() {
  return <EditorialDesk Preview={Body}/>
}
