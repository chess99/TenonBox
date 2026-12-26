import { allModules, validateModules } from './contracts/modules.ts'
import { projectModules, validateProjectDependencies } from './contracts/project.ts'
import { surfaceVisible, type Surfaces } from './contracts/site-presentation.ts'
import config from './product.json' with { type: 'json' }

// 仅放入前后端都允许公开的配置。
type Pair = [string, string]
export type ProductConfig = { brand: string; brandZh: string; home: string; launchDirectory?: boolean; supportEmail?: string
  /** 可选的单商品买断站。价格只用于首次初始化目录，后续以后台报价为准。 */
  lifetime?: { id: string; name: string; price: number; regular?: number }
  paymentChannels?: string[]
  emailOtp?: boolean
  selfServiceDeletion?: boolean
  externalApp?: { home: string[]; pricing: string[]; privacy: string[]; terms: string[] }
  features: string[]; blocks?: string[]; launchTestimonial?: { author: string; quote: string[] }; launchCopy?: { title: string[]; summary: string[] } }
export const product: ProductConfig = config
export type Feature = 'ai' | 'billing' | 'content' | 'showcase' | 'affiliate' | 'support' | 'agents'
export const enabled = (feature: string) => Object.hasOwn(projectModules, feature) || product.features.includes(feature)

const homeFeatures: Record<string, string | undefined> = {
  '/welcome': undefined, '/docs': undefined, '/create': 'ai', '/blog': 'content', '/pricing': 'billing',
}

export function validateProduct(config: ProductConfig) {
  validateModules(config.features)
  validateProjectDependencies(projectModules, allModules, config.features)
  if (typeof config.home !== 'string' || !Object.hasOwn(homeFeatures, config.home)) throw Error('请选择有效的首页路径')
  if (config.launchDirectory !== undefined && typeof config.launchDirectory !== 'boolean') throw Error('launchDirectory 必须为布尔值')
  if ([config.brand, config.brandZh].some(name => typeof name !== 'string' || name.length > 64 || /[\x00-\x1f\x7f<>]/.test(name)) || !config.brand.trim())
    throw Error('请填写品牌名称，品牌与中文别名各限 64 个字符，使用纯文本')
  const copy = config.launchCopy
  if (copy !== undefined && (!copy || ![copy.title, copy.summary].every(value => {
    return Array.isArray(value) && value.length === 2 && value.every(v => typeof v === 'string' && v.trim() && v.length <= 300)
  }))) throw Error('首页标题和简介均需提供中文、英文两项，每项最多 300 字符')
  if (config.blocks !== undefined && (!Array.isArray(config.blocks) || config.blocks.some(k => !['story', 'workflow', 'faq'].includes(k)) ||
    new Set(config.blocks).size !== config.blocks.length)) throw Error('首页区块需从 story、workflow、faq 中选择且不能重复')
}

export function homePath(site: Partial<Surfaces>) {
  const feature = homeFeatures[product.home]
  return (!feature || enabled(feature)) && surfaceVisible(product.home, site) ? product.home : '/welcome'
}

export function landingCopy(showcaseVisible = true): { title: Pair; summary: Pair } {
  const directory = product.launchDirectory && enabled('showcase') && showcaseVisible
  if (product.launchCopy && product.launchCopy.title?.length === 2 && product.launchCopy.summary?.length === 2)
    return { title: [product.launchCopy.title[0], product.launchCopy.title[1]], summary: [product.launchCopy.summary[0], product.launchCopy.summary[1]] }
  if (directory) return {
    title: ['发现下一件好作品。', 'Find your next discovery.'],
    summary: ['浏览经编辑审核的独立项目，也为自己的作品找到一席之地。', 'Explore independent projects reviewed by an editor, or submit one of your own.'],
  }
  if (enabled('billing') && product.lifetime) return {
    title: [product.lifetime.name, product.lifetime.name],
    summary: ['一次购买，永久使用。', 'One payment for lifetime access.'],
  }
  if (enabled('billing')) return {
    title: ['选合适的方案，按自己的节奏开始。', 'Start with the plan that fits.'],
    summary: ['先看价格和使用期限，再决定是否购买。订单与积分明细都留在你的账户里。', 'See prices and terms before you buy. Your account keeps your orders and credit history together.'],
  }
  return {
    title: ['从你的账户开始。', 'Start with your account.'],
    summary: ['在一个地方管理个人资料、登录方式和通知。', 'Manage your profile, sign-in details and notifications in one place.'],
  }
}
