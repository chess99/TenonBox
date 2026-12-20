---
name: tenon-project-kickoff
description: 从 TenonBox 生成并定制独立站点；用于选预设、裁剪模块、换品牌和完成首跑。
---

# tenon-project-kickoff

1. 读根 AGENTS.md、docs/presets.md 和 docs/cli.md。列出用户旅程、目标部署和明确不需要的模块。
2. 用 `node cli/tenonbox.mjs create <空目录> --preset <名称> --database <目标>` 生成独立目录；品牌和非密钥能力在产品配置，密钥只留在环境。
3. 在目标目录运行 `npm ci`、`npm run check:arch`、`npm run typecheck`、`npm test`、`npm run build` 和浏览器核心用例。实际打开英中入口分别走一次核心流程。
4. 验收交付记录预设、启停模块、运行环境、可重现步骤及未接通的真实第三方。不开真实交易、不发布，除非用户明确授权。
