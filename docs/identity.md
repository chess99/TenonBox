# 认证与恢复

公开登录、注册、退出、Google/GitHub OAuth 和 Google One Tap 由 Better Auth 处理。身份、凭据及会话分表，通过 Drizzle 接入当前数据库。业务用户、订单、账本、个人工作区继续使用稳定的用户 ID。

## 站点上线

- 正式环境设置 `BETTER_AUTH_SECRET`（用密码管理器生成至少 32 字符高熵密钥）和可信站点原点 `BETTER_AUTH_URL` 或 `APP_URL`。使用 HTTPS，不含路径或查询；如同时设置两个地址，应指向同一个站点。不要用示例密钥。更换签名密钥会使已签名 Cookie 失效。
- 本机沙盒可在 loopback 使用 HTTP，在专属数据库生成沙盒签名材料。不要把生产库和沙盒共用，也不要把密钥写入公开设置。
- Google/GitHub 的环境配置或管理员凭据配置为 `GOOGLE_CLIENT_ID`、`GOOGLE_CLIENT_SECRET`、`GITHUB_CLIENT_ID`、`GITHUB_CLIENT_SECRET`。在提供方登记的回跳是 `https://你的站点/api/identity/callback/google` 或 `/github`（同一前缀）。前台从 `/api/auth/oauth/google` 或 `/api/auth/oauth/github` 进入；不会向前端返回提供方令牌，也不保留上游 access/refresh/ID token。
- Google One Tap 还需显式设置 `GOOGLE_ONE_TAP=true`；浏览器从本站领取五分钟的一次性随机挑战，将 nonce 交给 Google。本站绑定该浏览器并使用官方插件核验令牌。手机号、IP、完整 UA 不进入身份会话行。浏览器隐私/GIS 设置可能使提示不展示，可使用普通 OAuth。
- 浏览器登录不接受服务账户 Bearer 凭据。每次验权重新检查当前账户、授权及数据库会话；退出、禁用、改密与授权撤回后复读，不用旧权限缓存。站点按数据库时间窗口限制公开认证请求；改密等敏感操作有额外限制。

## 邀请和运维

默认 `TENON_REGISTRATION=open`。设为 `invite` 后，仅新建用户需要当前有效的一次性邀请码，既有用户仍可登录。邀请码和联盟推荐码不互通。第一次引导部署时，可在没有用户的专属数据库设置 `ADMIN_EMAIL` 和独立 `TENON_BOOTSTRAP_INVITE`（至少 32 个字符），仅该邮箱能使用；完成注册与邮箱验证后移除。已有站点通过已验证管理员签发或撤销邀请，有效期 1 至 30 天，明码只在签发时展示。

站点管理员可在确认本人密码后为普通密码账户改密，不能用此入口给自己、其他管理员或纯 OAuth 账户设置密码。成功后目标用户的旧会话、已有重置链接、机器令牌和待处理审批失效，审计仅记操作类型与目标 ID。管理员自己的改密使用账户设置。

## 切换与备份

切换保留原业务 ID 和已有有效密码哈希，旧会话不迁移；旧浏览器须重新登录。新结构不含旧 sessions 表或旧 users.password_hash 列。凭据只由认证表维护。新备份不含可直接登录的会话和短期验证材料。恢复保留业务关系和账户密码，恢复后应重新登录。正式环境需自行保管签名与设置加密密钥，先在隔离库做恢复演练。仅本地模拟过的第三方流程不等于已完成商户真实账号端到端验证。
