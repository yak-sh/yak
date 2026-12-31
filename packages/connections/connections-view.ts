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
import { Reason } from '@yaks/ui/Reason'
import { Rows } from '@yaks/ui/Rows'
import { Search } from '@yaks/ui/Search'
import { type Making, Section, Select, Stack } from '@yaks/ui/parts'
import { Time } from '@yaks/ui/Time'
import { reasonFor } from './why.ts'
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
import { enabling, integrationLogo } from '@yaks/platform/routes'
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
  fieldsOf,
  held,
  labeled,
  said as told,
  sentence,
  status,
} from '@yaks/dashboard/page-parts'
import {
  credentialHelp,
  credentialLabel,
  detail,
  howTo,
  keyBox,
  logo,
  overview,
  resources,
  signingIn,
  siteLogin,
  technical,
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
  Using,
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
let DIRECTORY = '/integrations'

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

// A label for what may be left empty.
let optional = (label: Kids) => [
  label,
  ' ',
  h(Form.Optional, null, '(optional)'),
]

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

let appAccess = (a: Using, credential: string, personal: boolean) =>
  h(
    Section.Sub,
    null,
    personal
      ? 'Only you can use this connection in the app.'
      : a.anyone
      ? `Anyone who can open the app can make requests using ${credential}.`
      : `Only app members can make requests using ${credential}.`,
  )

let visitorAccess = (
  a: Using,
  credential: string,
  form: (kids: Kids) => Kids,
  named = false,
) =>
  h(
    More,
    { 'data-key': `access-${a.app}-${a.anyone}`, 'data-save-fold': '' },
    h(
      More.Summary,
      null,
      named ? `Visitor access for ${a.title}` : 'Visitor access',
    ),
    h(
      More.Body,
      null,
      h(
        Form.Hint,
        null,
        a.anyone
          ? `Only app members will be able to make requests using ${credential}.`
          : `Anyone who can open ${a.title}, including people who aren’t members, could use ${credential} through the app. They may be able to access account data, use up quota, or incur charges.`,
      ),
      form(h(
        Form.Actions,
        null,
        a.anyone
          ? press('close', 'Limit to members')
          : press('open', 'Allow visitors'),
      )),
    ),
  )

let accessCredential = (c: Pick<Shown, 'face' | 'keyed'>) =>
  c.keyed ? credentialLabel(c.face) : 'connected account'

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

// The calls a connection may be sent on, one a line.
let callsBox = (id: string, host = '', calls: string[] = []) =>
  labeled(
    id,
    optional('Allowed calls'),
    h(Field, {
      lines: true,
      id,
      name: 'calls',
      spellcheck: 'false',
      autocomplete: 'off',
      placeholder: `GET https://${host || 'api.example.com'}/items/{id}`,
      value: calls.join('\n'),
    }),
    'Limit what can be done with this connection: one call per line, a method and an address, with {braces} around a part that varies. Leave empty to allow any call.',
  )

// The same, folded in the form a new credential is given in.
let callsFold = (id: string, host?: string) =>
  h(
    More,
    null,
    h(More.Summary, null, 'Limit what it can be used for'),
    h(More.Body, null, callsBox(id, host)),
  )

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
      ? acting(
        key,
        'disconnect',
        c.held ? 'Disconnect' : 'Remove',
        { danger: true },
      )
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

// The credential, the apps using it, and the connection's advanced settings.
// For an app that asks each person to connect their own, the space's side
// shows only the request.
let connection = (
  c: Shown,
  on: boolean,
  action: string,
  close: Record<string, unknown>,
  context: Kids,
  env: Host,
  actions: Actions,
  menu: string,
  space = 'the space',
) => {
  let is = standing(c)
  let { ask } = is
  let id = (what: string) => `${what}-${c.eid}`
  let form = (kids: Kids, at: Record<string, unknown> = {}) =>
    h(
      ConnectionForm,
      {
        method: 'post',
        action,
        ...at,
        'data-key': at['data-save'],
      },
      held('connection', c.eid),
      kids,
    )
  let editing = (do_: string, kids: Kids) =>
    form([held('do', do_), kids], { 'data-save': id(do_) })
  // An action's own form, its button in it where the dialog shows one, else
  // empty and hidden, for the menu to send.
  let sending = (a: Action | undefined, shown: boolean, quiet = true) =>
    a?.submits
      ? form(shown ? pressed(a, quiet) : null, {
        id: a.submits,
        class: 'Card_Form',
        hidden: !shown || undefined,
        // Only a sign-in leaves for the service.
        ...SIGNING.includes(a.sends?.[1] ?? '') ? away(c.face) : {},
      })
      : null
  let { signin, reconnect, disconnect, mailbox, unmailbox } = actions
  let as = c.title || c.account
  let mailing = c.mailbox || mailbox
    ? h(
      Section,
      { className: 'Connection_Section', 'aria-labelledby': id('mailbox') },
      h(
        Section.Title,
        { as: 'h3', id: id('mailbox') },
        `${space}’s mailbox`,
      ),
      h(
        Section.Sub,
        null,
        c.mailbox?.ready
          ? `Letters from ${space}’s Operator and apps are sent from ${c.mailbox.address}, and email to it arrives in ${
            c.mailbox.app || 'the space'
          }.`
          : c.mailbox
          ? `Chosen as ${space}’s mailbox. Connect as ${c.mailbox.address} so the Operator and apps can send and receive email as it.`
          : `Use ${as} as ${space}’s mailbox: letters from the Operator and apps are sent from it, and email to it is received here.`,
      ),
      sending(mailbox, true),
      sending(unmailbox, true),
    )
    : null
  let open = !usable(c) || !!c.failed
  // A key is pasted here for a keyed connection this deploy can keep one for.
  let keying = !ask && on && c.keyed
  let login = siteLogin(c.face)
  let credential = credentialLabel(c.face)
  // A connection signed in to again only now and then keeps that, and its
  // disconnecting, in its head's ⋯; one needing it says so in its body.
  let tucked = is.again && !is.needs
  let more = tucked
    ? h(Offered, {
      more: true,
      id: `${menu}-in`,
      entity: { eid: c.eid, title: c.face.title },
      label: `More for ${c.face.title}`,
      actions: { reconnect, disconnect },
    })
    : null
  let { connecting } = is
  let needsReconnect = is.needs
  // Why the apps waiting on it ask, over what connects it.
  let waited = open && !ask ? c.apps.filter((a) => a.borrower == null) : []
  let why = waited.length
    ? h(Reason, {
      of: waited.map((a) =>
        reasonFor(a.why, {
          app: a.title,
          service: c.face.title,
          account: as,
          fields: c.keyed ? c.face.fields : undefined,
          each: c.each,
        })
      ),
      access: c.access,
    })
    : null
  let purpose = why
    ? null
    : c.own
    ? `Sign in to ${c.face.title} to use your own account.`
    : `Connect ${c.face.title} so you can grant apps access.`
  let prompt = connecting
    ? purpose
    : usable(c) && c.lacking.length
    ? widerAccess(c)
    : 'Sign in again to restore this connection.'
  let connect = connecting || needsReconnect
    ? h(
      Form.Line,
      null,
      prompt ? h(Section.Sub, null, prompt) : null,
      sending(connecting ? signin : reconnect, true, false),
    )
    : null
  let stands = ask ? status('Each person connects their own') : login
    ? status(
      !c.held
        ? 'Needs sign-in details'
        : usable(c)
        ? 'Sign-in details saved'
        : 'Needs new sign-in details',
      usable(c) ? 'positive' : 'negative',
    )
    : standsAs(c)
  let notice = c.failed
    ? noticed(
      `We couldn’t save the new ${credential} for ${c.face.title}. Enter ${
        credential == 'API key' ? 'it' : 'them'
      } again to retry.`,
      true,
    )
    : c.standing.reason
    ? noticed(`${c.face.title} said: ${c.standing.reason}`, true)
    : c.saving
    ? noticed(sentence(c.saving))
    : null
  let fields = keying
    ? form(
      [
        held('do', 'key'),
        credentialFields(
          c.face,
          id('key'),
          c.held || c.calls || !c.hosts.length
            ? null
            : callsFold(id('key-calls'), c.hosts[0]),
        ),
      ],
      { 'data-save': id('key'), 'data-save-reset': '' },
    )
    : null
  let pasting = keying && h(
    More,
    { open, 'data-save-fold': '' },
    h(
      More.Summary,
      null,
      login
        ? open ? `Sign in to ${c.face.title}` : 'Replace sign-in details'
        : open
        ? `Enter your ${credential}`
        : `Replace the ${credential}`,
    ),
    h(More.Body, null, fields),
  )
  let paste = pasting && open && c.face.approves
    ? h(
      Fragment,
      null,
      form([
        approveHint(c.face),
        h(
          Form.Actions,
          { key: 'approve' },
          signingIn(c.face, `Approve on ${c.face.title}`, 'signin'),
        ),
      ]),
      pasting,
    )
    : pasting
  let forApp = (a: Using, kids: Kids, at: Record<string, unknown> = {}) =>
    form([held('app', a.app), kids], at)
  let using = (a: Using, only: boolean) =>
    a.borrower != null
      ? h(
        Rows.Item,
        { as: 'li' },
        h(
          Rows.Main,
          null,
          h(Rows.Name, null, a.borrower),
          h(
            Rows.Meta,
            null,
            `Their copy of ${a.title} borrows this connection.`,
          ),
        ),
        c.each ? null : h(
          Rows.Actions,
          null,
          forApp(a, press('recall', 'Recall')),
        ),
      )
      : h(
        Rows.Item,
        { as: 'li' },
        only ? null : h(Rows.Main, null, h(Rows.Name, null, a.title)),
        h(
          Rows.Detail,
          { mod: 'plain' },
          appAccess(a, `your ${accessCredential(c)}`, c.each),
        ),
      )
  // The space's own apps first, then the copies borrowing it.
  let rows = [...c.apps].sort((a, b) =>
    Number(a.borrower != null) - Number(b.borrower != null)
  )
  let only = rows.length == 1 && rows[0].borrower == null && !c.machine
    ? rows[0]
    : null
  let apps = ask
    ? c.apps.length
      ? h(
        Card.Sub,
        null,
        `Each person who uses ${
          c.apps.map((a) => a.title).join(', ')
        } connects their own account, from the app.`,
      )
      : null
    : rows.length
    ? h(
      Rows,
      { as: 'ul' },
      rows.map((a) => using(a, !!only)),
    )
    : c.machine
    ? null
    : h(Card.Sub, null, 'No apps use the connection yet.')
  let machine = c.machine
    ? h(
      Rows,
      { as: 'ul' },
      h(
        Rows.Item,
        { as: 'li' },
        h(
          Rows.Main,
          null,
          h(Rows.Name, null, 'Linked machine'),
          h(
            Rows.Meta,
            null,
            `Can make requests using your ${accessCredential(c)}.`,
          ),
        ),
        h(Rows.Actions, null, form(press('take', 'Remove'))),
      ),
    )
    : null
  let attaching = usable(c) && !c.own && c.available.length > 0
  let offersMachine = c.available.some((a) => a.machine)
  let attach = attaching
    ? form(
      labeled(
        id('attach'),
        offersMachine ? 'Grant access' : 'Grant app access',
        h(
          Form.Line,
          null,
          h(
            Select,
            { id: id('attach'), name: 'app', required: true },
            h(
              'option',
              { value: '' },
              offersMachine
                ? 'Choose an app or the linked machine'
                : 'Choose an app',
            ),
            c.available.map((a) => h('option', { value: a.app }, a.title)),
          ),
          press('attach', 'Attach', false),
        ),
        c.face.visitors == 'on'
          ? 'App visitors can use this connection by default.'
          : 'Only app members can use this connection by default.',
      ),
      { class: 'Connection_Attach' },
    )
    : null
  // Whether a service this space added is in the integration directory, for
  // anyone to add with their own key: its owner lists it or takes it out.
  let listing = c.about
    ? h(
      Form.Field,
      null,
      h(Form.Label, { as: 'span' }, 'Public listing'),
      h(
        Form.Hint,
        null,
        c.listed
          ? [
            'Listed in the ',
            h('a', {
              href: `${DIRECTORY}#${encodeURIComponent(c.integration)}`,
            }, 'public directory'),
            `, for anyone to connect with their own ${credential}.`,
          ]
          : `Once listed, anyone could connect it with their own ${credential}.`,
      ),
      form(
        h(
          Form.Actions,
          null,
          c.listed ? press('unlist', 'Unlist') : press('list', 'List publicly'),
        ),
      ),
    )
    : null
  // What is said about a service this space added, its owner's to change.
  let told = c.about
    ? h(
      More,
      { 'data-save-fold': '' },
      h(More.Summary, null, `About ${c.face.title}`),
      h(
        More.Body,
        null,
        editing('about', [
          (
            [
              ['title', 'Name', c.face.title],
              ['tagline', 'Description', 'Short description'],
              ['site', 'Website', 'https://…'],
              ...c.face.fields.length == 1
                ? [['secret_label', 'Credential name', 'API key'] as const]
                : [],
              ...credential == 'API key'
                ? [
                  [
                    'example',
                    'API key format',
                    'rk_live_••••••••',
                  ] as const,
                ]
                : [],
            ] as const
          ).map(([k, label, hint]) =>
            labeled(
              id(k),
              label,
              h(Field, {
                id: id(k),
                name: k,
                value: c.about![k] ?? '',
                placeholder: hint,
                ...k == 'site' && { type: 'url', pattern: 'https://.*' },
              }),
            )
          ),
          labeled(
            id('instructions'),
            login ? 'Sign-in instructions' : `How to get the ${credential}`,
            h(Field, {
              lines: true,
              id: id('instructions'),
              name: 'instructions',
              rows: 6,
              placeholder: login
                ? 'Where to sign in and which account to use'
                : `Where to find the ${credential}`,
              value: c.about.instructions ?? '',
            }),
            'Written for whoever connects it and the agent helping them, in Markdown.',
          ),
          h(Save.Slot, { label: 'Save' }),
        ]),
      ),
    )
    : null
  let icon = c.about
    ? h(
      Form.Field,
      null,
      h(Form.Label, { as: 'span' }, 'Icon'),
      h('div', {
        'data-key': id('icon'),
        'data-kept': '',
        'data-connection-icon': c.eid,
        'data-icon-src': integrationLogo(c.face, env),
      }, logo(c.face, env)),
    )
    : null
  // Lending it to the copies people install of an app here: the calls a
  // month each copy may make, saved again to change it, and the button that
  // stops lending and takes every loan back. Only a shared sentinel the app
  // holds is lent, never the key itself.
  let lendable = usable(c) && !c.own && !c.each
  let lend = (a: Using) => {
    let field = `${id('lend')}-${a.app}`
    let stop = `${field}-stop`
    return [
      forApp(
        a,
        [
          a.lends == null ? null : held('do', 'lend'),
          labeled(
            field,
            `Lend to copies of ${a.title}`,
            h(
              Form.Line,
              null,
              h(Field, {
                id: field,
                name: 'cap',
                type: 'number',
                min: 1,
                step: 1,
                inputmode: 'numeric',
                value: a.lends ?? 100,
                placeholder: 'e.g. 100',
                required: true,
              }),
              a.lends == null ? press('lend', 'Lend') : null,
              a.lends == null ? null : h(
                Button,
                { type: 'submit', form: stop, name: 'do', value: 'lend' },
                'Stop lending',
              ),
            ),
            `How many calls each installed copy may make each month. A copy can connect with its own ${credential} instead.`,
          ),
          a.lends == null ? null : h(Save.Slot, { label: 'Save' }),
        ],
        a.lends == null ? {} : { 'data-save': field },
      ),
      a.lends == null ? null : forApp(a, null, { id: stop, hidden: true }),
    ]
  }
  let lent = lendable
    ? c.apps.filter((a) => a.borrower == null && !a.direct).map(lend)
    : []
  // The calls its owner limits it to. An app handed the credential itself is
  // handed a sentinel while a limit stands, so one that signs with it stops.
  let bare = c.apps.filter((a) => a.direct).map((a) => a.title)
  let limit = !ask && on && (c.held || c.calls) && c.hosts.length
    ? editing('limit', [
      callsBox(id('calls'), c.hosts[0], c.calls ?? []),
      bare.length
        ? h(
          Form.Hint,
          null,
          `${APP_NAMES().format(bare)} ${
            bare.length == 1 ? 'reads' : 'read'
          } the ${credential} itself, which a limit prevents. Anything signed with it there will stop working.`,
        )
        : null,
      h(Save.Slot, { label: 'Save' }),
    ])
    : null
  let folded = [
    c.scopes.length
      ? h(Section.Sub, null, 'Scopes ', h('code', null, c.scopes.join(', ')))
      : null,
    ...rows.filter((app) => !c.each && app.binding && app.borrower == null).map(
      (app) =>
        h(
          Section.Sub,
          { key: app.app },
          `${app.title} reads this connection as `,
          h('code', null, `env.${app.binding}`),
          '.',
        ),
    ),
    c.machine?.binding
      ? h(
        Section.Sub,
        null,
        'The linked machine reads this connection as ',
        h('code', null, c.machine.binding),
        '.',
      )
      : null,
    ...c.each || c.face.visitors == 'never' ? [] : rows
      .filter((app) => app.borrower == null)
      .map((app) =>
        visitorAccess(
          app,
          `your ${accessCredential(c)}`,
          (kids) => forApp(app, kids),
          !only,
        )
      ),
    keying && open ? null : howTo(c.face, false),
    technical(c.face),
    limit,
    ...lent,
    listing,
    told,
    icon,
    tucked ? null : sending(disconnect, true),
  ]
  let usage = h(
    Section,
    { className: 'Connection_Section', 'aria-labelledby': id('apps') },
    h(
      Section.Title,
      { as: 'h3', id: id('apps') },
      only
        ? `Used by ${only.title}`
        : c.machine
        ? 'What uses this connection'
        : 'Apps using this connection',
    ),
    apps,
    machine,
    attach,
    context,
  )
  return h(
    Modal.Body,
    { 'data-connection': c.eid },
    h(Modal.Head, {
      title: c.face.title,
      mark: logo(c.face, env),
      status: stands,
      actions: more,
      close,
    }),
    h(
      Modal.Main,
      null,
      // What came of a press of its ⋯, whose forms are out of sight.
      tucked ? h(ErrorNotice, { 'data-connections-status': '' }) : null,
      tucked ? sending(reconnect, false) : null,
      tucked ? sending(disconnect, false) : null,
      ...overview(c.face),
      resources(c.face),
      why,
      connect,
      notice,
      as && usable(c)
        ? h(Section.Sub, null, 'Connected as ', h('strong', null, as))
        : null,
      c.calls
        ? h(
          Section.Sub,
          null,
          c.calls.length
            ? 'Used only for these calls:'
            : 'Limited, with no calls allowed. Set them under Advanced.',
        )
        : null,
      ...(c.calls ?? []).map((call) =>
        h(Section.Sub, { key: call }, h('code', null, call))
      ),
      mailing,
      keying && open ? howTo(c.face, true) : null,
      paste,
      usage,
      folded.some(Boolean)
        ? h(
          More,
          { className: 'Connection_Section', 'data-save-fold': '' },
          h(More.Summary, null, 'Advanced'),
          h(More.Body, null, folded),
        )
        : null,
    ),
  )
}

// A connection an app here borrows from the space that lent it with the app,
// as a card: its head says whose it is, its row what the app has spent of the
// cap it was lent under and who may call out through it, which is this space's
// to say, and what replaces it is the space's own: a
// connection it holds already, a sign-in, or a key pasted under the fold.
let borrowing = (
  b: Borrowed,
  env: Host,
  on: boolean,
  action: string,
  close: Record<string, unknown>,
  actions: Actions,
  mine?: Shown,
) => {
  let form = (
    kids: Kids,
    connection = b.eid,
    edit = false,
    part = '',
    at: Record<string, unknown> = {},
  ) =>
    h(
      ConnectionForm,
      {
        className: part,
        method: 'post',
        action,
        ...at,
        ...edit
          ? {
            'data-save': `own-${b.eid}-${b.app.app}`,
            'data-save-reset': '',
          }
          : {},
      },
      edit ? held('do', 'own') : null,
      held('connection', connection),
      held('app', b.app.app),
      kids,
    )
  let { own: owning } = actions
  let ownership = owning
    ? form(
      pressed(owning, !!mine),
      mine?.eid ?? b.eid,
      false,
      'Card_Form',
      { id: owning.submits, ...mine ? {} : away(b.face) },
    )
    : null
  let id = `own-${b.eid}-${b.app.app}`
  let credential = credentialLabel(b.face)
  let own = on && b.keyed && !mine
    ? h(
      More,
      null,
      h(More.Summary, null, `Use your own ${credential}`),
      h(
        More.Body,
        null,
        form(credentialFields(b.face, id), b.eid, true),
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
    ...overview(b.face),
    resources(b.face),
    ownership ? h(Card.Actions, null, ownership) : null,
    own,
    h(
      Section,
      { className: 'Connection_Section', 'aria-labelledby': id },
      h(Section.Title, { as: 'h3', id }, `Used by ${b.app.title}`),
      appAccess(b.app, `${b.lender}’s ${accessCredential(b)}`, false),
    ),
    h(
      More,
      { className: 'Connection_Section', 'data-save-fold': '' },
      h(More.Summary, null, 'Advanced'),
      h(
        More.Body,
        null,
        b.app.cap == null ? null : h(
          Form.Hint,
          null,
          `This app can make up to ${b.app.cap} requests per month with this connection.`,
        ),
        b.face.visitors == 'never'
          ? null
          : visitorAccess(b.app, `${b.lender}’s ${accessCredential(b)}`, form),
        howTo(b.face, false),
        technical(b.face),
      ),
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
      actions,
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
  redirect?: string,
) => {
  if (s.status != 'needed' && s.status != 'broken') return null
  if (s.keyed) {
    return on
      ? h(
        ConnectionForm,
        { method: 'post', action },
        held('server', s.id),
        labeled(
          `mcp-header-${s.id}`,
          'Header',
          h(Field, {
            id: `mcp-header-${s.id}`,
            name: 'header',
            value: s.header ?? '',
            placeholder: 'Authorization',
          }),
          'The header its key goes in, such as X-API-Key. Left empty, it is sent as a bearer token.',
        ),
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
      on ? mcpClient(s, action, redirect) : null,
    ]
    : null
}

// A box for the OAuth client a server signs in as, for a server that takes
// only clients it knows: one made in its developer portal.
let mcpClient = (
  s: McpPage['servers'][number],
  action: string,
  redirect?: string,
) =>
  h(
    More,
    null,
    h(More.Summary, null, 'Sign in with your own OAuth client'),
    h(
      More.Body,
      null,
      h(
        ConnectionForm,
        { method: 'post', action },
        held('server', s.id),
        labeled(
          `mcp-client-${s.id}`,
          'Client id',
          h(Field, {
            id: `mcp-client-${s.id}`,
            placeholder: 'Paste the ID from your provider',
            name: 'client_id',
            required: true,
          }),
        ),
        labeled(
          `mcp-client-secret-${s.id}`,
          'Client secret',
          h(Field, {
            id: `mcp-client-secret-${s.id}`,
            placeholder: 'Paste the secret from your provider',
            name: 'client_secret',
            type: 'password',
            autocomplete: 'off',
          }),
          `Its redirect URI is ${redirect}. The secret is kept in the vault and never shown again.`,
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
    a?.submits ? mcpForm(action, s.id, kids, part, { id: a.submits }) : null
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
  return h(
    Modal.Body,
    null,
    head,
    h(
      Modal.Main,
      null,
      h(
        Modal.Actions,
        { 'aria-label': 'Actions' },
        power ? sending(power, pressed(power), 'Card_Form') : null,
        remove ? sending(remove, pressed(remove), 'Card_Form') : null,
      ),
      h(Card.Sub, null, mcpLine(s)),
      s.machine || solo(env) ? null : [
        h(
          Card.Sub,
          null,
          s.everyone
            ? `The space Operator can use ${face.title} with everyone in the space.`
            : `The space Operator can use ${face.title} only with you.`,
        ),
        sending(share, share && pressed(share), 'Card_Form'),
      ],
      s.header
        ? h(Card.Sub, null, `Its key goes in the ${s.header} header.`)
        : null,
      mcpCredential(s, on, action, m.redirect),
      s.alternative
        ? h(
          Notice,
          null,
          `This MCP server cannot sign in through ${
            solo(env) ? 'this page' : 'yaks.app'
          }. `,
          alternative
            ? h('a', { href: alternative }, `Open ${s.alternative.title}`)
            : null,
        )
        : s.enabled
        ? tools()
        : null,
      s.service ? null : h(
        More,
        null,
        h(More.Summary, null, 'Rename'),
        h(
          More.Body,
          null,
          form(
            h(
              Form.Line,
              null,
              h(Field, {
                name: 'name',
                value: s.name,
                required: true,
                'aria-label': 'Name',
                placeholder: 'e.g. Calendar tools',
              }),
              press('mcp-name', 'Rename', false),
            ),
          ),
        ),
      ),
      s.apps.map((a) =>
        h(
          Card.Sub,
          null,
          `Used by ${a.title} `,
          granting(action, a, `mcp:${s.id}`, 'source-revoke', 'Stop'),
        )
      ),
    ),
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
  on: boolean,
  action: string,
  redirect?: string,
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
      More,
      null,
      h(More.Summary, null, 'Advanced'),
      h(
        More.Body,
        null,
        labeled(
          'mcp-name',
          'Name',
          h(Field, {
            id: 'mcp-name',
            name: 'name',
            placeholder: 'e.g. Calendar tools',
          }),
          'Leave blank to use the server’s name or hostname.',
        ),
        labeled(
          'mcp-client',
          'OAuth client id',
          h(Field, {
            id: 'mcp-client',
            name: 'client_id',
            placeholder: 'Paste the ID from your provider',
          }),
          `For a server you sign in to that registers no client for ${
            solo(env) ? 'this page' : 'yaks.app'
          }: one made in its developer portal, with the redirect URI ${redirect}.`,
        ),
        on
          ? labeled(
            'mcp-client-secret',
            'OAuth client secret',
            h(Field, {
              id: 'mcp-client-secret',
              placeholder: 'Paste the secret from your provider',
              name: 'client_secret',
              type: 'password',
              autocomplete: 'off',
            }),
            'Kept in the vault and never shown again.',
          )
          : null,
        on
          ? labeled(
            'mcp-key',
            'Key',
            h(Field, {
              id: 'mcp-key',
              placeholder: 'Paste the server’s access key',
              name: 'key',
              type: 'password',
              autocomplete: 'off',
            }),
            `Enter the header for the server’s key. Leave blank to let ${
              solo(env) ? 'this page' : 'yaks.app'
            } check whether the server requires a key.`,
          )
          : null,
        labeled(
          'mcp-header',
          'Header',
          h(Field, {
            id: 'mcp-header',
            name: 'header',
            placeholder: 'Authorization',
          }),
          'The header its key goes in, such as X-API-Key. Left empty, a key is sent as a bearer token.',
        ),
        h(
          Check,
          null,
          h(Check.Input, {
            type: 'checkbox',
            name: 'machine',
            id: 'mcp-machine',
            value: 'here',
          }),
          'Connect to a server on the space’s machine through the tunnel. Enter the server path, such as /mcp. Only you can use the connection, and no key is required.',
        ),
      ),
    ),
    h(
      Form.Actions,
      null,
      h(Button, { type: 'submit', mod: 'go' }, 'Add'),
    ),
  )

let NEW_MCP = 'new:mcp'
let CUSTOM_CONNECTION = 'new:custom'

/** Whether `c` holds what `opened` names, or was read for it: a dialog the
 * page draws without asking the server again. */
export let holds = (c: Connections, opened: string): boolean => {
  let name = c.standIns?.[opened] ?? opened
  return name == NEW_MCP || name == CUSTOM_CONNECTION || c.open == opened ||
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
      : key == CUSTOM_CONNECTION
      ? 'Add an API key'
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
  let host = spaceHost(env, at.space)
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
      detail(i.face, i.keyed),
      to(
        true,
        inspection ? undefined : addTo(i.name),
        !!i.face.mcp && !i.keyed,
      ),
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
        ? howTo(i.face, true)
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
            howTo(i.face, true),
            i.keyed
              ? [
                held('do', 'add'),
                credentialFields(
                  i.face,
                  `add-${i.name}`,
                  callsFold(`add-calls-${i.name}`),
                ),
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
  let add = h(
    ConnectionForm,
    {
      method: 'post',
      action,
      'data-key': 'new-api-key',
      'data-save': 'new-api-key',
      'data-save-reset': '',
    },
    held('do', 'add'),
    fieldsOf(
      labeled(
        'new-name',
        'Name',
        h(Field, {
          id: 'new-name',
          name: 'integration',
          maxlength: 60,
          placeholder: 'Weather API',
          required: true,
        }),
      ),
      labeled(
        'new-hosts',
        'API addresses',
        h(Field, {
          id: 'new-hosts',
          name: 'hosts',
          autocomplete: 'off',
          spellcheck: 'false',
          placeholder: 'api.example.com',
          required: true,
        }),
        'Enter the addresses from the API documentation. The API key is sent only to these addresses.',
      ),
      labeled(
        'new-key',
        'API key',
        h(Field, {
          id: 'new-key',
          placeholder: 'Paste your API key',
          name: 'key',
          type: 'password',
          autocomplete: 'off',
          spellcheck: 'false',
          required: true,
        }),
      ),
      labeled(
        'new-instructions',
        optional('How to get an API key'),
        h(Field, {
          lines: true,
          id: 'new-instructions',
          name: 'instructions',
          placeholder: 'Where to find the API key',
        }),
      ),
      callsFold('new-calls'),
      h(Save.Slot, { label: 'Save' }),
    ),
  )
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
  // What agents asked for and nobody connected: an app's ask, never the
  // space's side of an ask each person answers with their own.
  let working = (one: Shown) =>
    !one.failed && one.standing.state != 'unconnected'
  let started = (one: Shown) => !one.held && !one.own && !one.each
  let asks = matching.filter((one) => started(one) && one.apps.length)
  let pending = matching.filter((one) => started(one) && !one.apps.length)
  // Within a group, one that needs reconnecting comes before the connected.
  let rest = matching.filter((one) => !started(one))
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
      one.each && !one.own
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
        c.on ? h('p', { key: 'add' }, 'You can add an API key below.') : null,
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
  // The selected service says which space it goes to, in the space switcher
  // that offers the others.
  let owned = (at.spaces ?? []).filter((s) => s.owner)
  let to = (
    pending: boolean,
    other?: (slug: string) => string,
    server = false,
  ) => [
    solo(env) ? null : h(
      Card.Sub,
      null,
      server
        ? `Available through the Operator of ${spaceName} once connected. An app uses the tools only where the person using the app allows it.`
        : pending
        ? `Available to apps in ${spaceName} once connected.`
        : `Connected for apps in ${spaceName}.`,
    ),
    other && current && owned.length > 1
      ? h(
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
      )
      : null,
  ]
  let addTo = (name: string) => (slug: string) =>
    openedOn(connectionsPath(env, slug), name)
  let contents = (one: Shown) =>
    connection(
      one,
      c.on,
      action,
      close,
      one.own ? null : to(!one.held),
      env,
      ofConnection(one),
      menuId(keyOf(one)),
      spaceName,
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
          h(Modal.Main, null, addMcp(env, c.on, action, c.mcp?.redirect)),
        ),
      ],
      [
        CUSTOM_CONNECTION,
        h(
          Modal.Body,
          null,
          h(Modal.Head, { title: 'Add an API key', close }),
          h(Modal.Main, null, add),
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
          card(
            env,
            serviceFace('API key'),
            'For a service that isn’t listed',
            CUSTOM_CONNECTION,
            opens('Add', opening(action, CUSTOM_CONNECTION)),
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
      group(
        yours.length ? `Connected for ${host}` : 'Connected',
        grid(connected),
      ),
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
