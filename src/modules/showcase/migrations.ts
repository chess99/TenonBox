import type { Extension } from '../../platform/db/migrations.ts'

export default {
  migrations: [
    {
      id: '0009a_submission_cover', name: '投稿内置封面', reversible: false,
      check: { table: 'submissions', column: 'cover' },
      sql: ['ALTER TABLE submissions ADD COLUMN cover TEXT'],
    },
    {
      id: '0009b_submission_review_note', name: '投稿修改意见', reversible: false,
      check: { table: 'submissions', column: 'review_note' },
      sql: ['ALTER TABLE submissions ADD COLUMN review_note TEXT'],
    },
    {
      id: '0009c_submission_review_version', name: '投稿审核版本', reversible: false,
      check: { table: 'submissions', column: 'review_version' },
      sql: ['ALTER TABLE submissions ADD COLUMN review_version INTEGER'],
    },
  ],
  invalidReferences: [
    'SELECT 1 FROM submissions s JOIN orders o ON s.order_id=o.id WHERE s.workspace_id<>o.workspace_id',
  ],
} satisfies Extension
