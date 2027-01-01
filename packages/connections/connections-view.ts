/**
 * A space's Connections page (`/manage/<space>/connections`), drawn from its
 * `connectionsPage` row (./connections-page.ts): the connections agents asked
 * for, the person's own, the space's and what its apps borrow, the person's
 * MCP servers, and the catalog of services to connect. One dialog shows the
 * connection, loan, server or service opened (`opened`, the address's hash in
 * the browser, `?detail=` on the server). What the page says beside the row,
 * which changes only by leaving the page, is its `ConnectionsView`. The server
 * draws it for the first paint, and the browser draws it again as the row
 * moves (./connections-browser.ts).
 *
 * @module
 */
import { once } from '@yaks/fp'
import {
  cloneElement,
  type ComponentProps,
  createContext,
  createElement as h,
  Fragment,
  type ReactElement,
  type ReactNode as Kids,
  useContext,
} from 'react'
import { Button } from '@yaks/ui/Button'
import { Card } from '@yaks/ui/Card'
import { Cards } from '@yaks/ui/Cards'
import { Check } from '@yaks/ui/Check'
import { Chip } from '@yaks/ui/Chip'
import { Chips } from '@yaks/ui/Chips'
import { Copy } from '@yaks/ui/Copy'
import { Empty } from '@yaks/ui/Empty'
import { ErrorNotice } from '@yaks/ui/ErrorNotice'
import { Field } from '@yaks/ui/Field'
import { Form } from '@yaks/ui/Form'
import { Group } from '@yaks/ui/Group'
import { Loading } from '@yaks/ui/Loading'
import { Logo } from '@yaks/ui/Logo'
import { Modal } from '@yaks/ui/Modal'
import { More } from '@yaks/ui/More'
import { Notice } from '@yaks/ui/Notice'
import { Rows } from '@yaks/ui/Rows'
import { Search } from '@yaks/ui/Search'
import { type Making, Pairs, Section, Select, Stack } from '@yaks/ui/parts'
import { Time } from '@yaks/ui/Time'
import type { Why } from './why.ts'
import { Answer, Save, SENT } from '@yaks/ux'
import { matches } from '@yaks/ux/search'
import {
  type Action,
  ActionMenu,
  actionProps,
  type Actions,
  type MenuEntity,
  menuOf,
  MoreMenu,
} from '@yaks/ux/context-menu'
import { type Host, spaceHost } from '@yaks/platform/host'
import { FRIENDS_ACCESS } from '@yaks/member/app-friend-permissions'
import { chatPath, enabling } from '@yaks/platform/routes'
import { count } from '@yaks/text/money'
import { aiUse, connectionsFull } from '@yaks/platform/plan-words'
import {
  ceilings,
  NAMES,
  planName,
  SUBSCRIBED,
  type Tier,
} from '@yaks/platform/plans'
import { planPrice } from '@yaks/platform/plans'
import { choice } from '@yaks/dashboard/side-parts'
import type { Picked } from '@yaks/dashboard/side-rows'
import {
  availableSection,
  dialog,
  held,
  labeled,
  said as told,
  sentence,
  status,
} from '@yaks/dashboard/page-parts'
import {
  credentialHelp,
  credentialLabel,
  keyBox,
  logo,
  raw,
  signingIn,
  siteLogin,
} from './connect-parts.ts'
import {
  connectionsPath,
  ending,
  integrationsOf,
  mcpKey,
  openedOn,
  RECOVERY,
  serverOf,
  serviceKey,
} from './connections-page.ts'
import type {
  Asked,
  Borrowed,
  CatalogEntry,
  Connections,
  Face,
  Grantee,
  McpPage,
  Offered as Offer,
  Recovery,
  Service,
  Shown,
} from './connections-page.ts'

/** What the page says beside its row: whose and which space's it is, where
 * yaks.app answers, and the spaces the person owns, which a service opened
 * may be connected to instead. */
export type ConnectionsView = {
  person: string
  space: { eid: string; slug: string; title?: string }
  /** where yaks.app answers (@yaks/platform/host `Host`) */
  env: Host
  spaces: Picked[]
  /** the address's search parameters */
  ask: string
  inspection?: string
}

let Inspection = createContext(false)

let ConnectionForm = (
  { children, ...props }: ComponentProps<typeof Form>,
): ReactElement => {
  let readOnly = useContext(Inspection) && props.method == 'post'
  return h(
    Form,
    readOnly
      ? {
        ...props,
        inert: true,
        'data-save': undefined,
        'data-save-reset': undefined,
      }
      : props,
    children,
    !readOnly && props.method == 'post' &&
      !props['data-save'] &&
      told(
        '',
        false,
        (props.className ?? props.class) == 'Card_Form' ? 'end' : undefined,
      ),
  )
}

// An item's menu, or with `more` its ⋯ and menu: an inspection, which only
// shows the page, offers nothing in it but to open the item.
let Offered = (
  { more, actions, ...props }: {
    id: string
    label: string
    actions: Actions
    more?: boolean
    entity?: MenuEntity
  },
) => {
  let offered = useContext(Inspection) ? { open: actions.open } : actions
  let items = { ...props, actions: offered }
  return more
    ? h(MoreMenu, { ...items, as: Card.Action })
    : h(ActionMenu, items)
}

// A space at its plan's connections, where another would be refused
// (yaks.app connections.ts `admitted`): the limit, what the Plus plan gives,
// and its checkout, the Billing page's button (@yaks/billing/plan-view), which
// ./connections-browser.ts presses the same way. None below the limit.
let full = (
  slug: string,
  plan: { tier: Tier | null; held: number },
  readOnly: boolean,
) => {
  let limit = ceilings(plan.tier, slug)?.connections
  if (limit == null || plan.held < limit) return null
  return h(
    Card,
    { className: 'Bill' },
    h(
      Card.Sub,
      null,
      `${connectionsFull({ slug, tier: plan.tier })}. The ${NAMES.plus} ` +
        `plan connects as many as you like and includes ${aiUse('plus')}. ` +
        `A first paid subscription to it adds $${SUBSCRIBED} of building ` +
        'credit.',
    ),
    h(
      Form.Actions,
      null,
      h(Button, {
        type: 'button',
        disabled: readOnly,
        mod: 'go',
        className: 'Bill_Go',
        'data-door': 'checkout',
        'data-plan': 'plus',
        'data-per': 'month',
      }, `Get ${planName('plus')} — ${planPrice('plus')}`),
    ),
    told(),
  )
}

// The integration directory, which lists services others added.

/** Choose the space that will use a provider's completed installation. */
export let installChoice = (
  action: string,
  state: string,
  spaces: { eid: string; title: string; slug: string }[],
  label: string,
): Kids =>
  h(
    ConnectionForm,
    { method: 'post', action },
    held('install', state),
    labeled(
      'install-space',
      'Space',
      h(
        Select,
        { id: 'install-space', name: 'space', required: true },
        spaces.length > 1 ? h('option', { value: '' }, 'Choose a space') : null,
        spaces.map((s) => h('option', { value: s.eid }, s.title || s.slug)),
      ),
    ),
    h(Button, { type: 'submit' }, label),
  )

/** Confirm or decline a connection, posting back to the page's own address.
 * The broker and provider can take a while: show that the answer was sent
 * without saying it succeeded until the server replies. */
export let approveConnect = ({ pathname, search }: URL): Kids =>
  h(
    'div',
    null,
    h(
      'template',
      { [SENT]: pathname },
      h(Loading, { state: false }, 'Sending your answer…'),
    ),
    h(
      'div',
      null,
      h(
        ConnectionForm,
        { method: 'post', action: pathname + search },
        h(
          Button,
          { mod: 'go', type: 'submit', name: 'answer', value: 'connect' },
          'Connect',
        ),
        ' ',
        h(
          Button,
          { type: 'submit', name: 'answer', value: 'decline' },
          'Decline',
        ),
      ),
    ),
  )

// What the page says of something, as a notice; a refusal where `no`.
let noticed = (say?: string, no?: boolean) =>
  say
    ? no ? h(ErrorNotice, null, say) : h(Notice, { role: 'status' }, say)
    : null

// How a connection stands, as its card and its head say it: from what its
// service last said of its credential (@yaks/connections `standing`).
let STANDING: Record<
  Shown['standing']['state'],
  [string, ('positive' | 'negative')?]
> = {
  connected: ['Connected', 'positive'],
  connecting: ['Connecting…'],
  untried: ['Saved', 'positive'],
  unconnected: ['Not Connected', 'negative'],
}

let standsAs = (c: Pick<Shown, 'standing'>) =>
  status(...STANDING[c.standing.state])

// A connection holding a credential its service has not refused.
let usable = (c: Pick<Shown, 'held' | 'standing'>) =>
  c.held && c.standing.state != 'unconnected'

