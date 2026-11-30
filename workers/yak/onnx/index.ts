import { Container } from '@cloudflare/containers'
import type { Bucket } from '@yaks/blob'
import { withPhoto } from '@yaks/face/protocol'

type Env = {
  BLOBS: Pick<Bucket, 'get'>
  INFERENCE: {
    getByName(name: string): { fetch(request: Request): Promise<Response> }
  }
}

export class Inference extends Container<Env> {
  override defaultPort = 8080
  override sleepAfter = '30s'
  override enableInternet = false
}

export default {
  fetch(request: Request, env: Env): Promise<Response> {
    return withPhoto(
      (key) => env.BLOBS.get(key),
      (request) => env.INFERENCE.getByName('inference').fetch(request),
    )(request)
  },
}
