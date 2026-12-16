import type { Fulfillment } from "./fulfillment.ts"
import { log } from "./model.ts"

export const submission: Fulfillment = {
  id: "submission",
  paid(s, order, now) {
    const entry = s.submissions.find(e => e.orderId === order.id)
    if (!entry) return
    entry.status = "pending"
    log(s, order.userId, now, "展示申请已提交审核", "支付成功")
  },
  refunded(s, order, now) {
    const entry = s.submissions.find(e => e.orderId === order.id)
    if (!entry) return
    entry.status = "rejected"
    log(s, order.userId, now, "展示申请已退回并退款", "退款完成")
  },
}
