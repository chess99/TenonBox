import type { Extension } from '../../platform/db/migrations.ts'

export default {
  migrations: [
    { id: '0010a_editorial', name: '文章修订和图片', reversible: false, check: {table:'post_revisions',column:'seq'}, sql:[] },
    { id:'0100_post_categories',name:'文章分类目录',reversible:false,check:{table:'post_categories',column:'name'},sql:[] },
  ],
} satisfies Extension
