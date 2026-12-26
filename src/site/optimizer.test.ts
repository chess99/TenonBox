import { test } from 'node:test'
import assert from 'node:assert/strict'
import { fitSize, imageType, maxFileSize, openImage } from './optimizer.ts'

test('保持原图比例，不放大小图，竖图和极窄图至少保留一个像素', () => {
  assert.deepEqual(fitSize(300,200,0),{width:300,height:200})
  assert.deepEqual(fitSize(300,200,1200),{width:300,height:200})
  assert.deepEqual(fitSize(300,600,400),{width:200,height:400})
  assert.deepEqual(fitSize(8192,1,5),{width:5,height:1})
})

test('图片类型来自内容，拒绝动画、空文件、伪造扩展名和超限输入',async()=>{
  assert.equal(imageType(Uint8Array.of(0xff,0xd8,0xff,0xe0)),'jpeg')
  assert.equal(imageType(new TextEncoder().encode('RIFF0000WEBPVP8 ')),'webp')
  assert.equal(imageType(new TextEncoder().encode('RIFF0000WEBPVP8X0000\x02')),undefined)
  assert.equal(imageType(Uint8Array.of(137,80,78,71,13,10,26,10,0,0,0,0,97,99,84,76,0,0,0,0)),undefined)
  await assert.rejects(openImage(new File(['<svg/>'],'bad.jpg',{type:'image/jpeg'})),/format/)
  await assert.rejects(openImage(new File([],'empty.png')),/size/)
  await assert.rejects(openImage(new File([new ArrayBuffer(maxFileSize+1)],'big.webp')),/size/)
})
