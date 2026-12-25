import type { Extension } from '../../platform/db/migrations.ts'

export default {
  migrations: [
    {
      id: '0003_approvals_user_id', name: '按令牌回填审批所属用户', reversible: false,
      check: { table: 'approvals', column: 'user_id' },
      sql: [
        'ALTER TABLE approvals ADD COLUMN user_id TEXT REFERENCES users(id)',
        'UPDATE approvals SET user_id=(SELECT user_id FROM agent_tokens WHERE id=approvals.agent_id)',
      ],
    },
    {id:'0034a_service_principal',name:'独立服务主体与凭据使用信息',reversible:false,
      check:{table:'agent_tokens',column:'service_account_id'},sql:[
        'ALTER TABLE agent_tokens ADD COLUMN service_account_id TEXT REFERENCES service_accounts(id)',
        'ALTER TABLE agent_tokens ADD COLUMN key_prefix TEXT','ALTER TABLE agent_tokens ADD COLUMN last_used_at BIGINT']},
    {id:'0040_service_credentials',name:'服务账户凭据版本',reversible:false,
      check:{table:'agent_tokens',column:'credential_version'},sql:['ALTER TABLE agent_tokens ADD COLUMN credential_version INTEGER']},
  ],
  invalidReferences: [
    'SELECT 1 FROM agent_tokens t JOIN service_accounts p ON p.id=t.service_account_id WHERE t.user_id<>p.sponsor_id OR t.credential_version IS NULL',
    'SELECT 1 FROM approvals a JOIN agent_tokens t ON a.agent_id=t.id WHERE a.user_id<>t.user_id OR a.workspace_id<>t.workspace_id',
  ],
} satisfies Extension
