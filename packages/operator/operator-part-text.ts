// A reply's `show` blocks (@yaks/markdown `Part`) where the reply leaves as
// words: by email, text message or a chat room. Each part is read from the
// Operator's store as the person the reply is for and drawn by @yaks/text
// through the registry the page draws with (./operator-part-browser.ts), as
// Markdown: an entity as its id, title and status, a query as a list of them.
import type { Bundle, ReadOpts } from '@yaks/graph'
import { human, parse } from '@yaks/id'
import { type Part, partsAs } from '@yaks/markdown/structural'
import { taskEntityPath } from '@yaks/platform/routes'
import { whole } from '@yaks/query'
import { parse as asked, windowOf } from '@yaks/query/core'
import type { Registry } from '@yaks/render'
import { views } from '@yaks/render/views'
import { views as docViews } from '@yaks/doc/views'
import { views as taskViews } from '@yaks/task/views'
import { drawPart, markdown, tree } from '@yaks/text'
import type { OperatorStore } from './operator-store.ts'
import type { Request } from './operator-receive.ts'

let registry = {
  renderers: [
    ...taskViews.renderers,
    ...docViews.renderers,
    ...views.renderers,
  ],
} as Registry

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

/** Where an entity opens in the space at `slug`, on the deployment at `home`
 * (@yaks/platform/host `url`): the link a part said in words carries. */
export let linkIn = (home: string, slug: string) => (eid: string): string =>
  new URL(taskEntityPath(slug, eid), home).href

/** Whom a reply's parts are read as. A reply that reaches more than its asker
 * (a group text, a shared chat or voice room: `group` or `writer`) is read as
 * nobody, so each part is the words that name it and nobody in the room gets
 * rows the narrowest of them may not see. A person's own reply reads as them. */
export let readerOf = (
  request: Pick<Request, 'person' | 'group' | 'writer'>,
): ReadOpts | undefined =>
  request.group?.length || request.writer || !request.person
    ? undefined
    : { person: request.person }

/** Whom an answer to words a channel's door took in itself (`intake`) is read
 * as: nobody where any of them was said in a chat room others share, which
 * is every chat message not said to the bot alone (`addressed: 'direct'`),
 * so the room is never shown rows only one of them may read; otherwise the
 * conversation's person.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * let said = (addressed?: string) => ({ entity: { eid: 'm' }, chat_message: { addressed } })
 * equal(heardBy('ada', [said('direct')]), { person: 'ada' })
 * equal(heardBy('ada', [said('mention')]), undefined)
 * ```
 */
export let heardBy = (
  person: string | undefined,
  items: (Bundle | undefined)[],
): ReadOpts | undefined =>
  !person || items.some((b) => {
      let m = b?.chat_message as { addressed?: string } | undefined
      return m && m.addressed != 'direct'
    })
    ? undefined
    : { person }

/** `text` with each part it shows said in words. Nothing is read without a
 * person to read as, and a part nothing answers is the words that name it. */
export let partsSaid = async (
  g: Pick<OperatorStore['g'], 'read' | 'vocab'>,
  text: string,
  read?: ReadOpts,
  link?: (eid: string) => string | undefined,
): Promise<string> => {
  let found: Part[] = []
  partsAs(text, (part) => (found.push(part), ''))
  if (!found.length) return text
  let rows = await Promise.all(found.map(async (part): Promise<Bundle[]> => {
    if (!read?.person) return []
    // A query the model wrote wrongly is its own words, not a failure.
    try {
      let line = lineOf(part)
      let got = line ? await g.read(whole(line), read) : []
      return Array.isArray(got) ? got as Bundle[] : []
    } catch {
      return []
    }
  }))
  let { vocab } = g
  let ctx: Record<string, unknown> = {
    id: human(vocab),
    kind: (b: Bundle) => vocab.kindOf(b),
    name: (eid: string) => eid,
    when: (at: string) => at,
    link,
    show: (b: Bundle, view: string) => tree(registry, b, view, vocab, ctx),
  }
  return partsAs(text, (part, i) =>
    markdown(
      drawPart(registry, { ...part, view: 'Part' }, () => rows[i], vocab, ctx),
    ))
}