// A button a connection's form sends: quiet unless it is the card's one
// next step.
let press = (value: string, label: string, quiet = true) =>
  h(Button, { mod: !quiet && 'go', type: 'submit', name: 'do', value }, label)

// A dialog's part, under its own heading and ruled off from the part above.
let section = (title: string, ...kids: Kids[]) =>
  kids.some(Boolean)
    ? h(
      Section,
      { key: title, className: 'Connection_Section' },
      h(Section.Title, { as: 'h3' }, title),
      ...kids,
    )
    : null

// What is known of something, each fact beside its name; a fact with nothing
// to say is left out.
let facts = (...all: [string, Kids][]) => {
  let said = all.filter(([, value]) => value)
  return said.length
    ? h(
      Pairs,
      { mod: 'nested' },
      said.map(([label, value], i) =>
        h(
          Pairs.Row,
          { key: i },
          h(Pairs.Key, null, label),
          h(Pairs.Value, null, value),
        )
      ),
    )
    : null
}

// How to get what is asked for, where it is given: written by an agent or the
// service's integration, for the person to read.
let steps = (face: Face) =>
  face.instructions
    ? h('div', { className: 'Connection_Steps' }, raw(face.instructions))
    : null

// Something lost by a press, asked about first: a dialog `opens` shows over
// this one.
let asksFirst = (
  id: string,
  title: string,
  said: string,
  label: string,
  action: string,
  fields: Kids,
) =>
  dialog(id, title, said, (cancel) =>
    h(
      ConnectionForm,
      { method: 'post', action },
      fields,
      h(
        Form.Actions,
        null,
        h(Button, { ...cancel, autofocus: true }, 'Cancel'),
        h(Button, { type: 'submit', mod: 'danger' }, label),
      ),
    ))

let confirmId = (key: string) => `confirm-${encodeURIComponent(key)}`

let credentialFields = (face: Face, id: string, more: Kids = null) => [
  h(Form.Hint, null, credentialHelp(face)),
  keyBox(id, credentialLabel(face), null, '', face.fields),
  more,
  h(Save.Slot, { label: 'Save' }),
]

// What approving a key on its service's site is, over the button that goes.
let approveHint = (face: Face) =>
  h(
    Form.Hint,
    null,
    `Approve the access on ${face.title}’s site and come back here. There is no key to copy.`,
  )

// A new connection whose key is approved on its service's site, `pasting` one
// folded under it; just `pasting` where the service has no such page.
let byApproval = (i: Offer, action: string, pasting: Kids): Kids =>
  i.keyed && i.face.approves
    ? h(
      Fragment,
      { key: 'approve' },
      h(
        ConnectionForm,
        { method: 'post', action },
        held('integration', i.name),
        held('by', 'approval'),
        approveHint(i.face),
        h(
          Form.Actions,
          null,
          signingIn(i.face, `Approve on ${i.face.title}`, 'add'),
        ),
      ),
      h(
        More,
        null,
        h(More.Summary, null, 'Paste a key instead'),
        h(More.Body, null, pasting),
      ),
    )
    : pasting

let APP_NAMES = once(() => new Intl.ListFormat('en', { type: 'conjunction' }))

let lowered = (words: string) => words.charAt(0).toLowerCase() + words.slice(1)

// What a connection lacking scopes its integration now asks for says.
let widerAccess = (c: Shown) => {
  let labels = c.lacking.map((scope) => c.face.scopeLabels?.[scope])
  return labels.every((label): label is string => !!label)
    ? `Reconnect so apps can ${
      APP_NAMES().format([...new Set(labels)].map(lowered))
    }.`
    : 'Reconnect to grant full access.'
}

// A connection signed in to, rather than given a key, that is connected or
// was refused, signs in again in place: the same connection, the apps using
// it, and a new grant.
let reconnects = (c: Shown) =>
  !c.keyed && !c.failed && !(c.each && !c.own) && c.held

// Where a connection stands, which says what can be done with it: `ask`, the
// space's side of an app that asks each person to connect their own;
// `waiting`, one an app shares and waits on, which is connected rather than
// removed; `again`, signed in to again in place, which `needs` doing.
let standing = (c: Shown) => {
  let ask = c.each && !c.own
  let again = reconnects(c)
  return {
    ask,
    again,
    needs: again && (!usable(c) || !!c.lacking.length),
    waiting: !c.held && !!c.apps.length && !c.each,
    connecting: !ask && !c.keyed && !again && (!usable(c) || !!c.failed),
  }
}

// The id of the form that does `act` to the item at `key`: the button in its
// dialog and its menu (@yaks/ux/context-menu) both send it.
let doing = (key: string, act: string) => `do-${act}-${encodeURIComponent(key)}`

// The action sending the item at `key`'s form for `act`, as its button would.
let acting = (
  key: string,
  act: string,
  label: string,
  more: Partial<Action> = {},
): Action => ({
  label,
  submits: doing(key, act),
  sends: ['do', act],
  ...more,
})

// The kit's button doing `a`, the page's go-ahead unless `quiet`.
let pressed = (a: Action, quiet = true) =>
  h(Button, { mod: !quiet && 'go', ...actionProps(a) }, a.label)

// The acts that sign in at the service.
let SIGNING = ['signin', 'reconnect']

// Whether a sign-in leaves for its service in a tab of its own.
let away = (face: Pick<Face, 'broker'>) =>
  face.broker ? { target: '_blank' } : {}

/** What can be done with a connection, its dialog at `open`, declared once:
 * its card's menu and its dialog's buttons are drawn from it. */
export let connectionActions = (
  c: Shown,
  key: string,
  open: string,
): Actions => {
  let is = standing(c)
  return {
    open: { label: 'Open', href: open },
    mailbox: c.mailable && !c.mailbox?.ready
      ? acting(key, 'mailbox', 'Use as mailbox')
      : undefined,
    unmailbox: c.mailbox
      ? acting(key, 'unmailbox', 'Stop using as mailbox')
      : undefined,
    signin: is.connecting ? acting(key, 'signin', 'Connect') : undefined,
    reconnect: is.again
      ? acting(key, 'reconnect', is.needs ? 'Reconnect' : 'Sign in again')
      : undefined,
    disconnect: !is.ask && !is.waiting
      ? {
        label: c.held ? 'Disconnect…' : 'Remove…',
        opens: confirmId(c.eid),
        danger: true,
      }
      : undefined,
  }
}

/** What can be done with a connection an app here borrows, `mine` the
 * space's own that could replace it: use that, or connect its own. */
export let borrowedActions = (
  b: Borrowed,
  key: string,
  open: string,
  on: boolean,
  mine?: Shown,
): Actions => ({
  open: { label: 'Open', href: open },
  own: mine
    ? acting(key, 'attach', 'Use your own')
    : on && !b.keyed
    ? acting(key, 'own', 'Connect your own')
    : undefined,
})

/** What can be done with one of the person's MCP servers: turn it on or
 * off, share it with the space or keep it theirs, move it to the trash, or
 * restore it from there. */
export let serverActions = (
  s: McpPage['servers'][number],
  key: string,
  open: string,
): Actions => ({
  open: { label: 'Open', href: open },
  ...s.trashed ? { restore: acting(key, 'mcp-restore', 'Restore') } : {
    power: s.enabled
      ? acting(key, 'mcp-off', 'Turn off')
      : acting(key, 'mcp-on', 'Turn on'),
    share: s.machine
      ? undefined
      : s.everyone
      ? acting(key, 'mcp-mine', 'Use only with me')
      : acting(key, 'mcp-everyone', 'Share with everyone'),
    remove: acting(key, 'mcp-remove', s.service ? 'Disconnect' : 'Remove', {
      danger: true,
    }),
  },
})

/** What can be done with a credential kept in the trash of the space
 * `space`: restore it, or erase it for good. */
export let retainedActions = (
  one: Retained,
  space: string,
  key: string,
  open: string,
): Actions => ({
  open: { label: 'Open', href: open },
  restore: acting(key, 'restore-credential', 'Restore credential'),
  erase: {
    label: 'Erase saved credential…',
    href: `/space/${space}/confirm/credentialerase/${one.id}`,
    danger: true,
  },
})

// Who uses a connection, in one sentence from the links there are.
let usedBy = (c: Shown, env: Host): Kids => {
  if (c.each && !c.own) {
    return `Each person who uses ${
      APP_NAMES().format(c.apps.map((a) => a.title))
    } connects their own account, from the app.`
  }
  let names = [
    ...c.apps.map((a) =>
      a.borrower == null ? a.title : `${a.borrower}’s copy of ${a.title}`
    ),
    ...c.machine ? ['your linked machine'] : [],
  ]
  let open = c.apps.filter((a) => a.anyone && a.borrower == null)
    .map((a) => a.title)
  return names.length
    ? [
      `${APP_NAMES().format(names)}.`,
      open.length
        ? ` Anyone who can open ${APP_NAMES().format(open)} uses it too.`
        : null,
    ]
    : solo(env)
    ? 'No app yet.'
    : 'No app. The Operator can use it for you.'
}

