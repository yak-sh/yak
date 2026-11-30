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
import {
  cloneElement,
  createElement as h,
  type ReactElement,
  type ReactNode as Kids,
} from 'react'
// @ts-types="@yaks/ui/lucide"
import X from 'lucide/dist/esm/icons/x.mjs'
import { Button } from '@yaks/ui/Button'
import { Card } from '@yaks/ui/Card'
import { Cards } from '@yaks/ui/Cards'
import { Check } from '@yaks/ui/Check'
import { Chip } from '@yaks/ui/Chip'
import { Chips } from '@yaks/ui/Chips'
import { Field } from '@yaks/ui/Field'
import { Form } from '@yaks/ui/Form'
import { Group } from '@yaks/ui/Group'
import { Icon } from '@yaks/ui/Icon'
import { Loading } from '@yaks/ui/Loading'
import { Logo } from '@yaks/ui/Logo'
import { Modal } from '@yaks/ui/Modal'
import { More } from '@yaks/ui/More'
import { Notice } from '@yaks/ui/Notice'
import { Rows } from '@yaks/ui/Rows'
import { Section, Stack, Toolbar } from '@yaks/ui/parts'
import { Time } from '@yaks/ui/Time'
import { Save } from '@yaks/ux'
import { type Host, spaceHost } from './host.ts'
import { FRIENDS_ACCESS } from './app-friends.ts'
import { enabling, integrationLogo, managePath } from './routes.ts'
import { aiUse, connectionsFull, count } from './standing.ts'
import {
  ceilings,
  NAMES,
  planName,
  PRICE,
  SUBSCRIBED,
  type Tier,
} from './plans.ts'
import { choice } from './side-parts.ts'
import type { Picked } from './side-rows.ts'
import {
  empty,
  fieldsOf,
  heading,
  held,
  labeled,
  said as told,
  sentence,
  status,
} from './page-parts.ts'
import {
  about,
  connects,
  credentialHelp,
  credentialLabel,
  detail,
  howTo,
  keyBox,
  links,
  logo,
  signingIn,
  siteLogin,
} from './connect-parts.ts'
import type {
  Borrowed,
  Connections,
  Face,
  Grantee,
  McpPage,
  Offered,
  Shown,
  Using,
} from './connections-page.ts'

/** What the page says beside its row: whose and which space's it is, where
 * yaks.app answers, and the spaces the person owns, which a service opened
 * may be connected to instead. */
export type ConnectionsView = {
  person: string
  space: { eid: string; slug: string }
  /** where yaks.app answers (./host.ts `Host`) */
  env: Host
  spaces: Picked[]
  /** what its address asks the read (./connections-page.ts `askOf`) */
  ask: string
}

// A space at its plan's connections, where another would be refused
// (yaks.app connections.ts `admitted`): the limit, what the Plus plan gives,
// and its checkout, the Billing page's button (./payment-view.ts), which
// ./connections-browser.ts presses the same way. None below the limit.
let full = (slug: string, plan: { tier: Tier | null; held: number }) => {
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
        mod: 'go',
        className: 'Bill_Go',
        'data-door': 'checkout',
        'data-plan': 'plus',
        'data-per': 'month',
      }, `Get ${planName('plus')} — $${count(PRICE.plus)} a month`),
    ),
    h(Notice, { className: 'Bill_Say', role: 'status' }),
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
    'form',
    { className: 'Page_Form', method: 'post', action },
    held('install', state),
    labeled(
      'install-space',
      'Space',
      h(
        Field,
        { id: 'install-space', name: 'space', choose: true, required: true },
        spaces.length > 1 ? h('option', { value: '' }, 'Choose a space') : null,
        spaces.map((s) => h('option', { value: s.eid }, s.title || s.slug)),
      ),
    ),
    h(Button, { type: 'submit' }, label),
  )

/** The answers to a sign-in that came back to a browser other than the one
 * that began it, posted back to `action`, the return's own address. */
export let approveConnect = (action: string): Kids =>
  h(
    'form',
    { className: 'Page_Form', method: 'post', action },
    h(
      Button,
      { mod: 'go', type: 'submit', name: 'answer', value: 'connect' },
      'Connect',
    ),
    ' ',
    h(Button, { type: 'submit', name: 'answer', value: 'decline' }, 'Decline'),
  )

// A label for what may be left empty.
let optional = (label: Kids) => [
  label,
  ' ',
  h(Form.Optional, null, '(optional)'),
]

// What the page says of something, as a notice; a refusal where `no`.
let noticed = (say?: string, no?: boolean) =>
  say ? h(Notice, { mod: no && 'negative', role: 'status' }, say) : null

// How a connection stands, as its head says it.
let STATUS = {
  needed: 'Needs connecting',
  connected: 'Connected',
  broken: 'Needs reconnecting',
}

// Where a key may be sent, said once beside wherever it is pasted.
// Addresses, each as code, a comma apart.
let codes = (hosts: string[]) =>
  hosts.flatMap((x, i) => [i ? ', ' : null, h('code', null, x)])

