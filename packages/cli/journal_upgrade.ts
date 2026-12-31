// `yak journal upgrade`: an older graph's recorded values become versions, and
// its config then says so. The graph is held alone from the first page until
// the config is written, so nothing records a value the old way in between. An
// upgrade cut short leaves the old config and is finished by running it again;
// one cut short before the config was written leaves a graph that refuses the
// old config, and running it again writes the new one.
import * as disk from '@yaks/file/io'
import { pause } from '@yaks/fp'
import { CallError } from '@yaks/tools/errors'
import { Usage } from './args.ts'
import {
  childIn,
  type Config,
  configPath,
  dbOf,
  given,
  read,
  used,
} from './config.ts'
import type { Command, Ctx } from './run.ts'

type Plugins = NonNullable<Config['plugins']>
let JOURNAL = '@yaks/journal'
let journalIn = (config: Pick<Config, 'plugins'>) =>
  config.plugins?.find((p) => used(p) == JOURNAL)

/// recording({ plugins: ['@yaks/journal'] }) -> true
/// recording({ plugins: [{ use: '@yaks/journal', with: { versions: true } }] }) -> false
/// recording({ plugins: ['@yaks/doc'] }) -> false
/** Whether a config's journal records values, the way before versions. */
export let recording = (config: Pick<Config, 'plugins'>): boolean => {
  let line = journalIn(config)
  return !!line && !('versions' in given(line) || 'attribution' in given(line))
}

// The config with its journal's options changed, every other line as it was.
let journaling = <C extends Pick<Config, 'plugins'>>(
  config: C,
  change: (options: Record<string, unknown>) => Record<string, unknown>,
): C => ({
  ...config,
  plugins: (config.plugins as Plugins).map((p) =>
    used(p) == JOURNAL
      ? { ...typeof p == 'string' ? { use: p } : p, with: change(given(p)) }
      : p
  ),
})

// The config file, its journal line keeping versions, replaced whole. The old
// file is kept beside it. Answers where, or nothing where it already said so.
let versioned = (path: string): string | undefined => {
  let file = disk.realPathSync(path)
  let old = JSON.parse(disk.readTextFileSync(file)) as Config
  if (given(journalIn(old)!).versions === true) return
  let saved = `${file}.${new Date().toISOString().replaceAll(':', '-')}`
  disk.copyFileSync(file, saved)
  let now = journaling(old, (o) => ({ ...o, versions: true }))
  disk.writeTextFileSync(`${file}.new`, JSON.stringify(now, null, 2) + '\n')
  disk.renameSync(`${file}.new`, file)
  return saved
}

/** Move the graph of the config at `c.config` to versions, then its config. */
export let journalUpgrade = async (
  c: Pick<Ctx, 'config' | 'out' | 'note'>,
): Promise<number> => {
  let path = configPath(c.config)
  if (!path) throw new Usage('no graph on this machine: name one with --config')
  if (childIn(path)) {
    throw new Usage(
      'yak journal upgrade takes a whole config, not a child of it',
    )
  }
  let config = read(path)
  let line = journalIn(config)
  if (!line) throw new Usage(`${path} lists no ${JOURNAL}`)
  let db = dbOf(config)
  if (db == ':memory:') throw new Usage('a graph in memory has nothing to move')
  if (!disk.statSync(db).isFile) throw new Usage(`no graph at ${db}`)
  let [
    { open },
    { busy },
    { requirements },
    { history },
    upgrade,
    { compose },
  ] = await Promise.all([
    import('@yaks/sqlite/db'),
    import('@yaks/sqlite/error'),
    import('@yaks/sqlite/meta'),
    import('@yaks/journal/graph'),
    import('@yaks/journal/upgrade'),
    import('./host.ts'),
  ])
  let driver
  try {
    driver = open(db, { alone: true })
  } catch (error) {
    if (!busy(error)) throw error
    throw new CallError(
      'busy',
      `another process has ${db} open. Stop \`yak serve\` and anything else ` +
        'using the graph, then run yak journal upgrade again',
    )
  }
  try {
    let done = upgrade.journalUpgraded(driver)
    if (!done && !recording(config) && requirements(driver).includes(JOURNAL)) {
      c.out('This graph already keeps versions.')
      return 0
    }
    if (!done) {
      // Opened with versions off, which also brings a file an older release
      // made to this one's tables.
      let bare = journaling(config, (o) => ({ ...o, versions: false }))
      let host = await compose(
        { ...bare, duties: false },
        ['graph'],
        undefined,
        {
          path,
          db: driver,
          process: false,
        },
      )
      try {
        let said = Date.now()
        await upgrade.journalUpgrade({
          driver,
          vocab: host.vocab,
          derived: host.derived,
          history: history({ ...given(line), versions: true })!,
        }, {
          // A turn of the event loop, so an interrupt is heard between pages.
          turned: async (after) => {
            if (Date.now() - said > 5000) {
              said = Date.now()
              c.note(`moved history up to change ${after}`)
            }
            await pause(0)
          },
        })
      } finally {
        await host.close()
      }
    }
    let saved = versioned(path)
    c.out(
      done && !saved
        ? 'This graph is already upgraded.'
        : `The history of ${db} is now kept as versions.`,
    )
    if (saved) c.out(`${path} says so; the old config is at ${saved}.`)
    return 0
  } finally {
    driver.close()
  }
}

export let journalUpgradeCommand: Command = {
  name: 'journal_upgrade',
  noun: 'journal',
  verb: 'upgrade',
  description:
    "move an older graph's history into versions, with everything else using " +
    'the graph stopped; safe to run again if interrupted',
  offered: (c) => {
    try {
      let path = configPath(c.config)
      return !!path && recording(read(path))
    } catch {
      return false
    }
  },
  inputSchema: { type: 'object', additionalProperties: false, properties: {} },
  run: (_args, c) => journalUpgrade(c),
}
