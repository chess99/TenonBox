# 项目生成和升级

使用 Node.js 24.12 或更新版本，CLI 使用 Node 标准库和项目内置的服务配置检测逻辑。从可信的 TenonBox 发行目录执行生成命令。目标需为空或尚未创建。

```sh
node cli/tenonbox.mjs create ../my-site --preset studio
cd ../my-site
npm ci
node cli/tenonbox.mjs doctor
npm run dev
```

可选 [五种预设](presets.md)。可通过 `--framework next` 或 `--framework start` 附加 [Next.js](next.md) 或 [TanStack Start](start.md) 的源码与独立依赖清单，两份说明均随默认项目分发。不指定时使用 studio。品牌和模块位于 `src/product.json`，该文件会被打包进浏览器，请只存公开信息。开发环境默认在本机启用沙盒。

## 修改功能

从生成项目执行。每次可以增删多个模块，支持 `--dry-run` 和 `--json`。

```sh
node cli/tenonbox.mjs add ai support --dry-run
node cli/tenonbox.mjs add ai support
node cli/tenonbox.mjs remove ai
node cli/tenonbox.mjs doctor --production --json
```

启用依赖计费的功能会自动启用 billing。移除计费前需同时移除依赖模块。无效的首页回退到 /docs。变更后重启开发服务或重新构建。doctor 检查本机 Node、锁文件、开发依赖和预设，`--production` 额外检查当前进程中的上线配置。它不读取云端密钥、不连接外部服务，也不能判断商户权限和域名是否生效。

## 上线自查范围

`doctor --production --json` 只读取本地发行文件与当前进程的变量。它不自动加载 .env，不登录数据库，不查询托管平台上的 Secrets，也不会向第三方发送测试请求。输出的 `checks` 只有检查名称、是否满足和可选的说明，不会输出变量值。

- 持久化检查识别 DATABASE_URL、TURSO_DATABASE_URL、持久化目录和已填写编号的 D1 绑定。远程 libSQL 还要求 TURSO_AUTH_TOKEN。检查通过不代表数据库可连接、目录可写、证书受信或表结构可用。
- 计费模块需要至少一组可用的服务变量。可选 Stripe、Creem、PayPal，也可单独选择支付宝或微信支付。人民币通道还需 CNY_PRICES 中至少一项有效的预设价格。测试支付模式不通过上线检查。
- 模型模块需要至少一个已配置的模型服务。OpenAI、Gemini 可以只启用文本。Replicate 需指定至少一个媒体版本并配置结果存储。fal 和 Kie 也要求结果存储。检查不会验证模型权限、费用、商户审核、媒体地址或对象存储读写。
- 启用 [后台凭据管理](settings.md) 后会检查开关值与主密钥格式，无法验证口令是否匹配已有密文。仅保存在数据库中的凭据会标为未验证，相关检查返回失败及退出码 2。请再通过已部署服务的配置状态与受控联调完成核验。

## 升级

准备可信的新发行目录，建议先提交项目改动并备份数据库。使用新版本 CLI，以下命令从新发行目录执行。也可从项目目录运行本地 CLI 并明确提供 `--source <发行目录>`，若新版本增加文件，应优先使用新版本 CLI。

```sh
node cli/tenonbox.mjs check --dir ../my-site --json
node cli/tenonbox.mjs update --dir ../my-site --dry-run
node cli/tenonbox.mjs update --dir ../my-site
```

- `check` 和 `--dry-run` 只读。机器输出中 `plan.add`、`replace`、`preserve` 和 `conflicts` 分别列出新增、替换、保留和冲突文件。成功退出码为 0，检查未通过或有冲突为 2，参数错误或执行失败为 1。
- 生成时保存 `.tenonbox.json`，记录发行版本和各文件 SHA-256。请将该文件纳入版本控制，勿手工改动。清单路径由 CLI 代码固定，禁止复制符号链接、硬链接及目录联接。仅处理明确列出的文件，跳过数据库、运行目录、.env、.dev.vars、版本库和依赖目录。请使用官方净版发行源，自定义代码和文档中不得硬编码凭据。
- 升级以文件摘要进行比较。用户独自修改的文件保持不变。双方同时修改时，整批计划暂停。先备份本地变更，再手工合并冲突，必要时让目标文件暂时与新发行版一致，执行更新后恢复已合并的修改。项目配置、清单外文件及新版删除的旧文件均不会被主动删除。
- 写入逐文件替换，最后更新指纹清单。磁盘异常中断时可能已更新部分文件，修复磁盘后重新检查并执行。升级完成后执行 `npm ci`、`npm test`、`npm run build`，按版本说明完成数据迁移和部署。CLI 不会自动下载发行包、安装依赖或修改数据库。
