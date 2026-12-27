// The install page (@yaks/gallery/install-page), over this Worker's sign-in,
// site chrome, payments and tools.
import { installPage } from '@yaks/gallery/install-page'
import { wake } from '@yaks/store/starting'
import { recordEvent } from './build-door.ts'
import type { Env } from './env.ts'
import { lentStore } from '@yaks/platform/hosted-children'
import { shops } from './payments.ts'
import { platformFee } from './sell.ts'
import { whoIs } from './session.ts'
import { drawn } from './site/copy.ts'
import { head } from '@yaks/site/shell'
import { call } from './tools.ts'
import { ledgerOf } from './visit.ts'

export let answer = installPage<Env>({
  whoIs: (req, env) => whoIs(req, env, () => Promise.resolve(null)),
  page: (env, { title, description, at }, main, status) =>
    drawn(head(env, title, description, at, false), main, { status }),
  shops,
  fee: (env, maker) => platformFee(env, maker),
  ledger: ledgerOf,
  wake: (env, store) => wake(lentStore(env), store, undefined, { whole: true }),
  tell: (env, space, telling) => recordEvent(env, space, telling),
  install: async (env, dir, who, args, sold) => {
    let person = who.person!
    let installed = await call(
      {
        env,
        dir,
        person,
        who: { person, via: 'session', instrument: who.via, until: who.until },
        ...sold ? { sold } : {},
      },
      'app_install',
      args,
    )
    return installed.value?.url
  },
})