// What a limited connection may still do, for whoever reads no addresses.
let limitedTo = (c: Shown): Kids =>
  !c.calls
    ? null
    : !c.calls.length
    ? 'It can’t be used for anything right now.'
    : c.calls.every((call) => /^(GET|HEAD) /.test(call))
    ? `It can only read from ${c.face.title}, and only part of what is there.`
    : `It can only do part of what ${c.face.title} allows.`

// Who asked for something and when.
let askedBy = (a?: Asked): Kids =>
  a ? [`By ${a.by}, `, h(Time, { key: 'at', at: a.at, written: true })] : null

// A request nobody gave a reason for says so, and where to ask: the space's
// Operator, at `chat`, with the question typed for the person to send.
let unsaid = (c: Shown, by: string, chat?: string): Kids => [
  'The agent did not say why.',
  chat
    ? [
      ' ',
      h('a', {
        key: 'ask',
        href: `${chat}?say=${
          encodeURIComponent(`Why does ${by} need ${c.face.title}?`)
        }`,
      }, 'Ask the Operator'),
    ]
    : null,
]

// Why a connection is wanted: each app's own reason, or the Operator's.
let wantedFor = (c: Shown, chat?: string) => {
  let asks = c.apps.filter((a) => a.borrower == null)
  let all: { by: string; why?: Why; asked: Kids }[] = asks.length
    ? asks.map((a) => ({ by: a.title, why: a.why, asked: askedBy(a.asked) }))
    : c.asked
    ? [{
      by: c.asked.by,
      why: c.asked.why,
      asked: h(Time, { at: c.asked.at, written: true }),
    }]
    : []
  return section(
    'Why it’s needed',
    ...all.map(({ by, why, asked }) =>
      facts(
        ['Wanted by', by],
        ['What for', why?.does ?? unsaid(c, by, chat)],
        ['Who connects it', why?.who],
        ['If you skip it', why?.skipped],
        ['Asked', asked],
      )
    ),
    c.keyed || !c.access.length ? null : facts([
      'What it can do',
      h(
        'ul',
        { className: 'Connection_Access' },
        c.access.map((a) => h('li', { key: a }, a)),
      ),
    ]),
  )
}

// What a service is, in a line: written for this connection where the space
// made its integration, else true of the service whoever connects it.
let aboutOf = (face: Face): [string, Kids] => [
  face.theirs ? 'What it’s for' : `About ${face.title}`,
  face.tagline,
]

// One connection: what waits on the person first, then what it is and who uses
// it, then the one thing done to it now and then. The rest is in the head's ⋯.
let connection = (
  c: Shown,
  on: boolean,
  action: string,
  close: Record<string, unknown>,
  env: Host,
  actions: Actions,
  menu: string,
  space = 'the space',
  chat?: string,
) => {
  let is = standing(c)
  let { ask } = is
  let { title } = c.face
  let id = (what: string) => `${what}-${c.eid}`
  let form = (kids: Kids, at: Record<string, unknown> = {}) =>
    h(
      ConnectionForm,
      { method: 'post', action, ...at, 'data-key': at['data-save'] },
      held('connection', c.eid),
      kids,
    )
  // An action's own form, its button in it where the dialog shows one, else
  // empty and hidden, for the menu to send.
  let sending = (a: Action | undefined, shown: boolean, quiet = true) =>
    a?.submits
      ? form(shown ? h(Form.Actions, null, pressed(a, quiet)) : null, {
        id: a.submits,
        hidden: !shown || undefined,
        // Only a sign-in leaves for the service.
        ...SIGNING.includes(a.sends?.[1] ?? '') ? away(c.face) : {},
      })
      : null
  let { signin, reconnect, disconnect, mailbox, unmailbox } = actions
  let login = siteLogin(c.face)
  let credential = credentialLabel(c.face)
  let broken = !usable(c) || !!c.failed
  // A key is pasted here for a keyed connection this deploy can keep one for.
  let keying = !ask && on && c.keyed
  let fixing = is.connecting || is.needs
  let fields = keying
    ? form(
      [held('do', 'key'), credentialFields(c.face, id('key'))],
      { 'data-save': id('key'), 'data-save-reset': '' },
    )
    : null
  let giving = login
    ? `Sign in to ${title}`
    : `${c.held ? 'Replace' : 'Add'} the ${credential}`
  let notice = c.failed
    ? noticed(
      `We couldn’t save the new ${credential} for ${title}. Enter ${
        credential == 'API key' ? 'it' : 'them'
      } again to retry.`,
      true,
    )
    : c.standing.reason
    ? noticed(`${title} said: ${c.standing.reason}`, true)
    : c.saving
    ? noticed(sentence(c.saving))
    : null
  let fix = fixing
    ? section(
      is.connecting ? `Connect ${title}` : 'Sign in again',
      usable(c) && c.lacking.length
        ? h(Section.Sub, null, widerAccess(c))
        : null,
      steps(c.face),
      sending(is.connecting ? signin : reconnect, true, false),
    )
    : keying && broken
    ? section(
      giving,
      c.face.approves
        ? form([
          approveHint(c.face),
          h(
            Form.Actions,
            { key: 'approve' },
            signingIn(c.face, `Approve on ${title}`, 'signin'),
          ),
        ])
        : null,
      steps(c.face),
      fields,
    )
    : null
  let wanted = broken && !ask
  // What it is for is said once: by whoever wants it, where they are shown.
  let told = wanted && c.face.theirs &&
    (!!c.asked?.why?.does || c.apps.some((a) => a.why?.does))
  let requests = c.requests?.length
    ? section(
      'Waiting for your approval',
      ...c.requests.map((r) =>
        h(
          ConnectionForm,
          { key: r.eid, method: 'post', action },
          held('connection', c.eid),
          held('request', r.eid),
          h('p', null, r.say),
          h(
            Form.Actions,
            null,
            press('approve', 'Approve', false),
            press('decline', 'Decline'),
          ),
        )
      ),
    )
    : null
  let keep = fix || ask ? null : keying
    ? h(
      Section,
      { className: 'Connection_Section' },
      h(
        More,
        { 'data-save-fold': '' },
        h(
          More.Summary,
          null,
          login ? 'Update password' : `Replace the ${credential}`,
        ),
        h(More.Body, null, steps(c.face), fields),
      ),
    )
    : reconnect
    ? h(
      Section,
      { className: 'Connection_Section' },
      sending(reconnect, true),
    )
    : null
  return h(
    Modal.Body,
    { 'data-connection': c.eid },
    h(Modal.Head, {
      title,
      mark: logo(c.face, env),
      status: ask ? status('Each person connects their own') : standsAs(c),
      actions: h(Offered, {
        more: true,
        id: `${menu}-in`,
        entity: { eid: c.eid, title },
        label: `More for ${title}`,
        actions: { mailbox, unmailbox, disconnect },
      }),
      close,
    }),
    h(
      Modal.Main,
      null,
      // What came of a press of its ⋯, whose forms are out of sight.
      h(ErrorNotice, { 'data-connections-status': '' }),
      sending(mailbox, false),
      sending(unmailbox, false),
      requests,
      wanted ? wantedFor(c, chat) : null,
      notice,
      fix,
      section(
        'Details',
        facts(
          ...told ? [] : [aboutOf(c.face)],
          ['Account', c.title || c.account],
          ['Used by', c.held || ask ? usedBy(c, env) : null],
          ['Limited', limitedTo(c)],
          ['Mailbox', c.mailbox && mailboxLine(c, space)],
        ),
      ),
      keep,
    ),
    disconnect
      ? asksFirst(
        confirmId(c.eid),
        `${c.held ? 'Disconnect' : 'Remove'} ${title}?`,
        c.apps.length
          ? `${
            APP_NAMES().format(c.apps.map((a) => a.title))
          } will stop being able to use it.`
          : 'You can connect it again later.',
        c.held ? 'Disconnect' : 'Remove',
        action,
        [held('do', 'disconnect'), held('connection', c.eid)],
      )
      : null,
  )
}

