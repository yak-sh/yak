/**
 * Friends over every signed-in page of yaks.app (T-3528), drawn from the
 * person's rows (./account-rows.ts): a tab of the side-car (./sidecar-view.ts)
 * saying who is online and how many messages wait, and the pane it opens
 * over the page. The pane lists each friend, online first, with their last
 * message or when they were last on; pressed, a friend's conversation opens
 * in its place, with a box to write in; and a friend is asked by their
 * email, or sent the person's invite, in the side-car's invite pane, which
 * the list's Add a friend opens (./invite-view.ts). What can be done with a
 * friend (`friendActions`) is declared once: their row's press and their
 * menu (a right-click or a long press on the row, @yaks/ux/context-menu, and
 * the ⋯ in their conversation's head) are drawn from it.
 *
 * It is drawn again from the tab's page graph each time a row moves or the
 * person moves in it (./friends-dock-browser.ts), from what the tab holds,
 * so opening it and changing conversations draw in one frame.
 *
 * @module
 */
import { createElement as h, type ReactNode } from 'react'
import { datedRows } from '@yaks/ux/conversation'
import {
  ActionMenu,
  actionProps,
  type Actions,
  menuOf,
  MoreMenu,
} from '@yaks/ux/context-menu'
import type { IconNode } from 'lucide'
import { Badge } from '@yaks/ui/Badge'
import { Button } from '@yaks/ui/Button'
import { Card } from '@yaks/ui/Card'
import { Composer } from '@yaks/ui/Composer'
import { Dock } from '@yaks/ui/Dock'
import { Dot } from '@yaks/ui/Dot'
import { ErrorNotice } from '@yaks/ui/ErrorNotice'
import { Form } from '@yaks/ui/Form'
import { Icon } from '@yaks/ui/Icon'
import { More, Search, Toolbar } from '@yaks/ui/parts'
import { Identity } from '@yaks/ui/Identity'
import { Loading } from '@yaks/ui/Loading'
import { Modal } from '@yaks/ui/Modal'
import { pane, Sidecar } from '@yaks/ui/Sidecar'
import { Rows } from '@yaks/ui/Rows'
import { SideNav } from '@yaks/ui/SideNav'
import { Transcript } from '@yaks/ui/Transcript'
// @ts-types="@yaks/ui/lucide"
import ChevronLeft from 'lucide/dist/esm/icons/chevron-left.mjs'
// @ts-types="@yaks/ui/lucide"
import UserPlus from 'lucide/dist/esm/icons/user-plus.mjs'
// @ts-types="@yaks/ui/lucide"
import Users from 'lucide/dist/esm/icons/users.mjs'
import type { Befriended, FriendMessage } from './account-rows.ts'
import { appTile } from './app-tile.ts'
import { FACE, FRIENDS_TAB } from './friends-pane.ts'
import { empty, said } from './page-parts.ts'
import { managePath } from './routes.ts'
import { INVITE_PANE } from './invite-view.ts'
import { activityOf, online, seenWords } from './presence.ts'
import { possessive } from '@yaks/text'

/** Whose the dock is, and the zone their friends' spaces answer under. */
export type DockView = { person: string; apex: string }

/** Where the person is in the dock: the friend whose conversation is open,
 * if any, the message a toast says just came, if any, and why a removal was
 * refused, if one was. */
export type DockAt = {
  friend?: string
  name?: string
  toast?: string
  refused?: string
  ask?: { words: string; refused?: boolean }
  askEmail?: string
}

/** A message as the dock holds it. */
export type Held = FriendMessage & { eid: string }

export { FACE, FRIENDS_TAB }

/** The dock's element, its pane of the side-car. */
export let DOCK = pane(FRIENDS_TAB)

/** The mark on the side-car's toasts, which the dock draws into. */
export let TOASTS = 'data-dock-toasts'

/** How many online friends' faces the tab shows. */
let FACES = 3

let glyph = (of: IconNode) => h(Icon, { of })

let initial = (name: string) => (name.trim()[0] ?? '?').toUpperCase()

