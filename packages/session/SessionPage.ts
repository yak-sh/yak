// A session's page, over a conversation drawn by its host: what it is called,
// how it stands, the way out to the session that started it, and beside the
// conversation the helpers it set going (./work.ts). It names no persona and
// no host, so any session is drawn on it; ./page.ts reads one and serves it.
import { createElement as h, type ReactNode } from 'react'
import { Button, Head, Popover } from '@yaks/ui/parts'
import { type Aside, type Standing, word } from './now.ts'
import { Happening, Mark } from './work.ts'

/** What a session's page says around its conversation. */
export type SessionPageProps = {
  title: string
  standing: Standing
  /** when it began, and once it ended, when */
  since: string
  until?: string
  model?: string
  /** the helpers it set going */
  aside: Aside
  now: number
  /** the session that started it */
  parent?: { title: string; href: string }
  /** the way to its newest lines, where it has any */
  newest?: string
  /** the conversation */
  children?: ReactNode
}

/** A session's page: its head, its conversation, and its helpers beside it. */
export let SessionPage = (
  {
    title,
    standing,
    since,
    until,
    model,
    aside,
    now,
    parent,
    newest,
    children,
  }: SessionPageProps,
): ReactNode =>
  h(
    'main',
    { className: 'SessionPage' },
    h(
      Head.Page,
      {
        eyebrow: parent &&
          h('a', { href: parent.href }, `Back to ${parent.title}`),
        title,
        actions: newest &&
          h(Button, { mod: 'quiet', href: newest }, 'Newest'),
      },
      h(
        Head.Facts,
        null,
        h('span', null, h(Mark, { standing }), ' ', word(standing)),
        since && h(
          'span',
          null,
          until ? 'Ended ' : 'Started ',
          h(Popover.Time, { at: until ?? since, now }),
        ),
        model,
      ),
    ),
    h(
      'div',
      { className: 'SessionPage_Body' },
      h(
        'section',
        { 'aria-label': 'Conversation' },
        children,
        h('div', {
          id: 'newest',
        }),
      ),
      aside.helpers.length
        ? h(
          'aside',
          { 'aria-label': 'Helpers' },
          h(Happening, { aside, now }),
        )
        : null,
    ),
  )
