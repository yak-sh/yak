// The model providers yaks.app's config names, each a `./provider` facet
// (@yaks/model `ProviderFacet`) that gen.ts brings into load.ts: those the
// platform's own agents are lent (config.ts `providing`), with its transport
// and settings, and those an app's store is lent (config.ts `serving`), with
// the app's connections. Their options name the env they are read from as
// they are accessed, as the mail and phone providers' do (`{"secret": NAME}`,
// `{"binding": NAME}`), so a key such as `ANTHROPIC_API_KEY` is read at each
// call and never handed to an app. A layer asks for a model by the provider
// name it serves under and imports none.
import {
  type Config,
  given,
  type Options,
  type Plug,
  type Reveal,
  revealed,
  used,
} from '@yaks/host/config'
import { type Ctx, KEY, known, resolve } from '@yaks/connections'
import type { Clock } from '@yaks/fp'
import type { Grant } from '@yaks/egress'
import {
  type Lent,
  type Model,
  ModelError,
  type Native,
  type Spending,
} from '@yaks/model'
import { providerModels } from '@yaks/model/providers'
import { sentinel } from '@yaks/secrets'
import { type Vaulting, vaultOf } from '@yaks/connections/vault'
import type { ProviderNames } from './provider-names.ts'
import { background, invocationKey, observer } from '@yaks/workerd/defects'

/** The bindings a provider's calls leave over. */
export type ProviderEnv = Vaulting & {
  MODEL_FETCH?: typeof fetch
  CLOCK?: Clock
}

/** What a host lends the providers its configs name. */
export type ProvidersHost = {
  names: Pick<ProviderNames, 'configured' | 'plugged' | 'setting'>
  /** an env with the platform's own keys over it */
  keyed: <E extends object>(env: E) => Promise<E>
  /** the connections an env reaches, or none */
  connected: (env: ProviderEnv) => Ctx | undefined
  /** the providers the platform's own agents ask */
  providing: Config
  /** those answering a model by its name alone */
  answering: Config
  /** those an app's store is lent */
  serving: Config
  /** the integration whose key an app may bring, by provider */
  ownKeys: Record<string, string>
}

export type Providers = {
  /** What the platform lends a provider for its own agents (the Operator, the
   * image tools): the transport it holds as it lends and its settings. Nobody is
   * signed in, and it keeps no generated media for them. One lending per env,
   * so a provider that keeps what it read by transport (a catalogue) reads it
   * once. */
  platform: (env: ProviderEnv) => Lent
  /** Whether the Worker holds every credential of the platform's that the
   * plugin serving `provider` in `config` names. */
  ready: (env: object, provider: string, config: Config) => boolean
  /** The own door (@yaks/model `Native`) of the first provider `config` names
   * whose door answers `model` and whose credentials the Worker holds, lent
   * `lent` and held to `spending`, or none. */
  native: (
    env: object,
    lent: Lent,
    spending: Spending,
    model: string,
    config?: Config,
  ) => (Native & { provider: string }) | undefined
  /** Every model `config`'s providers serve, by the name each serves under,
   * each plugin lent what `lend` makes for it. Two plugins serving one name are
   * refused: which answered would be an accident of order. */
  served: (
    env: object,
    lend: (plug: Plug) => Lent,
    config?: Config,
  ) => Record<string, Model>
  /** The model `provider` serves on the platform's own lending, or, where no
   * configured plugin serves it, one that refuses every call. */
  provided: (env: ProviderEnv, provider: string) => Model
  /** The credentials of the platform's a plugin's options carry: each
   * `{"secret": NAME}` among them the Worker holds. */
  credentials: (env: object, plug: Plug) => string[]
  /** Whether a plugin is named bare, its options naming nothing the Worker
   * holds: the app's own provider, called on the app's connection (config.ts
   * `serving`), where any other is the platform's. */
  bare: (plug: Plug) => boolean
  /** Whether yaks.app's key pays for `provider`'s calls, which the free plan
   * holds to its cheaper models: a provider named bare is the app's own. */
  capped: (env: object, provider: string, config: Config) => boolean
  /** The sentinel of the app's connection to `integration`, which egress
   * exchanges for its key on the way to the integration's hosts, refused where
   * the app has none. */
  connection: (
    env: ProviderEnv,
    app: string,
    integration: string,
  ) => Promise<string>
  /** The sentinel of the app's connection whose key pays for `provider`'s
   * calls (config.ts `ownKeys`), or none: yaks.app's key pays. */
  ownKey: (
    env: ProviderEnv,
    app: string,
    provider: string,
  ) => Promise<string | undefined>
  /** A provider's plugin on the app's own key: each credential of the
   * platform's its options name replaced by `key`, a connection's sentinel. */
  owned: (plug: Plug, key: string) => Plug
  /** An app's provider as the hosted executor is handed it (workers/model
   * `FrozenRequest`): its options with each credential of the platform's a
   * sentinel and each setting as it is, and for the app's own provider its
   * connection's sentinel. Plain data, kept in the private request. A
   * platform's provider named with credentials and given none is refused
   * before anything is bought. */
  frozen: (
    env: ProviderEnv,
    app: string,
    name: string,
    model: string,
    config?: Config,
    theirs?: string,
  ) => Promise<{ name: string; key: string; with: Options }>
  /** What a hosted call of provider `name` may exchange its credentials of the
   * platform's for, and only on the way to the hosts the provider calls. */
  granted: (env: ProviderEnv, name: string, config?: Config) => Promise<Grant[]>
}

