/**
 * Friends over every signed-in page of yaks.app (T-3528), drawn from the
 * person's rows (./account-rows.ts): a launcher pinned to the corner, saying
 * who is online and how many messages wait, and the panel it opens over the
 * page. The panel lists each friend, online first, with their last message
 * or when they were last on; pressed, a friend's conversation opens in its
 * place, with a box to write in; and a friend is asked by their email, in
 * a box the press beside the list's close opens. What can be done with a
 * friend (`friendActions`) is declared once: their row's press and their
 * menu (a right-click or a long press on the row, @yaks/ux/context-menu, and
 * the ⋯ in their conversation's head) are drawn from it.
 *
 * It is drawn again from the tab's page graph each time a row moves or the
 * person moves in it (./friends-dock-browser.ts), from what the tab holds,
 * so opening it and changing conversations draw in one frame. A phone keeps
 * the launcher in the page's bar (`barLauncher`) instead of the corner.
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
import { Composer } from '@yaks/ui/Composer'
import { Dock } from '@yaks/ui/Dock'
import { Dot } from '@yaks/ui/Dot'
import { ErrorNotice } from '@yaks/ui/ErrorNotice'
import { Form } from '@yaks/ui/Form'
import { Icon } from '@yaks/ui/Icon'
import { Identity } from '@yaks/ui/Identity'
import { Loading } from '@yaks/ui/Loading'
import { Modal } from '@yaks/ui/Modal'
import { closeStyle, iconStyle } from '@yaks/ui/modal-head'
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
import { empty, said } from './page-parts.ts'
import { activityOf, online, seenWords } from './presence.ts'
import { possessive } from '@yaks/text'

/** Whose the dock is, and the zone their friends' spaces answer under. */
export type DockView = { person: string; apex: string }

/** Where the person is in the dock: the friend whose conversation is open,
 * if any, whether the box to ask a friend by email is open, the message a
 * toast says just came, if any, and why a removal was refused, if one was. */
export type DockAt = {
  friend?: string
  name?: string
  asking?: boolean
  toast?: string
  refused?: string
}

/** A message as the dock holds it. */
export type Held = FriendMessage & { eid: string }

/** The dock's element, which a swap leaves as it stands (@yaks/ui/navigate
 * `KEPT`). */
export let DOCK = 'friends'

/** The panel the launchers open. */
export let PANEL = 'friends-panel'

/** How many online friends' faces a launcher shows. */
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

// The launcher uses the strongest presence among the friends it can see.
let launcherParts = (friends: Befriended[], waiting: number, word: boolean) => {
  let here = friends.filter((f) => online(f.seen))
  let active = here.filter((f) => activityOf(f.seen) == 'active').length
  let away = here.length - active
  let dot = here.length
    ? h(Dot, {
      mod: tone[active ? 'active' : 'away'],
      className: 'Dock_Here Dock_Presence',
      'aria-hidden': 'true',
    })
    : null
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
    kids: [
      word
        ? [
          h(
            Dock.Faces,
            { 'aria-hidden': 'true' },
            here.slice(0, FACES).map((f) =>
              h(
                Dock.Face,
                { key: f.person, person: f.person, title: f.name },
                initial(f.name),
              )
            ),
          ),
          h(
            Dock.Word,
            null,
            here.length ? `Friends · ${here.length} online` : 'Friends',
          ),
        ]
        : glyph(Users),
      dot,
      waiting ? h(Badge, { 'data-dock-waiting': '' }, String(waiting)) : null,
    ],
  }
}

/** The launcher a phone keeps in the page's bar, opening the dock's panel. */
export let barLauncher = (
  friends: Befriended[] = [],
  messages: Held[] = [],
  me = '',
) => {
  let { label, kids } = launcherParts(
    friends,
    unread(messages, me).length,
    false,
  )
  return h(
    Dock.Launcher,
    {
      mod: 'bar',
      type: 'button',
      popovertarget: PANEL,
      'data-dock-bar': '',
      title: label,
      'aria-label': label,
    },
    kids,
  )
}

let close = { popovertarget: PANEL, popovertargetaction: 'hide' }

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

