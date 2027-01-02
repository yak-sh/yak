/**
 * A space's People page (`/manage/<space>/people`), drawn from rows
 * (./people-rows.ts): the way to invite someone, then who is a member of the
 * whole space and who is invited to it, the Operators of other spaces let in
 * to work here, and one row for each person given or offered some of its apps.
 * An owner sends an invitation again from its row; changing a role, removing
 * someone and withdrawing an invitation are in the row's menu. The server draws it for the first paint, and the
 * browser draws it again as the rows move (./people-browser.ts).
 *
 * Each form is a plain post to the page's address too, named by
 * `data-people`, which the browser sends through the page graph instead.
 *
 * @module
 */
import { groupBy } from '@yaks/fp'
import { Search } from '@yaks/ui/Search'
import {
  createElement as h,
  type FormEvent,
  Fragment,
  memo,
  type ReactNode as Kids,
  useEffect,
  useState,
} from 'react'
import { sendable } from '@yaks/mail/addr'
import { type Token, TokenPicker } from '@yaks/ux/token-picker'
import {
  actionProps,
  type Actions,
  menuOf,
  MoreMenu,
} from '@yaks/ux/context-menu'
import {
  type El,
  type Making,
  More,
  Pills,
  Select,
  Stack,
} from '@yaks/ui/parts'
import { possessive } from '@yaks/text/possessive'
import { Button } from '@yaks/ui/Button'
import { Card } from '@yaks/ui/Card'
import { Field } from '@yaks/ui/Field'
import { Form } from '@yaks/ui/Form'
import { ErrorNotice } from '@yaks/ui/ErrorNotice'
import { Identity } from '@yaks/ui/Identity'
import { Rows } from '@yaks/ui/Rows'
import { Time } from '@yaks/ui/Time'
import type { Bundle } from '@yaks/graph'
import {
  type Admitted,
  admitted,
  admittedOf,
  type AppRole,
  appRolesOf,
  holders,
  holdersOf,
  type Invitable,
  invitable,
  invitableOf,
  invitableTo,
  matchInvitable,
  type PeopleAct,
  type PeopleFields,
  recipient,
} from './people-rows.ts'
import { type Holder, memberId } from '@yaks/platform/directory-types'
import { inviteLink, inviteScan } from './invite-view.ts'
import { shares } from './sharing.ts'
import { texted } from './referral.ts'
import { appsOf, sideApps } from '@yaks/dashboard/side-rows'
import {
  dialog,
  heading,
  inviteSection,
  keepCard,
  labeled,
  option,
  said,
  send,
} from '@yaks/dashboard/page-parts'
import { managePath } from '@yaks/platform/routes'

/** What the page says about itself beside the rows: whose it is, and which
 * space's. */
export type PeopleView = {
  person: string
  space: { eid: string; slug: string; title?: string }
  invite?: PeopleFields
  /** what a refused write asked the person for (`email`, CallError `ask`),
   * which the page asks them for */
  ask?: string
}

/** An app of the space, which an invitation may name. */
export type PeopleApp = {
  eid: string
  slug: string
  title: string
  roles?: AppRole[]
}

/** The rows the page is drawn from: who holds a place, the Operators let in,
 * the space's apps, and the owner's friends. */
export type PeopleRows = {
  holders: Holder[]
  admitted: Admitted[]
  apps: PeopleApp[]
  friends: Invitable[]
}

/** The rows of each line the page watches. */
export type Watched = Record<
  'holders' | 'admitted' | 'apps' | 'friends',
  Bundle[]
>

/** The lines `view` watches, by what the page calls them. */
export let peopleLines = (view: PeopleView): Record<keyof Watched, string> => ({
  holders: holders(view.space.eid),
  admitted: admitted(view.space.eid),
  apps: sideApps(view.space.eid),
  friends: invitable(view.space.eid),
})

