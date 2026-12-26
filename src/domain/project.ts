import type { TenonModule } from './module.ts'
import { check, owned } from './model.ts'
import { int, operation, str } from './operation.ts'
import { enabled, product } from '../product.ts'
import { consume } from '../modules/billing/domain/credits.ts'
import { membership } from '../modules/billing/domain/catalog.ts'
import { edgeLimit, profileLimit, profilePrice, type ImageProfile } from '../site/profiles.ts'

type StoredProfile = ImageProfile & {userId: string; createdAt: number}
export type ProjectState = { imageProfiles?: StoredProfile[] }

export const projectDomain: TenonModule[] = [{
  name: 'image-profiles',
  queries: [
    operation('user', 'imageProfile.list', '读取我的图片导出预设', {}, {}, () => ({}),
      {read:true, browserOnly:true, outputSchema:{
        type:'object', required:['items'], properties:{items:{type:'array',items:{
          type:'object', additionalProperties:false, required:['id','name','format','quality','maxEdge'],
          properties:{id:{type:'string'},name:str(40),format:str(4,['webp','jpeg']),quality:int(100),maxEdge:int(edgeLimit,0)},
        }}},
      }}),
  ],
  actions: [
    operation('user', 'imageProfile.save', '保存图片导出预设', {
      name:str(40), format:str(4,['webp','jpeg']), quality:int(100), maxEdge:int(edgeLimit,0), expectedCost:int(1000,0),
    }, {}, (state, {user,now}, input) => {
      const profiles = state.imageProfiles
      check(profiles, '未读取导出预设', 500)
      check(!/[\x00-\x1f\x7f]/.test(input.name), '请填写有效的预设名称')
      check(!profiles.some(p => p.name === input.name), '预设名称已存在', 409)
      check(profiles.length < profileLimit, '预设已满，请先删除一项', 409)
      const cost = profilePrice()
      check(cost === input.expectedCost, '保存费用已变化，请刷新页面', 409)
      if (enabled('billing') && product.lifetime) {
        check(state.lifetimeOrder?.status === 'paid' || membership(state, user.id, now)?.status === 'active' ||
          state.trials?.some(t => t.userId === user.id && t.status === 'active' && t.expiresAt! > now),
          '请先开通会员', 403)
      }
      const row: StoredProfile = {...owned(user.id, now), name:input.name,
        format:input.format === 'jpeg' ? 'jpeg' : 'webp', quality:input.quality, maxEdge:input.maxEdge}
      if (cost) consume(state, user.id, now, cost, row.id)
      profiles.push(row)
      return {id:row.id, cost}
    }, {browserOnly:true,outputSchema:{
      type:'object', required:['id','cost'], properties:{id:{type:'string'},cost:int(1000,0)},
    }}),
    operation('user', 'imageProfile.remove', '删除本人的导出预设', {id:str()}, {}, (state, {user}, {id}) => {
      const profiles = state.imageProfiles
      const index = profiles?.findIndex(p => p.userId === user.id && p.id === id)
      check(profiles && index !== undefined && index >= 0, '找不到导出预设', 404)
      profiles.splice(index,1)
      return {id}
    }, {browserOnly:true,outputSchema:{type:'object',required:['id'],properties:{id:{type:'string'}}}}),
  ],
}]