// The press in the list's head that opens the box to ask a friend by their
// email: the head's own button, as its close is, beside it.
let adding = (open: boolean) =>
  h(
    Modal.Close,
    {
      type: 'button',
      mod: 'quiet',
      style: closeStyle,
      'data-dock-ask': '',
      'data-tip': 'Add a friend',
      'aria-label': 'Add a friend',
      'aria-expanded': String(open),
      'aria-controls': open ? 'dock-friend-ask' : undefined,
    },
    h(Icon, { of: UserPlus, style: iconStyle }),
  )

// The box their email goes in, at the top of the list while open.
let asking = () =>
  h(
    Form,
    { id: 'dock-friend-ask', className: 'Dock_Ask', 'data-friend-ask': '' },
    h(
      Composer,
      null,
      h(Composer.Field, {
        id: 'dock-friend-email',
        name: 'email',
        type: 'email',
        required: true,
        autocomplete: 'off',
        spellcheck: 'false',
        placeholder: 'Their yaks.app email',
        'aria-label': 'Their yaks.app email',
      }),
      h(Composer.Send, { type: 'submit' }, 'Add'),
    ),
    said(),
  )

// Every friend, online first, with what each last said; while the rows are
// not in yet, that they are coming.
let list = (
  view: DockView,
  friends: Befriended[] | undefined,
  messages: Held[],
  now: number,
  ask: boolean,
  refused?: string,
) => {
  let mates = friends?.filter((f) => !f.asking) ?? []
  let here = mates.filter((f) => online(f.seen)).length
  return [
    h(Modal.Head, {
      as: Dock.Head,
      title: h(
        Identity.Text,
        { className: 'Dock_Title' },
        h(Identity.Name, null, 'Friends'),
        mates.length
          ? h(Identity.Note, null, `${here} of ${mates.length} online`)
          : null,
      ),
      actions: adding(ask),
      close,
    }),
    h(
      Dock.Body,
      null,
      refused ? h(ErrorNotice, null, refused) : null,
      ask ? asking() : null,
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
            'Ask someone by their yaks.app email, or say yes to a request in your Updates.',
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
      leading: h(
        Button,
        {
          mod: 'quiet',
          type: 'button',
          'data-dock-back': '',
          title: 'All friends',
          'aria-label': 'All friends',
        },
        glyph(ChevronLeft),
      ),
      title: h(
        Identity,
        { as: 'span', className: 'Dock_Who' },
        face(f),
        h(
          Identity.Text,
          null,
          h(Identity.Name, null, f.name),
          seen ? h(Identity.Note, null, seen) : null,
        ),
      ),
      actions: canSend
        ? h(MoreMenu, {
          id: friendMenuId(f.person),
          label: `What to do with ${f.name}`,
          actions: { remove: friendActions(f).remove },
        })
        : null,
      close,
    }),
    h(
      Dock.Body,
      { 'data-dock-said': f.person },
      f.shared.length
        ? h(
          'details',
          { className: 'Dock_Shared' },
          h(
            'summary',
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

/** What the dock holds: its panel, the list or a friend's conversation, a
 * toast where one is said, and the launcher. */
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
  let waiting = unread(messages, view.person)
  let { label, kids } = launcherParts(friends ?? [], waiting.length, true)
  let toast = at.toast && messages.find((m) => m.eid == at.toast)
  let from = toast && friends?.find((f) => f.person == toast.from)
  return [
    h(
      Dock.Panel,
      {
        id: PANEL,
        popover: 'manual',
        'aria-label': open ? `${open.name} and you` : 'Friends',
        'data-dock-on': open ? open.person : '',
      },
      open
        ? conversation(view, open, messages, now, !!current)
        : list(view, friends, messages, now, !!at.asking, at.refused),
    ),
    from && toast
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
    h(
      Dock.Launcher,
      {
        type: 'button',
        popovertarget: PANEL,
        title: label,
        'aria-label': label,
      },
      kids,
    ),
  ]
}

/** The dock as a page draws it before its rows are in: the launcher, and the
 * panel it will draw into. */
export let dock = (view: DockView) =>
  h(
    Dock,
    {
      id: DOCK,
      'data-kept': '',
      'data-friends-dock': JSON.stringify(view),
    },
    dockView(view, undefined, []),
  )
