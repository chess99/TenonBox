// 首页文案和搜索摘要共用一份双语内容，中文在前。
const headline = [['图片压缩，', 'Smaller images.'], ['轻松一点。', 'Faster pages.']] as const
export const home = {
  headline,
  title: [headline.map(line=>line[0]).join(''), headline.map(line=>line[1]).join(' ')],
  description: [
    '压缩照片、调整尺寸、转换 WebP 或 JPEG。先看清每一处细节，再下载满意的版本。全程在你的浏览器中完成。',
    'Compress, resize, and convert images to WebP or JPEG. Compare the result before you download, all in your browser.',
  ],
} as const

export const sample = {
  original: '/sample/coast.jpg',
  optimized: '/sample/coast.webp',
  originalBytes: 329238,
  optimizedBytes: 220872,
  width: 1200,
  height: 800,
  alt: ['一辆橙色露营车行驶在海岸公路上', 'An orange camper on a winding coastal road'],
} as const
