// A reply's `show` blocks (@yaks/markdown `Part`) where the reply leaves as
// words: by email, text message or a chat room. Each part is read from the
// Operator's store as the person the reply is for and drawn by @yaks/text
// through the registry the page draws with (@yaks/mail/parts), as
// Markdown: an entity as its id, title and status, a query as a list of them.
// A part that names an app (`<app>: <query>`) is read from that app's store
// through the person's reach (`AppRows`), and drawn in the app's words.
import type { Bundle, ReadOpts } from '@yaks/graph'
import { taskEntityPath } from '@yaks/platform/routes'
import type { Request } from './operator-receive.ts'

// The read and the draw are @yaks/mail's, which an app's own letter says its
// parts with too. `AppRows` here answers the rows of an app in the Operator's
// space, with the words that app speaks.
export { type AppRows, partsSaid } from '@yaks/mail/parts'

/** Where an entity opens in the space at `slug`, on the deployment at `home`
 * (@yaks/platform/host `url`): the link a part said in words carries. */
export let linkIn = (home: string, slug: string) => (eid: string): string =>
  new URL(taskEntityPath(slug, eid), home).href

/** Whom a reply's parts are read as. A reply that reaches more than its asker
 * (a group text, a shared chat or voice room: `group` or `writer`) is read as
 * nobody, so each part is the words that name it and nobody in the room gets
 * rows the narrowest of them may not see. A person's own reply reads as them,
 * at the `level` they hold in the space: without it the store shows them only
 * what is theirs, and a task nobody owns is said as its id alone. */
export let readerOf = (
  request: Pick<Request, 'person' | 'group' | 'writer'>,
  level?: string | null,
): ReadOpts | undefined =>
  request.group?.length || request.writer || !request.person
    ? undefined
    : { person: request.person, ...level ? { level } : {} }

/** Whom an answer to words a channel's door took in itself (`intake`) is read
 * as: nobody where any of them was said in a chat room others share, which
 * is every chat message not said to the bot alone (`addressed: 'direct'`),
 * so the room is never shown rows only one of them may read; otherwise the
 * conversation's person, at the `level` they hold in the space.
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
  level?: string | null,
): ReadOpts | undefined =>
  !person || items.some((b) => {
      let m = b?.chat_message as { addressed?: string } | undefined
      return m && m.addressed != 'direct'
    })
    ? undefined
    : { person, ...level ? { level } : {} }
