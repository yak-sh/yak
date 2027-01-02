import { createElement as h, type ReactNode } from 'react'
import { Transcript } from '@yaks/ui/Transcript'
import { possessive } from '@yaks/text'
import type { FriendMessage } from './account-rows.ts'
import type { El } from '@yaks/ui/parts'

type Held = FriendMessage & { eid: string }

/** One message: mine at the right, theirs at the left, with its author if
 * an Operator wrote it. Updates draws a friend's unread ones with it
 * (./updates-view.ts). */
export let messageLine = (
  m: Held,
  me: string,
  name: string,
  divider?: ReactNode,
): El => {
  let mine = m.from == me
  return h(
    Transcript.Row,
    { key: m.eid, 'data-key': m.eid },
    divider,
    h(
      Transcript.Entry,
      { mod: mine ? 'theirs' : 'other' },
      h(
        Transcript.Bubble,
        { mod: !mine && 'other' },
        m.words,
        m.invite
          ? [' ', h('a', { href: m.invite, rel: 'noreferrer' }, 'Join game')]
          : null,
      ),
      m.operator
        ? h(
          Transcript.Meta,
          null,
          `${mine ? 'Your' : possessive(name)} Operator`,
        )
        : null,
    ),
  )
}
