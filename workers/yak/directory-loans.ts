// What this Worker lends the directory's plugins beside the store itself, by
// plugin: its bucket, its zone and its providers' keys. Each is reached as it is
// first used, not as the directory wakes.
import type { Lent as Platform } from '@yaks/platform/effects'
import type { Lent as Replay } from '@yaks/replay/effects'
import { r2RawObjects } from '@yaks/platform/bucket'
import type { Lent as Git } from '@yaks/git/effects'
import { gitRuns } from '@yaks/release/git-runs'
import type { Stored } from './graph.ts'
import { lentStore } from './machine.ts'
import { meta } from './speaks.ts'
import { domainWork } from './domain-work.ts'
import { kills, pages, seats, trash, upkeep } from './upkeep.ts'
import { type Env, hasStore } from './env.ts'
import { anybodys } from '@yaks/platform/bots'
import { site } from '@yaks/platform/host'

let rows = async (at: Stored) =>
  (await import('./facets/directory-work.ts')).inStore(at)

let platform = (at: Stored): Platform => ({
  letters: {
    // The store's graph is made after its plugins are lent their options.
    get graph() {
      return at.graph
    },
    site: site(at.env),
    anybodys,
    code: async (person) =>
      await (await import('@yaks/member/referral'))
        .codeOf(await rows(at), person),
    unsubscribe: async (person) => {
      let secret = at.env.SESSION_SECRET
      if (!secret) throw new Error('member letters need SESSION_SECRET')
      let { unsubscribeLink } = await import('@yaks/directory/letter-links')
      return await unsubscribeLink(at.env, secret, person)
    },
  },
  // Each provider's batches open with the key its Operator conversations use.
  trials: async () => {
    let [
      { batches: anthropic },
      { batches: openai },
      { factsOf, OUTREACH },
      { agents },
      { keyed },
    ] = await Promise.all([
      import('@yaks/anthropic/batches'),
      import('@yaks/openai/batches'),
      import('./outreach.ts'),
      import('./config.ts'),
      import('./platform-keys.ts'),
    ])
    let key =
      (name: 'ANTHROPIC_API_KEY' | 'OPENAI_OPERATOR_API_KEY') => async () => {
        let held = (await keyed(at.env))[name]
        if (!held) throw new Error(`outreach trials need ${name}`)
        return held
      }
    let [first] = agents.operator
    return {
      graph: at.graph,
      facts: async (now) =>
        factsOf(await (await rows(at)).census(OUTREACH), now),
      batches: {
        anthropic: anthropic({ key: key('ANTHROPIC_API_KEY') }),
        openai: openai({ key: key('OPENAI_OPERATOR_API_KEY') }),
      },
      fallback: { provider: first.provider, model: first.model },
    }
  },
  // The same firing forgets the occurrences delivered letters counted long ago.
  refusals: async (fired) => {
    let [{ reported }, { forgotten }] = await Promise.all([
      import('./refusals.ts'),
      import('@yaks/tracker/refusals'),
    ])
    await reported(at.graph, fired)
    await forgotten(at.graph, fired)
  },
})

let replay = (at: Stored): Replay => ({
  objects: at.env.BLOBS && r2RawObjects(at.env.BLOBS),
})

let git = ({ env }: Stored): Git => {
  let { GIT_PACKS, STORE } = env
  if (!STORE) return {}
  return {
    app: gitRuns(lentStore(env), () => meta({ ...env, STORE }), {
      pack: GIT_PACKS && ((space, tip) => GIT_PACKS.refresh(space, tip)),
    }),
  }
}

let loans: Record<string, (at: Stored) => object> = {
  '@yaks/domains': ({ env }) =>
    hasStore(env) ? { domains: domainWork(env as Env) } : {},
  '@yaks/billing': ({ env }) =>
    hasStore(env) ? { upkeep: upkeep(env as Env) } : {},
  '@yaks/directory': ({ env }) => ({
    kills: kills(env as Env),
    ...env.PURGER ? { pages: pages(env as Env) } : {},
    ...hasStore(env)
      ? { trash: trash(env as Env), seats: seats(env as Env) }
      : {},
  }),
  '@yaks/release': ({ env }) => ({ scripts: env }),
  '@yaks/git': git,
  '@yaks/platform': platform,
  '@yaks/replay': replay,
}

/** What `plugin` is lent in the directory `at`. */
export let directoryLoansOf = (plugin: string, at: Stored): object =>
  loans[plugin]?.(at) ?? {}