/** What the page draws from `rows`. */
export let peopleRows = (view: PeopleView, rows: Watched): PeopleRows => ({
  holders: holdersOf(rows.holders),
  admitted: admittedOf(rows.admitted),
  apps: appsOf(rows.apps, view.space.eid).map(({ eid, slug, title }) => ({
    eid,
    slug,
    title,
    roles: appRolesOf(rows.holders).filter((r) => r.app == eid),
  })),
  friends: invitableOf(rows.friends),
})

let named = (s: { slug: string; title?: string }) => s.title || s.slug

// A form's hidden field, only when there is something to carry.
let hidden = (name: string, value?: string | null) =>
  value ? h(Form.Hidden, { name, value }) : null

// One of the page's forms: the act it writes (`data-people`), posted to the
// page's address where no script sends it.
let acting = (
  at: PeopleView,
  act: PeopleAct,
  attrs: Record<string, unknown>,
  ...kids: Kids[]
) =>
  h(
    Form,
    {
      method: 'post',
      action: managePath('people', at.space.slug),
      'data-people': act,
      ...attrs,
    },
    ...kids,
  )

/** Send each selected recipient through the graph and return those accepted,
 * each with the invite link made for it, if one was. */
export type SendInvites = (
  form: HTMLFormElement,
  tokens: readonly Token[],
) => Promise<ReadonlyMap<string, string | undefined>>

let typed = (text: string): Token | undefined =>
  !text || text.includes('@') && !sendable(text) ? undefined : {
    value: text,
    label: text,
    ...text.includes('@')
      ? {}
      : { note: recipient(text).phone ? 'Invite by text' : 'Invite by link' },
  }

// An invite link to hand over: opened as a text to its number, copied,
// shared, or scanned. Whether Share can work is the browser's to say.
let Sharing = ({ at, app, link, phone, note }: {
  at: PeopleView
  app?: PeopleApp
  link: string
  phone?: string
  note?: string
}) => {
  let text = note || `Join me on ${named(app ?? at.space)}.`
  let [share, can] = useState(false)
  useEffect(() => can(shares(globalThis.navigator, link, text)), [link, text])
  return h(
    'div',
    { className: 'Invite_Details' },
    phone
      ? h(
        Button,
        { as: 'a', mod: 'go', href: texted(phone, `${text} ${link}`) },
        'Open text message',
      )
      : null,
    inviteLink({ link, share, text }),
    h(
      'p',
      { className: 'Invite_Benefit' },
      'The first person to open the link and sign in joins. The link works once.',
    ),
    inviteScan(link, 'Scan to join.'),
  )
}

// A role someone may be given, and what it lets them do, in a line.
type RoleOffer = { name: string; title: string; body?: string }

// The roles every app has, and what each lets someone do on `on`.
let defaults = (on: string): RoleOffer[] => [
  {
    name: 'editor',
    title: 'Editor',
    body: `Sees and changes everything in ${on}.`,
  },
  {
    name: 'viewer',
    title: 'Viewer',
    body: `Sees everything in ${on} and changes nothing.`,
  },
  {
    name: 'owner',
    title: 'Owner',
    body: `Changes everything in ${on} and who can open it.`,
  },
]

// An app's roles, its own before the ones every app has.
let appRoles = (app: PeopleApp): RoleOffer[] => [
  ...app.roles?.map(({ name, title, body, reviewer }) => ({
    name,
    title,
    body: [body, reviewer && `${reviewer} will review code proposals.`]
      .filter(Boolean).join(' '),
  })) ?? [],
  ...defaults(named(app)),
]

// What a seat in the whole space lets someone do, by role.
let seats = (space: string): RoleOffer[] => [
  {
    name: 'editor',
    title: 'Editor',
    body: `Edits content and code and deploys apps in ${space}.`,
  },
  {
    name: 'viewer',
    title: 'Viewer',
    body: `Sees every app in ${space} and changes nothing.`,
  },
  {
    name: 'owner',
    title: 'Owner',
    body: `Changes every app in ${space} and manages its billing, ` +
      'connections and people.',
  },
]

