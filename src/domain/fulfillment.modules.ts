import type { Feature } from "../product.ts"
import { subscription } from "./subscription.ts"
import { credits } from "./credits.ts"
import { submission } from "./showcase.ts"
import { commission } from "./affiliate.ts"

// 订阅先确定账期，积分批次沿用该账期的结束时间。
export function builtins(enabled: (feature: Feature) => boolean) {
  return [
    ...(enabled("billing") ? [subscription, credits] : []),
    ...(enabled("showcase") ? [submission] : []),
    ...(enabled("affiliate") ? [commission] : []),
  ]
}