let reach = (hosts: string[]) =>
  hosts.length
    ? ['yaks.app keeps it and only ever sends it to ', codes(hosts), '.']
    : null

// A button a connection's form sends: quiet unless it is the card's one
// next step.
let press = (value: string, label: string, quiet = true) =>
  h(Button, { mod: !quiet && 'go', type: 'submit', name: 'do', value }, label)

let callsOf = (n: number) => `${n} ${n == 1 ? 'call' : 'calls'}`

// The app's access to this connection is separate from its own visibility.
// Expanding the choice does not write anything. The form inside confirms it.
let access = (
  a: Using,
  credential: string,
  form: (kids: Kids) => Kids,
  personal = false,
) => [
  h(
    Section.Sub,
    null,
    personal
      ? 'Only you can use this connection in the app.'
      : a.anyone
      ? `Anyone who can open the app can make requests using ${credential}.`
      : `Only app members can make requests using ${credential}.`,
  ),
  personal ? null : h(
    More,
    { 'data-key': `access-${a.app}-${a.anyone}`, 'data-save-fold': '' },
    h(More.Summary, null, 'Who can use this'),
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
  ),
]

let accessCredential = (c: Pick<Shown, 'face' | 'keyed'>) =>
  c.keyed ? credentialLabel(c.face) : 'connected account'

let credentialFields = (face: Face, id: string) => [
  h(Form.Hint, null, credentialHelp(face)),
  keyBox(id, 'API key', null, '', face.fields),
  h(Save.Slot, { label: 'Save' }),
]

let appDetails = (a: Using) =>
  dotted([
    a.borrower != null ? `Their copy of ${a.title}` : [
      h('code', null, `env.${a.binding}`),
      a.direct ? ', the key itself' : '',
    ],
    calls(a),
    a.lends == null
      ? ''
      : `Lent to installed copies, ${callsOf(a.lends)} a month each`,
  ])

// The calls an app made through a connection this month, against its cap.
let calls = (a: { calls: number; cap: number | null }) =>
  a.cap == null
    ? `${callsOf(a.calls)} this month`
    : `${a.calls} of ${callsOf(a.cap)} this month`

// What a row's line says, each part a dot apart.
let dotted = (parts: Kids[]) =>
  parts.filter(Boolean).flatMap((p, i) => i ? [' · ', p] : [p])

// The kids given, or nothing where none of them is anything.
let any = (...kids: Kids[]) => kids.some(Boolean) ? kids : null

// What a connection lacking scopes its integration now asks for says.
let FULLER = 'Reconnect to give it full access.'

// A connection signed in to, rather than given a key, that is connected or
// was refused, signs in again in place: the same connection, the apps using
// it, and a new grant.
let reconnects = (c: Shown) =>
  !c.keyed && !c.failed && !(c.each && !c.own) &&
  (c.status == 'connected' || c.status == 'broken')

// The button that signs a connection in again, the card's next step when
// it lacks scopes or was refused.
let reconnect = (c: Shown) =>
  signingIn(
    c.face,
    'Reconnect',
    'reconnect',
    !c.lacking.length && c.status == 'connected',
  )

