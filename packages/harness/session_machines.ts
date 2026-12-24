import { Refused } from '@yaks/graph/errors'
// Session homes are convenience defaults over durable workspace identities.
// Sandbox intentions are recorded before provisioning; changing a default never
// disposes a resource or changes the target of a previously launched process.
import { CallError } from '@yaks/tools/errors'
import type { Comp, Graph } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import type { Machine } from '@yaks/machine'
import { targetFor, unlent, type Workspaces } from '@yaks/machine/targets'
import type { ChildLimits } from '@yaks/session'
import { isAbsolute, relative, resolve } from 'node:path/posix'
import { promptEntry } from '@yaks/context'
import type { Host } from '@yaks/host'
import { exposed } from './exposed.ts'

export let homeAt = (workspace?: string, cwd?: string): Comp => ({
  ...workspace ? { workspace } : {},
  ...cwd ? { cwd } : {},
})
export let sessionCwd = async (
  g: Graph,
  session: string,
  fallback?: string,
): Promise<string | undefined> => {
  let home = (await g.get([session], ['home']))[0]?.home as Comp | undefined
  return home?.cwd == null ? fallback : String(home.cwd)
}
// The branch a session's work is on, as in a worktree cut for it.
let branchOf = (session: string) => 'session-' + session
export type WorkspaceFile = { path: string; bytes: Uint8Array }
export let machines = (
  g: Graph,
  sandboxes?: Host['sandboxes'],
  resolveHome?: Host['resolveHome'],
  workspaces?: Workspaces,
): SessionMachines => {
  let home = async (session: string, supplied?: Comp): Promise<Comp> => {
    let owner = (await g.get([session], ['session', 'home']))[0]
    let at = supplied ?? owner?.home as Comp | undefined ?? {}
    if (at.workspace) return at
    let prepared = owner ? await resolveHome?.(session) : undefined
    if (prepared?.workspace) at = { ...at, ...prepared }
    else {
      if (!sandboxes) {
        throw await unlent(g)
      }
      at = {
        ...at,
        workspace: await sandboxes.request(
          derivedEid('session-sandbox|' + session),
          { branch: branchOf(session) },
        ),
      }
    }
    if (owner) await g.apply([{ entity: { eid: session }, home: at }])
    return at
  }
  let rootOf = async (workspace: unknown): Promise<string | undefined> => {
    if (typeof workspace != 'string') return
    let row = (await g.get([workspace], ['workspace']))[0]
    let root = (row?.workspace as Comp | undefined)?.root
    return typeof root == 'string' ? root : undefined
  }
  // The checkout a child has to itself: the one its opening already cut, or one
  // the host cuts now. None where the host cuts none (its parent works outside
  // Git), nor for an exposed child, which works in its sandbox.
  let ownOf = async (
    child: string,
    parent: Comp,
  ): Promise<Comp | undefined> => {
    let at = (await g.get([child], ['home']))[0]?.home as Comp | undefined
    if (at?.workspace) return at
    if (!resolveHome || await exposed(g, child)) return
    let prepared = await resolveHome(child, parent)
    return prepared?.workspace ? prepared : undefined
  }
  let lent = async (session: string, supplied?: Comp) => {
    let at = await home(session, supplied)
    if (!workspaces) {
      throw new Refused('This host lends no workspace execution binding')
    }
    let target = await targetFor(g, undefined, at)
    let record = (await g.get([target.workspace], ['workspace']))[0]
      ?.workspace as Comp
    return {
      machine: await workspaces.connect(target.workspace),
      root: String(record.root),
      cwd: target.cwd,
    }
  }
  let limits: ChildLimits = {
    // A task's child starts from the host's latest code, not its parent's.
    taskDefaults: () => Promise.resolve({ sandbox: {} }),
    childProperties: {
      workspace: {
        type: 'string',
        description: 'Existing workspace; a default target, not permissions.',
      },
      sandbox: {
        type: 'object',
        description:
          'Request a separate sandbox. Omitted, a child of a session in a Git checkout works in a checkout of its own, cut from committed work, and any other child shares the parent workspace.',
        properties: {
          provider: { type: 'string' },
          from: {
            type: 'string',
            description:
              'Full SHA of the Git commit to start from; the latest code when omitted.',
          },
          image: { type: 'string' },
        },
        additionalProperties: false,
      },
      cwd: {
        type: 'string',
        description:
          'Command directory in the target filesystem; relative to the parent directory.',
      },
    },
    prepareChild: async ({ parent, child, args }) => {
      if (args.machine != null) {
        throw new CallError(
          'workspace',
          'Use workspace or sandbox, not machine',
        )
      }
      if (args.workspace != null && args.sandbox != null) {
        throw new CallError(
          'workspace',
          'Select workspace or sandbox, not both',
        )
      }
      let named = args.workspace != null || args.sandbox != null
      let inherited = named
        ? (await g.get([parent], ['home']))[0]?.home as Comp | undefined ?? {}
        : await home(parent)
      let own = named ? undefined : await ownOf(child, inherited)
      let from = own && await rootOf(inherited.workspace)
      let root = own && await rootOf(own.workspace)
      // A directory in the parent's checkout is the same one in the child's.
      let moved = (path: string) => {
        if (!from || !root) return path
        let sub = relative(from, path)
        return sub == '..' || sub.startsWith('../') ? path : resolve(root, sub)
      }
      let at: Comp
      if (args.sandbox != null) {
        if (typeof args.sandbox != 'object' || Array.isArray(args.sandbox)) {
          throw new CallError('sandbox', 'sandbox must be a request object')
        }
        if (!sandboxes) {
          throw await unlent(g)
        }
        at = {
          workspace: await sandboxes.request(
            derivedEid('session-sandbox|' + child),
            {
              ...args.sandbox as {
                provider?: string
                from?: string
                image?: string
              },
              branch: branchOf(child),
            },
          ),
        }
      } else if (args.workspace != null) {
        if (typeof args.workspace != 'string') {
          throw new CallError('workspace', 'workspace must be an entity id')
        }
        at = { workspace: args.workspace }
        await targetFor(g, undefined, at)
      } else at = { ...own ?? inherited }
      if (args.cwd != null) {
        if (
          typeof args.cwd != 'string' || !args.cwd || args.cwd.includes('\0')
        ) throw new CallError('cwd', 'cwd must be a nonempty path')
        let base = inherited.cwd as string | undefined
        if (!isAbsolute(args.cwd) && !base) {
          throw new CallError(
            'cwd',
            'Relative cwd requires a parent command directory',
          )
        }
        at.cwd = moved(resolve(base ?? '/', args.cwd))
      }
      // A child is told which checkout is its own: a provider may show it
      // another working directory, and a fork's history names its parent's.
      if (own && root && from != root) {
        let forked = !!(await g.get([child], ['fork']))[0]?.fork
        let note = promptEntry(
          child,
          undefined,
          forked
            ? `You work in a checkout of your own, ${root}, cut from your parent's last commit. ` +
              (from
                ? `${from} is your parent's: edit, commit and land only in yours, and use your path wherever the conversation above names that one. `
                : '') +
              "Your parent's uncommitted files are not in yours."
            : `You work in a checkout of your own, ${root}. Your commands start in ${
              at.cwd ?? root
            }, whatever other working directory you are shown.`,
          'harness:checkout',
          'local',
        )
        // Named for the child, so preparing it again says this once.
        let eid = derivedEid(child + ':checkout')
        if (!(await g.get([eid], ['entry']))[0]?.entry) {
          await g.apply([{ ...note, entity: { eid } }], { trusted: true })
        }
      }
      return { home: at }
    },
  }
  return {
    home,
    homeAt,
    limits,
    machine: async (session, supplied) =>
      (await lent(session, supplied)).machine,
    cwd: async (session) => (await lent(session)).cwd,
    // Resource disposal is explicit, never a consequence of transcript state.
    release: async () => {},
    files: async function* (session, paths, max) {
      let { machine, root, cwd } = await lent(session)
      if (!machine.readBytes) {
        throw new Refused('This workspace reads no file bytes')
      }
      for (let path of paths) {
        let target = resolve(cwd, path)
        let outside = () =>
          new CallError(
            'path',
            'Workspace file is outside its export root: ' + path,
          )
        let within = (root: string, path: string) => {
          let scoped = relative(root, path)
          return scoped && scoped != '..' && !scoped.startsWith('../') &&
              !isAbsolute(scoped)
            ? scoped
            : undefined
        }
        let scoped = within(root, target)
        if (!scoped) throw outside()
        // Links are resolved on the target's filesystem, not the graph host's.
        let [top, file] = await machine.stat([root, target])
        if (file.kind != 'file' || top.kind != 'directory') {
          throw new CallError('path', 'No file to export at ' + path)
        }
        if (!within(top.canonical, file.canonical)) throw outside()
        yield {
          path: scoped,
          bytes: await machine.readBytes(file.canonical, max),
        }
      }
    },
  }
}
export type SessionMachines = {
  home: (session: string, supplied?: Comp) => Promise<Comp>
  machine: (session: string, supplied?: Comp) => Promise<Machine>
  cwd: (session: string) => Promise<string | undefined>
  homeAt: typeof homeAt
  release: (session: string) => Promise<void>
  files: (
    session: string,
    paths: string[],
    max: number,
  ) => AsyncIterable<WorkspaceFile>
  limits: ChildLimits
}