/** The messages from `friend` to `me` not yet read. */
export let unread = (messages: Held[], me: string, friend?: string): Held[] =>
  messages.filter((m) =>
    m.to == me && !m.read && (friend == undefined || m.from == friend)
  )

/** The messages between `me` and `friend`, oldest first. */
export let between = (messages: Held[], me: string, friend: string): Held[] =>
  messages.filter((m) =>
    (m.from == me && m.to == friend) || (m.from == friend && m.to == me)
  )

let tone = { active: 'positive', away: 'caution', offline: 'offline' }
let status = { active: 'Active', away: 'Away', offline: 'Offline' }

/** The friends tab: what it says to a reader who cannot see it, and its
 * face, the faces of a few friends online (else the friends glyph), the
 * strongest presence among them, and how many messages wait. */
export let dockTab = (
  friends: Befriended[] = [],
  messages: Held[] = [],
  me = '',
): { label: string; face: ReactNode } => {
  let waiting = unread(messages, me).length
  let here = friends.filter((f) => online(f.seen))
  let active = here.filter((f) => activityOf(f.seen) == 'active').length
  let away = here.length - active
  let said = [
    waiting ? `${waiting} unread` : '',
    active ? `${active} active` : '',
    away ? `${away} away` : '',
    !here.length && friends.some((f) => activityOf(f.seen) == 'offline')
      ? '0 online'
      : '',
  ].filter(Boolean).join(', ')
  return {
    label: said ? `Friends: ${said}` : 'Friends',
    face: [
      here.length
        ? h(
          Sidecar.Faces,
          { key: 'faces', 'aria-hidden': 'true' },
          here.slice(0, FACES).map((f) =>
            h(
              Identity.Avatar,
              { key: f.person, person: f.person, 'data-tip': f.name },
              initial(f.name),
            )
          ),
        )
        : h('span', { key: 'glyph', className: 'Sidecar_Face' }, glyph(Users)),
      waiting
        ? h(Badge, { key: 'waiting', 'data-dock-waiting': '' }, String(waiting))
        : null,
    ],
  }
}

/** The friends tab as a page draws it before its rows are in. */
export let friendsTab = () =>
  h(
    Sidecar.Item,
    {
      type: 'button',
      role: 'tab',
      'data-item': FRIENDS_TAB,
      'aria-selected': 'false',
      'aria-controls': DOCK,
      'aria-label': 'Friends',
      'data-tip': 'Friends',
    },
    h('span', { [FACE]: '', style: { display: 'contents' } }, dockTab().face),
  )

/** The id of the menu of the friend `person`. */
export let friendMenuId = (person: string) => `friend-menu-${person}`

/** What can be done with a friend, declared once: message them, which their
 * row's press does too, and remove them, or withdraw the request to someone
 * asked, who is never told. The dock's script answers each press by its
 * marks (./friends-dock-browser.ts). */
export let friendActions = (f: Pick<Befriended, 'person' | 'asking'>) =>
  ({
    message: f.asking
      ? undefined
      : { label: 'Message', data: { 'dock-friend': f.person } },
    remove: {
      label: f.asking ? 'Withdraw request' : 'Remove friend',
      data: { 'friend-remove': f.person },
      danger: true,
    },
  }) satisfies Actions

// A friend's menu: what their row's right-click and long press open.
let friendMenu = (f: Befriended) =>
  h(ActionMenu, {
    key: f.person,
    id: friendMenuId(f.person),
    entity: { eid: f.person, title: f.name },
    label: f.name,
    actions: friendActions(f),
  })

// A friend's initial, wearing their presence: `small` in a row of the list.
let face = (f: Befriended, mod?: 'small') => {
  let activity = activityOf(f.seen)
  return h(
    Identity.Avatar,
    { mod, className: 'Friend_Avatar', person: f.person },
    initial(f.name),
    activity
      ? h(Dot, {
        mod: tone[activity],
        className: 'Friend_Dot Dock_Presence',
        role: 'img',
        'aria-label': status[activity],
      })
      : null,
  )
}

