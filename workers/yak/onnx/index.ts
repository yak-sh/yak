import { Container } from '@cloudflare/containers'
import type { Bucket } from '@yaks/blob'
import { admitted, photoRequests, resized } from '@yaks/face/admit'
import type { Fetch } from '@yaks/face/client'
import { PHOTO_SIDE } from '@yaks/face/protocol'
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
  override fetch: Fetch

  constructor(ctx: ConstructorParameters<typeof Container<Env>>[0], env: Env) {
    super(ctx, env)
    this.fetch = admitted(resized((request) => super.fetch(request), {
      limit: IMAGE_INPUT_LIMIT,
      stream: (body) => transformImage(body, PHOTO_SIDE, env.IMAGES),
      remote: (source) => remoteImage(source, PHOTO_SIDE),
    }))
  }
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    // An active object can keep serving the previous version during deploy.
    // Resolve references before crossing that boundary so it receives bytes.
    return photoRequests(
      (key) => env.BLOBS.get(key),
      (request) => env.INFERENCE.getByName('inference').fetch(request),
    )(request)
  },
}
