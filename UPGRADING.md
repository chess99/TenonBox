# 接收上游更新

复制模板后，业务仓库独立演进。保留所用的模板提交或版本号，按需采用修复。先读发布说明，确认涉及的模块、运行环境、配置项、迁移和验证方法。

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

## 首次采用当前架构

本轮为首次对外发布前的结构调整。新项目从干净的仓库和空库开始。此前开发快照没有原地升级承诺。

| 旧开发快照 | 当前入口 |
| --- | --- |
| 项目生成、文件基线与自动合并 | 克隆源码、Git 历史和按版本记录的 SQL |
| 创作台作为默认产品 | [图片压缩示例与替换清单](docs/product.md#换掉图片工具)，默认仅启用内置计费 |
| 登录、注册以及账户和后台分区 | [双语 URL](docs/start.md)，检查邮件、OAuth 和支付回跳 |
| 在计费中管理兑换码和投稿费 | 兑换活动启用 `redeem`，投稿费由 `showcase` 的 `submission.settings` 管理 |
| 生产请求建表、顺带补齐业务数据 | 部署前显式迁移。按需执行 `npm run db -- reconcile` 和 `npm run db -- sync-owner` |
| 依赖默认空数组和后台全量列表 | 停用业务省略相关字段。权限组改用 `admin.roles`，本人订单使用公开字段投影 |
| 省略首稿审核版本、空载荷通知 | 审核必须提交 `revision`。通知只发送已识别且字段完整的 v1 事件 |

已有内部实验数据如需保留，请先按原版本导出，在隔离副本编写并验证一次性迁移。原始备份和测试数据均不应进入公开仓库。
