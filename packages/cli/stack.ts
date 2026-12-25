// A config with what its kind lends it. Most configs are whole as their file
// reads. A child whose kind names a module (`use`, @yaks/host/config) gets its
// plugins from that module, and what only that child holds: an app's words,
// commands and files. Every process that opens a child composes it from its
// config path alone (its web, that web's read thread, its duties, a command),
// so each asks here and all of them open the same graph.
import { dirname } from 'node:path'
import { childIn, type Config, located, read } from './config.ts'
import type { ComposeOpts } from './host.ts'

/** What a kind's module is told of the child it makes. */
export type Child = {
  name: string
  /** the directory the child's graph is kept in, and what is kept beside it */
  dir: string
  /** the child's config so far: its place, person and tracker, and whatever
   * its kind says beside `use` */
  config: Config
}

/** A config, and what composing it is lent. */
export type Stack = {
  config: Config
  lent: Pick<
    ComposeOpts,
    'appRunner' | 'docs' | 'tools' | 'options' | 'start'
  >
}

/** What the module a kind names exports. */
export type StackModule = { stack: (child: Child) => Stack | Promise<Stack> }

/** The config at `path`, made whole by its kind's module where it names one. */
export let stacked = async (
  path: string,
  load: (spec: string) => Promise<StackModule> = (spec) =>
    import(located(spec)),
): Promise<Stack> => {
  let config = read(path)
  let child = childIn(path)
  if (!child || !config.use) return { config, lent: {} }
  let { stack } = await load(config.use)
  return await stack({ name: child.name, dir: dirname(config.db!), config })
}