// One friend in the list, a row as the sidebar's links are: their face,
// their name, their last message or when they were last on, and how many of
// theirs wait. Someone asked is listed as waiting on their yes, with nothing
// to press until they say it.
let friendRow = (f: Befriended, mine: Held[], me: string, now: number) => {
  let last = mine.at(-1)
  let { message } = friendActions(f)
  let waiting = f.asking ? 0 : unread(mine, me).length
  let note = f.asking
    ? 'Pending until they accept'
    : last
    ? `${last.from == me ? 'You: ' : ''}${last.words}`
    : seenWords(f.seen, now)
  return h(
    SideNav.Link,
    {
      key: f.person,
      'data-key': f.person,
      className: 'Dock_Friend',
      ...menuOf(friendMenuId(f.person)),
      ...(message
        ? actionProps(message)
        : { as: 'div', 'data-dock-asking': f.person }),
    },
    h(SideNav.Mark, null, face(f, 'small')),
    h(
      SideNav.Label,
      null,
      f.name,
      note ? h(SideNav.Note, null, note) : null,
    ),
    waiting ? h(Badge, null, String(waiting)) : null,
  )
}

let asking = (at: DockAt) =>
  h(
    Form,
    { 'data-friend-ask': '', 'data-key': 'friend-ask' },
    h(
      Form.Field,
      null,
      h(Form.Label, { htmlFor: 'friend-email' }, 'Add a friend by email'),
      h(
        Composer,
        null,
        h(Composer.Field, {
          id: 'friend-email',
          name: 'email',
          type: 'email',
          defaultValue: at.askEmail,
          required: true,
          autoComplete: 'off',
          spellCheck: false,
          placeholder: 'Friend’s email',
        }),
        h(Composer.Send, { type: 'submit' }, 'Add'),
      ),
    ),
    said(at.ask?.words, at.ask?.refused),
  )

// The invite opens in the sidecar, or on its account page from an app's dock.
let inviting = (view: DockView) =>
  h(
    Button,
    {
      href: `https://${view.apex}${managePath('invite')}`,
      'aria-controls': INVITE_PANE,
    },
    glyph(UserPlus),
    'Add a friend',
  )

// Every friend, online first, with what each last said; while the rows are
// not in yet, that they are coming.
let list = (
  view: DockView,
  friends: Befriended[] | undefined,
  messages: Held[],
  now: number,
  at: DockAt,
) => {
  return [
    friends?.length
      ? h(
        Toolbar,
        { as: Dock.Head },
        h(Toolbar.Text, null, h(Toolbar.Title, { as: 'h2' }, 'Friends')),
        h(Search, {
          label: 'Search friends',
          controls: 'friends-list',
          items: '.Dock_Friend',
        }),
      )
      : null,
    h(
      Dock.Body,
      { id: 'friends-list' },
      at.refused ? h(ErrorNotice, null, at.refused) : null,
      asking(at),
      inviting(view),
      !friends ? h(Loading, null, 'Finding your friends…') : friends.length
        ? [
          h(
            SideNav,
            {
              key: 'friends',
              as: 'div',
              mod: ['alone', 'column'],
              className: 'Dock_Friends',
              'aria-label': 'Friends',
              // Friends arrive row by row as the panel opens, and come and
              // go as the person watches (@yaks/ui/motion).
              'data-arrive': '',
            },
            friends.map((f) =>
              friendRow(
                f,
                between(messages, view.person, f.person),
                view.person,
                now,
              )
            ),
          ),
          ...friends.map(friendMenu),
        ]
        : empty(
          'No friends on yaks.app yet',
          h(
            'p',
            null,
            'Friend requests appear in Updates.',
          ),
        ),
    ),
  ]
}

/** One message: mine at the right, theirs at the left, with its author if
 * an Operator wrote it. Updates draws a friend's unread ones with it
 * (./updates-view.ts). */
