import type { Extension } from '../../platform/db/migrations.ts'

export default {
  migrations: [
    {
      id: '0004_redeem_campaign', name: '兑换活动', reversible: false,
      check: { table: 'redeem_codes', column: 'campaign_id' },
      sql: ['ALTER TABLE redeem_codes ADD COLUMN campaign_id TEXT REFERENCES redeem_campaigns(id)'],
    },
    {
      id: '0005_stripe_refund', name: 'Stripe 全额退款凭据', reversible: false,
      check: { table: 'orders', column: 'stripe_refund_json' },
      sql: ['ALTER TABLE orders ADD COLUMN stripe_refund_json TEXT'],
    },
    { // 启动时先按当前方言创建新表；登记版本，以区分升级前的备份和损坏的新备份。
      id: '0006_trial_invitations', name: '账户试用邀请', reversible: false,
      check: { table: 'trial_invitations', column: 'issued_by' }, sql: [],
    },
    { id:'0060_subscription_binding', name:'渠道订阅绑定',reversible:false,
      check:{table:'subscriptions',column:'provider_binding_json'},sql:['ALTER TABLE subscriptions ADD COLUMN provider_binding_json TEXT'] },
    { id:'0061_promotions',name:'订单促销规则',reversible:false,check:{table:'promotions',column:'basis_points'},sql:[] },
    { id:'0062_order_promotion',name:'订单优惠快照',reversible:false,check:{table:'orders',column:'promotion_json'},sql:['ALTER TABLE orders ADD COLUMN promotion_json TEXT'] },
    {id:'0070_code_pause', name:'单码停用', reversible:false, check:{table:'redeem_codes',column:'disabled_at'},
      sql:['ALTER TABLE redeem_codes ADD COLUMN disabled_at BIGINT']},
    {id:'0071_claim_expiry', name:'兑换积分单独到期', reversible:false, check:{table:'redeem_codes',column:'credit_days'},
      sql:['ALTER TABLE redeem_codes ADD COLUMN credit_days INTEGER']},
    {id:'0072_claim_rights', name:'单笔兑换权益凭据', reversible:false, check:{table:'redeem_claims',column:'rights_json'},
      sql:['ALTER TABLE redeem_claims ADD COLUMN rights_json TEXT']},
    {id:'0073_member_segments', name:'会员时段起点', reversible:false, check:{table:'memberships',column:'starts_at'},
      sql:['ALTER TABLE memberships ADD COLUMN starts_at BIGINT']},
    { id: '0110_wallet_balances', name: '工作区账本余额', reversible: false,
      check: { table: 'credit_balances', column: 'balance' }, sql: [] },
  ],
  derivedTables: ['credit_balances'],
  sqlite: [
    `CREATE INDEX IF NOT EXISTS orders_partner_status ON orders(json_extract(commission_json, '$.userId'), status)`,
    `CREATE TRIGGER IF NOT EXISTS wallet_insert AFTER INSERT ON credit_ledger BEGIN
      INSERT INTO credit_balances(workspace_id,balance) VALUES(NEW.workspace_id,NEW.amount)
      ON CONFLICT(workspace_id) DO UPDATE SET balance=balance+NEW.amount;
    END`,
    `CREATE TRIGGER IF NOT EXISTS wallet_delete AFTER DELETE ON credit_ledger BEGIN
      UPDATE credit_balances SET balance=balance-OLD.amount WHERE workspace_id=OLD.workspace_id;
    END`,
    `CREATE TRIGGER IF NOT EXISTS wallet_update AFTER UPDATE OF amount, workspace_id ON credit_ledger BEGIN
      UPDATE credit_balances SET balance=balance-OLD.amount WHERE workspace_id=OLD.workspace_id;
      INSERT INTO credit_balances(workspace_id,balance) VALUES(NEW.workspace_id,NEW.amount)
      ON CONFLICT(workspace_id) DO UPDATE SET balance=balance+NEW.amount;
    END`,
  ],
  postgres: [
    `CREATE INDEX IF NOT EXISTS orders_partner_status ON orders((commission_json::jsonb ->> 'userId'), status)`,
    `CREATE OR REPLACE FUNCTION sync_wallet_balance() RETURNS trigger LANGUAGE plpgsql AS $
    BEGIN
      IF TG_OP <> 'INSERT' THEN
        UPDATE credit_balances SET balance=balance-OLD.amount WHERE workspace_id=OLD.workspace_id;
      END IF;
      IF TG_OP <> 'DELETE' THEN
        INSERT INTO credit_balances(workspace_id,balance) VALUES(NEW.workspace_id,NEW.amount)
        ON CONFLICT(workspace_id) DO UPDATE SET balance=credit_balances.balance+NEW.amount;
      END IF;
      RETURN NULL;
    END
    $`,
    `CREATE OR REPLACE TRIGGER wallet_change AFTER INSERT OR DELETE OR UPDATE OF amount, workspace_id
      ON credit_ledger FOR EACH ROW EXECUTE FUNCTION sync_wallet_balance()`,
  ],
  invalidReferences: [
    'SELECT 1 FROM redeem_codes c WHERE used_count<>(SELECT COUNT(*) FROM redeem_claims r WHERE r.code=c.code)',
    `SELECT 1 FROM trial_invitations t WHERE t.member_days NOT BETWEEN 1 AND 30 OR t.credits<1
      OR (t.status='invited' AND (t.accepted_at IS NOT NULL OR t.revoked_at IS NOT NULL))
      OR (t.status='active' AND (t.accepted_at IS NULL OR t.expires_at IS NULL OR t.revoked_at IS NOT NULL))
      OR (t.status='revoked' AND (t.revoked_at IS NULL OR t.revoked_by IS NULL OR t.recovered IS NULL OR t.recovered<0))
      OR (t.accepted_at IS NOT NULL AND NOT EXISTS (SELECT 1 FROM credit_batches b
        WHERE b.id=t.id AND b.workspace_id=t.workspace_id AND b.user_id=t.user_id AND b.order_id IS NULL))`,
    `SELECT 1 FROM redeem_claims r JOIN redeem_codes c ON c.code=r.code
      WHERE r.rights_json IS NOT NULL AND (
        NOT EXISTS(SELECT 1 FROM credit_batches b WHERE b.id=json_extract(r.rights_json,'$.grantId')
          AND r.user_id=b.user_id AND r.workspace_id=b.workspace_id AND b.order_id IS NULL)
        OR (c.plan_id IS NOT NULL AND NOT EXISTS(SELECT 1 FROM memberships m
          WHERE m.id=json_extract(r.rights_json,'$.grantId') AND m.user_id=r.user_id AND m.workspace_id=r.workspace_id
          AND m.plan_id=c.plan_id AND m.source='code' AND m.starts_at IS NOT NULL))
        OR (json_extract(r.rights_json,'$.revokedAt') IS NOT NULL AND
          (json_type(r.rights_json,'$.recovered') IS NOT 'integer' OR json_extract(r.rights_json,'$.recovered')<0
          OR json_type(r.rights_json,'$.removedMs') IS NOT 'integer' OR json_extract(r.rights_json,'$.removedMs')<0)))`,
    `SELECT 1 FROM redeem_campaign_claims g JOIN redeem_codes c ON c.code=g.code
      JOIN redeem_campaigns campaign ON campaign.id=g.campaign_id
      WHERE c.campaign_id IS NULL OR c.campaign_id<>g.campaign_id OR campaign.policy<>'once'
      OR NOT EXISTS (SELECT 1 FROM redeem_claims r WHERE r.code=g.code AND r.user_id=g.user_id)`,
    `SELECT 1 FROM redeem_claims r JOIN redeem_codes c ON c.code=r.code
      JOIN redeem_campaigns campaign ON campaign.id=c.campaign_id
      WHERE campaign.policy='once' AND NOT EXISTS (SELECT 1 FROM redeem_campaign_claims g
        WHERE g.campaign_id=campaign.id AND g.code=r.code AND g.user_id=r.user_id)`,
    'SELECT 1 FROM credit_batches b JOIN orders o ON b.order_id=o.id WHERE b.workspace_id<>o.workspace_id',
    'SELECT 1 FROM orders o JOIN subscriptions s ON o.subscription_id=s.id WHERE s.workspace_id<>o.workspace_id',
    "SELECT 1 FROM orders o WHERE commission_json IS NOT NULL AND NOT EXISTS (SELECT 1 FROM users u WHERE u.id=json_extract(o.commission_json,'$.userId'))",
  ],
} satisfies Extension
