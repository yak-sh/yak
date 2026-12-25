// What a config's providers lend a host that composes no graph for them: a
// Worker that takes money or sends mail itself names its providers in a
// config and borrows them here. Apart from ./lending.ts because it loads
// plugins' facets, which a host reaches only when it first borrows.
import {
  type Config,
  type Configured,
  configured,
  type Options,
  type Reveal,
} from './config.ts'
import type { Load } from './facets.ts'
import type { Host } from './mod.ts'
import { lending, type Lends } from './lending.ts'
import { taking } from './words.ts'

// Options with `add` beside them, each still read as it is accessed.
let beside = (options: Options, add: Options): Options =>
  Object.defineProperties({}, {
    ...Object.getOwnPropertyDescriptors(options),
    ...Object.getOwnPropertyDescriptors(add),
  })

/**
 * What `config`'s providers lend of one kind, by name. Their secrets and
 * bindings are read through `reveal` as they are accessed, and `add` stands
 * beside their options: what a host lends one call, such as a letter's tags.
 * `host` is what the providers may use of their host, such as `observed`.
 *
 * ```ts
 * import { loans } from '@yaks/host/loans'
 * import { holding } from '@yaks/host/config'
 * import type { Load } from '@yaks/host'
 * import { equal } from '@yaks/testing'
 *
 * let senders = (_host: unknown, options: { key?: string }) => ({
 *   post: { send: () => Promise.resolve({ id: options.key }) },
 * })
 * let load = (() => Promise.resolve({ senders })) as unknown as Load
 * let config = {
 *   plugins: [{ use: '@acme/post', with: { key: { secret: 'POST_KEY' } } }],
 * }
 * let { post } = await loans(config, holding({ POST_KEY: 'k1' }), load, 'senders')
 * equal(await post.send({} as never), { id: 'k1' })
 * ```
 */
export let loans = async <K extends keyof Lends>(
  config: Config,
  reveal: Reveal,
  load: Load,
  kind: K,
  add: Options = {},
  host: Partial<Host> = {},
): Promise<Readonly<Record<string, Lends[K]>>> => {
  let plugins: Configured[] = configured(config, reveal).map((
    [plugin, options, words, facets],
  ) => [plugin, beside(options, add), words, facets])
  return lending(await taking(plugins, 'graph', load), host, kind) ?? {}
}