// Roles as pills, one of them picked, and under them what it lets someone do.
// Holding several roles on one app is member_roles', an agent's.
let RolePills = ({ id, name, offers, chosen }: {
  id: string
  name: string
  offers: RoleOffer[]
  chosen?: string
}) => {
  let [picked, pick] = useState(chosen)
  let said = offers.find((o) => o.name == picked)?.body
  return h(
    Form.Field,
    { as: 'fieldset' },
    h(Form.Label, { as: 'legend' }, 'Role'),
    h(
      Pills,
      null,
      offers.map((o) =>
        h(
          Pills.Item,
          { key: o.name },
          h(Pills.Input, {
            type: 'radio',
            name,
            id: `${id}-${o.name}`,
            value: o.name,
            defaultChecked: o.name == chosen,
            onChange: () => pick(o.name),
          }),
          o.title,
        )
      ),
    ),
    said ? h(Form.Hint, { 'aria-live': 'polite' }, said) : null,
  )
}

// Inviting someone (member_add): a friend or their address, the whole space
// or one app, what they may do there, and a note for the letter if the owner
// wants one.
let Inviting = memo(({ at, friends, held, apps, sendInvites }: {
  at: PeopleView
  friends: Invitable[]
  held: Holder[]
  apps: PeopleApp[]
  sendInvites?: SendInvites
}) => {
  let draft = at.invite ?? {}
  let choice = (p: Invitable): Token => ({
    value: p.email ?? `friend:${p.person}`,
    label: p.name,
    note: p.handle ? '@' + p.handle : p.email,
  })
  let [selectedApp, chooseApp] = useState(draft.app ?? '')
  let choosing = apps.find((app) => app.slug == selectedApp)
  let open = invitableTo(friends, held, at.space.eid, choosing?.eid)
  let [tokens, setTokens] = useState<Token[]>([])
  let [rev, clear] = useState(0)
  let [busy, setBusy] = useState(false)
  let [made, setMade] = useState<
    { label: string; link: string; note?: string; app?: PeopleApp }[]
  >([])
  let submit = async (event: FormEvent<HTMLFormElement>) => {
    if (!sendInvites) return
    event.preventDefault()
    if (busy) return
    let form = event.currentTarget
    let input = form.querySelector<HTMLInputElement>('#invite-email')!
    let text = input.value.trim()
    // A friend's whole name typed is that friend, not a link for the name.
    let friend = text
      ? open.find((p) => p.name.toLowerCase() == text.toLowerCase())
      : undefined
    let extra = friend ? choice(friend) : typed(text)
    let note = form.querySelector<HTMLTextAreaElement>('[name=note]')?.value
      .trim()
    let selected = extra && !tokens.some((t) => t.value == extra.value)
      ? [...tokens, extra]
      : tokens
    setBusy(true)
    try {
      let done = await sendInvites(form, text && !extra ? [] : selected)
      setTokens((current) => current.filter((t) => !done.has(t.value)))
      let links = selected.flatMap(({ value, label }) => {
        let link = done.get(value)
        return link ? [{ label, link, note, app: choosing }] : []
      })
      if (done.size) setMade(links)
      if (extra && done.has(extra.value)) {
        input.value = ''
        clear((r) => r + 1)
      }
    } finally {
      setBusy(false)
    }
  }
  return h(
    Card,
    { ...heading(inviteSection), 'data-invite-person': '' },
    acting(
      at,
      'memberAdd',
      { onSubmit: sendInvites ? submit : undefined },
      labeled(
        'invite-email',
        'Recipients',
        h(TokenPicker, {
          key: rev,
          id: 'invite-email',
          name: 'invite',
          initial: rev ? undefined : draft.email,
          placeholder: 'Email, phone or name',
          choices: open.map(choice),
          find: (text: string) => matchInvitable(open, text).map(choice),
          tokens,
          onTokens: setTokens,
          typed,
        }),
        'A name alone makes an invite link to share.',
      ),
      labeled(
        'invite-app',
        'Invite to',
        h(
          Select,
          {
            id: 'invite-app',
            name: 'app',
            onChange: (event: { currentTarget: HTMLSelectElement }) =>
              chooseApp(event.currentTarget.value),
          },
          option('', 'All of ' + named(at.space), !draft.app),
          apps.map((a) =>
            option(a.slug, a.title || a.slug, a.slug == draft.app)
          ),
        ),
        choosing
          ? `Only ${named(choosing)}.`
          : 'Every app, the Operator and Tasks.',
      ),
      h(RolePills, {
        key: choosing?.eid ?? 'space',
        id: `invite-${choosing?.eid ?? 'role'}`,
        name: choosing ? 'roles' : 'role',
        offers: choosing ? appRoles(choosing) : seats(named(at.space)),
        chosen: (choosing ? draft.roles?.split(',')[0] : draft.role) ||
          'editor',
      }),
      h(
        Form.Actions,
        null,
        h(
          More,
          { open: !!draft.note },
          h(More.Summary, null, 'Add a note'),
          h(
            More.Body,
            null,
            h(Field, {
              lines: true,
              id: 'invite-note',
              'aria-label': 'A note for the invitation',
              placeholder: 'Tell them why you’re inviting them…',
              name: 'note',
              defaultValue: draft.note,
              maxlength: 500,
            }),
          ),
        ),
        h(
          Button,
          { mod: 'go', type: 'submit', disabled: busy },
          'Invite',
        ),
      ),
      said(),
    ),
    made.map(({ label, link, note, app }) =>
      h(
        'section',
        { key: link, 'aria-label': `Invite link for ${label}` },
        h('h3', null, `Invite link for ${label}`),
        h(Sharing, { at, app, link, note, phone: recipient(label).phone }),
      )
    ),
  )
})

