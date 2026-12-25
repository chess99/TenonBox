import { submission } from '../../domain/showcase.ts'
import { publishing } from "../../domain/showcase.ts"
import { query } from '../../domain/query.ts'
import type { TenonModule } from '../../domain/module.ts'

const actions = [
  ...publishing,
]
const queries = [
  query("submission.list", "查询投稿及审核状态", ["unpaid", "pending", "approved", "rejected", "correction", "withdrawn"]),
]

export default {
  name: 'showcase',
  actions, queries,
  fulfillment: [submission],

} satisfies TenonModule
