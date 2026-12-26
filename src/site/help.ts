import { enabled, product } from '../product'
import { profilePrice } from './profiles'

type Translate = (zh: string, en: string) => string

export function commonQuestions(t: Translate) {
  return [
    [t('我的图片会上传吗？','Are my images uploaded?'), t('不会。原图和处理后的文件都留在浏览器里。保存预设时，仅同步名称、格式、画质和尺寸上限。','No. Images never leave your browser. Saving a profile syncs just its name, format, quality and size limit.')],
    [t('怎样选择输出格式？','Which format should I choose?'),t('网页图片可优先使用 WebP。需要兼容老设备时选择 JPEG，透明区域会填充为白色。','Try WebP for the web. Choose JPEG for older devices, with white in place of transparency.')],
    [t('能恢复原图吗？','Does this replace the original?'),t('下载时会另存为新文件。压缩可能丢失细节和附加信息，请保留原始文件。','The download is a separate file. Keep the original for its full detail and metadata.')],
  ]
}

// 产品帮助和首页共用基础问答，扣费说明跟随当前站点定价。
export function productHelp(t: Translate) {
  if (!enabled('image-profiles') || product.externalApp) return []
  const price = profilePrice()
  return [{
    enabled:true,
    name:t('图片压缩','Image compression'),
    path:'/compress',
    questions:[
      ...commonQuestions(t),
      [t('如何在不同设备上使用相同设置？','How can I reuse settings across devices?'),
        t('登录后在导出设置下新建预设。换设备后登录同一账户，选择预设即可应用。',
          'Sign in and save a profile under Export settings. Sign in on another device and select that profile to apply it.')],
      [t('压缩或保存需要付费吗？','Do I pay to compress or save?'),
        price > 0 ? t('压缩和下载免费。每次保存云端预设使用 '+price+' 积分。再次应用或删除预设不扣费，删除后不会退还积分。',
          'Compressing and downloading are free. Saving a cloud profile uses '+price+' credits. Applying or deleting it is free. Deletion does not refund the credits.')
          : product.lifetime ? t('压缩和下载免费。登录并开通会员后即可保存云端预设。',
            'Compression and downloads are free. Sign in with an active membership to save cloud profiles.')
          : t('压缩、下载和保存预设均免费。保存预设需要登录。','Compression, downloads and profiles are free. Sign in to save a profile.')],
    ],
  }]
}
