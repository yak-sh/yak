// yak-letters: the directory's `letters` worker (@yaks/directory/letters). It
// holds no key; the kernel's `Mail` and `Texts` entrypoints send what it
// composes.
import { letters } from '@yaks/directory/letters'
import type { Namespace } from '@yaks/durable-object/door'
import { handed, type Handing } from '@yaks/mail/handed'
import { handed as texted, type Handing as Texts } from '@yaks/phone/handed'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { type Bindings, caught } from '@yaks/workerd/defects'
import { observed } from '../defects-runtime.ts'
import { childrenOf } from '../machine.ts'

type Env = Bindings & {
  STORE: Namespace
  MAIL: Handing
  TEXTS: Texts
  CF_VERSION_METADATA?: { id: string }
}

let worker = letters<Env>((env) => ({
  children: childrenOf(env.STORE),
  headers: { 'x-yak-kernel': '1', 'x-store': PLATFORM_STORE },
  query: '/query?trusted=1',
  version: env.CF_VERSION_METADATA?.id,
  host: {
    senders: { platform: handed(env.MAIL) },
    texters: { platform: texted(env.TEXTS) },
    report: (error) => caught(error, { request: 'letters' }),
  },
  report: (error, request) => caught(error, { request }),
}))

export default {
  fetch: (
    request: Request,
    env: Env,
    ctx: { waitUntil(work: Promise<unknown>): void },
  ): Promise<Response> =>
    observed(env, 'letters', () => worker.fetch(request, env, ctx)),
}
