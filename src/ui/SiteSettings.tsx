import { Badge } from '../components/ui/feedback'
import { Input } from '../components/ui/input'
import { adminStyle as ui, AdminButton, AdminDialog } from '../components/blocks/admin-controls'
import { useState } from 'react'
import { LockKeyhole } from 'lucide-react'
import { AdminList, Table } from './AdminList'
import { Send, useUi, values } from './common'

export type SiteField = {
  id: string
  label: string
  service: string
  source: 'environment' | 'database' | 'unset'
  configured: boolean
}

export function SiteSettings() {
  const {
    state: { admin },
    run,
    t,
    notify,
    busy,
  } = useUi()
  const fields = admin?.settings?.fields ?? []
  const [editing, edit] = useState(''),
    [remove, clear] = useState(false)
  const field = fields.find((f) => f.id === editing && f.source !== 'environment')
  function open(id: string, remove = false) {
    edit(id)
    clear(remove)
  }
  function close() {
    if (!busy) edit('')
  }
  const sources = {
    environment: t('环境变量', 'Environment'),
    database: t('数据库', 'Database'),
    unset: t('未配置', 'Not configured'),
  }
  return (
    <>
      <p className="leading-relaxed text-muted-foreground">
        {t(
          '环境变量由部署环境管理。修改其他配置需要重新验证账户密码。',
          'Environment variables are managed by your deployment. Changing other settings requires your account password.',
        )}
      </p>
      <AdminList
        rows={fields}
        search={(f) => [f.label, f.service, f.id].join(' ')}
        placeholder={t('搜索服务或配置项', 'Find a service or setting')}
        render={(page) => (
          <Table
            columns={[t('服务', 'Service'), t('配置项', 'Setting'), t('来源', 'Source'), t('操作', 'Actions')]}
            rows={page.map((f) => [
              f.service,
              <div>
                <b>{f.label}</b>
                <small className={ui.note}>{f.id}</small>
              </div>,
              <Badge tone={f.configured ? 'success' : 'neutral'}>{sources[f.source]}</Badge>,
              f.source === 'environment' ? (
                <small className={ui.note}>
                  <LockKeyhole /> {t('只读', 'Read only')}
                </small>
              ) : (
                <div className={ui.group}>
                  <AdminButton onClick={() => open(f.id)}>
                    {f.configured ? t('替换', 'Replace') : t('设置', 'Set')}
                  </AdminButton>
                  {f.source === 'database' && (
                    <AdminButton onClick={() => open(f.id, true)}>{t('删除', 'Remove')}</AdminButton>
                  )}
                </div>
              ),
            ])}
          />
        )}
      />
      {field && (
        <AdminDialog title={remove ? t('删除配置', 'Remove setting') : t('更新配置', 'Update setting')} close={close}>
          <div>
            <h2 className="text-[17px] font-bold tracking-tight">{field.label}</h2>
            <small className={ui.note}>
              {field.service} · {field.id}
            </small>
          </div>
          {remove && (
            <p className="leading-relaxed text-muted-foreground">
              {t(
                '删除后，依赖此配置的服务可能停止工作。',
                'Removing this setting may interrupt dependent services.',
              )}
            </p>
          )}
          <form
            className={ui.stack}
            autoComplete="off"
            onSubmit={(e) => {
              const { password, value } = values(e)
              e.currentTarget.reset()
              void run(
                'admin/settings',
                { id: field.id, password, ...(remove ? { remove: true } : { value }) },
                () => {
                  edit('')
                  notify(t('配置已更新', 'Setting updated'))
                },
              )
            }}
          >
            {!remove && (
              <label className={ui.label}>
                {t('新值', 'New value')}
                <Input
                  type="password"
                  name="value"
                  minLength={8}
                  maxLength={2048}
                  autoComplete="off"
                  spellCheck={false}
                  required
                  disabled={busy}
                />
              </label>
            )}
            <label className={ui.label}>
              {t('账户密码', 'Account password')}
              <Input type="password" name="password" autoComplete="off" required disabled={busy} />
            </label>
            <Send>{remove ? t('确认删除', 'Confirm removal') : t('验证并保存', 'Verify and save')}</Send>
          </form>
        </AdminDialog>
      )}
    </>
  )
}
