/**
 * A stop (./operator-stop.ts) carried out in the Operator's store: the
 * conversation named, with every helper under it.
 *
 * @module
 */
import { addressed, type Bundle, type Comp } from '@yaks/graph'
import { line } from '@yaks/query'
import { owns } from './operator-access.ts'
import type { OperatorStore } from './operator-store.ts'

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

// A task's sessions, oldest first.
export let sessionsOf = async (
  store: Pick<OperatorStore, 'g'>,
  task: string,
): Promise<Bundle[]> => {
  // The ones it keeps, and the ones started on it.
  let [links, started] = await Promise.all([
    store.g.read(line`.contains .edge.from=${task}`),
    store.g.read(line`.session.task=${task}&.fields=entity.eid`),
  ])
  let ids = new Set([
    ...links.map((b) => String(comp(b, 'edge')!.to)),
    ...started.map((b) => b.entity.eid),
  ])
  return (await store.g.get([...ids]))
    .filter((b) => b?.session)
    .sort((a, b) =>
      String(comp(a, 'created')?.at).localeCompare(
        String(comp(b, 'created')?.at),
      )
    )
}

/** `open`, named by eid or short id, stopped by `who`: a task by its newest
 * session. The platform's admin (`administrative`) may stop anyone's. Answers
 * the session, with `stop` where any of it was at work, or undefined for one
 * that is missing or not theirs. */
export let stopped = async (
  store: OperatorStore,
  who: { person: string; space: string },
  open: string,
  administrative = false,
): Promise<Bundle | undefined> => {
  let [eid] = await addressed(store.g, [open])
  if (!administrative && !await owns(store, eid, who)) return
  let [row] = await store.g.get([eid])
  let session = row?.session
    ? eid
    : row?.task
    ? (await sessionsOf(store, eid)).at(-1)?.entity.eid
    : undefined
  if (!session) return
  let { stopAll } = await import('@yaks/session')
  let any = await stopAll(store.g, session, who.person)
  return { entity: { eid: session }, ...any ? { stop: {} } : {} }
}
