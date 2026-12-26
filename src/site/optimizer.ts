import type { Output } from './profiles'

export const maxFileSize = 20_000_000
const maxPixels = 24_000_000
const longest = 8192

export type LocalImage = {
  name: string
  bytes: number
  url: string
  image: HTMLImageElement
}

export function fitSize(width: number, height: number, maxEdge: number) {
  const scale = maxEdge ? Math.min(1, maxEdge / Math.max(width, height)) : 1
  return {width: Math.max(1,Math.round(width*scale)), height: Math.max(1,Math.round(height*scale))}
}

// 不使用用户提供的扩展名或 MIME 来决定解码方式。只接受静态位图。
export function imageType(bytes: Uint8Array) {
  const matches = (offset:number, value:string) =>
    Array.from(value).every((v,i) => bytes[offset+i] === v.charCodeAt(0))
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg'
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength)
  if (matches(0, '\x89PNG\r\n\x1a\n')) {
    let at=8
    while (at+12 <= bytes.length) {
      if (matches(at+4,'acTL')) return
      if (matches(at+4,'IDAT')) return 'png'
      at += view.getUint32(at) + 12
    }
  }
  if (matches(0,'RIFF') && matches(8,'WEBP') && !(matches(12,'VP8X') && (bytes[20]&2))) return 'webp'
}

export async function openImage(file: File): Promise<LocalImage> {
  if (!file.size || file.size>maxFileSize) throw Error('size')
  const type = imageType(new Uint8Array(await file.arrayBuffer()))
  if (!type) throw Error('format')
  const url = URL.createObjectURL(file.slice(0,file.size,'image/'+type))
  try {
    const image = new Image()
    image.src = url
    await image.decode()
    const {naturalWidth:w, naturalHeight:h} = image
    if (!w || !h || w*h>maxPixels || Math.max(w,h)>longest) throw Error('dimensions')
    return {name:file.name, bytes:file.size, image, url}
  } catch (error) {
    URL.revokeObjectURL(url)
    throw error
  }
}

export async function encode(source: LocalImage, options: Output) {
  const {image} = source
  const {width, height} = fitSize(image.naturalWidth,image.naturalHeight,options.maxEdge)
  const canvas = document.createElement('canvas')
  canvas.width = width
  canvas.height = height
  const ctx = canvas.getContext('2d')
  if (!ctx) throw Error('canvas')
  if (options.format === 'jpeg') {
    ctx.fillStyle = '#fff'
    ctx.fillRect(0,0,width,height)
  }
  ctx.imageSmoothingQuality = 'high'
  ctx.drawImage(image,0,0,width,height)
  const type = 'image/'+options.format
  const blob = await new Promise<Blob | null>(resolve => canvas.toBlob(resolve, type, options.quality/100))
  canvas.width = canvas.height = 0
  if (!blob || blob.type !== type) throw Error('format')
  const base = source.name.replace(/\.[^.]+$/, '') || 'image'
  return {blob, width, height, name:base+'-optimized.'+(options.format==='webp'?'webp':'jpg')}
}
