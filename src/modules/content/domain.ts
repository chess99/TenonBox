import { posts } from "./domain/posts.ts"
import { operation, str } from '../../domain/operation.ts'
import { page, read } from '../../domain/query.ts'
import type { TenonModule } from '../../domain/module.ts'

const queries = [
  operation("user", "post.list", "查询已发布的文章摘要", {}, { ...page, category: str(40) }, (_s, _ctx, a) => a, read),
]

export default {
  name: 'content',
  actions: posts, queries,
} satisfies TenonModule