// A connection an app here borrows from the space that lent it with the app:
// whose it is, which app, and what replaces it: a connection the space holds
// already, a sign-in, or a key pasted under the fold.
let borrowing = (
  b: Borrowed,
  env: Host,
  on: boolean,
  action: string,
  close: Record<string, unknown>,
  actions: Actions,
  mine?: Shown,
) => {
  let id = `own-${b.eid}-${b.app.app}`
  let form = (
    kids: Kids,
    connection = b.eid,
    at: Record<string, unknown> = {},
  ) =>
    h(
      ConnectionForm,
      { method: 'post', action, ...at },
      held('connection', connection),
      held('app', b.app.app),
      kids,
    )
  let { own } = actions
  let replace = own
    ? form(
      h(Form.Actions, null, pressed(own)),
      mine?.eid ?? b.eid,
      { id: own.submits, ...mine ? {} : away(b.face) },
    )
    : on && b.keyed && !mine
    ? h(
      More,
      { 'data-save-fold': '' },
      h(More.Summary, null, `Use your own ${credentialLabel(b.face)}`),
      h(
        More.Body,
        null,
        steps(b.face),
        form(
          [held('do', 'own'), credentialFields(b.face, id)],
          b.eid,
          { 'data-save': id, 'data-save-reset': '' },
        ),
      ),
    )
    : null
  return h(
    Modal.Body,
    { 'data-borrowed': b.eid },
    h(Modal.Head, {
      title: b.face.title,
      mark: logo(b.face, env),
      status: status(`Borrowed from ${b.lender}`, 'positive'),
      close,
    }),
    h(
      Modal.Main,
      null,
      section(
        'Details',
        facts(
          aboutOf(b.face),
          ['Shared by', b.lender],
          ['Used by', [
            `${b.app.title}.`,
            b.app.anyone ? ' Anyone who can open the app uses it too.' : null,
          ]],
          [
            'Limited',
            b.app.cap == null ? null : `${count(b.app.cap)} uses a month.`,
          ],
        ),
      ),
      replace &&
        h(Section, { className: 'Connection_Section' }, replace),
    ),
  )
}

// Which account a connection is, in a line: the address it is connected as,
// or the one the space's mailbox waits for. Whose it is goes unsaid: the page
// is its space's, and a person's own stand under Yours.
let accountOf = (c: Shown): Kids => {
  let as = c.title || c.account
  return c.mailbox && !c.mailbox.ready
    ? ['Waiting for ', h('strong', { key: 'as' }, c.mailbox.address)]
    : as
    ? h('strong', null, as)
    : usable(c) && !c.keyed
    ? 'Sign in again to show which account'
    : null
}

// What a space's mailbox does, in words its people follow.
let mailboxLine = (c: Shown, space: string) =>
  c.mailbox?.ready
    ? `${space}’s mailbox: the Operator and apps send and receive email as this address.`
    : `Chosen as ${space}’s mailbox. Connect it so the Operator and apps can send and receive email as ${c.mailbox?.address}.`

// The id of the menu of the item at `key`.
let menuId = (key: string) => `menu-${encodeURIComponent(key)}`

// A card opens its dialog, `actions.open`, and its menu (a right-click, a
// long press) offers the rest. It carries just the name, status, which
// account it is or who shares it, and one line.
let card = (
  env: Host,
  face: Pick<Face, 'name' | 'title' | 'logo' | 'image'> & { eid?: string },
  line: Kids,
  key: string,
  actions: Actions,
  stands?: Kids,
  account?: Kids,
) =>
  h(
    Fragment,
    { key },
    h(
      Card,
      {
        mod: 'button',
        empty: true,
        title: face.title,
        mark: logo(face, env),
        status: stands,
        subtitle: account
          ? h('span', { className: 'Connection_Account' }, account)
          : null,
        ...actionProps(actions.open!),
        ...menuOf(menuId(key)),
      },
      line ? h(Card.Sub, null, line) : null,
    ),
    h(Offered, {
      id: menuId(key),
      label: face.title,
      entity: face.eid ? { eid: face.eid, title: face.title } : undefined,
      // What loses something is pressed in its dialog, which asks first.
      actions: Object.fromEntries(
        Object.entries(actions).filter(([, a]) => !a?.danger || !!a.href),
      ),
    }),
  )

let serviceFace = (name: string) => ({
  name,
  title: name,
  logo: '',
  image: '',
})
let serviceLine = (s: Service) => [
  'Signed in with your yaks.app account ',
  h(Time, { at: new Date(s.connectedAt * 1000).toISOString() }),
  '.',
]

type Retained = NonNullable<Connections['trash']>[number]

let retainedKey = (one: Retained) => `credential:${one.id}`
let retainedLine = (one: Retained) => [
  'Saved ',
  h(Time, { at: new Date(one.at).toISOString() }),
  '. Kept privately until restored or permanently erased.',
]

// A space's recovery keys: what they are for, who can open its exports, and
// the change that waits. The slot holds a key just made in this browser
// (`recoveryMade`), which no drawing of the page knows of.
let recoveryKeys = (r: Recovery, action: string, download: string) => {
  let stands = r.next?.recipients ?? r.recipients
  let named = (keys: string[]) =>
    `the ${keys.length == 1 ? 'key' : 'keys'} ending in ${
      keys.map(ending).join(' and ')
    }`
  return [
    h(
      Card.Sub,
      null,
      'A recovery key opens an export of the credentials saved for the space, even when yaks.app is unavailable. The key is made in this browser and shown once. yaks.app keeps only its public half, so nobody at yaks.app can open an export or replace a lost key.',
    ),
    r.next
      ? h(
        ConnectionForm,
        { method: 'post', action, 'data-key': 'recovery-next' },
        held('do', 'recovery-cancel'),
        h(
          Notice,
          null,
          r.recipients.length
            ? `Exports use ${named(r.recipients)} now. They will use ${
              named(r.next.recipients)
            } from `
            : `Exports can be downloaded, using ${
              named(r.next.recipients)
            }, from `,
          h(Time, { at: r.next.starts, written: true }),
          '.',
        ),
        h(
          Form.Actions,
          null,
          h(Button, { type: 'submit' }, 'Cancel the change'),
        ),
      )
      : null,
    stands.length
      ? h(
        Rows,
        null,
        stands.map((key) =>
          h(
            Rows.Item,
            { key, 'data-key': key },
            h(
              Rows.Main,
              null,
              h(Rows.Name, null, `Key ending in ${ending(key)}`),
              r.recipients.includes(key) ? null : h(Rows.Meta, null, 'Waiting'),
            ),
            stands.length > 1
              ? h(
                Rows.Actions,
                { as: ConnectionForm, mod: 'compact', method: 'post', action },
                held('do', 'recovery-ask'),
                held('remove', key),
                h(Button, { type: 'submit' }, 'Remove'),
              )
              : null,
          )
        ),
      )
      : null,
    h(
      ConnectionForm,
      { method: 'post', action, 'data-recovery': '' },
      h(
        Form.Hint,
        null,
        stands.length
          ? 'Adding or removing a key takes a passkey, emails every owner, and starts after 72 hours.'
          : 'Saving a key takes a passkey and emails every owner.',
      ),
      h(
        Form.Actions,
        null,
        h(
          Button,
          { type: 'button', 'data-recovery-make': '' },
          stands.length ? 'Make another key' : 'Make a recovery key',
        ),
        r.recipients.length
          ? h(Button, { href: download, download: '' }, 'Download an export')
          : null,
      ),
    ),
    h('div', { 'data-recovery-slot': '', 'data-replay-block': '' }),
  ]
}

/** A recovery key just made in the browser, shown the once, with the form that
 * saves its public half. Only the browser draws it: the key itself is in no
 * field, so nothing sends it. */
export let recoveryMade = (
  key: { identity: string; recipient: string },
  action: string,
): Kids =>
  h(
    ConnectionForm,
    { method: 'post', action, 'data-recovery-made': '' },
    held('do', 'recovery-ask'),
    held('add', key.recipient),
    h(
      Notice,
      null,
      'Save the recovery key now, in a password manager or on paper. It is not shown again.',
    ),
    h(Copy, { what: 'the recovery key' }, key.identity),
    h(
      Form.Actions,
      null,
      h(Button, { type: 'submit', mod: 'go' }, 'The key is saved'),
    ),
  )

let credentialTrash = (
  href: string,
  open: boolean,
  cards: Kids[] | undefined,
  q: string,
) =>
  h(
    'div',
    { className: 'Connection_Trash' },
    h(Button, {
      href,
      mod: 'quiet',
      className: 'DisclosureMark',
      'aria-controls': 'credential-trash',
      'aria-expanded': open,
    }, 'Trash'),
    h(
      'div',
      {
        id: 'credential-trash',
        className: 'Connection_TrashItems',
        hidden: !open,
      },
      open &&
        h(Answer<Kids>, {
          answered: { rows: cards ?? [], ready: !!cards },
          empty: q
            ? 'No saved credentials in the trash match the search.'
            : 'No saved credentials in the trash.',
          loading: 'Loading trash…',
          name: 'trash',
          children: (kept) => h(Cards, null, kept),
        }),
    ),
  )

// What each of a server's states says, beside its name.
let MCP_STATE: Record<
  McpPage['servers'][number]['status'],
  [string, 'positive' | 'negative']