// The credential, the apps using it, and the connection's advanced settings.
// For an app that asks each person to connect their own, the space's side
// shows only the request.
let connection = (
  c: Shown,
  on: boolean,
  action: string,
  close: Kids,
  context: Kids,
  env: Host,
) => {
  let ask = c.each && !c.own
  let id = (what: string) => `${what}-${c.eid}`
  let form = (kids: Kids, at: Record<string, unknown> = {}) =>
    h(
      'form',
      {
        method: 'post',
        action,
        ...at,
        'data-key': at['data-save'],
        className: ['Page_Form', at.class].filter(Boolean).join(' '),
      },
      held('connection', c.eid),
      kids,
    )
  let editing = (do_: string, kids: Kids) =>
    form([held('do', do_), kids], { 'data-save': id(do_) })
  let open = c.status != 'connected' || !!c.failed
  // A key is pasted here for a keyed connection this deploy can keep one for.
  let keying = !ask && on && c.keyed
  let login = siteLogin(c.face)
  let credential = credentialLabel(c.face)
  // A connection an app shares and is waiting on is connected, not removed:
  // removing it would only leave the app a new one waiting. A person's own,
  // for an app that asks each person, is theirs to remove.
  let waiting = c.status == 'needed' && c.apps.length && !c.each
  let disconnect = ask || waiting ? null : form(
    press('disconnect', c.status == 'needed' ? 'Remove' : 'Disconnect'),
    { class: 'Card_Form' },
  )
  let actions = any(
    !ask && !c.keyed && open && !reconnects(c)
      ? form(signingIn(c.face, 'Connect', 'signin'), { class: 'Card_Form' })
      : null,
    reconnects(c) ? form(reconnect(c), { class: 'Card_Form' }) : null,
    keying ? null : disconnect,
  )
  let stands = ask ? status('Each person connects their own') : status(
    login
      ? c.status == 'needed'
        ? 'Needs sign-in details'
        : c.status == 'connected'
        ? 'Sign-in details saved'
        : 'Needs new sign-in details'
      : STATUS[c.status],
    c.status == 'connected' ? 'positive' : 'negative',
  )
  let notice = c.failed
    ? noticed(sentence(c.failed), true)
    : c.saving
    ? noticed(sentence(c.saving))
    : c.lacking.length && reconnects(c)
    ? noticed(FULLER)
    : null
  let fields = keying
    ? form(
      [held('do', 'key'), credentialFields(c.face, id('key'))],
      { 'data-save': id('key'), 'data-save-reset': '' },
    )
    : null
  let paste = keying && h(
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
        Section,
        { as: 'li' },
        only ? null : h(Rows.Name, null, a.title),
        access(
          a,
          `your ${accessCredential(c)}`,
          (kids) => forApp(a, kids),
          c.each,
        ),
      )
  let details = (a: Using) =>
    h(
      Rows.Item,
      { as: 'li' },
      h(
        Rows.Main,
        null,
        h(Rows.Name, null, a.borrower ?? a.title),
        h(Rows.Meta, null, appDetails(a)),
      ),
    )
  // The space's own apps first, then the copies borrowing it.
  let rows = [...c.apps].sort((a, b) =>
    Number(a.borrower != null) - Number(b.borrower != null)
  )
  let only = rows.length == 1 && rows[0].borrower == null ? rows[0] : null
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
      { as: 'ul', className: 'Connection_Apps' },
      rows.map((a) => using(a, !!only)),
    )
    : h(Card.Sub, null, 'No app uses it yet.')
  // Letting one more app use it: the app, and, folded under the advanced
  // options, the name its code reads it by, which most never change.
  let attaching = c.status == 'connected' && !c.own && c.available.length > 0
  let attach = attaching
    ? form(
      labeled(
        id('attach'),
        'Let an app use it',
        h(
          Form.Line,
          null,
          h(
            Field,
            { choose: true, id: id('attach'), name: 'app', required: true },
            h('option', { value: '' }, 'Choose an app'),
            c.available.map((a) => h('option', { value: a.app }, a.title)),
          ),
          press('attach', 'Attach', false),
        ),
        'Only app members can use this connection by default.',
      ),
      { id: id('attaching'), class: 'Connection_Attach' },
    )
    : null
  let named = attaching
    ? labeled(
      id('bind'),
      'Name its code reads it by',
      h(Field, {
        id: id('bind'),
        form: id('attaching'),
        name: 'binding',
        autocomplete: 'off',
        spellcheck: 'false',
        pattern: '[A-Za-z_][A-Za-z0-9_]*',
        placeholder: c.binding,
      }),
      [
        'Left empty, its code reads ',
        h('code', null, `env.${c.binding}`),
        '. An agent can rename it later.',
      ],
    )
    : null
  let reached = c.hosts.length
    ? h(
      Form.Hint,
      null,
      `Its ${credential} can only go to `,
      codes(c.hosts),
      '.',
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
  let lendable = c.status == 'connected' && !c.own && !c.each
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
  let folded = [
    !ask && rows.length
      ? h(Rows, { as: 'ul', className: 'Connection_Apps' }, rows.map(details))
      : null,
    reached,
    c.scopes.length && !c.keyed
      ? h(Form.Hint, null, `May use: ${c.scopes.join(', ')}.`)
      : null,
    h(Form.Hint, null, connects(c.face, c.keyed)),
    howTo(c.face, false),
    ...about(c.face),
    ...links(c.face),
    ...lent,
    named,
    listing,
    told,
    icon,
    keying ? disconnect : null,
  ]
  let as = c.title || c.account
  let usage = h(
    Section,
    { className: 'Connection_Section', 'aria-labelledby': id('apps') },
    h(
      Section.Title,
      { as: 'h3', id: id('apps') },
      only ? `Used by ${only.title}` : 'Apps using this connection',
    ),
    apps,
    attach,
    context,
  )
  return h(
    Modal.Body,
    { 'data-connection': c.eid },
    heading(c.face.title, {
      mark: logo(c.face, env),
      status: stands,
      actions: close,
    }),
    h(
      Modal.Main,
      null,
      actions ? h(Modal.Actions, { 'aria-label': 'Actions' }, actions) : null,
      notice,
      as && c.status == 'connected'
        ? h(Section.Sub, null, 'Connected as ', h('strong', null, as))
        : null,
      paste,
      usage,
      h(
        More,
        { className: 'Connection_Section', 'data-save-fold': '' },
        h(More.Summary, null, 'Advanced'),
        h(More.Body, null, folded),
      ),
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
  close: Kids,
  mine?: Shown,
) => {
  let form = (kids: Kids, connection = b.eid, edit = false, part = '') =>
    h(
      'form',
      {
        className: ['Page_Form', part].filter(Boolean).join(' '),
        method: 'post',
        action,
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
  let actions = mine
    ? form(press('attach', 'Use your own'), mine.eid, false, 'Card_Form')
    : on && !b.keyed
    ? form(
      signingIn(b.face, 'Connect your own', 'own'),
      b.eid,
      false,
      'Card_Form',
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
    heading(b.face.title, {
      mark: logo(b.face, env),
      status: status(`Borrowed from ${b.lender}`, 'positive'),
      actions: [actions, close],
    }),
    own,
    h(
      Section,
      { className: 'Connection_Section', 'aria-labelledby': id },
      h(Section.Title, { as: 'h3', id }, `Used by ${b.app.title}`),
      access(b.app, `${b.lender}’s ${accessCredential(b)}`, form),
    ),
    h(
      More,
      { className: 'Connection_Section', 'data-save-fold': '' },
      h(More.Summary, null, 'Advanced'),
      h(
        More.Body,
        null,
        h(Form.Hint, null, appDetails(b.app)),
        b.hosts.length ? h(Form.Hint, null, reach(b.hosts)) : null,
        howTo(b.face, false),
        detail(b.face, b.keyed),
      ),
    ),
  )
}

// One navigable card, its mark above its name and one short line. A card
// holding a control of its own, `act`, is navigated by its title's link,
// which covers the card, so the control stays its own button.
let card = (
  env: Host,
  face: Face,
  line: Kids,
  href?: string,
  stands: Kids = null,
  act: Kids = null,
) =>
  h(
    Card,
    act
      ? { mod: href && 'button' }
      : { mod: href ? 'button' : undefined, href },
    logo(face, env),
    h(
      Card.Title,
      null,
      act && href ? h(Card.Link, { href }, face.title) : face.title,
    ),
    face.tagline ? h(Card.Sub, null, face.tagline) : null,
    line && line != face.tagline ? h(Card.Sub, null, line) : null,
    stands,
    act,
  )

// The link a card's button follows: this page, opened on one thing.
let openedOn = (action: string, value: string) =>
  `${action}#${encodeURIComponent(value)}`

let credentialTrash = (
  space: string,
  action: string,
  href: string,
  open: boolean,
  credentials: Connections['trash'],
) =>
  h(
    'div',
    { className: 'Connection_Trash' },
    h(Button, {
      href,
      mod: 'quiet',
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
      !open
        ? null
        : !credentials
        ? h(Loading, { as: 'p', state: 'trash' }, 'Loading trash…')
        : credentials.length
        ? credentials.map((one) =>
          h(
            Card,
            { as: 'form', method: 'post', action },
            h(Card.Title, null, one.integration),
            h(
              Card.Sub,
              null,
              'Saved ',
              h(Time, { at: new Date(one.at).toISOString() }),
              '. Kept privately until restored or permanently erased.',
            ),
            held('retained', one.id),
            h(
              Form.Actions,
              null,
              press('restore-credential', 'Restore credential', false),
              h(Button, {
                href: `/space/${space}/confirm/credentialerase/${one.id}`,
                mod: 'quiet',
              }, 'Erase saved credential…'),
            ),
          )
        )
        : h(Card.Sub, null, 'No saved credentials in the trash.'),
    ),
  )

// What each of a server's states says, beside its name.
let MCP_STATE: Record<string, [string, 'positive' | 'negative' | undefined]> = {
  open: ['Connected', 'positive'],
  machine: ['On your machine', 'positive'],
  connected: ['Connected', 'positive'],
  needed: ['Waiting for a key or sign-in', 'negative'],
  broken: ['Its key or sign-in was refused', 'negative'],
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
    'form',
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
    { id: 'grant' },
    h(
      Card.Title,
      null,
      friends
        ? `Let ${ask.app.title} see your friends?`
        : `${ask.app.title} asks to use what you connected`,
    ),
    h(
      Card.Sub,
      null,
      friends
        ? `${ask.app.title} can read your confirmed friends and their visible online status, and send play invitations on your behalf. You can remove access in Connections.`
        : `Whenever you use ${ask.app.title}, its code may call the tools of what you allow here, as you. Nobody else who uses it reaches them.`,
    ),
    ask.sources.length
      ? ask.sources.map((src) =>
        h(
          Card.Sub,
          null,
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
        'You have nothing of that kind connected yet: add it below, then allow it here.',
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
    null,
    heading('Friends access'),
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
        'form',
        { method: 'post', action, className: 'Page_Form' },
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
      : h(Card.Sub, null, "Its key can't be saved here yet.")
  }
  return s.connection
    ? [
      h(
        'form',
        { method: 'post', action, className: 'Page_Form' },
        held('connection', s.connection),
        h(Form.Actions, null, press('signin', `Sign in to ${s.name}`, false)),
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
        'form',
        { method: 'post', action, className: 'Page_Form' },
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

// The MCP servers a person connected in this space (@yaks/connections/mcp):
// each as a card saying how it stands, with its key, which of its tools are
// offered, the apps it is granted to, turning it off and removing it; then a
// form adding one, and those in the trash. Its forms post to `action`.
let mcpServers = (m: McpPage, on: boolean, action: string) => {
  let form = (id: string, kids: Kids, at: Record<string, unknown> = {}) =>
    h(
      'form',
      { method: 'post', action, className: 'Page_Form', ...at },
      held('server', id),
      kids,
    )
  let opened = (id: string) =>
    `${action}${action.includes('?') ? '&' : '?'}mcp=${
      encodeURIComponent(id)
    }#mcp-${id}`
  let tools = (id: string) => {
    let t = m.tools?.server == id ? m.tools : undefined
    if (!t) {
      return h(Button, { href: opened(id), mod: 'quiet' }, 'Choose its tools')
    }
    if (t.failed) {
      return h(Notice, null, `Its tools could not be listed: ${t.failed}`)
    }
    return form(id, [
      h(Card.Sub, null, 'The tools your agents and apps may use:'),
      t.list!.map((tool) =>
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
  }
  let card = (s: McpPage['servers'][number]) => {
    let [word, tone] = s.enabled ? MCP_STATE[s.status] : ['Off', undefined]
    return h(
      Card,
      { id: `mcp-${s.id}` },
      heading(s.name, {
        mark: logo(s),
        status: status(word, tone),
        actions: form(s.id, [
          press(
            s.enabled ? 'mcp-off' : 'mcp-on',
            s.enabled ? 'Turn off' : 'Turn on',
          ),
          press('mcp-remove', 'Remove'),
        ], { class: 'Card_Form' }),
      }),
      h(Card.Sub, null, s.machine ? `${s.url} on your machine` : s.url),
      s.machine ? null : h(
        Card.Sub,
        null,
        s.everyone
          ? "This space's Operator uses it with everyone it works with, through your sign-in or key. "
          : "This space's Operator uses it only with you. ",
        form(
          s.id,
          press(
            s.everyone ? 'mcp-mine' : 'mcp-everyone',
            s.everyone ? 'Keep it to me' : 'Share with everyone',
          ),
          { class: 'Card_Form' },
        ),
      ),
      s.header
        ? h(Card.Sub, null, `Its key goes in the ${s.header} header.`)
        : null,
      mcpCredential(s, on, action, m.redirect),
      s.enabled ? tools(s.id) : null,
      h(
        More,
        null,
        h(More.Summary, null, 'Rename'),
        h(
          More.Body,
          null,
          form(
            s.id,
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
    )
  }
  let live = m.servers.filter((s) => !s.trashed)
  let trashed = m.servers.filter((s) => s.trashed)
  return [
    h(Group, { id: 'mcp' }, 'MCP servers'),
    live.length ? h(Cards, null, live.map(card)) : h(
      Card.Sub,
      null,
      "An MCP server you add here offers its tools to this space's Operator, with you alone or with everyone it works with, and to the apps you allow.",
    ),
    h(
      More,
      null,
      h(More.Summary, null, 'Add an MCP server'),
      h(
        More.Body,
        null,
        h(
          Form,
          { className: 'Page_Form', method: 'post', action },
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
            'Adding it finds out whether it takes a sign-in, a key or nothing, and names it.',
          ),
          labeled(
            'mcp-for-everyone',
            "Who this space's Operator uses it with",
            [
              [
                'everyone',
                'Everyone it works with, through your sign-in or key',
              ],
              ['me', 'Only me'],
            ].map(([value, label]) =>
              h(
                Check,
                null,
                h(Check.Input, {
                  type: 'radio',
                  name: 'for',
                  id: `mcp-for-${value}`,
                  value,
                }),
                label,
              )
            ),
            'Left unchosen: only you for a server you sign in to, everyone for one that takes a key or nothing.',
          ),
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
                'Left empty, it is called what it calls itself, or by its host.',
              ),
              labeled(
                'mcp-client',
                'OAuth client id',
                h(Field, {
                  id: 'mcp-client',
                  name: 'client_id',
                  placeholder: 'Paste the ID from your provider',
                }),
                `For a server you sign in to that registers no client for yaks.app: one made in its developer portal, with the redirect URI ${m.redirect}.`,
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
                  'For a server that takes a key. Left empty, it is asked for if the server wants one.',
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
                "On this space's machine, through its tunnel: the address is then its path there, such as /mcp. It is for you alone and takes no key.",
              ),
            ),
          ),
          h(
            Form.Actions,
            null,
            h(Button, { type: 'submit', mod: 'go' }, 'Add'),
          ),
        ),
      ),
    ),
    trashed.length
      ? h(
        More,
        null,
        h(More.Summary, null, 'MCP servers in the trash'),
        h(
          More.Body,
          null,
          trashed.map((s) =>
            h(
              Card,
              null,
              h(Card.Head, null, logo(s), h(Card.Title, null, s.name)),
              h(Card.Sub, null, s.url),
              form(
                s.id,
                h(Form.Actions, null, press('mcp-restore', 'Restore', false)),
              ),
            )
          ),
        ),
      )
      : null,
  ]
}

export let NEW_CONNECTION = 'new:connection'
let CUSTOM_CONNECTION = 'new:custom'

/** Whether `c` holds what `opened` names, or was read for it: a dialog the
 * page draws without asking the server again. */
export let holds = (c: Connections, opened: string): boolean =>
  opened == NEW_CONNECTION || opened == CUSTOM_CONNECTION || c.open == opened ||
  c.list.some((one) => one.eid == opened || one.integration == opened) ||
  c.borrowed.some((b) => b.eid == opened) ||
  !!c.mcp?.servers.some((s) => `mcp:${s.id}` == opened) ||
  [c.asked, ...c.built].some((i) => i?.name == opened)

/** The Connections page of `view`'s space, drawn from `c`, its one dialog
 * showing what `opened` names: a connection by its eid or its service's name,
 * a loan, an MCP server (`mcp:<id>`), or a service to connect; by default
 * what the row was read for (`c.open`, or the service it was asked to add).
 * One the row does not hold yet is drawn loading, unless the row was read for
 * it, which says it is not here. */
export let connectionsView = (
  view: ConnectionsView,
  c: Connections,
  opened: string | null = c.open ?? c.asked?.name ?? null,
) => {
  let { env } = view
  let at = { space: view.space.slug, spaces: view.spaces }
  let host = spaceHost(env, at.space)
  let context = new URL(
    enabling(managePath('connections', at.space), c.enable),
    'https://page.invalid',
  )
  let asked = new URLSearchParams(view.ask)
  let q = asked.get('q') ?? ''
  if (q) context.searchParams.set('q', q)
  let trashOpen = asked.has('trash')
  let pathOf = (to: URL) => `${to.pathname}${to.search}`
  let ordinary = pathOf(context)
  context.searchParams.set('trash', '1')
  let withTrash = pathOf(context)
  let action = trashOpen ? withTrash : ordinary
  if (!trashOpen) context.searchParams.delete('trash')
  context.searchParams.delete('q')
  let base = pathOf(context)
  // The service the page was opened to add: a key to paste, or a sign-in to
  // start, and which space it goes to.
  let close = h(Modal.Close, {
    href: `${base}#`,
    mod: 'quiet',
    'data-modal-close': '',
    'data-tip': 'Close',
    'aria-label': 'Close connection details',
    autofocus: true,
  }, h(Icon, { of: X }))
  let offer = (i: Offered) =>
    h(Modal.Body, null, [
      heading(`Connect ${i.face.title}`, {
        mark: logo(i.face, env),
        actions: close,
      }),
      detail(i.face, i.keyed),
      to('It will be connected to', addTo(i.name)),
      i.available === false
        ? [
          h(
            Notice,
            null,
            `You can’t connect ${i.face.title} here yet.`,
          ),
          h(Button, { type: 'button', disabled: true }, 'Connect'),
        ]
        : h(
          Form,
          {
            className: 'Page_Form',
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
            ? [held('do', 'add'), credentialFields(i.face, `add-${i.name}`)]
            : h(Form.Actions, null, signingIn(i.face, 'Connect', 'add')),
        ),
      // A service with its own MCP server is signed in to there, as a server
      // this space connects (@yaks/connections/mcp), its tools the person's.
      i.face.mcp && i.available !== false
        ? h(
          Form,
          { className: 'Page_Form', method: 'post', action },
          held('url', i.face.mcp),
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
  let add = h(
    Form,
    {
      className: 'Page_Form',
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
        'Allowed hosts',
        h(Field, {
          id: 'new-hosts',
          name: 'hosts',
          autocomplete: 'off',
          spellcheck: 'false',
          placeholder: 'api.example.com',
          required: true,
        }),
        'The API key is sent only to these addresses.',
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
      h(Save.Slot, { label: 'Save' }),
    ),
  )
  // What the space holds already that could replace a loan: a connected
  // connection through the same service.
  let mine = (b: Borrowed) =>
    c.list.find((one) =>
      !one.own && one.integration == b.integration &&
      one.status == 'connected' && !one.failed && !one.each
    )
  // What agents asked for and nobody connected: an app's ask, never the
  // space's side of an ask each person answers with their own. A service the
  // space began connecting and did not finish, which no app asks for, is
  // nobody's ask, and its catalog card connects it.
  let started = (one: Shown) => one.status == 'needed' && !one.own && !one.each
  let asks = c.list.filter((one) => started(one) && one.apps.length)
  let rest = c.list.filter((one) => !started(one))
  // The one the page was opened on, drawn whole: a connection, a loan, a
  // server, or a service to add.
  let open = opened
    ? c.list.find((one) => one.eid == opened || one.integration == opened)
    : undefined
  let loan = opened ? c.borrowed.find((b) => b.eid == opened) : undefined
  let keyOf = (one: Shown) =>
    c.list.filter((c) => c.integration == one.integration).length > 1
      ? one.eid
      : one.integration
  let manage = (key: string) => openedOn(action, key)
  let shown = (one: Shown) =>
    card(
      env,
      one.face,
      one.each && !one.own
        ? `Each person connects their own, from ${
          one.apps.map((a) => a.title).join(', ') || 'the app'
        }.`
        : one.lacking.length && reconnects(one)
        ? FULLER
        : one.apps.length
        ? `For ${one.apps.map((a) => a.title).join(', ')}`
        : one.face.tagline,
      manage(keyOf(one)),
      one.status == 'needed' ? null : status(
        one.failed ? 'Not saved' : STATUS[one.status],
        one.status == 'connected' && !one.failed ? 'positive' : 'negative',
      ),
      c.on && reconnects(one)
        ? h(
          'form',
          { method: 'post', action, className: 'Card_Form' },
          held('connection', one.eid),
          reconnect(one),
        )
        : null,
    )
  let grid = (cards: Kids[], props: Record<string, string> | null = null) =>
    cards.length ? h(Cards, props, cards) : null
  let finds = { 'data-found': '' }
  let group = (title: Kids, ...kids: Kids[]) =>
    kids.some(Boolean) ? h(Stack, null, h(Group, null, title), kids) : null
  let yours = [
    ...rest.filter((one) => one.own).map(shown),
    ...c.services.map((s) =>
      card(
        env,
        { name: s.name, title: s.name, logo: '', image: '' } as Face,
        [
          'Signed in with your yaks.app account ',
          h(Time, { at: new Date(s.connectedAt * 1000).toISOString() }),
          '.',
        ],
        undefined,
        status('Connected', 'positive'),
      )
    ),
  ]
  let here = [
    ...rest.filter((one) => !one.own).map(shown),
    ...c.borrowed.map((b) =>
      card(
        env,
        b.face,
        `${b.app.title} borrows ${b.lender}’s`,
        manage(b.eid),
        status('Borrowed', 'positive'),
      )
    ),
  ]
  // The catalog: a search box over every service, what it found or the
  // featured ones, and the kinds to look through.
  let cat = c.catalog
  let tile = (i: Offered) =>
    card(
      env,
      i.face,
      i.face.tagline,
      openedOn(action, i.name),
    )
  let finding = h(
    Form,
    {
      className: 'Page_Form',
      method: 'get',
      action: managePath('connections', at.space),
      role: 'search',
      'data-find': '',
    },
    c.enable?.length ? held('enable', c.enable.join(',')) : null,
    trashOpen ? held('trash', '1') : null,
    h(
      Form.Line,
      null,
      h(Field, {
        type: 'search',
        name: 'q',
        value: q,
        placeholder: 'Search connections',
        'aria-label': 'Search connections',
        autofocus: true,
        autocomplete: 'off',
      }),
      h(Button, { type: 'submit' }, 'Search'),
    ),
  )
  let browse = (k: { name: string; label: string }) => {
    let query = new URLSearchParams(context.search)
    query.set('q', k.name)
    return h(Chip, {
      as: 'a',
      href: openedOn(`${context.pathname}?${query}`, NEW_CONNECTION),
    }, k.label)
  }
  let found = cat && cat.q != q
    ? h(Loading, { as: 'p', state: 'connection-search' }, 'Searching…')
    : cat?.q
    ? [
      h(
        Card.Sub,
        null,
        cat.matched
          ? cat.matched > cat.found.length
            ? `The first ${cat.found.length} of ${
              count(cat.matched)
            } connections matching “${cat.q}”.`
            : `${
              cat.matched == 1
                ? 'One connection matches'
                : `${cat.matched} connections match`
            } “${cat.q}”.`
          : `No connections match “${cat.q}”. You can add an API key below.`,
      ),
      grid(cat.found.map(tile), finds),
    ]
    : cat
    ? [
      grid(cat.featured.map(tile), finds),
      cat.kinds.length
        ? h(Chips, null, cat.kinds.slice(0, 16).map(browse))
        : null,
    ]
    : grid(c.built.map(tile), finds)
  // The selected service says which space it goes to, in the space switcher
  // that offers the others.
  let current = at.spaces?.find((s) => s.slug == at.space)
  let owned = (at.spaces ?? []).filter((s) => s.owner)
  let to = (what: string, other?: (slug: string) => string) => [
    h(Card.Sub, null, `${what} ${host}, for its apps to use.`),
    other && current && owned.length > 1
      ? h(
        'div',
        { className: 'Connect_Space' },
        choice(
          current,
          owned,
          (s) => other(s.slug),
          null,
          undefined,
          'Which space should it be connected to?',
        ),
      )
      : null,
  ]
  let addTo = (name: string) => (slug: string) =>
    openedOn(managePath('connections', slug), name)
  let contents = (one: Shown) =>
    connection(
      one,
      c.on,
      action,
      close,
      one.own ? null : to(
        one.status == 'needed' ? 'It will be connected to' : 'Connected for',
      ),
      env,
    )
  // An MCP server is opened by its integration's name, `mcp:<id>`, the address
  // an agent sends a person to sign in at (@yaks/connections `authorization`).
  let serving = (s: McpPage['servers'][number]) =>
    h(Modal.Body, null, [
      heading(s.name, { mark: logo(s), actions: close }),
      h(Card.Sub, null, s.url),
      mcpCredential(s, c.on, action) ??
        h('p', null, `${s.name} needs no sign-in.`),
    ])
  let server = opened && !open && !loan
    ? c.mcp?.servers.find((s) => `mcp:${s.id}` == opened)
    : undefined
  let offers = [c.asked, ...c.built].filter((i): i is Offered => !!i)
  let offered = opened ? offers.find((i) => i.name == opened) : undefined
  // What the dialog shows, by the key it is opened on; one the page does not
  // hold is said as not here, or loading while the page asks for it.
  let showing = offered?.name ?? (open && keyOf(open)) ?? loan?.eid ??
    (server && `mcp:${server.id}`) ?? opened
  let additions: [string, ReactElement<Record<string, unknown>>][] = [
    [
      NEW_CONNECTION,
      h(
        Modal.Body,
        null,
        heading('New connection', {
          actions: cloneElement(close, { autofocus: undefined }),
        }),
        h(
          Modal.Main,
          null,
          finding,
          found,
          c.on
            ? h(
              Form.Actions,
              null,
              h(
                Button,
                { href: openedOn(action, CUSTOM_CONNECTION) },
                'Add an API key',
              ),
            )
            : null,
        ),
      ),
    ],
    ...(c.on
      ? [[
        CUSTOM_CONNECTION,
        h(
          Modal.Body,
          null,
          heading('Add an API key', { actions: close }),
          h(
            Modal.Main,
            null,
            h(
              Button,
              { mod: 'quiet', href: openedOn(action, NEW_CONNECTION) },
              'Back',
            ),
            add,
          ),
        ),
      ]] satisfies [string, ReactElement<Record<string, unknown>>][]
      : []),
  ]
  let bodies: [string, ReactElement<Record<string, unknown>>][] = [
    ...offers.map((
      i,
    ): [string, ReactElement<Record<string, unknown>>] => [i.name, offer(i)]),
    ...c.list.map((
      one,
    ): [string, ReactElement<Record<string, unknown>>] => [
      keyOf(one),
      contents(one),
    ]),
    ...c.borrowed.map((b): [string, ReactElement<Record<string, unknown>>] => [
      b.eid,
      borrowing(b, env, c.on, action, close, mine(b)),
    ]),
    ...(c.mcp?.servers ?? []).map((
      s,
    ): [string, ReactElement<Record<string, unknown>>] => [
      `mcp:${s.id}`,
      serving(s),
    ]),
    ...additions,
  ]
  if (showing && !bodies.some(([k]) => k == showing)) {
    bodies.push([
      showing,
      h(Modal.Body, null, [
        heading('Connection details', { actions: close }),
        showing == c.open
          ? h(
            'p',
            { role: 'status' },
            'This connection is not on this page: it was removed, or it belongs to another space.',
          )
          : h(Loading, { state: 'connection', as: 'p' }, 'Loading connection…'),
      ]),
    ])
  }
  // Every body is kept in the page, showing only while opened, so what is
  // typed into one stays when it closes and its drafts are bound at once.
  let modal = h(
    Modal,
    {
      open: !!showing,
      'aria-modal': true,
      id: 'connect',
      'data-modal-key': showing,
      'aria-label': offered
        ? `Connect ${offered.face.title}`
        : showing == NEW_CONNECTION
        ? 'New connection'
        : showing == CUSTOM_CONNECTION
        ? 'Add an API key'
        : 'Manage connection',
    },
    h(Modal.Backdrop, {
      href: `${base}#`,
      'data-modal-close': '',
      tabIndex: -1,
      'aria-label': 'Close connection details',
    }),
    bodies.map(([k, body]) =>
      cloneElement(body, {
        key: k,
        'data-key': k,
        'data-modal-key': k,
        hidden: k != showing,
      })
    ),
    showing ? told() : null,
  )
  let setup = showing
  return [
    h(Stack, {
      inert: setup ? true : undefined,
      'data-connections': '',
      'data-bind-save': '',
    }, [
      told(),
      h(
        Toolbar,
        { as: 'div', mod: 'plain', 'aria-label': 'Connection actions' },
        h(
          Button,
          { mod: 'go', href: openedOn(base, NEW_CONNECTION) },
          'New connection',
        ),
      ),
      c.plan ? full(view.space.slug, c.plan) : null,
      c.mcp?.ask ? sourceAsk(c.mcp.ask, action, env) : null,
      c.mcp?.friends?.length ? friendsAccess(c.mcp.friends, action) : null,
      c.on ? null : h(
        Card,
        null,
        heading('Connections are unavailable'),
        h(
          Card.Sub,
          null,
          'API keys and sign-in details can’t be saved right now.',
        ),
      ),
      group('Requested by agents', grid(asks.map(shown))),
      group('Yours', grid(yours)),
      c.mcp ? h(Stack, null, mcpServers(c.mcp, c.on, action)) : null,
      group(yours.length ? `Connected for ${host}` : 'Connected', grid(here)),
      asks.length || rest.length || c.services.length || c.borrowed.length
        ? null
        : empty(
          'No connections yet',
          h(
            'p',
            null,
            'Connections requested by your apps appear here.',
          ),
        ),
      c.on || trashOpen
        ? credentialTrash(
          at.space,
          action,
          trashOpen ? ordinary : withTrash,
          trashOpen,
          c.trash,
        )
        : null,
    ]),
    modal,
  ]
}
