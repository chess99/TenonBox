import { lazy, Suspense, useMemo, useState } from 'react'
import { Link } from '@tanstack/react-router'
import { ArrowRight, Search, Plus, Eye, PencilLine } from 'lucide-react'
import { enabled, product } from '../product'
import { date, Empty, Layout, Modal, Send, useUi, values, type State } from './common'
import { AdminList } from './AdminList'
import { image, styles } from './art'
import { visible } from './routes'
import site from './site.json'

const Markdown = lazy(() => import('react-markdown'))
type Post = State['data']['posts'][number]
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
function Body({ value }: { value: string }) {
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
            img: ({ alt }) => <span>{alt}</span>,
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
const excerpt = (body: string) =>
  body
    .slice(0, 350)
    .replace(/!?\[([^\]]+)\]\([^)]+\)/g, '$1')
    .replace(/[#*_`>]/g, '')
    .replace(/\s+/g, ' ')
    .slice(0, 135)
export function Article({ post }: { post: Post }) {
  const {
    state: { data },
    t,
  } = useUi()
  const related = data.posts
    .filter((other) => other.id !== post.id && other.category === post.category)
    .slice(0, 3)
  return (
    <main className="article-page stack">
      <Link to="/blog" className="accent">
        ← {t('博客', 'Blog')}
      </Link>
      <small>
        {post.category && post.category + ' · '}
        {date(post.createdAt)}
      </small>
      <h1>{post.title}</h1>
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
    state: { admin, data },
  } = useUi()
  const [query, search] = useState(''),
    [category, filter] = useState('')
  const categories = [...new Set(data.posts.map((p) => p.category).filter(Boolean))]
  const found = data.posts.filter(
    (p) =>
      (!category || p.category === category) &&
      [p.title, p.body, p.category].join(' ').toLocaleLowerCase().includes(query.trim().toLocaleLowerCase()),
  )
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
            onChange={(e) => search(e.target.value)}
            placeholder={t('搜索标题或正文', 'Search posts')}
          />
        </label>
        {categories.length > 0 && (
          <select aria-label={t('分类', 'Category')} value={category} onChange={(e) => filter(e.target.value)}>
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
                  {date(p.createdAt)}
                </small>
                <h2>{p.title}</h2>
                <p>
                  {excerpt(p.body)}
                  {p.body.length > 135 ? '…' : ''}
                </p>
              </div>
              <ArrowRight />
            </Link>
          ))}
        </div>
      )}
      {!found.length && (query || category) ? (
        <Empty>
          <button
            onClick={() => {
              search('')
              filter('')
            }}
          >
            {t('没有匹配的文章，清除筛选', 'No results. Clear filters')}
          </button>
        </Empty>
      ) : (
        !data.posts.length && (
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
  const {
    state: { admin, permissions = [] },
  } = useUi()
  const publish = !!admin || permissions.includes('post.publish')
  const remove = !!admin || permissions.includes('post.remove')
  const {
    state: {
      data: { posts },
    },
    t,
    run,
  } = useUi()
  const [editing, set] = useState<Post | 'new' | ''>(''),
    [body, update] = useState(''),
    [preview, show] = useState(false)
  const post = typeof editing === 'object' ? editing : undefined
  function open(current?: Post) {
    set(current ?? 'new')
    update(current?.body ?? '')
    show(false)
  }
  return (
    <>
      {publish && (
        <button className="dark" onClick={() => open()}>
          <Plus />
          {t('新建文章', 'New post')}
        </button>
      )}
      <AdminList<Post>
        operation="post.list"
        placeholder={t('搜索标题或正文', 'Search posts')}
        render={(page) => page.map((p) => (
          <div className="row card" key={p.id}>
            <Link to={'/blog/' + encodeURIComponent(p.slug)}>
              {p.title}
              <small>{p.category}</small>
            </Link>
            <div className="group">
              {publish && <button onClick={() => open(p)}>{t('编辑', 'Edit')}</button>}
              {remove && (
                <button
                  onClick={() => confirm(t('确定移除文章？', 'Remove post?')) && run('post.remove', { id: p.id })}
                >
                  {t('移除', 'Remove')}
                </button>
              )}
            </div>
          </div>
        ))}
      />
      {publish && editing && (
        <Modal wide title={t('编辑文章', 'Edit post')} close={() => set('')}>
          <form
            className="stack"
            onSubmit={(e) => {
              const valuesIn = values(e)
              void run(
                'post.publish',
                { ...valuesIn, id: post?.id, category: valuesIn.category.trim() || undefined },
                () => set(''),
              )
            }}
          >
            <label>
              {t('标题', 'Title')}
              <input name="title" defaultValue={post?.title} maxLength={200} required />
            </label>
            <div className="columns">
              <label>
                {t('文章路径', 'Slug')}
                <input name="slug" placeholder="new-release" defaultValue={post?.slug} required maxLength={120} />
              </label>
              <label>
                {t('分类', 'Category')}
                <input name="category" list="categories" defaultValue={post?.category} maxLength={40} />
              </label>
              <datalist id="categories">
                {[...new Set(posts.map((p) => p.category).filter(Boolean))].map((c) => (
                  <option value={c} key={c} />
                ))}
              </datalist>
            </div>
            <div className="row">
              <label htmlFor="post-input">{t('正文', 'Body')} · Markdown</label>
              <button type="button" onClick={() => show(!preview)}>
                {preview ? (
                  <>
                    <PencilLine />
                    {t('继续编辑', 'Keep editing')}
                  </>
                ) : (
                  <>
                    <Eye />
                    {t('预览', 'Preview')}
                  </>
                )}
              </button>
            </div>
            <textarea
              id="post-input"
              name="body"
              rows={9}
              value={body}
              onChange={(e) => update(e.target.value)}
              required
              maxLength={50000}
              hidden={preview}
            />
            {preview && <Body value={body} />}
            <Send disabled={!body.trim()}>{t('发布', 'Publish')}</Send>
          </form>
        </Modal>
      )}
    </>
  )
}