> = {
  open: ['Connected', 'positive'],
  machine: ['On your machine', 'positive'],
  connected: ['Connected', 'positive'],
  needed: ['Waiting for a key or sign-in', 'negative'],
  broken: ['Its key or sign-in was refused', 'negative'],
  unavailable: ['Unavailable', 'negative'],
}

// One grant's button on the connections page: the app, the source and the
// act, `source-grant` or `source-revoke`.
let granting = (
  action: string,
  a: Grantee,
  at: string,
  act: string,
  label: string,
) =>
  h(
    ConnectionForm,
    { method: 'post', action, className: 'Card_Form' },
    held('app', a.eid),
    held('at', at),
    press(act, label, act == 'source-revoke'),
  )

// An app asking the person for what they connected (`./api/allow`), at the
// top of their connections page: each source it asks for, allowed or not.
let sourceAsk = (
  ask: NonNullable<McpPage['ask']>,
  action: string,
  env: Host,
) => {
  let friends = ask.at == FRIENDS_ACCESS
  return h(
    Card,
    {
      id: 'grant',
      title: friends
        ? `Let ${ask.app.title} see your friends?`
        : `${ask.app.title} requests access to a connection`,
      subtitle: friends
        ? `${ask.app.title} can read your confirmed friends and their visible online status, and send play invitations on your behalf. You can remove access in Connections.`
        : `${ask.app.title} can call the tools of an approved connection on your behalf only while you use the app. Other users cannot use your connection.`,
    },
    ask.sources.length
      ? ask.sources.map((src) =>
        h(
          Card.Sub,
          { as: 'div' },
          h('strong', null, h(Logo, null, src.title)),
          ` ${src.about} `,
          src.granted
            ? granting(action, ask.app, src.at, 'source-revoke', 'Stop')
            : granting(action, ask.app, src.at, 'source-grant', 'Allow'),
        )
      )
      : h(
        Card.Sub,
        null,
        'No matching connection. Add a connection below before granting app access.',
      ),
    h(
      Card.Sub,
      null,
      h(
        'a',
        { href: `https://${spaceHost(env, ask.app.space)}/${ask.app.slug}/` },
        `Back to ${ask.app.title}`,
      ),
    ),
  )
}

let friendsAccess = (apps: Grantee[], action: string) =>
  h(
    Card,
    { title: 'Friends access' },
    apps.map((app) =>
      h(
        Card.Sub,
        { key: app.eid },
        app.title,
        granting(action, app, FRIENDS_ACCESS, 'source-revoke', 'Remove access'),
      )
    ),
  )

// What a server waiting on its credential offers: a box for its key, or a
// button that starts its sign-in (`signin` on its connection).
let mcpCredential = (
  s: McpPage['servers'][number],
  on: boolean,
  action: string,
) => {
  if (s.status != 'needed' && s.status != 'broken') return null
  if (s.keyed) {
    return on
      ? h(
        ConnectionForm,
        { method: 'post', action },
        held('server', s.id),
        s.header ? held('header', s.header) : null,
        keyBox(`mcp-key-${s.id}`, 'Its key', press('mcp-key', 'Save', false)),
      )
      : h(Card.Sub, null, 'Saving connection keys is currently unavailable.')
  }
  return s.connection
    ? [
      h(
        ConnectionForm,
        { method: 'post', action },
        held('connection', s.connection),
        h(
          Form.Actions,
          null,
          press('signin', `Sign in to ${s.service?.title ?? s.name}`, false),
        ),
      ),
      on && s.client ? mcpClient(s, action) : null,
    ]
    : null
}

// The secret of the OAuth client an agent named for a server, which only the
// person can get, from the server's own site.
let mcpClient = (s: McpPage['servers'][number], action: string) =>
  h(
    More,
    { key: 'client' },
    h(More.Summary, null, 'Paste the client secret'),
    h(
      More.Body,
      null,
      h(
        ConnectionForm,
        { method: 'post', action },
        held('server', s.id),
        held('client_id', s.client),
        labeled(
          `mcp-client-secret-${s.id}`,
          'Client secret',
          h(Field, {
            id: `mcp-client-secret-${s.id}`,
            placeholder: 'Paste the secret from the service’s site',
            name: 'client_secret',
            type: 'password',
            autocomplete: 'off',
            required: true,
          }),
        ),
        h(Form.Actions, null, press('mcp-client', 'Save', false)),
      ),
    ),
  )

let mcpForm = (
  action: string,
  id: string,
  kids: Kids,
  part?: string,
  at: Record<string, unknown> = {},
) =>
  h(
    ConnectionForm,
    { method: 'post', action, className: part, ...at },
    held('server', id),
    kids,
  )

let mcpStatus = (s: McpPage['servers'][number]) =>
  s.trashed
    ? status('In trash')
    : s.enabled
    ? status(...MCP_STATE[s.status])
    : status('Off')

// A tool a server offers, which a person may allow.
type Tool = NonNullable<NonNullable<McpPage['tools']>['list']>[number]

let serverFace = (s: McpPage['servers'][number]) =>
  s.service ?? serviceFace(s.name)

let mcpLine = (s: McpPage['servers'][number]) =>
  s.service ? s.service.tagline : s.machine ? `${s.url} on your machine` : s.url

let mcpDetails = (
  env: Host,
  s: McpPage['servers'][number],
  m: McpPage,
  on: boolean,
  action: string,
  chooseTools: string,
  alternative: string | undefined,
  close: Record<string, unknown>,
  actions: Actions,
) => {
  let form = (kids: Kids, part?: string) => mcpForm(action, s.id, kids, part)
  // An action's own form, which its menu sends too.
  let sending = (a: Action | undefined, kids: Kids, part?: string) =>
    a?.submits
      ? mcpForm(action, s.id, kids, part, {
        id: a.submits,
        hidden: kids == null || undefined,
      })
      : null
  let { power, share, remove, restore } = actions
  let tools = () => {
    let t = m.tools?.server == s.id ? m.tools : undefined
    if (!t) {
      return h(Button, { href: chooseTools, mod: 'quiet' }, 'Choose tools')
    }
    return h(Answer<Tool>, {
      answered: {
        rows: t.list ?? [],
        ready: true,
        refused: t.failed && 'Refresh the page to try again.',
      },
      empty: 'This server offers no tools',
      failed: 'The tools could not load.',
      children: (list) => toolsForm(list),
    })
  }
  let toolsForm = (list: Tool[]) =>
    form([
      h(Card.Sub, null, 'The tools your agents and apps may use:'),
      list.map((tool) =>
        h(
          Check,
          null,
          h(Check.Input, {
            type: 'checkbox',
            name: 'tool',
            value: tool.name,
            checked: tool.allowed,
          }),
          tool.title,
          tool.description ? h(Check.Note, null, ` ${tool.description}`) : null,
        )
      ),
      h(Form.Actions, null, press('mcp-tools', 'Save tools', false)),
    ])
  let face = serverFace(s)
  let head = h(Modal.Head, {
    title: face.title,
    mark: logo(face, env),
    status: mcpStatus(s),
    close,
  })
  if (s.trashed) {
    return h(
      Modal.Body,
      null,
      head,
      h(
        Modal.Main,
        null,
        h(Card.Sub, null, mcpLine(s)),
        restore
          ? sending(restore, h(Form.Actions, null, pressed(restore, false)))
          : null,
      ),
    )
  }
  let some = s.allow?.length
  let picking = m.tools?.server == s.id
  return h(
    Modal.Body,
    null,
    h(Modal.Head, {
      title: face.title,
      mark: logo(face, env),
      status: mcpStatus(s),
      actions: h(Offered, {
        more: true,
        id: `server-${s.id}-in`,
        label: `More for ${face.title}`,
        actions: {
          power,
          share,
          tools: some != null && s.enabled && !s.alternative
            ? { label: 'Choose what it can do', href: chooseTools }
            : undefined,
          remove: remove && {
            label: `${remove.label}…`,
            opens: confirmId(s.id),
            danger: true,
          },
        },
      }),
      close,
    }),
    h(
      Modal.Main,
      null,
      h(ErrorNotice, { 'data-connections-status': '' }),
      sending(power, null),
      sending(share, null),
      s.alternative
        ? h(
          Notice,
          null,
          `${face.title} can’t be signed in to from ${
            solo(env) ? 'this page' : 'yaks.app'
          }. `,
          alternative
            ? h('a', { href: alternative }, `Open ${s.alternative.title}`)
            : null,
        )
        : mcpCredential(s, on, action),
      section(
        'Details',
        facts(
          [
            s.service ? `About ${face.title}` : 'Address',
            mcpLine(s),
          ],
          ['Used by', [
            solo(env)
              ? 'Your agents.'
              : s.machine || !s.everyone
              ? 'The Operator, only when it works with you.'
              : 'The Operator, with everyone in the space.',
            s.apps.length
              ? ` ${APP_NAMES().format(s.apps.map((a) => a.title))} too.`
              : null,
          ]],
          [
            'Limited',
            some == null ? null : 'It can only do some of what it offers.',
          ],
        ),
      ),
      picking ? section('What it can do', tools()) : null,
      s.apps.map((a) =>
        granting(
          action,
          a,
          `mcp:${s.id}`,
          'source-revoke',
          `Stop ${a.title} using it`,
        )
      ),
    ),
    remove
      ? asksFirst(
        confirmId(s.id),
        `${remove.label} ${face.title}?`,
        'You can bring it back from the trash.',
        remove.label,
        action,
        [held('do', 'mcp-remove'), held('server', s.id)],
      )
      : null,
  )
}

