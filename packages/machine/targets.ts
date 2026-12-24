// Resolve file-and-command targets once. A session default is only a convenience;
// process recovery always follows its original workspace.
import { line, sub } from '@yaks/query'
import { type Bundle, type Comp, type Graph, Refused } from '@yaks/graph'
import { referenced } from '@yaks/graph/call'
import { token } from '@yaks/graph/guard'
import type { Workspace } from './workspace.ts'

export type Workspaces = {
  connect: (workspace: string) => Promise<Workspace>
}
export type Target = { workspace: string; cwd: string }
let component = (value: unknown) => value as Comp | undefined

/**
 * How a call names a workspace, and some it could name: the second half of
 * every refusal for a call that named none, or named something else. The
 * newest workspaces, one per directory, since many share one.
 */
export let naming = async (g: Graph): Promise<string> => {
  let newest = g.vocab.comp('created') ? line`&.order=-created.at` : line``
  let rows = await g.read(line`.workspace${sub(newest)}&.limit=40&*`)
  let roots = new Map<string, string>()
  for (let row of rows) {
    let root = component(row.workspace)?.root
    if (row.released || typeof root != 'string' || roots.has(root)) continue
    roots.set(root, row.entity.eid)
  }
  let some = [...roots].slice(0, 5).map(([root, eid]) => `${eid} (${root})`)
  return "workspace takes a workspace entity's eid" +
    (some.length ? `, such as ${some.join(', ')}` : '; this graph has none') +
    ". The query '.workspace.root=<directory>' finds the one at a directory"
}

/** The refusal for a call left to a default sandbox the host does not lend. */
export let unlent = async (g: Graph): Promise<Refused> =>
  new Refused(
    'This host lends no default sandbox provider, so name a workspace or a ' +
      `sandbox provider it configures. ${await naming(g)}`,
  )

/** Resolve an explicit target or the session default, never a local fallback. */
export let targetFor = async (
  g: Graph,
  session: string | undefined,
  args: Record<string, unknown>,
): Promise<Target> => {
  let home = session
    ? component((await g.get([session], ['home']))[0]?.home)
    : undefined
  let workspace = args.workspace ?? home?.workspace
  if (typeof workspace != 'string' || !workspace) {
    throw new Refused(
      `No workspace named, and the session has no home: ${await naming(g)}`,
    )
  }
  let row = (await g.get([workspace], ['workspace']))[0]
  let record = component(row?.workspace)
  if (!record) {
    throw new Refused(`Not a workspace: ${workspace}. ${await naming(g)}`)
  }
  let cwd = args.cwd ?? (args.workspace == null ? home?.cwd : undefined) ??
    record.root
  if (typeof cwd != 'string' || !cwd.startsWith('/') || cwd.includes('\0')) {
    throw new Refused('Workspace cwd must be an absolute path')
  }
  return { workspace, cwd }
}

/** A guarded default change. Omitting cwd explicitly clears the previous one.
 * Each id is taken as a caller says it (`S-12`, a harness's own id, an eid),
 * and one naming nothing is refused. */
export let sessionHome = async (
  g: Graph,
  session: string,
  workspace: string,
  cwd?: string,
): Promise<Bundle[]> => {
  let [eid] = await referenced(g, [session], 'session')
  let [at] = await referenced(g, [workspace], 'workspace')
  let row = (await g.get([eid]))[0]
  if (!row?.session) throw new Refused('Not a session: ' + session)
  let old = component(row.home)
  await targetFor(g, undefined, {
    workspace: at,
    ...cwd != null ? { cwd } : {},
  })
  return await g.apply([{
    entity: { eid },
    home: { workspace: at, cwd: cwd ?? null },
    $was: {
      home: {
        workspace: token(old?.workspace ?? null),
        cwd: token(old?.cwd ?? null),
      },
    },
  }])
}

/** The ids of the processes each workspace launched. */
export let byWorkspace = (rows: Bundle[]): Map<string, string[]> => {
  let held = new Map<string, string[]>()
  for (let row of rows) {
    let workspace = component(row.process)?.workspace
    if (typeof workspace != 'string') continue
    held.set(workspace, [...held.get(workspace) ?? [], row.entity.eid])
  }
  return held
}

/**
 * Look once more at every workspace process with no `exit`. A look records the
 * ending its receipt holds, so a run whose waiter stopped looking (a shell
 * call's timeout, an aborted turn, the process that waited ending) gets its
 * `exit` here. A workspace that refuses to connect (released, its placement
 * unknown) has nothing to look at; any other failure goes to `failed`, and
 * the other workspaces are still looked at. Answers how many were looked at.
 */
export let overdue = async (
  g: Graph,
  workspaces: Workspaces,
  failed: (error: unknown, workspace: string) => void = () => {},
): Promise<number> => {
  let held = byWorkspace(await g.read('.process&!exit'))
  let looked = 0
  for (let [workspace, ids] of held) {
    try {
      let machine = await workspaces.connect(workspace)
      for (let id of ids) {
        await machine.look(id)
        looked++
      }
    } catch (error) {
      if (!(error instanceof Refused)) failed(error, workspace)
    }
  }
  return looked
}

/** Process operations ignore the caller's current home. */
export let processWorkspace = async (
  g: Graph,
  process: string,
): Promise<string> => {
  let row = (await g.get([process], ['process']))[0]
  let workspace = component(row?.process)?.workspace
  if (typeof workspace != 'string') {
    throw new Refused('Process launch workspace is unknown: ' + process)
  }
  return workspace
}
