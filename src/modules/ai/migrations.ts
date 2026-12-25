import type { Extension } from '../../platform/db/migrations.ts'

export default {
  migrations: [
    {
      id: '0007_ai_progress', name: '异步生成恢复进度', reversible: false,
      check: { table: 'tasks', column: 'progress' },
      sql: ['ALTER TABLE tasks ADD COLUMN next_poll_at BIGINT',
        'ALTER TABLE tasks ADD COLUMN progress TEXT',
        "UPDATE tasks SET progress='legacy_inflight' WHERE status='pending' AND prediction_id IS NOT NULL AND polling_at IS NOT NULL"],
    },
    { id: '0030_chat_stream', name: '对话模型', reversible: false,
      check: { table: 'tasks', column: 'chat_model' },
      sql: ['ALTER TABLE tasks ADD COLUMN chat_model TEXT'] },
  ],
  invalidReferences: [
    'SELECT 1 FROM task_holds h JOIN tasks t ON h.task_id=t.id JOIN credit_batches b ON h.batch_id=b.id WHERE t.workspace_id<>b.workspace_id',
    'SELECT 1 FROM tasks t WHERE cost<>(SELECT COALESCE(SUM(amount),0) FROM task_holds h WHERE h.task_id=t.id)',
  ],
} satisfies Extension
