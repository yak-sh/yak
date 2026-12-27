// What this Worker lends the directory's effects it runs for yak-upkeep
// (./directory-relay.ts), by plugin: its bucket and its providers' keys. Each is
// reached as it is first used.
import type { Lent as Platform } from '@yaks/platform/effects'
import type { Lent as Replay } from '@yaks/replay/effects'
import { r2RawObjects } from '@yaks/platform/bucket'
import type { Stored } from './facets/store.ts'
import { anybodys } from '@yaks/platform/bots'
import { site } from '@yaks/platform/host'
import { observer } from '@yaks/workerd/defects'

let rows = async (at: Stored) =>
  (await import('@yaks/directory/work')).inStore(at.graph)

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
        anthropic: anthropic({
          key: key('ANTHROPIC_API_KEY'),
          observe: observer(),
        }),
        openai: openai({
          key: key('OPENAI_OPERATOR_API_KEY'),
          observe: observer(),
        }),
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

let loans: Record<string, (at: Stored) => object> = {
  '@yaks/platform': platform,
  '@yaks/replay': replay,
}

/** What `plugin` is lent in the directory `at`. */
export let directoryLoansOf = (plugin: string, at: Stored): object =>
  loans[plugin]?.(at) ?? {}
