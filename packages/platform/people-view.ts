/**
 * A space's People page (`/manage/<space>/people`), drawn from rows
 * (./people-rows.ts): the way to invite someone, then who is a member of the
 * whole space and who is invited to it, the Operators of the owner's other
 * spaces working here, and a list for each app anybody is a guest of or
 * invited to. Beside each person an owner can resend an invitation,
 * withdraw it, or remove a member. The server draws it for the first paint, and the
 * browser draws it again as the rows move (./people-browser.ts).
 *
 * Each form is a plain post to the page's address too, named by
 * `data-people`, which the browser sends through the page graph instead.
 *
 * @module
 */
import { Search } from '@yaks/ui/Search'
import {
  createElement as h,
  type FormEvent,
  Fragment,
  memo,
  type ReactNode as Kids,
  useState,
} from 'react'
import { sendable } from '@yaks/mail/addr'
import { type Token, TokenPicker } from '@yaks/ux/token-picker'
import {
  type Action,
  actionProps,
  type Actions,
  menuOf,
  MoreMenu,
} from '@yaks/ux/context-menu'
import { Badge, More, Pills, Select, Stack } from '@yaks/ui/parts'
import { possessive } from '@yaks/text/possessive'
import { Button } from '@yaks/ui/Button'
import { Card } from '@yaks/ui/Card'
import { Field } from '@yaks/ui/Field'
import { Form } from '@yaks/ui/Form'
import { ErrorNotice } from '@yaks/ui/ErrorNotice'
import { Identity } from '@yaks/ui/Identity'
import { Rows } from '@yaks/ui/Rows'
import { SideNav } from '@yaks/ui/SideNav'
import { Time } from '@yaks/ui/Time'
import type { Bundle } from '@yaks/graph'
import {
  type Admitted,
  admitted,
  admittedOf,
  type AppRole,
  appRolesOf,
  type Holder,
  holders,
  holdersOf,
  type Invitable,
  invitable,
  invitableOf,
  invitableTo,
  matchInvitable,
  type PeopleAct,
  type PeopleFields,
} from './people-rows.ts'
import { appsOf, pickedOf, SIDE_SPACES, sideApps } from './side-rows.ts'
import {
  dialog,
  heading,
  keepCard,
  labeled,
  option,
  said,
  send,
} from './page-parts.ts'
import { managePath } from './routes.ts'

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

/** A space whose Operator the owner may let in. */
export type PeopleSpace = { eid: string; slug: string; title: string }

/** The rows the page is drawn from: who holds a place, the Operators let in,
 * the space's apps, the spaces the owner may work in, and their friends. */
export type PeopleRows = {
  holders: Holder[]
  admitted: Admitted[]
  apps: PeopleApp[]
  spaces: PeopleSpace[]
  friends: Invitable[]
}

/** The rows of each line the page watches. */
export type Watched = Record<
  'holders' | 'admitted' | 'apps' | 'spaces' | 'friends',
  Bundle[]
>

