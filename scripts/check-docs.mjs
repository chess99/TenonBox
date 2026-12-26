// 发布前核对仓库内的文档链接。网页路由另由双语浏览器验收。
import { globSync, existsSync, readFileSync } from 'node:fs'
import { dirname, resolve, relative, isAbsolute, sep } from 'node:path'
import { fromMarkdown } from 'mdast-util-from-markdown'

const files = globSync(['*.md','docs/**/*.md','skills/**/*.md'])
const cwd = process.cwd()
const headings = new Map(), links = []
const title = n => n.value ?? (n.children ?? []).map(title).join('')
function visit(n, file, anchors) {
  if (n.type === 'heading') {
    const key = title(n).toLowerCase().replace(/[^\p{L}\p{N}\p{M}\s_-]/gu,'').replaceAll(' ','-')
    let id = key
    for (let i = 1; anchors.has(id); i++) id = key + '-' + i
    anchors.add(id)
  }
  if (['link','image','definition'].includes(n.type) && !/^(?:[a-z]+:|\/\/)/i.test(n.url))
    links.push({ file, line:n.position.start.line, url:n.url })
  for (const child of n.children ?? []) visit(child,file,anchors)
}
for (const file of files) {
  const anchors = new Set()
  headings.set(resolve(file), anchors)
  visit(fromMarkdown(readFileSync(file,'utf8')),file,anchors)
}
const broken = []
for (const {file,line,url} of links) {
  const [path, hash] = url.split('#')
  const target = path ? resolve(dirname(file),decodeURIComponent(path)) : resolve(file)
  const name = relative(cwd,target)
  if (name === '..' || name.startsWith('..'+sep) || isAbsolute(name) || !existsSync(target) ||
      hash && headings.has(target) && !headings.get(target).has(decodeURIComponent(hash))) {
    broken.push(file+':'+line+' → '+url)
  }
}
if (broken.length) {
  console.error(broken.join('\n'))
  process.exitCode = 1
}
console.log(files.length+' 份文档，'+links.length+' 个仓库内链接，'+broken.length+' 个无效链接')
