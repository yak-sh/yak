// Who an app's model call is for, read from its transcript in the app's store
// (meter.ts `Whose`).
import type { Comp, Graph } from '@yaks/graph'
import { type Level, writes } from '@yaks/member'
import { audienceOf } from './app-session-access.ts'
import { grantEid } from './app-authority.ts'
import type { Whose } from '@yaks/model/space-spending'
import type { VocabDoc } from '@yaks/vocab'

/**
 * The person whose work a call on `transcript` is, and the visitor whose share
 * of the space's budget it spends (@yaks/billing/meter `visiting`) and their
 * calls of the day (@yaks/billing/meter `visitorCalls`), if it is a visitor's.
 *
 * The turn is the transcript's starter's, since a visitor writes lines only in
 * transcripts they started (app-authority.ts `WITHIN`). One signed in is its
 * person. Outside embedded chat, only an app whose manifest opens its models has visitor turns:
 * elsewhere `using` is an editor's to write (app-authority.ts `FLOORS`). There,
 * the starter is a visitor unless it is someone whose vouched level here writes
 * (app-writes.ts `vouching` keeps it); nobody signed in is a visitor too, named
 * by the browser they came through, so every transcript they start counts
 * against the same calls of the day. A transcript
 * nobody wrote, not even through a browser's vouched via, or the app wrote
 * itself, is the app's own automation (a scheduled call's): no person's, and
 * spent as a member's.
 */
export let whoseOf = async (
  at: {
    app: string | null
    manifest: () => VocabDoc
    graph: Pick<Graph, 'get'>
  },
  transcript?: string,
): Promise<Whose> => {
  if (!transcript) return {}
  let [session] = await at.graph.get([transcript])
  let access = audienceOf(session)
  if (access) {
    return {
      visitor: access.visitor,
      ...access.browser ? {} : { person: access.visitor },
    }
  }
  let { by, via } = (session?.created ?? {}) as Comp
  let open = at.manifest().models == 'open'
  if (typeof by != 'string') {
    return open && typeof via == 'string' ? { visitor: via } : {}
  }
  if (by == at.app) return {}
  if (!open) return { person: by }
  let [grant] = await at.graph.get([grantEid(at.app!, by)])
  return writes((grant?.grant as Comp | undefined)?.access as Level)
    ? { person: by }
    : { visitor: by, person: by }
}
