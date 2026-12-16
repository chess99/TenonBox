import config from './product.json' with { type: 'json' }

// 仅放入前后端都允许公开的配置。
export const product: { brand: string; brandZh: string; home: string; preset: string; features: string[] } = config
export type Feature = 'ai' | 'billing' | 'content' | 'showcase' | 'affiliate' | 'support' | 'agents'
export const enabled = (feature: Feature) => product.features.includes(feature)
