// Workspace backends that keep their own process IDs can publish their
// receipts in the graph without knowing anything about the graph themselves.
import type { Comp, Eid, Graph } from '@yaks/graph'
import { derivedEid, mint } from '@yaks/graph/identity'
import type { Workspace } from './workspace.ts'

/** Give a workspace graph identities for its running commands and exits. */
export let recordedWorkspace = (
  g: Graph,
  workspace: Eid,
  port: Workspace,
): Workspace => {
  let idOf = (call: Eid) => derivedEid(`workspace process|${workspace}|${call}`)
  let record = async (eid: Eid) => {
    let [row] = await g.get([eid], ['process', 'exit'])
    return (row?.process as Comp | undefined)?.workspace == workspace
      ? row
      : undefined
  }
  let handle = (row: NonNullable<Awaited<ReturnType<typeof record>>>) =>
    String((row.process as Comp).handle ?? row.entity.eid)
  let look: Workspace['look'] = async (eid) => {
    let row = await record(eid)
    if (!row) return null
    let old = row.process as Comp
    if (row.exit) {
      return {
        ...old.pid == null ? {} : { pid: Number(old.pid) },
        exit: { code: ((row.exit as Comp).code as number) ?? null },
      }
    }
    let seen = await port.look(handle(row))
    if (!seen) return null
    let pid = seen.pid != null && seen.pid != old.pid ? seen.pid : undefined
    if (pid != null || seen.exit) {
      await g.apply([{
        entity: { eid },
        ...pid == null ? {} : { process: { pid } },
        ...seen.exit ? { exit: seen.exit.code == null ? {} : seen.exit } : {},
      }], { trusted: true })
    }
    return seen
  }
  return {
    ...port,
    start: async (command, cwd, call, session) => {
      let eid = call ? idOf(call) : mint()
      let prior = await record(eid)
      if (prior) return eid
      await g.apply([{
        entity: { eid },
        process: { workspace, command, cwd },
        $was: { process: { workspace: null } },
      }], { trusted: true })
      let remote = await port.start(command, cwd, eid, session)
      if (remote != eid) {
        await g.apply([{ entity: { eid }, process: { handle: remote } }], {
          trusted: true,
        })
      }
      return eid
    },
    receipt: async (call) => await record(idOf(call)) ? idOf(call) : undefined,
    look,
    tail: async (eid, n) => {
      let row = await record(eid)
      return row ? await port.tail(handle(row), n) : []
    },
    kill: async (eid, signal) => {
      let row = await record(eid)
      if (row && !row.exit) await port.kill(handle(row), signal)
    },
  }
}