/** What somebody holds or is offered on one app: its roles, and the row
 * naming the first of them. */
type Held = { app: PeopleApp; roles: string[]; place: string }

let AND = new Intl.ListFormat('en')

let titleOf = (app: PeopleApp, role: string) =>
  appRoles(app).find((r) => r.name == role)?.title ?? `${role} (removed)`

// What someone may do on the apps they hold: "Viewer of 12 apps".
let access = (held: Held[]) =>
  [...groupBy(
    held,
    ({ app, roles }) => AND.format(roles.map((r) => titleOf(app, r))),
  )].map(([roles, on]) =>
    `${roles} of ${
      on.length > 2
        ? `${on.length} apps`
        : AND.format(on.map((one) => named(one.app)))
    }`
  ).join(', ')

// What a member is changed and removed by: their address, or the number they
// sign in with.
let addressed = (p: Holder) => p.email ?? p.phone

let called = (p: Holder) => p.name || addressed(p) || 'Someone'

// An invitation's state comes first so even a long address leaves it visible.
let holding = (p: Holder, held?: Held[]) => {
  let name = called(p)
  let email = p.email != name ? p.email : null
  let waiting = p.held == 'invite' || p.held == 'link'
  let reached = email ?? (p.phone != name ? p.phone : undefined)
  return [
    h(
      Identity.Avatar,
      {
        key: 'mark',
        as: Rows.Mark,
        person: p.person,
        picture: p.picture,
        'aria-hidden': true,
      },
      (name.trim()[0] ?? '?').toUpperCase(),
    ),
    h(
      Rows.Main,
      { key: 'main' },
      h(Rows.Name, null, name),
      held ? h(Rows.Meta, { mod: 'wrap' }, access(held)) : null,
      waiting || reached
        ? h(
          Rows.Meta,
          { 'data-tip': reached, mod: waiting ? 'wrap' : undefined },
          waiting && h(
            'span',
            { className: 'People_Waiting' },
            p.held == 'link' ? 'Invite link, not used yet' : p.sent
              ? [
                'Invited ',
                h(Time, { key: 'sent', at: p.sent }),
                ', not accepted yet',
              ]
              : 'Invited, not accepted yet',
          ),
          waiting && reached ? ` · ${reached}` : reached,
        )
        : null,
    ),
    held ? null : h(Rows.Status, { key: 'roles' }, h(Rows.Meta, null, p.role)),
  ]
}

