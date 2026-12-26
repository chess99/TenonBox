import { enabled, product } from '../product.ts'

export type Output = {
  format: 'webp' | 'jpeg'
  quality: number
  maxEdge: number
}

export type ImageProfile = Output & {id: string; name: string}
export const initialOutput: Output = {format:'webp', quality:65, maxEdge:0}
export const profileLimit = 100
export const edgeLimit = 8192

// 按次保存收费。关闭计费后免费，买断站由服务端校验会员权益。
export const profilePrice = () => enabled('billing') && !product.lifetime ? 10 : 0
