/** Harness graphs, runners and workspace fixtures that stay in process. */

import * as fs from '@yaks/file/io'

import { type Runner, running } from '@yaks/session'
import type { Config } from '@yaks/cli/host'
import { install } from '@yaks/connections'
import { type Harness, hosted } from './store.ts'
import { type ComponentType } from 'react'
import { mount as tui } from '@yaks/tui/testing'
import { ansi } from '@yaks/tui'
import { dress } from './sheet.ts'
import { HARNESS } from '@yaks/session/default'
import type { Comp, Eid, Graph } from '@yaks/graph'
import { line } from '@yaks/query'
import type { Workspace } from '@yaks/machine'
import type { Workspaces } from '@yaks/machine/targets'

/** The packages a harness graph is made of in these tests: what a transcript
 * is (@yaks/session), what it asks for and what answers (@yaks/tools,
 * @yaks/context, @yaks/model and its providers), what a reply carries
 * (@yaks/blob), the programs it starts (@yaks/process), the knocks a session
 * running outside the graph hears (@yaks/notify), the sign-ins it keeps
 * (@yaks/secrets, @yaks/connections), the runs its commits owe (@yaks/effects),
 * the work it is doing, and the harness's own words; and which tables each
 * entity is in (@yaks/archetype), so a read asks those tables alone, as the
 * box's own graph does. In a config's order: a
 * later package's computed property wins, so @yaks/session's claim is the step
 * in a task's status it contributes. */
export let PLUGINS: string[] = [
  '@yaks/kernel',
  '@yaks/provenance',
  '@yaks/id',
  '@yaks/key',
  '@yaks/alias',
  '@yaks/secrets',
  '@yaks/edge',
  '@yaks/blob',
  '@yaks/doc',
  '@yaks/archetype',
  '@yaks/effects',
  '@yaks/task',
  '@yaks/project',
  '@yaks/session',
  '@yaks/tools',
  '@yaks/model',
  '@yaks/openai',
  '@yaks/openrouter',
  '@yaks/claude',
  '@yaks/process',
  '@yaks/notify',
  '@yaks/machine',
  '@yaks/context',
  '@yaks/connections',
  '@yaks/mcp-client',
  '@yaks/git',
  '@yaks/persona',
  '@yaks/topic',
  '@yaks/harness',
  '@yaks/sandbox',
]

/** A config naming the graph at `db` (`:memory:` by default) made of
 * {@link PLUGINS}; `lease` is how long a run it claims stands. */
export let at = (db = ':memory:', lease?: number): Config => ({
  db,
  plugins: PLUGINS,
  ...lease ? { lease } : {},
})

/** That graph, composed and open, as a harness runs over it, with the
 * integrations a process serving its effects installs on the way up (the
 * OpenRouter sign-in goes through one); closing it closes the graph. */
export let harness = async (
  db = ':memory:',
  lease?: number,
): Promise<Harness & { sql: import('@yaks/sql').Statements }> => {
  // Loaded when a graph is composed, so a test that wants only the fixtures
  // above and below loads no host.
  let { compose } = await import('@yaks/cli/host')
  let host = await compose(at(db, lease), ['graph'], undefined, {})
  let g = host.graph
  await g.apply(await install(g.read), { trusted: true })
  await g.apply([
    { entity: { eid: '$model' }, model: { name: 'gpt-6-astra' } },
    { entity: { eid: '$provider' }, provider: { name: 'openai' } },
    {
      entity: { eid: '$serves' },
      edge: { from: '$provider', to: '$model' },
      serves: { name: 'gpt-6-astra' },
    },
    {
      entity: { eid: HARNESS },
      using: { provider: '$provider', model: '$model' },
    },
  ], { trusted: true })
  let h = { ...hosted(host, () => host.close()), sql: host.storage.statements }
  // Tests of model turns need a durable default intention, not a local provider.
  h.sandboxes = {
    request: async (id) => {
      if (!(await g.get([id]))[0]) {
        await g.apply([{
          entity: { eid: id },
          workspace: {},
          sandbox: { provider: 'fixture' },
          pending: {},
        }])
      }
      return id
    },
  }
  return h
}

/** The runner over `h`, lent `deps`, working its pool as an agent does;
 * `stop()` leaves the pool once what it started has settled. */
export let working = (
  h: Harness,
  deps: Omit<Runner, 'holder'>,
): { stop: () => Promise<void> } => {
  let leave = new AbortController()
  h.fx.handle(running(h.g, { holder: h.me, gone: h.gone, ...deps }))
  let work = h.fx.work(h.g, leave.signal)
  return {
    stop: async () => {
      leave.abort()
      await h.fx.stop()
      await work
    },
  }
}

/** Why a session's step waits in the pool (`effect{waiting}`, as a turn
 * with no subscription room does), once one does; nothing while none does. */
export let waiting = async (
  g: Pick<Graph, 'read'>,
  session: Eid,
): Promise<string | undefined> => {
  let ours = new Set([
    session,
    ...(await g.read(line`.entry.session=${session} .fields=entry`))
      .map((b) => b.entity.eid),
  ])
  let rows = await g.read(line`.effect.waiting .fields=effect`)
  let row = rows.find((b) => ours.has(String((b.effect as Comp).target)))
  return row && String((row.effect as Comp).waiting)
}

/** A harness view on a fake terminal, dressed as the harness is. */
export let mount = (
  App: ComponentType,
  columns?: number,
  rows?: number,
): ReturnType<typeof tui> => tui(App, columns, rows, dress)

/** The escape that opens text wearing `name`, one of the harness's classes,
 * in whatever theme it is dressed: what a test looks for in the bytes a
 * view wrote, so it checks the class a part wears and not a colour. A class
 * that paints nothing has no escape, and is refused. */
export let wears = (name: string): string => {
  let open = ansi([{ text: '', style: dress[name] ?? {} }])
  if (!open) throw new Error(`${name} paints nothing`)
  return open.slice(0, -'\x1b[0m'.length)
}

/** A workspace reading only the fixture's temporary directory, without a shell. */
export let attachedWorkspace = async (
  h: Pick<Harness, 'g'>,
  root: string,
): Promise<{ workspace: string; workspaces: Workspaces }> => {
  let workspace = crypto.randomUUID()
  await h.g.apply([{ entity: { eid: workspace }, workspace: { root } }])
  let inside = (path: string) => path == root || path.startsWith(root + '/')
  let files: Workspace = {
    start: () => Promise.reject(new Error('Fixture does not start commands')),
    look: () => Promise.resolve(null),
    tail: () => Promise.resolve([]),
    kill: () => Promise.resolve(),
    read: (path) =>
      inside(path)
        ? fs.readTextFile(path)
        : Promise.reject(new Error('Outside fixture workspace')),
    write: (path, body) =>
      inside(path)
        ? fs.writeTextFile(path, body)
        : Promise.reject(new Error('Outside fixture workspace')),
    stat: (paths) =>
      Promise.all(paths.map(async (path) => {
        if (!inside(path)) return { kind: 'missing' as const }
        try {
          let info = await fs.stat(path)
          return {
            kind: info.isDirectory ? 'directory' as const : 'file' as const,
            canonical: await fs.realPath(path),
          }
        } catch (error) {
          if (!fs.isNotFound(error)) throw error
          let link = await fs.lstat(path).catch(() => undefined)
          return {
            kind: link?.isSymlink ? 'dangling' as const : 'missing' as const,
          }
        }
      })),
  }
  return {
    workspace,
    workspaces: { connect: (_workspace: string) => Promise.resolve(files) },
  }
}

export { memory } from './memory.ts'
export { memoryHost } from './memory_host.ts'
