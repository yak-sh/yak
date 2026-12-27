// What a connector files when a tool of its breaks: the tool, space and app the
// call named, the client it came through and whose account it was.
import type { Bundle, Comp } from '@yaks/graph'
import type { Directory } from '@yaks/platform/directory-client'
import {
  caught,
  defect,
  type Hit,
  refused,
  toolTags,
} from '@yaks/workerd/defects'

/** The caller a broken tool ran for. */
export type ReportingCtx = { dir: Pick<Directory, 'tested'>; person: string }

let accountOf = async (
  { dir, person }: ReportingCtx,
): Promise<Hit | undefined> => {
  if (!person) return undefined
  let test = await dir.tested(person).catch((error) => {
    caught(error, { request: 'read reporting account', person })
    return false
  })
  return { id: person, account: test ? 'test' : 'person' }
}

/** A connector failure keeps the named tool, space, app, client and account.
 * A write a tool's store kept is its answer, already reported where it was
 * held back ({@link refused}). */
export let reporter = (
  ctx: ReportingCtx,
  client?: string,
): (err: unknown, call?: Bundle, tool?: string) => Promise<void> =>
async (err, call, tool) => {
  if (refused(err)) return
  defect(err, {
    ...toolTags(tool, (call?.call as Comp | undefined)?.args),
    client,
  }, { hit: await accountOf(ctx) })
}
