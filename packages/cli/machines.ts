import * as system from '@yaks/process/system'
// Host preparation of the checkout a native session does a project's work in:
// that of a session holding a task (one started on a person's comment,
// @yaks/session `starting`) or landing another's work (a lander,
// @yaks/harness/isolated), which gets what a spawned run has, its own worktree
// cut from the checkout @yaks/spawn's config names; and that of any other
// session started by one working in a checkout, cut from its parent's last
// commit. A fixer works in a sandbox of its own, never a checkout of the
// host's; a session holding nothing that no such session started is not the
// host's to place either.
import type { Graph } from '@yaks/graph'
import { line } from '@yaks/query'
import type { Config, Host } from '@yaks/host'
import { given, used } from '@yaks/host/config'

/** Whether a native session works on a task it holds the claim on, or lands
 * another session's work (`lands{from}`), and so wants a checkout of its own. A
 * lander's task may be done before its work is handed over, and a done task
 * keeps no claim. Never a fixer (`fixer{bug}`), nor a session an outside CLI
 * runs. */
export let working = async (
  g: Pick<Graph, 'get' | 'read'>,
  session: string,
): Promise<boolean> => {
  let [owner] = await g.get([session])
  if (!owner?.session || !owner.native || owner.fixer) return false
  if (owner.lands) return true
  let held = await g.read(
    line`.claim.session=${session}&.task&.limit=1&.fields=entity.eid`,
  )
  return held.length > 0
}

export let resolveHome =
  (host: Host, config: Config): NonNullable<Host['resolveHome']> =>
  async (session, parent) => {
    let g = host.graph
    // A child holding nothing is cut from the checkout its parent works in.
    let from: string | undefined
    if (!await working(g, session)) {
      if (typeof parent?.workspace != 'string') return
      let [row] = await g.get([parent.workspace], ['workspace', 'worktree'])
      let at = row?.workspace as { root?: string; machine?: string } | undefined
      if (!row?.worktree || !at?.root) return
      let { localFilesystem } = await import('@yaks/git/host')
      let here = (await localFilesystem(g)).workspace as { machine?: string }
      // Another computer's checkout is not this host's to cut from.
      if (at.machine != here.machine) return
      from = at.root
    }
    let spawn = config.plugins?.find((plug) => used(plug) == '@yaks/spawn')
    let options = spawn ? given(spawn) : {}
    let worktrees = typeof options.worktrees == 'string'
      ? options.worktrees
      : ''
    // A host with no place to cut a worktree leaves the session to its
    // sandboxes, as one holding nothing is.
    if (!(worktrees && host.workspaces)) return
    let { createWorktree } = await import('@yaks/git/host')
    let tree = await createWorktree(
      g,
      from ?? (typeof options.cwd == 'string' ? options.cwd : system.cwd()),
      {
        path: `${worktrees}/${session}`,
        branch: `session-${session}`,
      },
    )
    let cwd = String((tree.workspace as { root: string }).root)
    return { workspace: tree.entity.eid, cwd }
  }
