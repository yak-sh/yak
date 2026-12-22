// The providers a harness asks: those of every plugin its config names that
// exports `./provider` (@yaks/model `ProviderFacet`), lent what only this
// machine has. The harness names no provider, so a config serves exactly the
// ones it lists.

import { given, subpaths, used } from '@yaks/cli/config'
import { artifactStore } from '@yaks/blob/identify'
import type { SignIns } from '@yaks/connections'
import type { Comp } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { isNotFound, readTextFile } from '@yaks/file/io'
import type { Plug } from '@yaks/host'
import {
  accountHome,
  type Lent,
  type Model,
  ModelError,
  type ProviderFacet,
  type Runner,
} from '@yaks/model'
import { accountUsing, tokenOf } from '@yaks/session/accounts'
import { revealOf } from '@yaks/secrets'
import { cached } from '@yaks/session/usage'
import type { Harness } from './store.ts'
import { subscriptionUsing } from './subscription.ts'

/** The account a step signs in with, where the graph keeps accounts
 * (@yaks/session/accounts): the offered one the picker spawned runs use
 * chooses, weighed with the plan readings cached on this machine. The login a
 * CLI signs in with unnamed is used only where it is not withdrawn from runs,
 * so a step never falls to the operator's own `~/.claude`. */
export let accounts = (
  h: Pick<Harness, 'g'>,
  env: (name: string) => string | undefined,
  models: Readonly<Record<string, Model>> = {},
) => {
  let login = (runner: string) => accountHome(runner as Runner, env)
  let account = (using: Comp | undefined, step?: { continuing?: boolean }) =>
    using?.grade
      ? subscriptionUsing(
        h.g,
        using,
        models,
        Date.now(),
        cached,
        login,
        step?.continuing,
      )
      : accountUsing(h.g, using, Date.now(), cached, login, step?.continuing)
  let signIn = async (runner: string) => {
    let provider = identityEid('provider', [runner])
    let { home, spent } = await account({ provider })
    if (spent) throw new ModelError('limit', spent)
    return home
  }
  return h.g.vocab.comp('account') ? { account, signIn } : {}
}

/** What this machine lends its providers: `fetch`, the configured person's
 * sign-ins, the account a CLI signs in with (`accounts`), the graph's
 * artifact store and `env`. Every lender lends the same: a step another host
 * forwards here signs in as one this host runs itself does. */
export let lending = (
  h: Pick<Harness, 'person' | 'artifacts' | 'g' | 'vault'>,
  signin: Pick<SignIns, 'key' | 'refresh'>,
  fetch: typeof globalThis.fetch,
  env: (name: string) => string | undefined,
): Lent => {
  let { signIn } = accounts(h, env)
  return {
    fetch,
    key: async (integration) =>
      h.person ? await signin.key(h.person, integration) : undefined,
    refresh: async (integration, stale) =>
      h.person ? await signin.refresh(h.person, integration, stale) : undefined,
    store: artifactStore(h.artifacts),
    env,
    accountFile: async (dir, name) => {
      if (!dir.startsWith('/') || !/^[\w.-]+\.json$/.test(name)) return
      try {
        return await readTextFile(`${dir}/${name}`)
      } catch (error) {
        if (!isNotFound(error)) throw error
      }
    },
    ...signIn && {
      signIn,
      accountToken: (dir) =>
        tokenOf(h.g, dir, (eid) => revealOf(h.g, h.vault, eid)),
    },
  }
}

/** Every configured provider, keyed by `provider.name`. Two plugins serving
 * one name are refused: which of them answers would be an accident of order. */
export let configured = async (
  plugins: readonly Plug[] = [],
  lent: Lent,
): Promise<Record<string, Model>> => {
  let facets = await subpaths(
    plugins.map((plug) => [used(plug), 'provider'] as const),
  ) as (ProviderFacet | null)[]
  let served: Record<string, Model> = {}
  let by: Record<string, string> = {}
  facets.forEach((facet, i) => {
    let plugin = used(plugins[i])
    let models = facet?.providers?.(lent, given(plugins[i])) ?? {}
    for (let [name, model] of Object.entries(models)) {
      if (by[name]) {
        throw new Error(`${by[name]} and ${plugin} both serve ${name}`)
      }
      by[name] = plugin
      served[name] = model
    }
  })
  return served
}