export let providersOf = (
  {
    names: { configured, plugged, setting },
    keyed,
    connected,
    providing,
    answering,
    serving,
    ownKeys,
  }: ProvidersHost,
): Providers => {
  // Published catalogues are shared within an isolate by transport. The
  // default transport is the same across each Store's own bindings.
  let platformFetch: typeof fetch = (input, init) => fetch(input, init)

  let platform = (env: ProviderEnv): Lent => {
    let held = platforms.get(env)
    if (held && held.transport == env.MODEL_FETCH) return held.lent
    let send = env.MODEL_FETCH ?? platformFetch
    let lent = lending(env, send)
    platforms.set(env, { transport: env.MODEL_FETCH, lent })
    return lent
  }
  let platforms = new WeakMap<
    object,
    { transport: ProviderEnv['MODEL_FETCH']; lent: Lent }
  >()
  let lending = (env: ProviderEnv, send: typeof fetch): Lent => {
    return {
      fetch: send,
      key: () => Promise.resolve(undefined),
      refresh: () => Promise.resolve(undefined),
      store: () =>
        Promise.reject(
          new ModelError('media_storage', 'The platform keeps no media here'),
        ),
      env: (name) => setting(env, name),
      hold: background,
      scope: invocationKey,
      clock: env.CLOCK,
      // The lending outlives the invocation it was made in.
      get observe() {
        return observer()
      },
    }
  }

  let ready = (env: object, provider: string, config: Config): boolean => {
    let found = plugged(env, config).find((p) => p.names.includes(provider))
    return !!found?.offered &&
      named(found.plug, 'secret').every((name) => setting(env, name))
  }

  let native = (
    env: object,
    lent: Lent,
    spending: Spending,
    model: string,
    config: Config = answering,
  ): (Native & { provider: string }) | undefined => {
    for (let found of plugged(env, config)) {
      if (!named(found.plug, 'secret').every((name) => setting(env, name))) {
        continue
      }
      let door = found.facet?.native?.(lent, found.options, spending)
      if (door && (door.serves?.(model) ?? true)) {
        return { ...door, provider: found.names[0] }
      }
    }
  }

  let served = (
    env: object,
    lend: (plug: Plug) => Lent,
    config: Config = providing,
  ): Record<string, Model> =>
    providerModels(configured(env, config), ({ plug }) => lend(plug))

  let provided = (env: ProviderEnv, provider: string): Model =>
    served(env, () => platform(env))[provider] ??
      Object.assign(
        () =>
          Promise.reject(
            new ModelError('provider', `yaks.app serves no ${provider} models`),
          ),
        { info: () => Promise.resolve(undefined) },
      )

  // The names one kind of reference in a plugin's options reads.
  let named = (plug: Plug, kind: keyof Reveal): string[] => {
    let found = new Set<string>()
    JSON.stringify(
      revealed(given(plug), { [kind]: (name: string) => found.add(name) }),
    )
    return [...found]
  }

  let credentials = (env: object, plug: Plug): string[] =>
    named(plug, 'secret').filter((name) => setting(env, name))

  let bare = (plug: Plug): boolean =>
    !named(plug, 'secret').length && !named(plug, 'binding').length

  let capped = (env: object, provider: string, config: Config): boolean =>
    !bare(serves(env, provider, config).plug)

  let connection = async (
    env: ProviderEnv,
    app: string,
    integration: string,
  ): Promise<string> => {
    let c = connected(env)
    if (!c) {
      throw new ModelError('unbound', 'This app has no integration store')
    }
    let link = await resolve(c, app, integration)
    if (!link) {
      let title = (await known(c.graph.read, integration))?.title ?? integration
      throw new ModelError(
        'connection',
        `Connect ${title} to this app before asking its models`,
      )
    }
    return link.sentinels[KEY.name]
  }

  // The plugin `config` names that serves `name`.
  let serves = (env: object, name: string, config: Config) => {
    let found = plugged(env, config).find((p) => p.names.includes(name))
    if (!found) {
      throw new ModelError('provider', `yaks.app serves no ${name} models`)
    }
    return found
  }

  // What a hosted call carries for one of the platform's credentials.
  let standing = async (env: ProviderEnv, name: string) =>
    sentinel(await vaultOf(env).salt(), 'hosted-inference:' + name)

  let ownKey = async (
    env: ProviderEnv,
    app: string,
    provider: string,
  ): Promise<string | undefined> => {
    let integration = ownKeys[provider]
    let c = integration ? connected(env) : undefined
    if (!c) return
    let link = await resolve(c, app, integration)
    return link?.sentinels[KEY.name]
  }

  let owned = (plug: Plug, key: string): Plug => ({
    use: used(plug),
    with: Object.fromEntries(
      Object.entries(given(plug)).map(([name, v]) => [
        name,
        v && typeof v == 'object' && 'secret' in v ? key : v,
      ]),
    ),
  })

  let frozen = async (
    env: ProviderEnv,
    app: string,
    name: string,
    model: string,
    config: Config = serving,
    theirs?: string,
  ): Promise<{ name: string; key: string; with: Options }> => {
    env = await keyed(env)
    let { plug, facet } = serves(env, name, config)
    if (theirs) plug = owned(plug, theirs)
    let paid = credentials(env, plug)
    if (!bare(plug) && named(plug, 'secret').length && !paid.length) {
      throw new ModelError('unbound', `yaks.app holds no key for ${name}`)
    }
    let sentinels = new Map(
      await Promise.all(
        paid.map(async (s) => [s, await standing(env, s)] as const),
      ),
    )
    let options = revealed(given(plug), {
      secret: (s) => sentinels.get(s),
      binding: (s) => setting(env, s),
    }) as Options
    let picked = facet?.modelOptions?.(options, model) ?? options
    return {
      name,
      key: theirs ?? (bare(plug) ? await connection(env, app, name) : ''),
      with: JSON.parse(JSON.stringify(picked)),
    }
  }

  let granted = async (
    env: ProviderEnv,
    name: string,
    config: Config = serving,
  ): Promise<Grant[]> => {
    env = await keyed(env)
    let { plug, options, facet } = serves(env, name, config)
    let hosts = facet?.hosts?.(options) ?? []
    return Promise.all(
      credentials(env, plug).map(async (s) => ({
        sentinel: await standing(env, s),
        value: setting(env, s)!,
        hosts,
      })),
    )
  }

  return {
    platform,
    ready,
    native,
    served,
    provided,
    credentials,
    bare,
    capped,
    connection,
    ownKey,
    owned,
    frozen,
    granted,
  }
}
