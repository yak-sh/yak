// Workspace backends that keep their own process IDs can publish their
// receipts in the graph without knowing anything about the graph themselves.
import type { Comp, Eid, Graph } from '@yaks/graph'
import { derivedEid, mint } from '@yaks/graph/identity'
import { recordings } from './recording.ts'
import type { Workspace } from './workspace.ts'

/** Give a workspace graph identities for its running commands and exits. */
export let recordedWorkspace = (
  g: Graph,
  workspace: Eid,
  port: Workspace,
): Workspace => {
  let idOf = (call: Eid) => derivedEid(`workspace process|${workspace}|${call}`)
  let { recording, during } = recordings()
  let record = async (eid: Eid, asked: string = eid) => {
    let [row] = await during(
      asked,
      'reading its process record',
      () => g.get([eid], ['process', 'exit']),
    )
    return (row?.process as Comp | undefined)?.workspace == workspace
      ? row
      : undefined
  }
  let named = (eid: Eid, handle: string, asked: string = eid) =>
    during(
      asked,
      'recording the id the machine gave it',
      () =>
        g.apply([{ entity: { eid }, process: { handle } }], { trusted: true }),
    )
  // The machine's id for a recorded process. The row is written before the
  // machine is asked, so a start cut off between the two leaves one with no
  // handle: only the machine knows whether that command ran. A machine that
  // keeps no receipts cannot say, so there the row counts as a start.
  let handle = async (
    row: NonNullable<Awaited<ReturnType<typeof record>>>,
    asked?: string,
  ): Promise<string | undefined> => {
    let { eid } = row.entity
    let { handle, pid } = row.process as Comp
    if (handle != null) return String(handle)
    if (pid != null || row.exit || !port.receipt) return eid
    let found = await port.receipt(eid)
    if (found != null) await named(eid, found, asked)
    return found
  }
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
    let at = await handle(row)
    let seen = at == null ? null : await port.look(at)
    if (!seen) return null
    let pid = seen.pid != null && seen.pid != old.pid ? seen.pid : undefined
    if (pid != null || seen.exit) {
      await during(
        eid,
        'recording what the machine said of it',
        () =>
          g.apply([{
            entity: { eid },
            ...pid == null ? {} : { process: { pid } },
            ...seen.exit
              ? { exit: seen.exit.code == null ? {} : seen.exit }
              : {},
          }], { trusted: true }),
      )
    }
    return seen
  }
  return {
    ...port,
    recording,
    start: async (command, cwd, call, session) => {
      let eid = call ? idOf(call) : mint()
      let asked = call ?? eid
      let prior = await record(eid, asked)
      if (prior && await handle(prior, asked) != null) return eid
      if (!prior) {
        await during(
          asked,
          'recording it before the machine was asked',
          () =>
            g.apply([{
              entity: { eid },
              process: {
                workspace,
                command,
                cwd,
                ...call ? { request: call } : {},
              },
              $was: { process: { workspace: null } },
              ...session ? { $actor: { via: session } } : {},
            }], { trusted: true }),
        )
      }
      let remote = await port.start(command, cwd, eid, session)
      await named(eid, remote, asked)
      return eid
    },
    receipt: async (call) => {
      let row = await record(idOf(call), call)
      return row && await handle(row, call) != null ? row.entity.eid : undefined
    },
    look,
    tail: async (eid, n) => {
      let row = await record(eid)
      let at = row && await handle(row)
      return at == null ? [] : await port.tail(at, n)
    },
    kill: async (eid, signal) => {
      let row = await record(eid)
      if (!row || row.exit) return
      let at = await handle(row)
      if (at != null) await port.kill(at, signal)
    },
  }
}
