import { useState } from 'react'
import { Link, useMatches } from '@tanstack/react-router'
import { ArrowRight, Search } from 'lucide-react'
import { enabled } from '../product'
import { Empty, useUi } from './common'
import { DocumentPage, documentPanel } from '../components/blocks/document-page'
import { Button, buttonVariants } from '../components/ui/button'
import { Input } from '../components/ui/input'

export function Help() {
  const {
    t,
    state: { sandbox, data },
  } = useUi()
  const [query, search] = useState(''),
    [active, select] = useState('')
  const articles = [
    {
      enabled: true,
      name: t('账户与安全', 'Account and security'),
      path: '/settings',
      questions: [
        [
          t('如何验证邮箱？', 'How do I verify my email?'),
          t(
            '注册后打开验证邮件中的链接，在验证页确认。邮件过期时，前往账户设置重新发送。',
            'Open the link in your verification email and confirm it. If it expires, request a fresh link in Account settings.',
          ),
        ],
        [
          t('忘记密码怎么办？', 'I forgot my password'),
          t(
            '在登录页选择找回密码，输入注册邮箱，再通过邮件链接设置至少 10 个字符的新密码。请勿把重置链接转发给他人。',
            'Choose Forgot password at login and enter your email. Follow the reset link to set a password of at least 10 characters. Keep the link private.',
          ),
        ],
      ],
    },
    // @module ai
    {
      name: t('创作与下载', 'Creating and downloading'),
      path: '/',
      enabled: enabled('ai'),
      questions: [
        [
          t('如何制作海报？', 'How do I create a poster?'),
          t(
            '在创作描述首行填写标题，下一行描述画面。选好视觉风格与画幅，检查构图后生成。切换风格时，已编辑的描述会保留。',
            'Start with your title and describe the scene below it. Choose a style and ratio, then generate. A custom description survives style changes.',
          ),
        ],
        [
          t('在哪里下载作品？', 'Where are my downloads?'),
          t(
            '进入作品库打开已完成的作品。选择下载保存文件，或选择再次编辑，将参数带回创作台。',
            'Open a completed piece in Library. Download the file or choose Remix to reopen its settings.',
          ),
        ],
        [
          t('生成与预览为什么有差别？', 'Why can results differ from previews?'),
          sandbox
            ? t(
                '本地沙盒使用内置版画、文字、旋律与动画规则演示生成。海报预览和下载使用相同的绘图规则。',
                'This sandbox demonstrates a local image, text, melody and animation engine. Poster previews and downloads use the same rendering rules.',
              )
            : t(
                '预览用于参考构图，在线生成的细节取决于所选模型和输入描述。',
                'The preview is a composition guide. Online results depend on the model and prompt.',
              ),
        ],
        [
          t('如何继续或删除对话？', 'How do I continue or delete a chat?'),
          t(
            '打开对话页，从最近对话选择记录。当前回复完成后，使用删除按钮并确认。',
            'Choose a recent chat to continue. After the latest response finishes, press Delete and confirm to remove the thread.',
          ),
        ],
      ],
    },
    // @end
    // @module billing
    {
      name: t('积分与支付', 'Credits and payments'),
      path: '/billing',
      enabled: enabled('billing'),
      questions: [
        [
          t('积分有有效期吗？', 'Do credits expire?'),
          t(
            '注册赠送的积分有效期为 ' +
              data.signupDays +
              ' 天，单次购买的积分长期有效。订阅积分按已支付周期计算。前往账单与积分查看可用余额和明细。',
            'Signup credits last ' +
              data.signupDays +
              ' days. One-time packs do not expire. Subscription credits follow the paid period. Billing shows your balance and activity.',
          ),
        ],
        // @module ai
        ...(enabled('ai')
          ? [
              [
                t('任务失败会扣积分吗？', 'What if generation fails?'),
                t(
                  '提交时先预占积分，失败后释放至原批次。若原批次在此期间过期，这些积分将无法继续使用。',
                  'Submitting reserves credits. Failure releases them to their original batch. Credits that have since expired are no longer usable.',
                ),
              ],
            ]
          : []),
        // @end
        [
          t('如何确认支付状态？', 'How do I check payment status?'),
          t(
            '以账单里的订单状态为准。若已扣款但订单仍显示待付款，请刷新页面核对，避免重复支付。联系支持时附上订单号。',
            'Check the status in Billing. If charged while the order still says pending, refresh the page before paying again. Include the order ID when contacting support.',
          ),
        ],
        [
          t('如何停止自动续费？', 'How do I stop automatic renewal?'),
          t(
            '在账单的订阅区域查看续费方式。自动续费方案提供停止按钮，手动购买的时长到期后需要重新支付。',
            'Check your renewal method under Subscription in Billing. Automatic plans have a stop button. Manual plans require another payment to extend.',
          ),
        ],
      ],
    },
    // @end
    // @module agents
    {
      name: t('账户授权与 API', 'API and access'),
      path: '/api-explorer',
      enabled: enabled('agents'),
      questions: [
        [
          t('如何创建 API 令牌？', 'How do I create an API key?'),
          t(
            '打开访问令牌页面，设置名称和有效期，仅勾选所需操作。创建后立即保存令牌，明文只展示一次。通过 Authorization 请求头使用 Bearer 认证。',
            'Open API keys, name the key, set its lifetime and select only the necessary scopes. Copy the key immediately. It is shown once. Use Bearer authentication in the Authorization header.',
          ),
        ],
        [
          t('如何预览写操作？', 'How do I preview a write?'),
          t(
            '登录后打开 API 控制台，选择操作并填写 JSON 参数。预览请求会带上 X-Preview: true。正式写入时移除预览头，并为每次独立操作指定唯一 Idempotency-Key。重试同一请求时复用原键。',
            'Sign in, choose an operation and edit its JSON in the API console. Preview sends X-Preview: true. Remove that header for writes and set a unique Idempotency-Key per operation. Reuse it for retries.',
          ),
        ],
        [
          t('MCP 请求为什么返回审批编号？', 'Why did MCP return an approval ID?'),
          t(
            '敏感操作需要管理员审批。提交后到管理后台查看待审项目，审批通过才执行。令牌撤销后，尚未执行的授权也会失效。',
            'Sensitive operations require admin approval. Review the request in Admin. Execution follows approval. Revoking a key invalidates pending permissions.',
          ),
        ],
      ],
    },
    // @end
    // @module content
    {
      name: t('内容发布', 'Publishing'),
      path: '/blog',
      enabled: enabled('content'),
      questions: [
        [
          t('如何使用 Markdown？', 'How do I use Markdown?'),
          t(
            '管理员在博客管理页新建文章，可用井号标记标题、双星号加粗，或使用反引号标记代码。仅支持 HTTPS 和站内链接，嵌入图片显示替代文字。',
            'Admins can create posts with # headings, **bold text** and backticks for code. Use HTTPS or internal links. Embedded images display their alt text.',
          ),
        ],
        [
          t('如何查找文章？', 'How do I find posts?'),
          t(
            '在博客输入关键词搜索标题和正文，再用分类缩小范围。没有结果时可清除筛选。',
            'Search the blog by title or body, then narrow results by category. Clear the filters to start over.',
          ),
        ],
      ],
    },
    // @end
    // @module showcase
    {
      name: t('项目展示', 'Projects'),
      path: '/showcase',
      enabled: enabled('showcase'),
      questions: [
        [
          t('如何提交项目？', 'How do I submit a project?'),
          t(
            '在发现页填写名称、HTTPS 网址和简介。完成支付后等待审核，通过后项目对外公开。',
            'On Explore, add a name, HTTPS URL and description. Complete payment and await review. Approved projects appear publicly.',
          ),
        ],
      ],
    },
    // @end
    // @module affiliate
    {
      name: t('邀请与提现', 'Referrals'),
      path: '/rewards',
      enabled: enabled('affiliate'),
      questions: [
        [
          t('在哪里查看佣金？', 'Where are referral earnings?'),
          t(
            '在邀请奖励中复制邀请链接、查看可提现金额并申请提现。退款可能冲减可用佣金。',
            'Open Referrals to copy your invite link, check available earnings and request a payout. Refunds may reduce the available amount.',
          ),
        ],
      ],
    },
    // @end
    // @module support
    {
      name: t('联系支持', 'Support'),
      path: '/support',
      enabled: enabled('support'),
      questions: [
        [
          t('如何追踪问题？', 'How do I follow up?'),
          t(
            '提交工单后，在我的工单展开同一主题即可追问。附上时间、订单号或错误提示，不要提供密码和令牌。',
            'Open a ticket and expand it again to follow up. Include relevant timestamps, order IDs and errors. Keep passwords and tokens private.',
          ),
        ],
      ],
    },
    // @end
  ].filter((item) => item.enabled !== false)
  const searchText = query.trim().toLowerCase()
  const current = active || articles[0].name
  const results = articles
    .map((item) => ({
      ...item,
      questions: item.questions.filter((pair) =>
        searchText ? [item.name, ...pair].join(' ').toLowerCase().includes(searchText) : item.name === current,
      ),
    }))
    .filter((item) => item.questions.length)
  return (
    <DocumentPage
      title={t('帮助中心', 'Help center')}
      action={
        enabled('support') && (
          <Link to="/support" className={buttonVariants({variant:'outline'})}>
            {t('联系支持', 'Contact support')}
          </Link>
        )
      }
    >
      <label className="relative flex items-center">
        <Search aria-hidden="true" className="pointer-events-none absolute left-3 size-[17px] text-muted-foreground"/>
        <Input aria-label={t('搜索帮助', 'Search help')} className="pl-10"
          type="search"
          placeholder={t('搜索问题、操作或关键词', 'Search questions or keywords')}
          value={query}
          onChange={(e) => search(e.target.value)}
        />
      </label>
      <div className="grid min-w-0 gap-5 min-[721px]:grid-cols-[215px_minmax(0,1fr)] min-[721px]:gap-8">
        <nav aria-label={t('帮助主题', 'Help topics')} className="flex max-w-full items-start gap-1 overflow-x-auto p-1 min-[721px]:flex-col">
          {articles.map((item) => (
            <Button variant="ghost" className="shrink-0 justify-start aria-pressed:bg-card aria-pressed:text-accent-foreground aria-pressed:shadow-paper"
              key={item.path}
              aria-pressed={!searchText && item.name === current}
              onClick={() => {
                search('')
                select(item.name)
              }}
            >
              {item.name}
            </Button>
          ))}
        </nav>
        <div className="grid min-w-0 gap-5">
          {results.map((item) => (
            <section className={documentPanel} key={item.path}>
              <h2 className="text-xl font-bold tracking-tight">{item.name}</h2>
              {item.questions.map(([q, a]) => (
                <article key={q}>
                  <h3 className="mb-2 text-base font-semibold">{q}</h3>
                  <p className="max-w-[80ch] leading-[1.85] text-muted-foreground">{a}</p>
                </article>
              ))}
              <Link to={item.path} className="inline-flex w-fit items-center gap-2 text-accent-foreground hover:underline [&_svg]:size-4">
                {item.path === '/api-explorer'
                  ? t('打开 API 控制台', 'Open API console')
                  : t('前往', 'Open ') + item.name}
                <ArrowRight />
              </Link>
            </section>
          ))}
          {!results.length && (
            <Empty>
              <Button variant="outline" onClick={() => search('')}>
                {t('未找到匹配的问题，清除搜索', 'No results. Clear search')}
              </Button>
            </Empty>
          )}
        </div>
      </div>
    </DocumentPage>
  )
}
export function Info() {
  const { t, path, en } = useUi()
  const pref=useMatches({select:m=>(m.at(-1)?.loaderData as import('../ssr.ts').RouteData | undefined)?.choices})
  const privacy = path === '/privacy',
    changes = path === '/changelog'
  const entries = changes
    ? [
        [
          t('内容与帮助', 'Publishing and help'),
          t('新增分章节的帮助中心与全文搜索。', 'New help center with chapters and full-text search.'),
        ],
        // @module content
        ...(enabled('content')
          ? [
              [
                t('文章管理', 'Articles'),
                t(
                  '文章可设置分类、预览 Markdown，并按分类和关键词浏览。',
                  'Categorize posts, preview Markdown and browse by keyword or category.',
                ),
              ],
            ]
          : []),
        // @end
        // @module agents
        ...(enabled('agents')
          ? [
              [
                t('API 控制台', 'API console'),
                t(
                  '可在浏览器里编辑请求并预览结果，查看 OpenAPI 与 MCP 调用示例。',
                  'Edit requests and preview results in the browser, with OpenAPI and MCP examples.',
                ),
              ],
            ]
          : []),
        // @end
      ]
    : privacy
      ? [
          [
            t('账户与使用记录', 'Account and usage'),
            t(
              '站点处理登录邮箱、昵称、密码验证信息、会话及操作记录，用于身份验证和提供账户服务。浏览器会保存主题、语言以及当前会话中的草稿。',
              'This site processes email, name, password verification data, sessions and activity to authenticate you and provide account services. Your browser stores theme and language choices and session drafts.',
            ),
          ],
          // @module billing
          ...(enabled('billing')
            ? [
                [
                  t('交易', 'Transactions'),
                  t(
                    '购买时站点保存订单、支付状态和积分变动。在线支付服务商会处理支付所需的交易信息。',
                    'Purchases create orders, payment records and credit activity. Online payment providers process the required transaction information.',
                  ),
                ],
              ]
            : []),
          // @end
          // @module ai
          ...(enabled('ai')
            ? [
                [
                  t('创作内容', 'Creative work'),
                  t(
                    '提交的描述、对话与结果用于完成请求和展示历史。在线模型和存储服务商可能接收相关内容。请避免提交敏感资料。',
                    'Prompts, chats and outputs support generation and history. Online model and storage providers may receive relevant content. Avoid submitting sensitive material.',
                  ),
                ],
              ]
            : []),
          // @end
          [
            t('可选服务', 'Optional services'),
            t(
              '站点启用访问统计或外部客服时，可在页脚的隐私设置中分别授权或撤销。授权保存在此浏览器。撤销将停止之后的连接，不能收回已发送的数据。',
              'If configured, analytics and external support require separate opt-in in the footer privacy settings. Your choice is saved in this browser. Revocation stops future connections and does not erase previous transfers.',
            ),
          ],
          [
            t('数据请求', 'Data requests'),
            t(
              '需要查阅、更正或删除个人资料时，请联系站点运营方并说明请求涉及的账户。',
              'To request access, correction or deletion, contact the site operator and identify the account concerned.',
            ),
          ],
        ]
      : [
          [
            t('账户使用', 'Account use'),
            t(
              '请妥善保管登录信息和访问令牌。发现异常访问时请修改密码并撤销可疑授权。',
              'Protect your login details and keys. If you notice unusual access, change your password and revoke suspicious authorizations.',
            ),
          ],
          [
            t('内容与权限', 'Content and permissions'),
            t(
              '请确保你有权提交相关内容。不得侵害他人权益、绕过访问控制、干扰服务运行或传播违法内容。',
              'Only submit material you have permission to use. Respect others’ rights and access controls. Do not disrupt services or distribute unlawful material.',
            ),
          ],
          // @module billing
          ...(enabled('billing')
            ? [
                [
                  t('购买与续费', 'Purchases and renewals'),
                  t(
                    '支付前请确认订单金额、币种、有效期与续费方式。若订单出现异常，联系运营方时提供订单号和交易时间。',
                    'Check the final price, currency, duration and renewal terms before paying. For order issues, provide the order ID and transaction time to the operator.',
                  ),
                ],
              ]
            : []),
          // @end
          // @module ai
          ...(enabled('ai')
            ? [
                [
                  t('生成内容', 'Generated outputs'),
                  t(
                    '生成结果可能包含错误，使用或发布前请核对事实、授权与适用性。',
                    'Generated material can contain errors. Check accuracy, rights and suitability before publishing or using it.',
                  ),
                ],
              ]
            : []),
          // @end
        ]
  return (
    <DocumentPage
      title={
        changes
          ? t('更新日志', 'Changelog')
          : privacy
            ? t('隐私条款', 'Privacy')
            : t('服务约定', 'Terms of service')
      }
    >
      <article className={documentPanel}>
        {privacy && <form className="grid max-w-xl gap-3 rounded-control border border-border bg-muted p-4" action="/api/acquisition/preferences" method="post" key={String(pref?.measure)+String(pref?.referral)}>
          <h2 className="text-lg font-bold">{t('本网站的来源记录','First-party signup preferences')}</h2>
          <p className="leading-relaxed text-muted-foreground">{t('开启来源统计后，网站最多保留 30 天的来源分类，用于统计新注册。只记录预设推广标签、来源类型和可用的国家代码，不保存来路网址或 IP。关闭后会清除本浏览器尚未用于注册的来源记录。','If enabled, source categories are remembered for up to 30 days for signup reports. Only recognized campaign tags, referrer category and available country code are recorded, never the referring URL or IP. Turning this off clears unconverted source data in this browser.')}</p>
          <label className="grid gap-2 text-sm font-medium">{t('注册来源统计','Signup source measurement')}<select className="w-full rounded-control border border-border bg-card px-3 py-2 text-foreground" name="measure" defaultValue={pref?.measure?'1':'0'}>
            <option value="0">{t('关闭','Off')}</option><option value="1">{t('开启','On')}</option></select></label>
          {enabled('affiliate') ? <label className="grid gap-2 text-sm font-medium">{t('保留邀请链接（30 天）','Remember invitations (30 days)')}<select className="w-full rounded-control border border-border bg-card px-3 py-2 text-foreground" name="referral" defaultValue={pref?.referral===false?'0':'1'}>
            <option value="1">{t('允许','Allow')}</option><option value="0">{t('拒绝','Block')}</option></select>
            <small>{t('只在打开含有效邀请码的链接时保存。关闭将清除待用邀请，不改变已有账户关系。','Saved only when a valid invitation is opened. Blocking clears pending invitations and does not change existing accounts.')}</small></label> : <input type="hidden" name="referral" value="0"/>}
          <input type="hidden" name="lang" value={en?'en':'zh'}/>
          <Button type="submit">{t('保存本浏览器的选择','Save for this browser')}</Button>
        </form>}
        {entries.map(([heading, text]) => (
          <section key={heading}>
            <h2 className="text-xl font-bold tracking-tight">{heading}</h2>
            <p className="max-w-[80ch] leading-[1.85] text-muted-foreground">{text}</p>
          </section>
        ))}
      </article>
      {enabled('support') && (
        <Link className="w-fit text-accent-foreground hover:underline" to="/support">
          {t('联系支持', 'Contact support')} →
        </Link>
      )}
    </DocumentPage>
  )
}
