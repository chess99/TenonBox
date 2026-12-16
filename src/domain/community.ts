import { settings } from "./catalog.ts"
import { grant } from "./credits.ts"
import { check, day, log, mine, owned, requireItem } from "./model.ts"
import type { Context, DomainState, User } from "./model.ts"
import { int, operation, str } from "./operation.ts"

const id = str()
const amount = int()
const body = str(4000)
const code = () => crypto.randomUUID().replaceAll("-", "").toUpperCase()

function openTicket(s: DomainState, user: User, id: string, operator: boolean) {
  const ticket = requireItem(s.tickets.find(t => t.id === id && (t.userId === user.id || operator)))
  check(ticket.status === "open", "工单已关闭", 409)
  return ticket
}

function handleTicket(s: DomainState, { user, now, machine }: Context & { user: User },
                      input: { id: string; body?: string }, operator: boolean) {
  const ticket = openTicket(s, user, input.id, operator || (!machine && user.role === "admin"))
  if (input.body !== undefined) {
    ticket.messages.push({ userId: user.id, createdAt: now, body: input.body })
    log(s, ticket.userId, now, "工单有新回复", ticket.userId === user.id ? undefined : "客服回复")
  } else {
    ticket.status = "closed"
    log(s, ticket.userId, now, "工单已关闭", "服务状态更新")
  }
}

export const community = [
  operation("system", "system.signup", "初始化用户权益", {}, { ref: str() }, (s, { user, now }, a) => {
    check(user, "缺少新用户", 401)
    check(!s.referrals.some(r => r.userId === user.id), "已发放注册权益", 409)
    const parent = s.referrals.find(r => r.code === a.ref?.toUpperCase())
    s.referrals.unshift({ ...owned(user.id, now), code: code().slice(0, 16), invitedBy: parent?.userId })
    const { signupCredits, signupDays } = settings(s)
    if (signupCredits) {
      grant(s, user.id, now, signupCredits, "注册赠送", now + signupDays * day)
      log(s, user.id, now, `已收到 ${signupCredits} 点新用户积分，有效期 ${signupDays} 天`, "欢迎加入")
    } else log(s, user.id, now, "已完成注册")
  }),
  operation("admin", "credits.grant", "为指定用户发放积分", { userId: id, amount },
    { reason: str(200), days: int(3650) }, (s, { now, users }, a) => {
      const user = requireItem(users.find(u => u.id === a.userId))
      grant(s, user.id, now, a.amount, a.reason ?? "管理员发放", a.days ? now + a.days * day : undefined)
      log(s, user.id, now, `管理员发放了 ${a.amount} 点积分`, "积分到账")
    }),
  operation("user", "notification.read", "全部通知标为已读", {}, {}, (s, { user }) => {
    for (const note of mine(s.outbox, user.id)) note.read = true
  }),
  operation("admin", "post.publish", "发布或编辑文章", { title: str(200), body: str(50000), slug: str(120) },
    { id, category: { ...str(40), minLength: 0 } }, (s, { user, now }, a) => {
      const slug = a.slug.toLowerCase()
      check(/^[a-z0-9\p{Script=Han}]+(?:-[a-z0-9\p{Script=Han}]+)*$/u.test(slug), "请使用文字、数字和连字符组成文章路径")
      check(!s.posts.some(p => p.slug === slug && p.id !== a.id), "文章路径已存在", 409)
      const owner = a.id ? requireItem(s.posts.find(p => p.id === a.id)) : owned(user.id, now)
      const post = { ...owner, title: a.title, body: a.body, slug, category: a.category || undefined, updatedAt: now }
      s.posts = [post, ...s.posts.filter(p => p.id !== post.id)]
      log(s, user.id, now, `发布文章《${a.title}》`)
      return { id: post.id, ...(post.category && { category: post.category }) }
    }),
  operation("admin", "post.remove", "移除文章", { id }, {}, (s, { user, now }, a) => {
    const post = requireItem(s.posts.find(p => p.id === a.id))
    s.posts = s.posts.filter(p => p !== post)
    log(s, user.id, now, `移除文章《${post.title}》`)
  }),
  operation("user", "ticket.open", "提交工单", { subject: str(200), body }, {}, (s, { user, now }, a) => {
    const row = {
      ...owned(user.id, now), subject: a.subject, status: "open" as const,
      messages: [{ userId: user.id, createdAt: now, body: a.body }],
    }
    s.tickets.unshift(row)
    s.events.push({ eventType: "ticket.open", userId: user.id, aggregateId: row.id, occurredAt: now })
    log(s, user.id, now, "已提交工单")
    return { id: row.id }
  }),
  operation("user", "ticket.reply", "回复工单", { id, body }, {}, (s, c, a) => handleTicket(s, c, a, false)),
  operation("user", "ticket.close", "关闭工单", { id }, {}, (s, c, a) => handleTicket(s, c, a, false)),
  operation("admin", "ticket.respond", "客服回复指定工单", { id, body }, {}, (s, c, a) => handleTicket(s, c, a, true)),
  operation("admin", "ticket.resolve", "客服关闭指定工单", { id }, {}, (s, c, a) => handleTicket(s, c, a, true)),
]
