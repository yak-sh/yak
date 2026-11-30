import { Container } from '@cloudflare/containers'
import type { Bucket } from '@yaks/blob'
import { admitted, resized } from '@yaks/face/admit'
import { PHOTO_SIDE, withPhoto } from '@yaks/face/protocol'
import {
  IMAGE_INPUT_LIMIT,
  type Images,
  remoteImage,
  transformImage,
} from '@yaks/platform/blob-images'

type Env = {
  BLOBS: Pick<Bucket, 'get'>
  IMAGES: Images
  INFERENCE: {
    getByName(name: string): { fetch(request: Request): Promise<Response> }
  }
}

export class Inference extends Container<Env> {
  override defaultPort = 8080
  override sleepAfter = '30s'
  override enableInternet = false
  override fetch = admitted(withPhoto(
    (key) => this.env.BLOBS.get(key),
    resized((request) => super.fetch(request), {
      limit: IMAGE_INPUT_LIMIT,
      stream: (body) => transformImage(body, PHOTO_SIDE, this.env.IMAGES),
      remote: (source) => remoteImage(source, PHOTO_SIDE),
    }),
  ))
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return env.INFERENCE.getByName('inference').fetch(request)
  },
}
