import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { tmpdir } from 'node:os'
import { parseProjectModules, validateProjectDependencies } from '../contracts/project.ts'
import { generateSchema } from '../../scripts/generate-schema.mjs'
import { workerDiagnostics } from '../../scripts/check-worker.mjs'

function project(t:TestContext) {
  const root = mkdtempSync(join(tmpdir(), 'tenon-architecture-'))
  t.after(() => rmSync(root, {recursive:true,force:true}))
  function put(file:string, value:string) {
    const path = join(root,file)
    mkdirSync(dirname(path), {recursive:true})
    writeFileSync(path, value)
  }
  return {root, put, read:(file:string) => readFileSync(join(root,file),'utf8')}
}

test('项目清单拒绝缺失依赖、循环和无效声明，允许自有模块互相引用', () => {
  const spec = { version: 1, tables: [], operations: [], routes: [], deps: ['billing'] }
  const reviews = { ...spec, deps: ['products'] }
  const project = parseProjectModules({ reviews, products: spec })
  assert.doesNotThrow(() => validateProjectDependencies(project, ['billing'], ['billing']))
  assert.throws(() => validateProjectDependencies(project, ['billing'], []), /products 依赖 billing/)
  assert.throws(() => validateProjectDependencies(project, ['reviews'], ['billing']), /重名/)
  assert.throws(() => parseProjectModules({ reviews, products: { ...spec, deps: ['reviews'] } }), /依赖存在环/)
  assert.throws(() => parseProjectModules({ reviews: { ...spec, deps: ['billing','billing'] } }), /依赖重复/)
  assert.throws(() => parseProjectModules({ reviews: { ...spec, publicPages: [{ path: '/reviews' }] } }), /无效项目模块/)
})

test('Worker 类型边界能发现依赖间接引入的 Node 全局，局部变量和普通属性合法', t => {
  const {root,put} = project(t)
  put('tsconfig.worker.json',JSON.stringify({
    compilerOptions:{types:[], target:'ES2023',module:'ESNext',moduleResolution:'Bundler',skipLibCheck:true},
    include:['src'],
  }))
  put('node_modules/@types/node/index.d.ts', 'declare const process: {env:object}; declare const Buffer:{from(v:string):object}')
  put('src/app.ts', [
    '/// <reference types="node" />',
    'export const data = Buffer.from("x")',
    'export const same = {process}',
    'export const read = (process: {env:string}) => process.env',
    'export const plain = {Buffer: 1}.Buffer',
  ].join('\n'))
  const errors = workerDiagnostics(root)
  assert.deepEqual(errors.map(d => d.code),[95001,95001],JSON.stringify(errors.map(d=>d.messageText)))
})

test('方言生成递归解析相对路径和别名，检查嵌套漂移，拒绝覆盖手写文件或跨目录写入', t => {
  const {root,put,read} = project(t)
  const db = 'src/platform/db/'
  put(db+'schema.sqlite.ts', "export * from './core.sqlite.ts'\nexport * from './project.sqlite.ts'")
  put(db+'core.sqlite.ts','export {}')
  put('src/platform/identity/sqlite.ts','export {}')
  put(db+'project.sqlite.ts', "export * from './notes/note.sqlite.ts'")
  put(db+'notes/note.sqlite.ts', "export * from '@/platform/db/notes/detail.sqlite.ts'\nexport const example = \"from './guide.sqlite.ts'\"")
  put(db+'notes/detail.sqlite.ts', "import { text } from '../columns.sqlite.ts'\nexport const name = text('name')")
  generateSchema(root)
  assert.match(read(db+'notes/note.pg.ts'), /detail\.pg\.ts/)
  assert.match(read(db+'notes/note.pg.ts'), /guide\.sqlite\.ts/)
  assert.match(read(db+'notes/detail.pg.ts'), /columns\.pg\.ts/)
  generateSchema(root,true)
  put(db+'notes/detail.sqlite.ts','export const changed = true')
  assert.throws(() => generateSchema(root,true), /detail\.pg\.ts/)
  put(db+'notes/detail.pg.ts','export const manual = true')
  assert.throws(() => generateSchema(root), /拒绝覆盖/)
  assert.equal(read(db+'notes/detail.pg.ts'),'export const manual = true')
  put(db+'project.sqlite.ts',"export * from '../../../outside.sqlite.ts'")
  assert.throws(() => generateSchema(root), /越出/)
})