// Who the space's Operator uses a server with, chosen as it is connected. A
// built service signed in to is named by its `title`, and starts as theirs
// alone; any other server's choice follows what it turns out to take.
// Whether this host is one person's own server, which has no space Operator, no
// apps and nobody else to choose for.
let solo = (env: Host) => !!env.CONNECTIONS_PAGE

let whoUses = (env: Host, at: string, title?: string) =>
  solo(env) ? null : h(
    Form.Field,
    { as: 'fieldset', 'aria-describedby': `${at}-scope` },
    h(
      Form.Label,
      { as: 'legend' },
      `Who can use ${title ?? 'the server'} through the space Operator`,
    ),
    [
      [
        'everyone',
        `Everyone the Operator works with, using your sign-in${
          title ? '' : ' or key'
        }`,
      ],
      ['me', 'Only me'],
    ].map(([value, label]) =>
      h(
        Check,
        null,
        h(Check.Input, {
          type: 'radio',
          name: 'for',
          id: `${at}-for-${value}`,
          defaultChecked: !!title && value == 'me',
          value,
        }),
        label,
      )
    ),
    h(
      Form.Hint,
      { id: `${at}-scope` },
      title
        ? 'If an agent requested this connection for the space, choose Everyone. Only me limits the Operator to using the connection with you.'
        : 'Left unchosen: only you for a server you sign in to, everyone for one that takes a key or nothing.',
    ),
  )

let addMcp = (
  env: Host,
  action: string,
) =>
  h(
    ConnectionForm,
    { method: 'post', action },
    held('do', 'mcp-add'),
    labeled(
      'mcp-url',
      'Address',
      h(Field, {
        id: 'mcp-url',
        name: 'url',
        inputmode: 'url',
        autocomplete: 'off',
        spellcheck: 'false',
        required: true,
        placeholder: 'https://example.com/mcp',
      }),
      solo(env)
        ? 'The MCP server is named for you, and checked for whether it requires a sign-in or key.'
        : 'yaks.app names the server and checks whether the server requires a sign-in or key.',
    ),
    whoUses(env, 'mcp'),
    h(
      Form.Actions,
      null,
      h(Button, { type: 'submit', mod: 'go' }, 'Add'),
    ),
  )

let NEW_MCP = 'new:mcp'

/** Whether `c` holds what `opened` names, or was read for it: a dialog the
 * page draws without asking the server again. */
export let holds = (c: Connections, opened: string): boolean => {
  let name = c.standIns?.[opened] ?? opened
  return name == NEW_MCP || c.open == opened ||
    name == RECOVERY && !!c.recovery ||
    c.list.some((one) => one.eid == name || one.integration == name) ||
    c.borrowed.some((b) => b.eid == name) ||
    !!c.mcp?.servers.some((s) => mcpKey(s) == name) || !!serverFor(c, name) ||
    c.services.some((s) => serviceKey(s.name) == name) ||
    !!c.trash?.some((one) => retainedKey(one) == name) ||
    [c.asked, ...c.built].some((i) => i?.name == name)
}

// A connection's dialog is named by its service, or by its eid when the
// space holds more than one of that service.
let keyIn = (integrations: Shown[], one: Shown) =>
  integrations.filter((c) => c.integration == one.integration).length > 1
    ? one.eid
    : one.integration
// The service's catalog link opens the saved connection instead of starting
// another sign-in. A service that also accepts a key keeps that option.
let serverFor = (c: Connections, name: string) =>
  c.mcp?.servers.find((s) => !s.trashed && s.service?.name == name)

// A detail read can carry a catalog description of a service the page
// already holds. Its link opens the connection with its own controls.
let offersOf = (c: Connections) => {
  let names = new Set(c.list.map((one) => one.integration))
  return [c.asked, ...c.built].filter((i): i is Offer =>
    !!i && !names.has(i.name) && (i.keyed || !serverFor(c, i.name))
  )
}

/** Which of the dialog's bodies `opened` shows, by its `data-key`, and what
 * the dialog is called while it shows it: what a press opens without
 * drawing the page again (./connections-browser.ts). The page has no such
 * body when `opened` is something `c` does not hold. */
export let chosen = (
  c: Connections,
  opened: string | null,
): { key: string | null; label: string } => {
  let integrations = integrationsOf(c)
  opened = opened && (c.standIns?.[opened] ?? opened)
  let open = opened
    ? c.list.find((one) => one.eid == opened || one.integration == opened)
    : undefined
  let offered = opened ? offersOf(c).find((i) => i.name == opened) : undefined
  let server = c.mcp?.servers.find((s) => mcpKey(s) == opened) ??
    (open && serverOf(c, open)) ??
    (opened && !open && !offered ? serverFor(c, opened) : undefined)
  let key = server
    ? mcpKey(server)
    : offered?.name ?? (open && keyIn(integrations, open)) ??
      (opened && c.borrowed.find((b) => b.eid == opened)?.eid) ?? opened
  return {
    key,
    label: offered
      ? `Connect ${offered.face.title}`
      : key == NEW_MCP
      ? 'Add an MCP server'
      : key == RECOVERY
      ? 'Recovery keys'
      : 'Manage connection',
  }
}

/** A search keeps the space, inspection, requested services and open trash. */
export let connectionPath = (
  view: ConnectionsView,
  c?: Connections,
  trash = false,
): URL => {
  let context = new URL(
    enabling(
      view.inspection ?? connectionsPath(view.env, view.space.slug),
      c?.enable,
    ),
    'https://page.invalid',
  )
  if (trash) context.searchParams.set('trash', '1')
  return context
}

/** The untrimmed words to keep in the field between keystrokes. */
export let connectionWords = (asked: URLSearchParams): string =>
  asked.getAll('q').join(',')

/** What the Connections page's title bar offers to make: the services to
 * connect, further down the page. */
export let connectionsNew: Making = {
  label: 'New connection',
  href: `#${availableSection.id}`,
}

/** The search in the Connections page title bar. */
export let connectionsSearch = (
  view: ConnectionsView,
  c: Connections,
): ReactElement<ComponentProps<typeof Search>> => {
  let asked = new URLSearchParams(view.ask)
  let context = connectionPath(view, c, asked.has('trash'))
  return h(
    Search,
    {
      label: 'Search connections',
      defaultValue: connectionWords(asked),
      action: context.pathname,
      'data-search-get': view.inspection ? '' : undefined,
    },
    [...context.searchParams].map(([name, value]) =>
      h(Form.Hidden, { key: name, name, value })
    ),
  )
}

/** The Connections page of `view`'s space, drawn from `c`, its one dialog
 * showing what `opened` names: a connection by its eid or its service's name,
 * a loan, an MCP server (`mcp:<id>`), or a service to connect; by default
 * what the row was read for (`c.open`, or the service it was asked to add).
 * The dialog shows loading while the page reads a detail. If that read finds
 * nothing, the page says so beside the list. */
