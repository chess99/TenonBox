import { useState } from 'react'
import type { SiteEditor, SitePresentation } from '../contracts/site-presentation'
import { Busy, request, useRemote, useUi } from './common'

const endpoint = 'admin/site-presentation'

export function PresentationSettings() {
  const { t } = useUi()
  const { value, error, reload } = useRemote<SiteEditor>(endpoint)
  if (error) return <section className="card stack" role="alert">
    <p>{t('无法读取站点设置。请检查管理员权限，或重试。', 'Could not load site settings. Check your administrator access or try again.')}</p>
    <button onClick={reload}>{t('重新载入', 'Reload settings')}</button>
  </section>
  if (!value) return <Busy />
  return <Editor key={value.revision} initial={value} reload={reload} />
}

function Editor({ initial, reload }: { initial: SiteEditor; reload: () => void }) {
  const { t, refresh } = useUi()
  const [saved, save] = useState(initial)
  const [draft, edit] = useState(initial.values)
  const [saving, pending] = useState(false)
  const [stale, conflict] = useState(false)
  const [status, report] = useState('')
  const dirty = (Object.keys(draft) as (keyof SitePresentation)[]).some(k => draft[k] !== saved.values[k])
  function change<K extends keyof SitePresentation>(key: K, value: SitePresentation[K]) {
    edit(s => ({ ...s, [key]: value }))
    report('')
  }
  return <form className="presentation-form stack" onSubmit={async e => {
    e.preventDefault()
    if (saving || !dirty || stale) return
    pending(true)
    report('')
    try {
      const result: SiteEditor = await request(endpoint, { revision: saved.revision, values: draft })
      save(result)
      edit(result.values)
      report(t('已保存。新打开的页面会使用这份设置。', 'Saved. Newly opened pages use these settings.'))
      await refresh()
    } catch (err) {
      const code = (err as { status?: number }).status
      if (code === 409) conflict(true)
      else report(code === 400 ? t('请检查文字和选项。文字不能包含网址、HTML 或控制字符。', 'Check the text and selections. URLs, HTML and control characters are not allowed.')
        : code === 403 ? t('当前账户没有修改权限。', 'Your account no longer has access to change these settings.')
        : t('未能确认保存结果。请重新载入后核对。', 'Could not confirm the save. Reload to check the current settings.'))
    } finally { pending(false) }
  }}>
    <fieldset className="card stack" disabled={saving}>
      <legend>{t('品牌与外观', 'Brand and appearance')}</legend>
      <label>{t('站点名称', 'Site name')}<input name="brand" required maxLength={64} value={draft.brand} onChange={e => change('brand', e.target.value)} /></label>
      <label>{t('中文别名（可选）', 'Chinese alias (optional)')}<input name="brandZh" maxLength={64} value={draft.brandZh} onChange={e => change('brandZh', e.target.value)} /></label>
      <label>{t('访客初始主题', 'Initial visitor theme')}<select name="defaultTheme" value={draft.defaultTheme}
        onChange={e => change('defaultTheme', e.target.value as SitePresentation['defaultTheme'])}>
        <option value="light">{t('浅色', 'Light')}</option><option value="dark">{t('深色', 'Dark')}</option>
      </select></label>
      <small>{t('访客自己选过的主题优先。', 'A visitor’s saved theme takes precedence.')}</small>
      <label>{t('搜索引擎的默认语言版本', 'Default language for search engines')}<select name="discoveryLocale" value={draft.discoveryLocale}
        onChange={e => change('discoveryLocale', e.target.value as SitePresentation['discoveryLocale'])}>
        <option value="en">English</option><option value="zh-CN">简体中文</option>
      </select></label>
      <small>{t('仅更改搜索引擎的备用语言链接。中英文地址保持不变。', 'Changes the fallback language link for search engines. English and Chinese URLs stay the same.')}</small>
    </fieldset>
    <fieldset className="card stack" disabled={saving}>
      <legend>{t('站点公告', 'Site notice')}</legend>
      <label>{t('公告状态', 'Notice visibility')}<select name="noticeLive" value={String(draft.noticeLive)} onChange={e => change('noticeLive', e.target.value === 'true')}>
        <option value="false">{t('不公开', 'Private')}</option><option value="true">{t('公开', 'Public')}</option>
      </select></label>
      <label>{t('中文公告', 'Chinese notice')}<textarea name="noticeZh" required={draft.noticeLive} maxLength={180} rows={2} value={draft.noticeZh} onChange={e => change('noticeZh', e.target.value)} /></label>
      <label>{t('英文公告', 'English notice')}<textarea name="noticeEn" required={draft.noticeLive} maxLength={180} rows={2} value={draft.noticeEn} onChange={e => change('noticeEn', e.target.value)} /></label>
      <small>{draft.noticeLive ? t('保存后，两种语言的公告都会公开显示。', 'Saving publishes both versions of the notice.')
        : t('保存后不向访客显示。只有已验证的站点管理员可读取公告草稿。', 'Hidden from visitors after saving. Only verified site administrators can read the notice draft.')}</small>
    </fieldset>
    <fieldset className="card stack" disabled={saving}>
      <legend>{t('后台列表', 'Admin lists')}</legend>
      <label>{t('默认每页条数', 'Default rows per page')}<select name="listPageSize" value={draft.listPageSize}
        onChange={e => change('listPageSize', Number(e.target.value) as SitePresentation['listPageSize'])}>
        {[10, 20, 40].map(size => <option key={size}>{size}</option>)}
      </select></label>
    </fieldset>
    <small>{t('已保存版本', 'Saved revision')}: {saved.revision}</small>
    {stale && <div className="card stack" role="alert">
      <p>{t('其他管理员已保存新版本。你的编辑未覆盖对方的设置。请复制要保留的文字，再载入最新版本。', 'Another administrator saved a newer revision. Your edits did not overwrite it. Copy any text you want to keep before reloading.')}</p>
      <button type="button" onClick={reload}>{t('载入最新版本', 'Load latest revision')}</button>
    </div>}
    <div className="group">
      <button type="submit" className="dark" disabled={saving || !dirty || stale}>{t('保存站点设置', 'Save site settings')}</button>
      <button type="button" disabled={saving || stale} onClick={() => { edit(saved.defaults); report(t('已填入项目默认值，保存后才会生效。', 'Project defaults are in the form. Save to apply them.')) }}>
        {t('填入项目默认值', 'Use project defaults')}</button>
    </div>
    {status && <p role="status">{status}</p>}
  </form>
}