// The ids of what one person's row opens and sends, from the place they hold.
let ids = (p: Holder) => ({
  menu: `member-menu-${p.place}`,
  role: `member-role-${p.place}`,
  again: `member-again-${p.place}`,
  off: `member-off-${p.place}`,
  link: `member-link-${p.place}`,
})

/** What an owner can do with one person from their row's menu (a right-click,
 * a long press or its ⋯: @yaks/ux context-menu): change their role, or, asked
 * first, remove them or withdraw their invitation. */
export let memberActions = (p: Holder): Actions => {
  let waits = p.held == 'invite' || p.held == 'link'
  let id = ids(p)
  let reached = !!addressed(p)
  return {
    role: reached && !waits
      ? { label: 'Change role', opens: id.role }
      : undefined,
    off: reached || p.held == 'link'
      ? {
        label: waits ? 'Withdraw' : 'Remove',
        opens: id.off,
        danger: true,
      }
      : undefined,
  }
}

// Which of the apps someone holds a form is for: the only one, or one or all
// of them, picked. Its value is the slugs, joined.
let AppsField = ({ id, held, choose }: {
  id: string
  held: Held[]
  choose?: (slugs: string) => void
}) => {
  let all = held.map((one) => one.app.slug).join(',')
  return held.length == 1 ? hidden('app', all) : labeled(
    id,
    'App',
    h(
      Select,
      {
        id,
        name: 'app',
        onChange: (event: { currentTarget: HTMLSelectElement }) =>
          choose?.(event.currentTarget.value),
      },
      option(all, `All ${held.length} apps`, true),
      held.map(({ app }) => option(app.slug, named(app), false)),
    ),
  )
}

// Picking someone's role: in the whole space, or on the apps they hold.
let RoleForm = ({ at, p, held, cancel }: {
  at: PeopleView
  p: Holder
  held?: Held[]
  cancel: Record<string, string>
}) => {
  let id = ids(p).role
  let [slug, choose] = useState('')
  let one = held?.length == 1
    ? held[0]
    : held?.find(({ app }) => app.slug == slug)
  let now = one
    ? one.roles
    : held
    ? [...new Set(held.flatMap(({ roles }) => roles))]
    : [p.role]
  return acting(
    at,
    'memberRoles',
    {},
    hidden('member-roles', addressed(p)),
    held ? h(AppsField, { id: `${id}-app`, held, choose }) : null,
    h(RolePills, {
      key: one?.app.eid ?? 'all',
      id,
      name: 'roles',
      offers: one
        ? appRoles(one.app)
        : held
        ? defaults(`these ${held.length} apps`)
        : seats(named(at.space)),
      chosen: now.length == 1 ? now[0] : undefined,
    }),
    one && now.length > 1
      ? h(
        Form.Hint,
        null,
        `${called(p)} is ${
          AND.format(now.map((role) => titleOf(one.app, role)))
        } here. The role you pick replaces them.`,
      )
      : null,
    h(Form.Actions, null, h(Button, cancel, 'Cancel'), send('Save')),
    said(),
  )
}

// A question asked before something is taken away, and the button that does it.
let confirming = (
  at: PeopleView,
  act: PeopleAct,
  id: string,
  title: string,
  says: string,
  does: string,
  ...fields: Kids[]
) =>
  dialog(id, title, says, (cancel) =>
    acting(
      at,
      act,
      {},
      ...fields,
      h(
        Form.Actions,
        null,
        h(Button, cancel, 'Cancel'),
        h(Button, { mod: ['go', 'danger'], type: 'submit' }, does),
      ),
      said(),
    ))

