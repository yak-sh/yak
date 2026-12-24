/**
 * What can be done with a line of an Operator conversation, declared once
 * for every place one is drawn: the line's ⋯ and its menu (a right-click,
 * a long press: @yaks/ux/context-menu) are drawn from `entryActions`, and
 * the page's script answers what only it can do
 * (./entry-actions-browser.ts `entryPresses`).
 *
 * ```ts
 * import { entryActions } from '@yaks/operator/entry-actions'
 * import { equal } from '@yaks/testing'
 *
 * let words = { id: 'e1', text: 'Hi', entries: [] as string[], hidden: false }
 * equal(Object.keys(entryActions(words)), ['copy', 'quote', 'link', 'hide'])
 * equal(entryActions(words).hide, undefined)
 * equal(
 *   entryActions({ ...words, entries: ['e1', 'e2'], hidden: true }).hide,
 *   { label: 'Restore', data: { 'entry-archive': 'e1,e2', 'entry-restore': '' } },
 * )
 * ```
 *
 * @module
 */
import type { Action, Actions } from '@yaks/ux/context-menu'

/** The id of the menu of the line `id`. */
export let entryMenuId = (id: string): string => `entry-menu-${id}`

/** A line as its actions need it: its id, its words, the entries Hide or
 * Restore changes (none for words no session has taken yet), and whether
 * they are hidden. */
export type Entry = {
  id: string
  text: string
  entries: string[]
  hidden: boolean
}

/** A reply quotes a message. A question about an entity carries its display label. */
export type ReplyReference = Pick<Entry, 'id' | 'text'> & { entity?: true }

/** A menu selection crossing from an app into the conversation. Keep the
 * identifier separate from its display label and from draft key separators. */
export let entityReference = (
  id: unknown,
  text: unknown,
): ReplyReference | undefined => {
  if (
    typeof id != 'string' || !/^[\w-]{1,64}$/.test(id) ||
    typeof text != 'string' || !text.trim()
  ) return
  return { id, text: text.trim(), entity: true }
}

/** What can be done with a line: copy its words, reply to it,
 * copy a link to it, and hide it or bring it back. */
export let entryActions = (e: Entry): Actions => ({
  copy: { label: 'Copy', copy: e.text },
  quote: { label: 'Reply', data: { 'entry-quote': e.id } },
  link: { label: 'Copy link', data: { 'entry-link': e.id } },
  hide: e.entries.length
    ? {
      label: e.hidden ? 'Restore' : 'Hide',
      data: {
        'entry-archive': e.entries.join(','),
        ...e.hidden ? { 'entry-restore': '' } : {},
      },
    } satisfies Action
    : undefined,
})
