// The directory's `account` worker (@yaks/host `workers`): what it owes the
// domains its spaces buy and connect (./domains-effects.ts) and the connections
// they keep (./connections-effects.ts), and what signing up, paying, support
// and chat owe, which its host does (./relay.ts). A registrar, a payments
// provider or a connected service that answers slowly holds up nothing else it
// owes.
import type { Load } from '@yaks/host'
import type { Config, Plug } from '@yaks/host/config'
import { type Rung, rung, type Working } from '@yaks/durable-object/rung'
import type { Lent as Domains } from './domains-effects.ts'
import { type Relay, relayed } from './relay.ts'
import {
  BINDING_EFFECTS,
  type Lent as Connections,
  VAULT_EFFECTS,
} from './connections-effects.ts'

let domains: Plug = { use: '@yaks/domains', facets: ['vocab', 'effects'] }
let connections: Plug = {
  use: '@yaks/connections',
  facets: ['vocab', 'effects'],
}
let RELAYED = [
  'sign_up',
  'operator_funds',
  'issue_plan_invoice',
  'reward_referral',
  'badge_referral_update',
  'app_feedback',
  'support_reply',
  'support_title',
  'chat_dm_arrived',
  'chat_linked',
]
let GUESTS = ['attribute_writes']
let directory: Plug = {
  use: '@yaks/directory',
  facets: ['vocab', 'effects'],
  words: [...BINDING_EFFECTS, ...VAULT_EFFECTS, ...RELAYED],
}
let identity: Plug = {
  use: '@yaks/identity',
  facets: ['vocab', 'effects'],
  words: GUESTS,
}

/** What the directory leaves to it (./staffed.ts). */
export let workers: Config['workers'] = {
  account: {
    plugins: ['@yaks/domains', '@yaks/connections', {
      ...directory,
      words: [...BINDING_EFFECTS, ...VAULT_EFFECTS],
    }],
  },
}

// What it has the code of. The directory deploys first, so an effect is here,
// live, before the directory leaves it to this worker.
let able: Config['workers'] = {
  account: {
    plugins: ['@yaks/domains', '@yaks/connections', directory, identity],
  },
}

let facets: Record<string, () => Promise<unknown>> = {
  '@yaks/domains/vocab': () => import('@yaks/domains/vocab'),
  '@yaks/domains/effects': () => import('./domains-effects.ts'),
  '@yaks/connections/vocab': () => import('@yaks/connections/vocab'),
  '@yaks/connections/effects': () => import('./connections-effects.ts'),
  '@yaks/directory/vocab': () => import('./vocab.ts'),
  '@yaks/directory/effects': async () => {
    let { declared } = await import('./connections-effects.ts')
    return {
      effects: (_host: unknown, lent: Connections & { relay: Relay }) => ({
        ...declared(lent),
        ...relayed(lent.relay, RELAYED),
      }),
    }
  },
  '@yaks/identity/vocab': () => import('@yaks/identity/vocab'),
  '@yaks/identity/effects': () =>
    Promise.resolve({
      effects: (_host: unknown, { relay }: { relay: Relay }) =>
        relayed(relay, GUESTS),
    }),
}
let load: Load =
  (async (plugin: string, facet: string) =>
    await facets[`${plugin}/${facet}`]?.() ?? null) as Load

/** The `account` Worker, given its environment and what its effects are
 * lent. */
export let accountWorker = <Env extends object>(
  given: (
    env: Env,
  ) => Omit<Rung, 'options'> & Required<Domains & Connections> & {
    relay: Relay
  },
): Working<Env> =>
  rung(
    'account',
    {
      stacks: {
        directory: {
          plugins: [domains, connections, directory, identity],
          workers: able,
        },
      },
    },
    load,
    (env) => {
      let { domains, connections, relay, ...rest } = given(env)
      return {
        ...rest,
        options: (_plugin, said) => ({ ...said, domains, connections, relay }),
      }
    },
  )
