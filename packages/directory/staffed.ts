// The workers a directory may leave its effects to (@yaks/host `workers`), each
// where its host binds one: @yaks/durable-object rings it through that binding.
import type { Config } from '@yaks/host/config'
import { workers as letters } from './letters.ts'
import { workers as git } from './git-worker.ts'
import { workers as build } from './build.ts'
import { workers as upkeep } from './upkeep-worker.ts'
import { workers as account } from './account-worker.ts'

let all: NonNullable<Config['workers']> = {
  ...letters,
  ...git,
  ...build,
  ...upkeep,
  ...account,
}

/** A directory's config with the work of those of its workers its host binds
 * (`names`) left to them: it does the work of any other itself. */
export let staffed = (config: Config, names: string[]): Config => {
  let bound = names.filter((name) => Object.hasOwn(all, name))
  return bound.length
    ? {
      ...config,
      plugins: [
        ...config.plugins ?? [],
        { use: '@yaks/durable-object', facets: ['graph'] },
      ],
      workers: Object.fromEntries(bound.map((name) => [name, all[name]])),
    }
    : config
}