/** The lines `view` watches, by what the page calls them. */
export let peopleLines = (view: PeopleView): Record<keyof Watched, string> => ({
  holders: holders(view.space.eid),
  admitted: admitted(view.space.eid),
  apps: sideApps(view.space.eid),
  spaces: SIDE_SPACES,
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
  spaces: pickedOf(rows.spaces).map(({ eid, slug, title }) => ({
    eid,
    slug,
    title,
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

/** Send each selected recipient through the graph and return those accepted. */
export type SendInvites = (
  form: HTMLFormElement,
  tokens: readonly Token[],
) => Promise<ReadonlySet<string>>

let typed = (text: string): Token | undefined =>
  sendable(text) ? { value: text, label: text } : undefined

// A role someone may be given, and what it lets them do, in a line.
type RoleOffer = { name: string; title: string; body?: string }

let defaults: RoleOffer[] = [
  { name: 'editor', title: 'Editor', body: 'Read and edit all app rows.' },
  { name: 'viewer', title: 'Viewer', body: 'Read all app rows.' },
  { name: 'owner', title: 'Owner', body: 'Manage app data and access.' },
]

// What a seat in the whole space lets someone do, by role.
let seats = (space: string): RoleOffer[] => [
  {
    name: 'editor',
    title: 'Editor',
    body: `Uses and changes every app in ${space}.`,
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

// Roles as pills under their legend, and under them what the chosen ones
// let someone do: one role of the whole space, or any of an app's (`many`).
let RolePills = ({ id, legend, name, offers, chosen, many, children }: {
  id: string
  legend: string
  name: string
  offers: RoleOffer[]
  chosen: string[]
  many?: boolean
  children?: Kids
}) => {
  let [picked, pick] = useState(chosen)
  let toggle = (role: string, on: boolean) =>
    pick((was) =>
      !many ? [role] : on ? [...was, role] : was.filter((r) => r != role)
    )
  let said = offers.filter((o) => o.body && picked.includes(o.name))
  return h(
    Form.Field,
    { as: 'fieldset' },
    h(Form.Label, { as: 'legend' }, legend),
    children,
    h(
      Pills,
      null,
      offers.map((o) =>
        h(
          Pills.Item,
          { key: o.name },
          h(Pills.Input, {
            type: many ? 'checkbox' : 'radio',
            name,
            id: `${id}-${o.name}`,
            value: o.name,
            defaultChecked: chosen.includes(o.name),
            onChange: (e: { currentTarget: HTMLInputElement }) =>
              toggle(o.name, e.currentTarget.checked),
          }),
          o.title,
        )
      ),
    ),
    said.length
      ? h(
        Form.Hint,
        { 'aria-live': 'polite' },
        said.map((o) => many ? `${o.title}: ${o.body}` : o.body).join(' '),
      )
      : null,
  )
}

// An app's roles, its own before the defaults, any of them chosen.
let roleChecks = (app: PeopleApp, id: string, selected: string[]) =>
  h(
    RolePills,
    {
      key: `${id}-${app.eid}`,
      id,
      legend: `Roles in ${named(app)}`,
      name: 'roles',
      offers: [...app.roles ?? [], ...defaults],
      chosen: selected,
      many: true,
    },
    hidden('app-roles', '1'),
  )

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
  let submit = async (event: FormEvent<HTMLFormElement>) => {
    if (!sendInvites) return
    event.preventDefault()
    if (busy) return
    let form = event.currentTarget
    let input = form.querySelector<HTMLInputElement>('#invite-email')!
    let text = input.value.trim()
    let extra = typed(text)
    let selected = extra && !tokens.some((t) => t.value == extra.value)
      ? [...tokens, extra]
      : tokens
    setBusy(true)
    try {
      let done = await sendInvites(form, text && !extra ? [] : selected)
      setTokens((current) => current.filter((t) => !done.has(t.value)))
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
    { 'data-invite-person': '' },
    heading('Invite someone'),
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
          placeholder: 'Find a person or enter an email',
          choices: open.map(choice),
          find: (text: string) => matchInvitable(open, text).map(choice),
          tokens,
          onTokens: setTokens,
          typed,
        }),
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
      choosing
        ? roleChecks(
          choosing,
          `invite-${choosing.eid}`,
          draft.roles?.split(',') ?? ['editor'],
        )
        : h(RolePills, {
          key: 'space',
          id: 'invite-role',
          legend: 'Role',
          name: 'role',
          offers: seats(named(at.space)),
          chosen: [draft.role || 'editor'],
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
              'aria-label': 'A note for the email',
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
          'Send invitation',
        ),
      ),
      said(),
    ),
  )
})

// One person's row, as the friends list's and the sidebar's are: their
// initial, their name, then their address and role under it, and whether
// their invitation waits.
let holding = (p: Holder, roles?: string[], app?: PeopleApp) => {
  let name = p.name || p.email || 'Someone'
  // Each part whole on its line, an address cut short before a role is lost.
  let where = [p.email, roles ? '' : p.role].filter(Boolean)
    .flatMap((part, i) => [
      i ? ' · ' : '',
      h('span', { key: i, className: 'People_Part' }, part),
    ])
  return [
    h(
      SideNav.Mark,
      { key: 'mark' },
      h(
        Identity.Avatar,
        { mod: 'small', person: p.person },
        (name.trim()[0] ?? '?').toUpperCase(),
      ),
    ),
    h(
      SideNav.Label,
      { key: 'label' },
      name,
      where.length ? h(SideNav.Note, null, where) : null,
      p.held == 'invite'
        ? h(
          SideNav.Note,
          { className: 'People_Waiting' },
          p.sent
            ? ['Invited ', h(Time, { at: p.sent }), ', not accepted yet']
            : 'Invited, not accepted yet',
        )
        : null,
    ),
    roles?.map((name) =>
      h(
        Badge,
        { key: name },
        [...app?.roles ?? [], ...defaults].find((role) => role.name == name)
          ?.title ?? `${name} (removed)`,
      )
    ),
  ]
}

// The ids of what one person's row opens and sends, from the place they hold.
let ids = (p: Holder) => ({
  menu: `member-menu-${p.place}`,
  role: `member-role-${p.place}`,
  again: `member-again-${p.place}`,
  off: `member-off-${p.place}`,
})

/** What an owner can do with one person on their People page, declared once:
 * the row's buttons and its menu (a right-click, a long press: @yaks/ux
 * context-menu) are drawn from it. Change their role, in the space or `app`;
 * send their invitation again; remove them or withdraw it. */
export let memberActions = (p: Holder, app?: PeopleApp): Actions => {
  let waits = p.held == 'invite'
  let id = ids(p)
  return {
    role: p.email && !waits
      ? { label: app ? 'Roles' : 'Change role', opens: id.role }
      : undefined,
    again: waits ? { label: 'Send again', submits: id.again } : undefined,
    off: p.email && !(app && p.held == 'seat')
      ? {
        label: waits ? 'Withdraw' : 'Remove',
        submits: id.off,
        danger: true,
      }
      : undefined,
  }
}

// A row's button: the action's own form, what it carries, and what it says
// of what came of it; its menu sends the same form.
let pressing = (
  at: PeopleView,
  act: PeopleAct,
  fields: Kids,
  a: Action,
  id: string,
  aria: string,
) =>
  acting(
    at,
    act,
    { class: 'Rows_Form', id },
    fields,
    h(Button, { ...actionProps(a), 'aria-label': aria }, a.label),
    said('', false, 'side'),
  )

// The dialog that changes their role: one role of the whole space, as the
// invitation offers them, or any of `app`'s.
let roleDialog = (
  at: PeopleView,
  p: Holder,
  roles: string[] | undefined,
  app?: PeopleApp,
) => {
  let id = ids(p).role
  let them = p.name || p.email!
  return dialog(
    id,
    app
      ? `${possessive(them)} roles in ${named(app)}`
      : `${possessive(them)} role`,
    app
      ? 'Clear every role to remove app access. A space member keeps the access their seat gives them.'
      : `What ${them} may do in ${named(at.space)}.`,
    (cancel) =>
      acting(
        at,
        'memberRoles',
        {},
        hidden('member-roles', p.email),
        hidden('app', app?.slug),
        app ? roleChecks(app, id, roles ?? []) : h(RolePills, {
          id,
          legend: 'Role',
          name: 'roles',
          offers: seats(named(at.space)),
          chosen: [p.role],
        }),
        h(
          Form.Actions,
          null,
          h(Button, cancel, 'Cancel'),
          send('Save'),
        ),
        said(),
      ),
  )
}

// One person's row: who they are, and what can be done with them, as buttons
// beside them and as their menu, with the dialog that changes their role.
let HolderRow = memo(({ at, app, roles, ...p }: Holder & {
  at: PeopleView
  app?: PeopleApp
  roles?: string[]
}) => {
  let them = p.email ?? p.name
  let id = ids(p)
  let actions = memberActions(p, app)
  let { role, again, off } = actions
  return h(
    SideNav.Link,
    {
      as: 'li',
      className: 'People_Member',
      ...menuOf(id.menu),
      'data-search-text': [
        p.name,
        p.email,
        app?.title,
        app?.slug,
        p.role,
        ...roles ?? [],
        p.held,
      ].join(' '),
    },
    holding(p, roles, app),
    role
      ? h(Button, {
        ...actionProps(role),
        'aria-label': `Change ${possessive(p.name || p.email!)} ${
          app ? 'roles' : 'role'
        }`,
      }, role.label)
      : null,
    again || off
      ? h(
        Rows.Actions,
        { mod: 'feedback' },
        again
          ? pressing(
            at,
            'inviteAgain',
            hidden('again', p.place),
            again,
            id.again,
            `Send the invitation to ${them} again`,
          )
          : null,
        off
          ? pressing(
            at,
            'memberRemove',
            [hidden('remove', p.email), hidden('app', app?.slug)],
            off,
            id.off,
            p.held == 'invite'
              ? `Withdraw the invitation to ${them}`
              : `Remove ${them}`,
          )
          : null,
      )
      : null,
    h(MoreMenu, {
      id: id.menu,
      label: `What to do with ${them}`,
      actions,
    }),
    role ? roleDialog(at, p, roles, app) : null,
  )
})

// One row per person and invitation state, with a chip for each assignment.
let list = (
  at: PeopleView,
  key: string,
  title: string,
  all: Holder[],
  app?: PeopleApp,
) => {
  let groups = app
    ? [...Map.groupBy(all, (p) => `${p.person}:${p.held}`).values()]
    : all.map((p) => [p])
  if (!groups.length && !app?.roles?.length) return null
  return h(
    Card,
    { key, 'data-members': '' },
    heading(title),
    groups.length
      ? h(
        SideNav,
        { as: 'ul', mod: ['alone', 'column'], 'aria-label': title },
        groups.map(([p, ...more]) =>
          h(HolderRow, {
            ...p,
            key: app ? `${p.person}:${p.held}` : p.place,
            at,
            app,
            roles: app
              ? [
                ...new Set(
                  [p, ...more].map((holder) => holder.role).filter(Boolean),
                ),
              ]
              : undefined,
          })
        ),
      )
      : null,
    app?.roles?.length
      ? h(
        Rows.Note,
        null,
        `${named(app)} roles: ${
          app.roles.map((role) => role.title).join(', ')
        }. `,
        h(
          'a',
          { href: managePath('operator', at.space.slug) },
          'Ask your Operator to change app roles',
        ),
      )
      : null,
  )
}

let OperatorRow = memo(({ at, ...o }: Admitted & { at: PeopleView }) =>
  h(
    Rows.Item,
    {
      as: 'li',
      mod: 'feedback',
      'data-search-text': `${named(o)} ${o.slug} Operator ${o.role}`,
    },
    h(
      'span',
      null,
      `${possessive(named(o))} Operator · ${
        o.role == 'viewer' ? 'only looks' : 'changes things'
      }`,
    ),
    h(
      Rows.Actions,
      { mod: 'feedback' },
      pressing(
        at,
        'operatorOut',
        hidden('unreach', o.operator),
        { label: 'Remove' },
        `operator-out-${o.operator}`,
        `Remove ${possessive(named(o))} Operator`,
      ),
    ),
  )
)

// The Operators of other spaces working here (operator-reach.ts): each with
// what it may do and a Remove, then the owner's other spaces whose Operator
// they may let in.
let operating = (at: PeopleView, rows: PeopleRows) => {
  let ins = rows.admitted
  let offered = rows.spaces.filter((s) =>
    s.eid != at.space.eid && !ins.some((o) => o.operator == s.eid)
  )
  let items = ins.map((o) =>
    h(OperatorRow, {
      ...o,
      key: o.operator,
      at,
    })
  )
  let form = offered.length
    ? acting(
      at,
      'operatorAdmit',
      {},
      labeled(
        'operator-space',
        `Operator to admit to ${named(at.space)}`,
        h(
          Select,
          { id: 'operator-space', name: 'operator' },
          offered.map((s, i) => option(s.eid, named(s), i == 0)),
        ),
        `Anyone with access to the selected Operator can ask the Operator to work in ${
          named(at.space)
        }.`,
      ),
      labeled(
        'operator-role',
        'Role',
        h(
          Select,
          { id: 'operator-role', name: 'role' },
          option('editor', 'Editor · make changes', true),
          option('viewer', 'Viewer · read only', false),
        ),
      ),
      h(Form.Actions, null, send('Admit Operator')),
      said(),
    )
    : null
  return h(
    Card,
    { key: 'operators', title: 'Operators from other spaces' },
    h(Rows, { as: 'ul' }, items),
    form,
  )
}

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
    list(at, at.space.eid, 'Members · every app', [
      ...on(at.space.eid, 'seat'),
      ...on(at.space.eid, 'invite'),
    ]),
    operating(at, rows),
    rows.apps.map((a) =>
      list(
        at,
        a.eid,
        `${a.title || a.slug} · app-only access`,
        [
          ...on(a.eid, 'grant'),
          ...on(a.eid, 'invite'),
          ...a.roles?.length
            ? on(at.space.eid, 'seat').filter((p) =>
              p.role != 'owner' &&
              !on(a.eid, 'grant').some((g) => g.person == p.person)
            ).map((p) => ({ ...p, role: '' }))
            : [],
        ],
        a,
      )
    ),
  ]
}

/** The server's People view and the status and content the page graph updates. */
export let peopleContent = (at: PeopleView, rows: PeopleRows): Kids => [
  h(Search, {
    key: 'search',
    label: 'Search people',
    items: '[data-search-text]',
    groups: '[data-members]',
  }),
  h(ErrorNotice, { key: 'status', 'data-people-status': '' }),
  h(Stack, {
    as: 'section',
    key: 'content',
    'data-people-content': '',
    'aria-label': `People in ${named(at.space)}`,
  }, peopleView(at, rows)),
]
