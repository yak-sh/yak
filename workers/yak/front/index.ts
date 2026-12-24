// yak-front's runtime entry; everything a test reaches is in @yaks/serving/front.
import { type Lent, serve } from '@yaks/serving/front'
import type { FrontEnv } from '@yaks/serving/front'

export default {
  fetch: (req: Request, env: FrontEnv, ctx: Lent) => serve(req, env, ctx),
}
