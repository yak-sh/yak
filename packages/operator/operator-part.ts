// A reply's `show` block (@yaks/markdown `Part`) on the Operator's pages. The
// server draws the part from the rows its reader may read
// (./operator-part-drawn.ts), or its place as the words that name it where
// it read none; the page draws the part there, live
// (./operator-part-browser.ts). The page's graph asks for what a
// part shows on a line naming the space, which the space's Operator store
// answers as the person who asks (./operator-api.ts).
import { createElement as h, type ReactNode, useContext } from 'react'
import { Host, type Part } from '@yaks/markdown'
import type { Bundle } from '@yaks/graph'
import type { VocabDoc } from '@yaks/vocab'
import json from './vocab/operator-part.vocab.json' with { type: 'json' }

export let operatorPartWords: VocabDoc = json as VocabDoc

let LINE = /^\.operatorPart\.space=([^&]+)&(.*)$/

/** The line that asks `space`'s Operator store for `query`, as a part does. */
export let partLine = (space: string, query: string): string =>
  `.operatorPart.space=${space}&${query}`

/** The space and query a part's line asks. */
export let partsAsked = (
  line: string,
): { space: string; query: string } | undefined => {
  let [, space, query] = LINE.exec(line) ?? []
  return space ? { space, query } : undefined
}

let APP_LINE = /^\.appPart\.space=([^&]+)&\.appPart\.app=([^&]+)&(.*)$/

/** The line that asks the store of `app` in `space` for `query`, as a part
 * written `<app>: <query>` does. The page graph's door answers it as the
 * person who asks (./page-graph-door.ts). */
export let appPartLine = (space: string, app: string, query: string): string =>
  `.appPart.space=${space}&.appPart.app=${app}&${query}`

/** The space, app and query an app part's line asks. */
export let appPartAsked = (
  line: string,
): { space: string; app: string; query: string } | undefined => {
  let [, space, app, query] = APP_LINE.exec(line) ?? []
  return space ? { space, app, query } : undefined
}

/** The words a form sent on a part reaches the Operator as, a message of the
 * person's: the name it was given, and what they filled in.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * import { submittedWords } from './operator-part.ts'
 * equal(
 *   submittedWords({
 *     entity: { eid: 'e1' },
 *     Dial: { value: 6 },
 *     Submitted: { name: 'rate' },
 *   }),
 *   'rate:\n\n' + '`'.repeat(3) + 'json\n{"Dial":{"value":6}}\n' + '`'.repeat(3),
 * )
 * ```
 */
export let submittedWords = (b: Bundle): string => {
  let { entity: _, Submitted: sent, ...filled } = b
  let name = (sent as { name?: string } | undefined)?.name || 'form'
  let fence = '`'.repeat(3)
  return `${name}:\n\n${fence}json\n${JSON.stringify(filled)}\n${fence}`
}

/** The page event a sign-in part's `SignedIn{}` is heard as: whatever holds
 * the page as its visitor opens it again as the person. */
export let SIGNED_IN = 'yak-signed-in'

/** The rows a part's line answers, marked so the page's graph matches them. */
export let partRows = (space: string, rows: Bundle[]): Bundle[] =>
  rows.map((r) => ({ ...r, operatorPart: { space } }))

/** What a `show` block in the line `entry` is drawn as. */
export type Draw = (
  part: Part,
  entry: string,
  refs?: (id: string) => string | undefined,
) => ReactNode

/** What a conversation's picture keeps a part's rows under: nothing for a
 * part the server does not read (an app's rows, an unstored bundle). */
export let partKey = (part: Part): string | undefined =>
  'id' in part
    ? `id:${part.id}`
    : 'query' in part && !part.app
    ? `query:${part.query}`
    : undefined

/** The place the server draws: what the part names, and the part itself for
 * the page to draw there. */
export let place: Draw = (part, entry, refs) => {
  let said = 'id' in part
    ? part.id
    : 'query' in part
    ? part.query
    : part.name ?? (Object.keys(part.bundle).join(' ') || 'part')
  let href = 'id' in part ? refs?.(part.id) : undefined
  return h(
    'div',
    { 'data-part': JSON.stringify(part), 'data-entry': entry },
    href ? h('a', { href }, said) : h('code', null, said),
  )
}

type Props = { entry: string; draw: Draw; children?: ReactNode }

// The page's Host, with what this line's parts are drawn as.
let Parted = ({ entry, draw, children }: Props) => {
  let host = useContext(Host)
  let value = {
    ...host,
    part: (part: Part) => draw(part, entry, host.refs),
  }
  return h(Host.Provider, { value }, children)
}

/** A line whose parts are drawn by `draw`; as their places without it. */
export let parted = (
  entry: string,
  node: ReactNode,
  draw: Draw = place,
): ReactNode => h(Parted, { entry, draw }, node)
