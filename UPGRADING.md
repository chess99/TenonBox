# 接收上游更新

复制模板后，业务仓库独立演进。保留所用的模板提交或版本号，按需采用修复。先读发布说明，确认涉及的模块、运行环境、配置项、迁移和验证方法。

## 使用 0.5.0

从新仓库和空数据库开始，直接修改应用源码。早期生成项目可对照业务改动迁入新目录。旧版分发清单、基线和原地升级命令已移除。0.5.0 没有为早期实验库提供自动转换，勿把未验证的旧库绑定到新站。

从候选版更新的站点如果使用了后台 Cloudflare 连接，请在切换前按[授权指南](docs/cloudflare-connect.md)配置专用开关。独立前台改为读取 [AccessSnapshot](src/modules/billing/contracts/access.ts) 中的 `checkouts` 数组和 `entitlement`。收银台回跳只接受配置中的本站路径。

## 永久会员赠送

计费模块升级到 `billing.v2`，允许永久赠送的 `memberships.expires_at` 为空。所有使用旧版表结构的站点都需要先迁移，即使当前未销售买断商品。旧会员记录的期限保持不变。

Node 按下方数据库变更流程运行 `npm run db -- migrate`。已有 `billing.v1` 的 D1 站点用 `npm run db -- d1-upgrade billing 2 migrations/0002_lifetime_gifts.sql` 生成增量 SQL，文件序号按本站历史调整。新库直接使用当前建库脚本。SQLite 和 D1 会重建会员表，迁移前请备份并检查自定义索引和触发器。首次永久赠送前先核对所有读写实例均已升级，旧版应用无法识别无到期日的赠送。

独立前台以 `entitlement === 'lifetime'` 判断永久权益。赠送会员可以没有订单，`membership.expiresAt` 为空时不显示日期。接口示例见[兑换和赠送](docs/commerce.md#兑换和赠送)。

## 访问令牌的默认范围

应用新版页面可见性规则时，已启用 `agents` 的站点默认仅允许管理员使用令牌。若站点提供个人 API，包括由运营人员使用的个人凭据，请在升级时同时将 `src/product.json` 的 `personalApiKeys` 设为 `true`，再用测试账户核对签发、使用和撤销。未开启此选项时，非管理员的现有令牌和待审批请求会停止工作。无需迁移数据库。

## 选择修复

首次设置上游时，先用 `git remote -v` 核对远程仓库。直接克隆原仓库且还没有自己远端时，可把现有 `origin` 改名为 `upstream`，再添加自己的 `origin`。已 Fork 或使用 GitHub Template 的项目可以直接添加 `upstream`。

```sh
git remote add upstream https://github.com/chess99/TenonBox.git
git fetch upstream
git log --oneline HEAD..upstream/main
git show <commit>
```

已有 `upstream` 时跳过添加步骤。用 GitHub Template 创建的仓库可能没有共同提交。此时可在上游的两个版本之间查看差异，再结合业务代码决定如何合入。

```sh
git diff <old-version> <new-version> -- src/modules/billing
git cherry-pick <commit>
```

合入前先保存本地修改。一个修复可能依赖较早的表定义、消息或配置。检查相关提交，按原先顺序处理。冲突时保留自己的业务意图，尤其是价格、权限、域名和商户配置。需要放弃尚未完成的拣选时，先确认没有想保留的冲突处理结果，再执行 `git cherry-pick --abort`。

## 数据库变更

1. 记录运行版本、已部署的环境变量版本和当前表结构。备份数据库与文件桶，在全新的隔离环境恢复并核对工作区、订单、积分与附件。
2. 合入变更后执行 `npm ci`、`npm run check:arch`、`npm run typecheck` 和相关测试。若修改表定义，先用 `npm run db:generate` 同步方言并审阅差异。
3. Node 以相同目标配置运行 `npm run db -- status` 与 `npm run db -- migrate --dry-run`。检查 `pendingMigrations` 和逐版 SQL。生产 D1 按[部署说明](docs/databases.md#d1-部署)使用版本化文件。Hyperdrive 在主库迁移。
4. 演练升级和回退。涉及不可逆变更时先停写，确认快照和回放方案可用再实施。正式迁移完成后检查版本，重启实例并用不同权限账户复核。
5. 逐一核对渠道回执和在途任务。恢复旧快照可能丢失刚收到的回执和幂等记录，需与渠道账目核对后再恢复收款。

只有旧程序明确可读取新结构时才可以单独回退代码。否则使用与快照匹配的程序、凭据和文件版本。暂停新购只控制新订单，不能替代数据库停写。
