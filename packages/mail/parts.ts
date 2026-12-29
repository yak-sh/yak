// The `show` blocks of a text (@yaks/markdown `Part`) where the text leaves as
// words: a letter, a text message, a chat room. Each part is read from the
// store as the person the words are for and drawn by @yaks/text through the
// registry a page draws with, as Markdown: an entity as its id, title, status
// and link, a query as a list of them. Nothing is read with nobody to read as.
import type { Bundle, Graph, ReadOpts } from '@yaks/graph'
import { human, parse } from '@yaks/id'
import { type Part, partOf, partsAs } from '@yaks/markdown/structural'
import { whole } from '@yaks/query'
import { parse as asked, windowOf } from '@yaks/query/core'
import type { Registry } from '@yaks/render'
import { drawPart, markdown, tree } from '@yaks/text'
import type { Part as Drawn } from './md.ts'

/** The store a part is read from. */
export type Shown = Pick<Graph, 'read' | 'vocab'>

// Imported at the first part, so a text that shows none reads no view.
let views: Promise<Registry> | undefined
let registry = (): Promise<Registry> =>
  views ??= Promise.all([
    import('@yaks/task/views'),
    import('@yaks/doc/views'),
    import('@yaks/render/views'),
  ]).then((all) =>
    ({
      renderers: all.flatMap((m) => m.views.renderers),
    }) as Registry
  )

// How many rows a query's part lists when it names no limit (@yaks/ux `Part`).
let MOST = 20

// The line a part asks of the store; none for an app's rows or a bundle.
let lineOf = (part: Part): string | undefined => {
  if ('id' in part) {
    let said = parse(part.id)
    return said?.prefix
      ? `.entity.num=${said.num}&.entity.prefix=${said.prefix}&*`
      : `.entity.eid=${part.id}&*`
  }
  if (!('query' in part) || part.app) return undefined
  return windowOf(asked(part.query)).limit != null
    ? part.query
    : `${part.query}&.limit=${MOST}`
}

// Each part as Markdown, in the order given.
let drawn = async (
  g: Shown,
  found: Part[],
  read?: ReadOpts,
  link?: (eid: string) => string | undefined,
): Promise<string[]> => {
  let rows = await Promise.all(found.map(async (part): Promise<Bundle[]> => {
    if (!read?.person) return []
    // A query its writer wrote wrongly is their own words, not a failure.
    try {
      let line = lineOf(part)
      let got = line ? await g.read(whole(line), read) : []
      return Array.isArray(got) ? got as Bundle[] : []
    } catch {
      return []
    }
  }))
  let { vocab } = g
  let reg = await registry()
  let ctx: Record<string, unknown> = {
    id: human(vocab),
    kind: (b: Bundle) => vocab.kindOf(b),
    name: (eid: string) => eid,
    when: (at: string) => at,
    link,
    show: (b: Bundle, view: string) => tree(reg, b, view, vocab, ctx),
  }
  return found.map((part, i) =>
    markdown(
      drawPart(reg, { ...part, view: 'Part' }, () => rows[i], vocab, ctx),
    )
  )
}

let partsIn = (text: string): Part[] => {
  let found: Part[] = []
  partsAs(text, (part) => (found.push(part), ''))
  return found
}

/** `text` with each part it shows said in words. Nothing is read without a
 * person to read as, and a part nothing answers is the words that name it. */
export let partsSaid = async (
  g: Shown,
  text: string,
  read?: ReadOpts,
  link?: (eid: string) => string | undefined,
): Promise<string> => {
  let found = partsIn(text)
  if (!found.length) return text
  let said = await drawn(g, found, read, link)
  return partsAs(text, (_part, i) => said[i])
}

/** What draws each part of a letter's `body` (./md.ts `Part`), read as
 * `read`'s person; none where the body shows no part. */
export let partsDrawn = async (
  g: Shown,
  body: string,
  read: ReadOpts,
  link?: (eid: string) => string | undefined,
): Promise<Drawn | undefined> => {
  let found = partsIn(body)
  if (!found.length) return undefined
  let said = await drawn(g, found, read, link)
  let by = new Map(found.map((part, i) => [JSON.stringify(part), said[i]]))
  return (info, inner) => {
    let part = partOf(inner, `show ${info}`)
    return part && by.get(JSON.stringify(part))
  }
}
