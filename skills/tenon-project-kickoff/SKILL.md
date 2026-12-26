---
name: tenon-project-kickoff
description: 从 TenonBox 源码启动 SaaS，设置首页、品牌、业务功能和本地沙盒。
---

# 立项和首跑

直接在克隆或 Fork 得到的仓库根目录工作。先读 [开发约定](../../AGENTS.md)、[产品配置](../../docs/product.md) 和现有 `src/product.json`。保留已有业务的配置和数据。

## 本机启动

使用 Node.js 22.22+（22 LTS）或 24.12+。开发沙盒默认使用本机 SQLite 和模拟服务，首位注册者获得管理员权限。使用独立的 `TENON_DATA_DIR` 隔离各次验收。

```sh
npm ci
npm run doctor
npm run dev
```

## 定制

1. 修改 `src/product.json` 的 `brand` 和 `brandZh`。从 `src/site/Home.tsx` 和 `src/site/content.ts` 直接改首页。检查 `src/site/catalog.ts` 的默认价格与赠点，替换 `public/` 中的图标和分享图。后台已保存的名称可以覆盖默认值。按[替换清单](../../docs/product.md#换掉图片工具)检查自有导航、帮助、路由和页面测试。
2. 按业务保留 `features`。只做会员与客服可使用 `["billing","support"]`。创作、付费投稿和推广都需要计费。修改开关会保留数据库表及历史记录。上线前核对原订单、订阅、授权与未完成的任务。
3. 页面路由放在 `src/routes/`，现有业务直接在 `src/modules/` 迭代。新增业务可参考[评价模块](../../docs/product.md#自有业务模块)。密钥只放在服务端。
4. 重启开发服务，检查英文 `/`、中文 `/zh/` 和实际业务入口。用合成账户验证注册、登录、首个业务动作和管理员操作。在桌面和手机宽度切换语言与明暗主题。

按 [验证手册](../../docs/testing.md) 运行相关验收。上线前按 [配置检查](../../docs/operations.md) 和 [部署指南](../../docs/deployment.md) 核对运行时及外部服务。交付时列出已启用功能、复现命令、测试结果与未联调的真实服务。
