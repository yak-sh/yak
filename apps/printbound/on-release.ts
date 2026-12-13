// What the app makes as it is released (packages/admin/make.ts): the
// storefront's product pictures, drawn from the sample cover it shows. It runs
// on the box and is not sent, so the WebP decoder it reads the cover with is
// the workspace's, not a dependency the app's bundle compiles.
import decode from '@jsquash/webp/decode.js'
import { raster } from '@yaks/print/mockup'
import { shots } from '@yaks/print/shots'
import { SHOTS } from './site/shots.ts'

let read = async (bytes: Uint8Array) => {
  if (String.fromCharCode(...bytes.subarray(8, 12)) != 'WEBP') {
    return raster(bytes)
  }
  let img = await decode(bytes.slice().buffer)
  return {
    width: img.width,
    height: img.height,
    data: new Uint8Array(img.data.buffer),
  }
}

export default shots(Object.values(SHOTS), read)
