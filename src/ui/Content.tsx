import { Link } from './navigation'
import { useUi } from './common'
import { DocumentPage } from '../components/blocks/document-page'

export function MissingPage() {
  const { t } = useUi()
  return (
    <DocumentPage title={t('找不到页面', 'Page not found')}>
      <Link to="/">{t('返回首页', 'Home')}</Link>
    </DocumentPage>
  )
}
