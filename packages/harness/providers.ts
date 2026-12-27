// The providers a harness asks: those of every plugin its config names that
// exports `./provider` (@yaks/model `ProviderFacet`), lent what only this
// machine has. The harness names no provider, so a config serves exactly the
// ones it lists.

import { given, subpaths, used } from '@yaks/cli/config'
import { artifactStore } from '@yaks/blob/identify'
import type { SignIns } from '@yaks/connections'
import type { Comp, Graph } from '@yaks/graph'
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
import { providerModels } from '@yaks/model/providers'
import { provided, ToolError } from '@yaks/session'
import { accountUsing, tokenOf } from '@yaks/session/accounts'
import { revealOf } from '@yaks/secrets'
import { cached } from '@yaks/session/usage'
import { diagnostics } from './diagnostics.ts'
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
  let account = async (
    asked: Comp | undefined,
    step?: { continuing?: boolean },
  ) => {
    // What cannot be settled is refused where the model is resolved.
    let found = asked && await provided(h.g, asked, models)
    let using = typeof found == 'string' ? asked : found
    return using?.grade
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
  }
  let signIn = async (runner: string) => {
    let provider = identityEid('provider', [runner])
    let { home, spent } = await account({ provider })
    if (spent) throw new ModelError('limit', spent)
    return home
  }
  return h.g.vocab.comp('account') ? { account, signIn } : {}
}

/** The model a helper is started on, its provider settled while whoever
 * starts it can still be told that none can be. */
export let helperUsing =
  (g: Graph, models: Readonly<Record<string, Model>>) =>
  async (using: Comp): Promise<Comp> => {
    let found = await provided(g, using, models)
    if (typeof found != 'string') return found
    let [row] = await g.get([String(using.model)], ['model'])
    let name = (row?.model as Comp | undefined)?.name ?? 'That model'
    throw new ToolError(
      'model',
      `${name}: ${found}. Nothing was started. Ask for a tier or another ` +
        'model, or name the provider with session_spawn.',
    )
  }

/** What this machine lends its providers: `fetch`, the configured person's
 * sign-ins, the account a CLI signs in with (`accounts`), the graph's
 * artifact store, its secrets by name and `env`. A secret read here is
 * redacted from what diagnostics report. Every lender lends the same: a step
 * another host forwards here signs in as one this host runs itself does. */
export let lending = (
  h: Pick<
    Harness,
    'person' | 'artifacts' | 'g' | 'vault' | 'secret' | 'observed'
  >,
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
    observe: h.observed,
    env,
    secret: (name) => {
      let value = h.secret ? h.secret(name, { env }) : env(name)
      if (value) diagnostics().hide(value)
      return value
    },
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
  return providerModels(
    plugins.map((plug, i) => ({
      plugin: used(plug),
      facet: facets[i],
      options: given(plug),
    })),
    () => lent,
  )
}
