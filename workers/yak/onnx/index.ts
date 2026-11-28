import { Container } from '@cloudflare/containers'

type Env = {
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
    return env.INFERENCE.getByName('inference').fetch(request)
  },
}
