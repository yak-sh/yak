// yak-letters: the `letters` worker of the directory and of every app's store
// (@yaks/directory/letters). It holds no key: the kernel's `Mail` and `Texts`
// entrypoints send what it composes for the directory, and `AppLetters` what it
// composes for an app, from that app's address and counted to its space.
import { letters } from '@yaks/directory/letters'
import type { Namespace } from '@yaks/durable-object/door'
import { handed, type Handing } from '@yaks/mail/handed'
import { handed as texted, type Handing as Texts } from '@yaks/phone/handed'
import type { AppAbout } from '@yaks/platform/app-letters'
import {
  handed as ofApp,
  type Handing as Apps,
} from '@yaks/platform/app-letters-handed'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { type Bindings, caught } from '@yaks/workerd/defects'
import { observed } from '../defects-runtime.ts'
import { childrenOf } from '../machine.ts'

type Env = Bindings & {
  STORE: Namespace
  MAIL: Handing
  TEXTS: Texts
  APP_LETTERS: Apps
  APEX?: string
  CF_VERSION_METADATA?: { id: string }
}

let report = (error: unknown) => caught(error, { request: 'letters' })

let worker = letters<Env>((env) => ({
  children: childrenOf(env.STORE),
  headers: { 'x-yak-kernel': '1', 'x-store': PLATFORM_STORE },
  query: '/query?trusted=1',
  version: env.CF_VERSION_METADATA?.id,
  host: {
    senders: { platform: handed(env.MAIL) },
    texters: { platform: texted(env.TEXTS) },
    report,
  },
  of: ({ kind, name, about }) => {
    if (kind != 'app') return
    let { host, options } = ofApp(env.APP_LETTERS, about as AppAbout, env.APEX)
    return {
      headers: { 'x-yak-kernel': '1', 'x-store': name },
      host: { ...host, report },
      options,
    }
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
