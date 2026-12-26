# Cloudflare Email 和 R2

站点所有者可在「管理后台 → 服务配置」分别授权发信和文件存储。两个连接各自选账户、换密钥和断开。可以继续用 Resend，也可以只连接 R2。Cloudflare 的控制台授权与前台用户的 Google、GitHub 登录相互独立。

## 准备

授权面板默认关闭。要让站点所有者在后台连接资源，请同时设置 `TENON_SETTINGS_ENABLED=true` 和 `TENON_CLOUDFLARE_ADMIN=true`。通过部署平台配置的 D1、R2、Email 绑定、Cloudflare Email REST 凭据和 Resend 都可以独立使用。

关闭 `TENON_CLOUDFLARE_ADMIN` 会隐藏面板、拒绝管理和回调请求，并停止使用数据库里的 Cloudflare 授权。已保存的密文仍会保留。永久停用前请先迁移已有文件、安排替代发信通道，在面板断开连接，并在 Cloudflare 核实授权已经撤销。

按[凭据管理](settings.md)设置 HTTPS 站点地址、已验证的所有者邮箱、账户密码和加密主密钥。只有已设置密码的站点所有者能打开此页。登录与发信配置应保留可恢复的部署方案，以免邮件不可用时失去后台访问权限。

### 使用自有 OAuth 客户端