export let messageLine = (
  m: Held,
  me: string,
  name: string,
  divider?: ReactNode,
) => {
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
        null,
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

// A friend's conversation in place of the list: back to it, who they are and
// where, what they shared, what was said, and a box to say more.
let conversation = (
  view: DockView,
  f: Befriended,
  messages: Held[],
  now: number,
  canSend: boolean,
) => {
  let talk = between(messages, view.person, f.person)
  let seen = seenWords(f.seen, now)
  return [
    h(Modal.Head, {
      as: Dock.Head,
      leading: h(Card.Action, {
        type: 'button',
        'aria-label': 'All friends',
        'data-tip': 'All friends',
        'data-dock-back': '',
      }, glyph(ChevronLeft)),
      mark: face(f),
      title: f.name,
      subtitle: seen,
      actions: canSend
        ? h(MoreMenu, {
          as: Card.Action,
          id: friendMenuId(f.person),
          entity: { eid: f.person, title: f.name },
          label: `What to do with ${f.name}`,
          actions: { remove: friendActions(f).remove },
        })
        : null,
    }),
    h(
      Transcript.History,
      { as: Dock.Body, 'data-dock-said': f.person },
      f.shared.length
        ? h(
          More,
          { mod: 'quiet' },
          h(
            More.Summary,
            null,
            `${f.shared.length} ${f.shared.length == 1 ? 'app' : 'apps'} of ${
              possessive(f.name)
            } open to you`,
          ),
          h(
            Rows,
            { as: 'ul' },
            f.shared.map((a) => {
              let host = `${a.space}.${view.apex}`
              return appTile(
                { eid: a.eid, slug: a.slug, title: a.title },
                { at: `https://${host}`, host, editor: true },
              )
            }),
          ),
        )
        : null,
      talk.length
        ? h(
          Transcript.Lines,
          null,
          datedRows(
            talk,
            (m, time) => messageLine(m, view.person, f.name, time),
            now,
          ),
        )
        : canSend
        ? h(
          Identity.Note,
          { as: 'p', className: 'Dock_Quiet' },
          `Say hello to ${f.name}.`,
        )
        : null,
    ),
    canSend
      ? h(
        Dock.Foot,
        null,
        h(
          Composer,
          {
            as: 'form',
            'data-friend-message': f.person,
            // Each friend's own box, so a draft never moves to another.
            'data-key': f.person,
          },
          h(Composer.Field, {
            lines: true,
            id: 'dock-say',
            name: 'say',
            maxlength: 4000,
            required: true,
            enterkeyhint: 'send',
            placeholder: `Message ${f.name}`,
            'aria-label': `Message ${f.name}`,
          }),
          h(Composer.Send, { type: 'submit' }, 'Send'),
          said(),
        ),
      )
      : null,
  ]
}

/** What the dock holds: its pane's name and what it shows, the list or a
 * friend's conversation, and a toast where one is said. */
export let dockView = (
  view: DockView,
  friends: Befriended[] | undefined,
  messages: Held[],
  at: DockAt = {},
  now: number = Date.now(),
) => {
  let current = at.friend &&
    friends?.find((f) => f.person == at.friend && !f.asking)
  let open = current ||
    (at.friend && at.name
      ? { person: at.friend, name: at.name, shared: [] }
      : undefined)
  let toast = at.toast && messages.find((m) => m.eid == at.toast)
  let from = toast && friends?.find((f) => f.person == toast.from)
  return {
    label: open ? `${open.name} and you` : 'Friends',
    on: open ? open.person : '',
    pane: open
      ? conversation(view, open, messages, now, !!current)
      : list(view, friends, messages, now, at),
    toast: from && toast
      ? h(
        Dock.Toast,
        {
          type: 'button',
          role: 'status',
          'data-dock-friend': from.person,
          'data-dock-toast': toast.eid,
        },
        h('b', null, from.name),
        ': ',
        toast.words,
      )
      : null,
  }
}

/** The dock as a page draws it before its rows are in: the side-car's
 * friends pane, shut, saying they are coming. */
export let dock = (view: DockView) =>
  h(
    Sidecar.Pane,
    {
      id: DOCK,
      role: 'tabpanel',
      hidden: true,
      'aria-label': 'Friends',
      'data-pane': FRIENDS_TAB,
      'data-first-field': '#friend-email, #dock-say',
      'data-friends-dock': JSON.stringify(view),
    },
    ...dockView(view, undefined, []).pane,
  )

/** Where a toast about a message that just came stands, beside the tabs. */
export let dockToasts = () => h(Sidecar.Toasts, { [TOASTS]: '' })
