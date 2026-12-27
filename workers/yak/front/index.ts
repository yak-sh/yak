// yak-front's runtime entry; everything a test reaches is in @yaks/serving/front.
import { type Lent, serve } from '@yaks/serving/front'
import type { FrontEnv } from '@yaks/serving/front'
import type { Namespace } from '@yaks/durable-object/door'
import { childrenOf } from '@yaks/platform/hosted-children'

export default {
  fetch: (
    req: Request,
    env: Omit<FrontEnv, 'STORE'> & { STORE: Namespace },
    ctx: Lent,
  ) => serve(req, { ...env, STORE: childrenOf(env.STORE) }, ctx),
}
