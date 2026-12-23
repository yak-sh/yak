// yak-front's runtime entry; everything a test reaches is in @yaks/platform/front.
import { type Lent, serve } from '@yaks/platform/front'
import type { FrontEnv } from '@yaks/platform/front'

export default {
  fetch: (req: Request, env: FrontEnv, ctx: Lent) => serve(req, env, ctx),
}
