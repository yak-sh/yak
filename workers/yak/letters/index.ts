// yak-letters: the `letters` worker of the directory, of every app's store and
// of every space's Operator
// (@yaks/directory/letters). It holds no key: the kernel's `Mail` and `Texts`
// entrypoints send what it composes for the directory, and `AppLetters` what it
// composes for an app, from that app's address and counted to its space, and
// `SpaceLetters` what it composes for an Operator.
import { letters } from '@yaks/directory/letters'
import type { Namespace } from '@yaks/durable-object/door'
import type { Rung } from '@yaks/durable-object/rung'
import { handed, type Handing } from '@yaks/mail/handed'
import { handed as texted, type Handing as Texts } from '@yaks/phone/handed'
import type { AppAbout } from '@yaks/platform/app-letters'
import {
  handed as ofApp,
  type Handing as Apps,
} from '@yaks/store/app-letters-handed'
import {
  handed as ofSpace,
  type Handing as Spaces,
} from '@yaks/store/space-letters-handed'
import { PLATFORM_STORE } from '@yaks/platform/names'
import { type Bindings, caught } from '@yaks/workerd/defects'
import { observed } from '../defects-runtime.ts'
import { stacksOf } from '@yaks/platform/hosted-children'

type Env = Bindings & {
  STORE: Namespace
  BUILDER: Namespace
  MAIL: Handing
  TEXTS: Texts
  APP_LETTERS: Apps
  SPACE_LETTERS: Spaces
  APEX?: string
  CF_VERSION_METADATA?: { id: string }
}

let report = (error: unknown) => caught(error, { request: 'letters' })

let worker = letters<Env>((env) => ({
  children: stacksOf(env),
  headers: { 'x-yak-kernel': '1', 'x-store': PLATFORM_STORE },
  query: '/query?trusted=1',
  version: env.CF_VERSION_METADATA?.id,
  host: {
    senders: { platform: handed(env.MAIL) },
    texters: { platform: texted(env.TEXTS) },
    report,
  },
  of: ({ kind, name, about }): ReturnType<NonNullable<Rung['of']>> => {
    if (kind == 'space') {
      return {
        headers: { 'x-yak-kernel': '1', 'x-space-eid': name },
        host: { ...ofSpace(env.SPACE_LETTERS, name).host, report },
      }
    }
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
