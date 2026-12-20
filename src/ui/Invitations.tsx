import { useState } from 'react'
import { adminStyle as ui, AdminButton } from '../components/blocks/admin-controls'
import { Input } from '../components/ui/input'
import { Alert } from '../components/ui/feedback'
import { Busy, Copy, Empty, Retry, Send, stamp, useRemote, useUi, values } from './common'
import { Table } from './AdminList'

type Invitation = { id: string; createdAt: number; expiresAt: number; usedAt?: number; revokedAt?: number }
export function Invitations() {
  const { state, t, run, busy, notify } = useUi()
  const auth = state.admin?.auth
  const list = useRemote<{ items: Invitation[]; total: number }>(
    auth?.invitations ? 'admin/invitations' : '',
    undefined,
    state,
  )
  const [issued, setIssued] = useState<{ id?: string; invite: string; expiresAt: number }>()
  const [revoke, setRevoke] = useState('')
  if (!auth?.invitations) return null
  return (
    <div className={ui.stack}>
      <section className={ui.section}>
        <h2 className="text-lg font-bold">{t('签发单次邀请码', 'Issue a single-use invitation')}</h2>
        <p>
          {t(
            '邀请码仅用于首次建号。须私下交给受邀人；明文仅在签发时显示。',
            'An invitation allows one new account. Share it privately with the intended person; the code is displayed only when issued.',
          )}
        </p>
        <form
          className="flex flex-wrap items-end gap-3"
          onSubmit={(event) => {
            const { days } = values(event)
            void run('auth/admin/invitations', { days: Number(days) }, (result) => {
              if (result.invite && result.expiresAt)
                setIssued({ id: result.id, invite: result.invite, expiresAt: result.expiresAt })
            })
          }}
        >
          <label className={ui.label}>
            {t('有效期（天）', 'Valid for (days)')}
            <Input name="days" type="number" min={1} max={30} step={1} defaultValue={7} required />
          </label>
          <Send disabled={!!issued}>{t('签发邀请码', 'Issue invitation')}</Send>
        </form>
        {issued && (
          <Alert>
            <div className="grid gap-2">
              <strong>
                {t(
                  '请保存邀请码；关闭本页后不能再查看。',
                  'Save this code. It will not be shown again after you leave.',
                )}
              </strong>
              <code className="select-all break-all">{issued.invite}</code>
              <small>
                {t('到期', 'Expires')} {stamp(issued.expiresAt)}
              </small>
              <div className={ui.group}>
                <Copy value={issued.invite} />
                <AdminButton onClick={() => setIssued(undefined)}>{t('隐藏邀请码', 'Hide code')}</AdminButton>
              </div>
            </div>
          </Alert>
        )}
      </section>
      <section className={ui.section}>
        <div className={ui.row}>
          <h2 className="text-lg font-bold">{t('最近签发', 'Recently issued')}</h2>
          <AdminButton onClick={list.reload}>{t('刷新', 'Refresh')}</AdminButton>
        </div>
        {list.error ? (
          <Retry {...list} />
        ) : !list.value ? (
          <Busy />
        ) : list.value.items.length === 0 ? (
          <Empty />
        ) : (
          <>
            {list.value.total > list.value.items.length && (
              <p className={ui.note}>
                {t(
                  `共 ${list.value.total} 条，仅显示最近 ${list.value.items.length} 条。`,
                  `Showing the latest ${list.value.items.length} of ${list.value.total} records.`,
                )}
              </p>
            )}
            <Table
              columns={[
                t('记录编号', 'Record ID'),
                t('签发时间', 'Issued'),
                t('到期时间', 'Expires'),
                t('状态', 'Status'),
                t('操作', 'Action'),
              ]}
              rows={list.value.items.map((row) => {
                const available = !row.revokedAt && !row.usedAt && row.expiresAt > Date.now()
                return [
                  <code>{row.id}</code>,
                  stamp(row.createdAt),
                  stamp(row.expiresAt),
                  row.revokedAt
                    ? t('已撤销', 'Revoked')
                    : row.usedAt
                      ? t('已使用', 'Used')
                      : available
                        ? t('可使用', 'Available')
                        : t('已到期', 'Expired'),
                  !available ? (
                    '—'
                  ) : revoke === row.id ? (
                    <div className={ui.group}>
                      <AdminButton
                        disabled={busy}
                        onClick={() =>
                          void run('auth/admin/invitations/revoke', { id: row.id }, () => {
                            setRevoke('')
                            // A revoked code should not stay visible or be copied as if still usable.
                            setIssued((current) => (current?.id === row.id ? undefined : current))
                            notify(t('邀请码已撤销', 'Invitation revoked'))
                          })
                        }
                      >
                        {t('确认撤销', 'Confirm revoke')}
                      </AdminButton>
                      <AdminButton disabled={busy} onClick={() => setRevoke('')}>
                        {t('取消', 'Cancel')}
                      </AdminButton>
                    </div>
                  ) : (
                    <AdminButton onClick={() => setRevoke(row.id)}>
                      {t('撤销邀请码', 'Revoke invitation')}
                    </AdminButton>
                  ),
                ]
              })}
            />
          </>
        )}
      </section>
    </div>
  )
}
