import { product } from '../product.ts'
import type { InstalledUi } from './module.ts'

// 只有公开入口的业务无需提供后台菜单或面板。
export const projectUi: InstalledUi[] = [{
  feature:'image-profiles',
  navigation: product.externalApp ? [] : [[0, '/compress', '图片压缩', 'Compress']],
}]