1. 在 [Cloudflare OAuth clients](https://dash.cloudflare.com/?to=/:account/oauth-clients) 新建客户端。自用可保持私有。选择 Authorization Code，登记对应服务的完整回调地址，把下方域名替换为部署域名。回调不带语言前缀。
   - `https://example.com/api/admin/cloudflare-email/callback`
   - `https://example.com/api/admin/cloudflare-r2/callback`
2. 在部署环境设置 `CLOUDFLARE_OAUTH_CLIENT_ID` 和 `CLOUDFLARE_OAUTH_CLIENT_SECRET`。默认使用 `client_secret_basic`。若客户端注册为 `client_secret_post`，同步设置 `CLOUDFLARE_OAUTH_AUTH_METHOD=client_secret_post`。公共客户端可省略密钥并使用 `none`。这三种方式都发送 S256 PKCE 挑战。
3. 在 Cloudflare 选择所用服务的权限，两个服务共用客户端时将各自特有的范围设为可选。各服务分别请求下表的权限及 `offline_access`。请按账户实际提供的 [OAuth scopes](https://developers.cloudflare.com/api/resources/iam/subresources/oauth_scopes/methods/list/) 核对名称，部署覆盖项用空格分隔。若账户无对应 OAuth 权限，可用下方手动凭据。无需授予创建其他 API 令牌的权限。

| 服务 | 默认请求 | 部署覆盖项 |
| --- | --- | --- |
| Email | `account-settings.read zone.read email-sending.read email-sending.write` | `CLOUDFLARE_EMAIL_SCOPES` |
| R2 | `account-settings.read workers-r2.read workers-r2.write` | `CLOUDFLARE_R2_SCOPES` |

4. 在服务卡片点「授权连接」，验证当前密码后去 Cloudflare 授权。回站后选择账户和资源，确认后启用。账户和资源列表只从授权会话读取。取消或超时不会覆盖已保存的连接。离线令牌用于服务端按需续期，服务商未发放刷新令牌时请检查离线授权。更换 OAuth 客户端后需要重新授权。

### 使用已有授权服务

如果有自己运营或获准使用的兼容授权服务，可单独设置 `TENON_CLOUDFLARE_CONNECT_URL` 为其 HTTPS 原点。不设默认第三方地址。指定自有 OAuth 客户端时优先直连。

- 中转服务通过 `/api/connect/cloudflare/start` 接收站点域名、名称、语言、回调地址及随机 state。R2 另传 `service=r2`。中转服务负责授权、资源选择、最小权限凭据签发和一次性 code。
- 服务端通过 `POST /api/connect/cloudflare/exchange` 提交 code 和原 redirect_uri。Email 返回 `account_id`、`api_token`、`sender_email`。R2 返回 `endpoint`、`bucket_name`、`access_key`、`secret_key`，可附 `upload_path` 和 `domain`。返回结果通过本地校验后整组保存。请确保服务可信且在服务端限制登记过的回调地址。
- 手动配置同样只保存所选服务的完整凭据组。R2 使用桶级对象读写密钥，端点限 Cloudflare R2 的标准、美国、欧盟或 FedRAMP 区域。其他 S3 兼容端点继续用部署配置。

## 发信验收

在 [Email Sending](https://dash.cloudflare.com/?to=/:account/email-service/sending) 开通发信与域名验证。请核对 DNS 和套餐限制，特别是能否向未预先验证的收件人发信。Email Routing 负责收信转发，不能替代发信服务。直接授权时选择已启用的发信域，填写地址或 `Studio <noreply@example.com>`。如已部署 `EMAIL_FROM`，该地址优先。回复地址沿用 `EMAIL_REPLY_TO` 或公开支持邮箱。

保存后新邮件使用 Cloudflare。点「发送测试邮件」只向已验证的所有者发送一封测试信。服务端检查渠道的投递或排队结果，再到收件箱检查显示名、正文和回复地址。正式上线前用获准的外部测试邮箱验证验证码、找回密码与工单通知。手动 REST 部署可设置 `CLOUDFLARE_EMAIL_ACCOUNT_ID`、`CLOUDFLARE_EMAIL_API_TOKEN`、`EMAIL_FROM` 和 `EMAIL_PROVIDER=cloudflare`。

若已固定其他 `EMAIL_PROVIDER`、设置 Cloudflare REST 凭据或绑定 `EMAIL`，相应部署配置优先。断开后台连接会恢复部署配置及原有的 Resend 可用性，不会删除 Resend 密钥。

## R2 验收与迁移

- 直接授权可选择默认管辖区的已有桶，或明确确认后创建私有桶。默认目录为 `uploads`。读写测试在目录内的 `checks/` 下写入随机文本，读取核对后删除。若清理失败，请检查删除权限和残留对象。
- 作品默认通过本站鉴权读取。对开放了域名的桶，直连时须选择已启用的公开域名，持有链接的人可直接读取作品。手动与中转方式由管理员确认桶的公开状态，留空域名不会关闭桶的外部访问权限。
- 仅直连且没有启用公开域名的桶可选择同时存放站点文件。文件位于上传目录下的 `site/journal/`、`site/avatars/` 和 `site/tickets/`。每次写入前重新检查域名状态。不要给此桶开放公网访问或绑定公开代理，这会直接暴露已存文件。未勾选时，站点文件继续使用原来的存储。
- 已配置的 S3 作品端点和上传代理优先。站点文件已经使用 `MEDIA_S3_*` 或 Worker 桶绑定时，后台不能接管这些文件。按需移除对应部署设置前先完成迁移。
- 切换桶、目录和公开域名不会搬迁、重写或删除既有对象。先暂停写入，独立备份并复制对象，保持相对路径和已发布的域名可用，核对文件摘要与访问权限。切换后从不同账户验证作品预览和下载、私有附件隔离及文章发布。数据库备份不包含对象字节。

## 授权保护与排错

授权会话有效期为 10 分钟，与服务、原始站点、当前所有者、密码版本、登录会话和浏览器 Cookie 绑定。回调先消费 state，再由本站服务器换取令牌。授权后选择资源也有时间限制。临时凭据不进入数据库备份。长期连接按服务加密保存，审计只记录操作类型和操作者。请在网关和 APM 中屏蔽回调查询参数和请求体。

遇到拒绝授权、权限不足、站点地址不匹配或过期，先核对回调、权限和账户，再从原卡片重新发起。断开直连时会尝试撤销刷新令牌，若撤销失败或使用静态凭据，仍需在 Cloudflare 撤销不再使用的授权。重复请求、超时或切换连接后，先从后台确认当前配置再重试。创建过的桶和已有文件均需单独管理。

官方参考：[客户端注册](https://developers.cloudflare.com/fundamentals/oauth/create-an-oauth-client/)、[OAuth 端点](https://developers.cloudflare.com/fundamentals/oauth/integrate-with-cloudflare/)、[Email REST API](https://developers.cloudflare.com/email-service/api/send-emails/rest-api/)、[R2 API 密钥](https://developers.cloudflare.com/r2/api/tokens/)。