// What taking someone off asks first: what they lose, and what they keep.
let removing = (at: PeopleView, p: Holder, held?: Held[], seated?: string) => {
  let id = ids(p).off
  let them = called(p)
  if (p.held == 'link') {
    return confirming(
      at,
      'linkRemove',
      id,
      `Withdraw the invite link for ${them}?`,
      'The link will stop working.',
      'Withdraw',
      hidden('unlink', p.place),
    )
  }
  let waits = p.held == 'invite'
  return confirming(
    at,
    'memberRemove',
    id,
    waits ? `Withdraw the invitation to ${them}?` : `Remove ${them}?`,
    waits
      ? 'The link in the email will stop working.'
      : seated
      ? `${them} will go back to being ${
        /^[aeiou]/i.test(seated) ? 'an' : 'a'
      } ${seated} there, as in the rest of ${named(at.space)}.`
      : `${them} will no longer be able to open ${
        !held
          ? named(at.space)
          : held.length == 1
          ? named(held[0].app)
          : 'the apps you pick'
      }.`,
    waits ? 'Withdraw' : 'Remove',
    hidden('remove', addressed(p)),
    held ? h(AppsField, { id: `${id}-app`, held }) : null,
  )
}

// One person's row: who they are and what they may do, with sending an
// invitation again or its link beside them, and the rest in their menu.
let HolderRow = memo(({ at, given, seated, ...p }: Holder & {
  at: PeopleView
  /** what they hold on some apps, rather than a place in the space */
  given?: Held[]
  /** their role in the whole space, where they have one beside these apps */
  seated?: string
}) => {
  let them = p.email ?? p.name
  let id = ids(p)
  let actions = memberActions(p)
  let again = p.held == 'invite'
  let menu = actions.role || actions.off
  let app = given?.[0].app
  return h(
    Rows.Item,
    {
      as: 'li',
      id: memberId(p, at.space.eid),
      ...menu && menuOf(id.menu),
      'data-search-text': [
        p.name,
        p.email,
        p.phone,
        p.role,
        p.held,
        ...given?.flatMap((
          { app, roles },
        ) => [app.title, app.slug, ...roles]) ??
          [],
      ].join(' '),
    },
    holding(p, given),
    (menu || again) && h(
      Rows.Actions,
      { mod: ['feedback', 'compact'] },
      again && acting(
        at,
        'inviteAgain',
        { as: Rows.Form, id: id.again },
        hidden('again', given?.map((one) => one.place).join(',') ?? p.place),
        h(Button, {
          ...actionProps({ label: 'Send again', submits: id.again }),
          'aria-label': `Send the invitation to ${them} again`,
        }, 'Send again'),
        said('', false, 'side'),
      ),
      p.link && h(Button, {
        ...actionProps({ label: 'Invite link', opens: id.link }),
        'aria-label': `Show the invite link for ${them}`,
      }, 'Invite link'),
      h(MoreMenu, {
        id: id.menu,
        entity: { eid: p.place, title: p.name || them, space: at.space.slug },
        label: `What to do with ${them}`,
        actions,
      }),
    ),
    actions.role
      ? dialog(
        id.role,
        `${possessive(called(p))} role`,
        `What ${called(p)} may do in ${
          !given
            ? named(at.space)
            : given.length == 1
            ? named(app!)
            : 'the apps you pick'
        }.`,
        (cancel) => h(RoleForm, { at, p, held: given, cancel }),
      )
      : null,
    actions.off ? removing(at, p, given, seated) : null,
    p.link
      ? dialog(
        id.link,
        `Invite link for ${them}`,
        `Opens ${named(app ?? at.space)}.`,
        () => h(Sharing, { at, app, link: p.link!, phone: p.phone }),
      )
      : null,
  )
})

let list = (key: string, title: string, rows: El[]) =>
  rows.length
    ? h(
      Card,
      { key, title, 'data-members': '' },
      h(Rows, { as: 'ul', 'aria-label': title }, rows),
    )
    : null

// Everyone given or offered some of the apps, a row each, with what they hold
// on every one.
let onApps = (at: PeopleView, { apps, holders }: PeopleRows) => {
  let byEid = new Map(apps.map((a) => [a.eid, a]))
  let given = holders.filter((p) => byEid.has(p.on))
  return [...groupBy(given, (p) => memberId(p, at.space.eid))].map((
    [key, all],
  ) =>
    h(HolderRow, {
      ...all[0],
      key,
      at,
      given: [...groupBy(all, (p) => p.on)].map(([on, some]) => ({
        app: byEid.get(on)!,
        roles: [
          ...new Set(some.flatMap((p) => p.role.split(', ')).filter(Boolean)),
        ],
        place: some[0].place,
      })),
      seated: holders.find((p) =>
        p.on == at.space.eid && p.held == 'seat' && p.person == all[0].person
      )?.role,
    })
  )
}