export let connectionsView = (
  view: ConnectionsView,
  c: Connections,
  opened: string | null = c.open ?? c.asked?.name ?? null,
): Kids => {
  let { env } = view
  let inspection = view.inspection
  let at = { space: view.space.slug, spaces: view.spaces }
  let current = at.spaces?.find((s) => s.slug == at.space)
  let spaceName = view.space.title || current?.title || at.space
  let context = connectionPath(view, c)
  let asked = new URLSearchParams(view.ask)
  let q = connectionWords(asked).trim()
  let mcp = asked.get('mcp')
  if (!opened && mcp) opened = `mcp:${mcp}`
  if (q) context.searchParams.set('q', q)
  let trashOpen = asked.has('trash')
  let pathOf = (to: URL) => `${to.pathname}${to.search}`
  let opening = (path: string, key: string) => {
    if (!inspection) return openedOn(path, key)
    let to = new URL(path, context)
    to.searchParams.set('detail', key)
    return pathOf(to)
  }
  let ordinary = pathOf(context)
  context.searchParams.set('trash', '1')
  let withTrash = pathOf(context)
  let action = trashOpen ? withTrash : ordinary
  let closing = inspection ? action : `${action}#`
  // The service the page was opened to add: a key to paste, or a sign-in to
  // start, and which space it goes to.
  let close = {
    href: closing,
    'data-modal-close': '',
    autofocus: true,
  }
  let offer = (i: Offer) => {
    let saved = serverFor(c, i.name)
    return h(Modal.Body, null, [
      h(Modal.Head, {
        title: `Connect ${i.face.title}`,
        mark: logo(i.face, env),
        close,
      }),
      section(
        `About ${i.face.title}`,
        i.face.tagline ? h('p', null, i.face.tagline) : null,
      ),
      inspection ? null : spacePicked(addTo(i.name)),
      i.available === false
        ? [
          h(
            Notice,
            null,
            `${i.face.title} connections are currently unavailable.`,
          ),
          h(Button, { type: 'button', disabled: true }, 'Connect'),
        ]
        // One signed in to only at its own MCP server has that form alone.
        : i.face.mcp && !i.keyed
        ? steps(i.face)
        : byApproval(
          i,
          action,
          h(
            ConnectionForm,
            {
              method: 'post',
              action,
              ...i.keyed && {
                'data-key': `add-${i.name}`,
                'data-save': `add-${i.name}`,
                'data-save-reset': '',
              },
            },
            held('integration', i.name),
            steps(i.face),
            i.keyed
              ? [
                held('do', 'add'),
                credentialFields(i.face, `add-${i.name}`),
              ]
              : h(Form.Actions, null, signingIn(i.face, 'Connect', 'add')),
          ),
        ),
      // A service with its own MCP server is signed in to there, as a server
      // this space connects (@yaks/connections/mcp), its tools the person's.
      i.face.mcp && i.available !== false
        ? saved
          ? h(
            Button,
            { href: opening(action, mcpKey(saved)) },
            'Manage sign-in',
          )
          : h(
            ConnectionForm,
            { method: 'post', action },
            held('url', i.face.mcp),
            i.keyed ? null : whoUses(env, `add-${i.name}`, i.face.title),
            h(
              Form.Actions,
              null,
              signingIn(
                i.face,
                `Sign in with your ${i.face.title} account`,
                'mcp-add',
                i.keyed,
              ),
            ),
          )
        : null,
    ])
  }
  // What the space holds already that could replace a loan: a connected
  // connection through the same service.
  let mine = (b: Borrowed) =>
    c.list.find((one) =>
      !one.own && one.integration == b.integration &&
      usable(one) && !one.failed && !one.each
    )
  let servers = c.mcp?.servers ?? []
  let integrations = integrationsOf(c)
  // Only the cards narrow. Dialogs and the keys that distinguish accounts
  // of one service still belong to the whole list.
  let matching = integrations.filter((one) =>
    matches(
      q,
      one.integration,
      one.face.title,
      one.face.tagline,
      one.account,
      one.title,
      one.mailbox?.address,
      ...one.apps.map((a) => a.title),
    )
  )
  let working = (one: Shown) =>
    !one.failed && one.standing.state != 'unconnected'
  let started = (one: Shown) => !one.held && !one.own && !one.each
  // What an agent asks the person for: a key, a sign-in or an approval.
  let requested = (one: Shown) =>
    !!one.requests?.length ||
    started(one) && (!!one.apps.length || !!one.asked)
  let asks = matching.filter(requested)
  let pending = matching.filter((one) => started(one) && !requested(one))
  // Within a group, one that needs reconnecting comes before the connected.
  let rest = matching.filter((one) => !started(one) && !requested(one))
    .toSorted((a, b) => +working(a) - +working(b))
  let keyOf = (one: Shown) => keyIn(integrations, one)
  let manage = (key: string) => opening(action, key)
  // What can be done with each item, declared once beside what it is: its
  // card's menu and its dialog's buttons are drawn from the same.
  let ofConnection = (one: Shown) =>
    connectionActions(one, keyOf(one), manage(keyOf(one)))
  let ofBorrowed = (b: Borrowed) =>
    borrowedActions(b, b.eid, manage(b.eid), c.on, mine(b))
  let ofServer = (s: McpPage['servers'][number]) =>
    serverActions(s, mcpKey(s), manage(mcpKey(s)))
  let ofRetained = (one: Retained) =>
    retainedActions(one, at.space, retainedKey(one), manage(retainedKey(one)))
  let opens = (label: string, href: string): Actions => ({
    open: { label, href },
  })
  let shown = (one: Shown) =>
    card(
      env,
      { ...one.face, eid: one.eid },
      one.requests?.length
        ? one.requests[0].say
        : one.each && !one.own
        ? one.apps.length
          ? `For ${one.apps.map((a) => a.title).join(', ')}`
          : one.face.tagline
        : one.lacking.length && reconnects(one)
        ? widerAccess(one)
        : one.mailbox
        ? mailboxLine(one, spaceName)
        : !usable(one) && one.apps.some((a) => a.why?.does)
        ? one.apps.find((a) => a.why?.does)!.why!.does
        : one.apps.length
        ? `For ${one.apps.map((a) => a.title).join(', ')}`
        : one.face.tagline,
      keyOf(one),
      ofConnection(one),
      one.failed
        ? status('Not saved', 'negative')
        : one.requests?.length
        ? status('Waiting for your approval')
        : one.each && !one.own
        ? status('Each person connects their own')
        : standsAs(one),
      one.each && !one.own ? undefined : accountOf(one),
    )
  let grid = (cards: Kids[]) => cards.length ? h(Cards, null, cards) : null
  let group = (title: Kids, ...kids: Kids[]) =>
    kids.some(Boolean) ? h(Stack, null, h(Group, null, title), kids) : null
  let yours = [
    ...rest.filter((one) => one.own).map(shown),
    ...c.services.filter((s) => matches(q, s.name)).map((s) =>
      card(
        env,
        serviceFace(s.name),
        serviceLine(s),
        serviceKey(s.name),
        opens('Open', manage(serviceKey(s.name))),
        status('Connected', 'positive'),
      )
    ),
  ]

  let here = [
    ...rest.filter((one) => !one.own).map(shown),
    ...c.borrowed.filter((b) =>
      matches(q, b.integration, b.face.title, b.app.title, b.lender)
    ).map((b) =>
      card(
        env,
        { ...b.face, eid: b.eid },
        `For ${b.app.title}`,
        b.eid,
        ofBorrowed(b),
        status('Borrowed', 'positive'),
        `Shared by ${b.lender}`,
      )
    ),
  ]
  // The catalog searches available services alongside the space's own.
  let cat = c.catalog
  let tile = (i: CatalogEntry) =>
    card(
      env,
      i,
      i.tagline,
      `catalog:${i.name}`,
      opens('Connect', opening(action, i.name)),
    )
  // A category opens the services of its kind, as a search for it.
  let browse = (k: { name: string; label: string }) => {
    let to = new URL(action, context)
    to.searchParams.set('q', k.name)
    return h(Chip, { key: k.name, href: pathOf(to) }, k.label)
  }
  // A search answers once the catalog has answered what was typed.
  let found = cat && (cat.q != q || cat.q)
    ? h(Answer<CatalogEntry>, {
      answered: { rows: cat.q == q ? cat.found : [], ready: cat.q == q },
      empty: [
        h(
          Empty.Title,
          { key: 'title' },
          `No available connections match “${cat.q}”`,
        ),
        c.on && !solo(env)
          ? h('p', { key: 'add' }, 'Ask the Operator to connect it for you.')
          : null,
      ],
      loading: 'Searching…',
      name: 'connection-search',
      children: (shown) => [
        h(
          Card.Sub,
          { key: 'matched' },
          cat.matched > shown.length
            ? `The first ${shown.length} of ${
              count(cat.matched)
            } connections matching “${cat.q}”.`
            : `${
              cat.matched == 1
                ? 'One connection matches'
                : `${cat.matched} connections match`
            } “${cat.q}”.`,
        ),
        h(Fragment, { key: 'found' }, grid(shown.map(tile))),
      ],
    })
    : cat
    ? [
      group('Featured', grid(cat.featured.map(tile))),
      group(
        'Categories',
        cat.kinds.length ? h(Chips, null, cat.kinds.map(browse)) : null,
      ),
    ]
    : null
  // Which space a service goes to, for somebody who owns several.
  let owned = (at.spaces ?? []).filter((s) => s.owner)
  let spacePicked = (other: (slug: string) => string) =>
    current && owned.length > 1
      ? facts([
        'Space',
        h(
          'div',
          { className: 'Connect_Space' },
          choice(
            current,
            owned,
            (s) => other(s.slug),
            [],
            undefined,
            'Space for the connection',
          ),
        ),
      ])
      : null
  let addTo = (name: string) => (slug: string) =>
    openedOn(connectionsPath(env, slug), name)
  let contents = (one: Shown) =>
    connection(
      one,
      c.on,
      action,
      close,
      env,
      ofConnection(one),
      menuId(keyOf(one)),
      spaceName,
      solo(env) ? undefined : chatPath(at.space),
    )
  let serverTile = (s: McpPage['servers'][number]) =>
    card(
      env,
      { ...serverFace(s), eid: s.id },
      mcpLine(s),
      mcpKey(s),
      ofServer(s),
      mcpStatus(s),
    )
  let serving = (s: McpPage['servers'][number]) => {
    let to = new URL(action, context)
    to.searchParams.set('mcp', s.id)
    return mcpDetails(
      env,
      s,
      c.mcp!,
      c.on,
      action,
      opening(pathOf(to), mcpKey(s)),
      s.alternative &&
        (c.list.some((i) => i.integration == s.alternative?.name) ||
          c.built.some((i) => i.name == s.alternative?.name))
        ? opening(action, s.alternative.name)
        : undefined,
      close,
      ofServer(s),
    )
  }
  let offers = offersOf(c)
  let pick = chosen(c, opened)
  let additions: [string, ReactElement<Record<string, unknown>>][] = c.on
    ? [
      [
        NEW_MCP,
        h(
          Modal.Body,
          null,
          h(Modal.Head, { title: 'Add an MCP server', close }),
          h(Modal.Main, null, addMcp(env, action)),
        ),
      ],
    ]
    : []
  let bodies: [string, ReactElement<Record<string, unknown>>][] = [
    ...offers.map((
      i,
    ): [string, ReactElement<Record<string, unknown>>] => [i.name, offer(i)]),
    ...integrations.map((
      one,
    ): [string, ReactElement<Record<string, unknown>>] => [
      keyOf(one),
      contents(one),
    ]),
    ...c.borrowed.map((b): [string, ReactElement<Record<string, unknown>>] => [
      b.eid,
      borrowing(b, env, c.on, action, close, ofBorrowed(b), mine(b)),
    ]),
    ...servers.map((s): [string, ReactElement<Record<string, unknown>>] => [
      mcpKey(s),
      serving(s),
    ]),
    ...c.services.map((s): [string, ReactElement<Record<string, unknown>>] => [
      serviceKey(s.name),
      h(
        Modal.Body,
        null,
        h(Modal.Head, {
          title: s.name,
          mark: logo(serviceFace(s.name), env),
          status: status('Connected', 'positive'),
          close,
        }),
        h(Modal.Main, null, h(Card.Sub, null, serviceLine(s))),
      ),
    ]),
    ...(c.trash ?? []).map((
      one,
    ): [string, ReactElement<Record<string, unknown>>] => {
      let { restore, erase } = ofRetained(one)
      return [
        retainedKey(one),
        h(
          Modal.Body,
          null,
          h(Modal.Head, {
            title: one.integration,
            mark: logo(serviceFace(one.integration), env),
            status: status('In trash'),
            close,
          }),
          h(
            Modal.Main,
            null,
            h(Card.Sub, null, retainedLine(one)),
            h(
              ConnectionForm,
              { method: 'post', action, id: restore!.submits },
              held('retained', one.id),
              h(
                Form.Actions,
                null,
                pressed(restore!, false),
                pressed(erase!),
              ),
            ),
          ),
        ),
      ]
    }),
    ...additions,
  ]
  let recovery = c.on ? c.recovery : undefined
  if (recovery) {
    let download = new URL(ordinary, context)
    download.searchParams.set('export', '1')
    bodies.push([
      RECOVERY,
      h(
        Modal.Body,
        null,
        h(Modal.Head, { title: 'Recovery keys', close }),
        h(
          Modal.Main,
          null,
          ...recoveryKeys(recovery, action, pathOf(download)),
        ),
      ),
    ])
  }
  if (opened && !holds(c, opened)) {
    bodies.push([
      opened,
      h(Modal.Body, null, [
        h(Modal.Head, { title: 'Connection details', close }),
        h(Loading, { state: 'connection', as: 'p' }, 'Loading connection…'),
      ]),
    ])
  }
  let selected = bodies.find(([k]) => k == pick.key)
  let showing = selected?.[0]
  let missing = opened && opened == c.open && !selected
  // Every body is kept in the page, showing only while opened, so what is
  // typed into one stays when it closes and its drafts are bound at once.
  let modal = h(
    Modal,
    {
      open: !!showing,
      'aria-modal': true,
      id: 'connect',
      'data-modal-key': showing,
      'aria-label': showing ? pick.label : 'Manage connection',
    },
    // Drawn while closed too, so a press opens a body without drawing the
    // dialog again.
    h(Modal.Backdrop, {
      href: closing,
      'data-modal-close': '',
      tabIndex: -1,
      'aria-label': 'Close connection details',
    }),
    bodies.map(([k, body]) =>
      cloneElement(body, {
        key: k,
        'data-key': k,
        'data-modal-key': k,
        hidden: body != selected?.[1],
      })
    ),
  )
  let results = h(Stack, { 'data-found': '' }, found)
  let catalog = h(
    Stack,
    { id: availableSection.id },
    found && (q || cat?.featured.length || cat?.kinds.length)
      ? h(Group, null, availableSection.title)
      : null,
    q ? results : null,
    c.on
      ? group(
        'Other connections',
        grid([
          card(
            env,
            serviceFace('MCP server'),
            'Connect by its address',
            NEW_MCP,
            opens('Add', opening(action, NEW_MCP)),
          ),
        ]),
      )
      : null,
    q ? null : results,
  )
  let matchingServers = servers.filter((s) =>
    matches(
      q,
      s.name,
      s.service?.name,
      s.service?.title,
      s.service?.tagline,
      ...s.apps.map((a) => a.title),
    )
  )
  let liveServers = matchingServers.filter((s) => !s.trashed)
  let trashedServers = matchingServers.filter((s) => s.trashed)
  let trashOf = (title: string, cards: Kids[]) =>
    cards.length
      ? h(
        More,
        null,
        h(More.Summary, null, title),
        h(More.Body, null, grid(cards)),
      )
      : null
  let connected = [
    ...here,
    ...liveServers.filter((s) => s.service).map(serverTile),
  ]
  let content = h(
    Inspection.Provider,
    { value: !!inspection },
    h(Stack, {
      inert: selected ? true : undefined,
      'data-connections': '',
      'data-bind-save': inspection ? undefined : '',
    }, [
      h(ErrorNotice, { 'data-connections-status': '' }),
      missing
        ? h(
          ErrorNotice,
          { 'data-connections-missing': '' },
          'The requested connection is unavailable. Choose a connection below.',
        )
        : null,
      c.unavailable?.map((section) =>
        noticed(
          `We couldn’t load ${section}. You can still manage the connections shown here. Reload to try again.`,
          true,
        )
      ),
      c.updates?.map((update) =>
        noticed(update.message, update.state == 'failed')
      ),
      c.plan ? full(view.space.slug, c.plan, !!inspection) : null,
      c.mcp?.ask ? sourceAsk(c.mcp.ask, action, env) : null,
      c.mcp?.friends?.length ? friendsAccess(c.mcp.friends, action) : null,
      c.on ? null : h(
        Card,
        {
          title: 'Connections are unavailable',
          subtitle: 'API keys and sign-in details can’t be saved right now.',
          empty: true,
        },
      ),
      // What needs connecting leads, so nobody scrolls past what is
      // connected to find it.
      group('Requested by agents', grid(asks.map(shown))),
      group('Finish connecting', grid(pending.map(shown))),
      group('Yours', grid(yours)),
      group('Connected', grid(connected)),
      group(
        'MCP servers',
        grid(liveServers.filter((s) => !s.service).map(serverTile)),
      ),
      catalog,
      trashOf(
        'Disconnected services',
        trashedServers.filter((s) => s.service).map(serverTile),
      ),
      trashOf(
        'MCP servers in the trash',
        trashedServers.filter((s) => !s.service).map(serverTile),
      ),
      recovery
        ? group(
          'Recovery',
          grid([
            card(
              env,
              serviceFace('Recovery keys'),
              'Keep a copy of the space’s saved credentials that only its owners can open',
              RECOVERY,
              opens('Open', opening(action, RECOVERY)),
              recovery.next
                ? status('Change waiting')
                : recovery.recipients.length
                ? status('Set up', 'positive')
                : undefined,
            ),
          ]),
        )
        : null,
      (c.on || trashOpen) &&
        !c.unavailable?.includes('saved credentials in the trash')
        ? credentialTrash(
          trashOpen ? ordinary : withTrash,
          trashOpen,
          c.trash?.filter((one) => matches(q, one.integration)).map((one) =>
            card(
              env,
              { ...serviceFace(one.integration), eid: one.id },
              retainedLine(one),
              retainedKey(one),
              ofRetained(one),
              status('In trash'),
            )
          ),
          q,
        )
        : null,
    ]),
    modal,
  )
  return content
}
