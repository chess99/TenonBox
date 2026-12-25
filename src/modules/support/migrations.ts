import type { Extension } from '../../platform/db/migrations.ts'

export default {
  migrations: [
    { id: '0010b_ticket_files', name: '私密工单附件', reversible: false, check: {table:'ticket_files',column:'digest'}, sql:[] },
  ],
} satisfies Extension