// Another space's Operator let in to work here (operator-beyond.ts): said in
// a sentence, with Remove in its menu. Its own Operator asks to be let in
// (operator_admit), so nothing here offers one.
let OperatorRow = memo(({ at, ...o }: Admitted & { at: PeopleView }) => {
  let id = `operator-out-${o.operator}`
  let whose = `${possessive(named(o))} Operator`
  let name = o.name || whose
  let menu = `operator-menu-${o.operator}`
  return h(
    Rows.Item,
    {
      as: 'li',
      ...menuOf(menu),
      'data-search-text': `${name} ${named(o)} ${o.slug} Operator ${o.role}`,
    },
    h(
      Rows.Main,
      null,
      h(
        Rows.Name,
        { mod: 'wrap' },
        `${o.name ? `${o.name}, ${whose},` : whose} can ${
          o.role == 'viewer' ? 'see everything' : 'make changes'
        } here`,
      ),
    ),
    h(
      Rows.Actions,
      { mod: ['feedback', 'compact'] },
      h(MoreMenu, {
        id: menu,
        entity: { eid: o.operator, title: name, space: at.space.slug },
        label: `What to do with ${name}`,
        actions: { off: { label: 'Remove', opens: id, danger: true } },
      }),
    ),
    confirming(
      at,
      'operatorOut',
      id,
      `Remove ${name}?`,
      `${name} will no longer be able to work in ${named(at.space)}.`,
      'Remove',
      hidden('unreach', o.operator),
    ),
  )
})

/** The People page of `at.space`, drawn from `rows`. */
export let peopleView = (
  at: PeopleView,
  rows: PeopleRows,
  sendInvites?: SendInvites,
): Kids => {
  let on = (eid: string, held: Holder['held']) =>
    rows.holders.filter((p) => p.on == eid && p.held == held)
  return [
    at.ask == 'email'
      ? h(
        Fragment,
        { key: 'keep' },
        keepCard({
          title: 'Keep this space',
          says:
            "Before you invite anyone, give your email and we'll send you a code. This space and its apps become yours, free.",
          back: managePath('people', at.space.slug),
        }),
      )
      : null,
    h(Inviting, {
      key: 'inviting',
      at,
      sendInvites,
      friends: rows.friends,
      held: rows.holders,
      apps: rows.apps,
    }),
    list(
      at.space.eid,
      'Members · every app',
      [
        ...on(at.space.eid, 'seat'),
        ...on(at.space.eid, 'invite'),
        ...on(at.space.eid, 'link'),
      ].map((p) => h(HolderRow, { ...p, key: p.place, at })),
    ),
    rows.admitted.length
      ? h(
        Card,
        { key: 'operators', title: 'Operators from other spaces' },
        h(
          Rows,
          { as: 'ul' },
          rows.admitted.map((o) =>
            h(OperatorRow, { ...o, key: o.operator, at })
          ),
        ),
      )
      : null,
    list('apps', 'Access to some apps', onApps(at, rows)),
  ]
}

/** What the People page's title bar offers to make. */
export let peopleNew: Making = {
  label: inviteSection.title,
  href: `#${inviteSection.id}`,
}

export let peopleSearch = (): El =>
  h(Search, {
    label: 'Search people',
    items: '[data-search-text]',
    groups: '[data-members]',
  })

/** The server's People view and the status and content the page graph updates. */
export let peopleContent = (at: PeopleView, rows: PeopleRows): Kids => [
  h(ErrorNotice, { key: 'status', 'data-people-status': '' }),
  h(Stack, {
    as: 'section',
    key: 'content',
    'data-people-content': '',
    'aria-label': `People in ${named(at.space)}`,
  }, peopleView(at, rows)),
]
