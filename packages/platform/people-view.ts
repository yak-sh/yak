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
import {
  createElement as h,
  type FormEvent,
  memo,
  type ReactNode as Kids,
  useState,
} from 'react'
import { sendable } from '@yaks/mail/addr'
import { type Token, TokenPicker } from '@yaks/ux/token-picker'
import { Badge, Check, Select, Stack } from '@yaks/ui/parts'
import { possessive } from '@yaks/text/possessive'
import { Button } from '@yaks/ui/Button'
import { Card } from '@yaks/ui/Card'
import { Field } from '@yaks/ui/Field'
import { Form } from '@yaks/ui/Form'
import { ErrorNotice } from '@yaks/ui/ErrorNotice'
import { Rows } from '@yaks/ui/Rows'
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
  matchInvitable,
  type PeopleAct,
  type PeopleFields,
} from './people-rows.ts'
import { appsOf, pickedOf, SIDE_SPACES, sideApps } from './side-rows.ts'
import { heading, labeled, option, said, send } from './page-parts.ts'
import { managePath } from './routes.ts'

/** What the page says about itself beside the rows: whose it is, and which
 * space's. */
export type PeopleView = {
  person: string
  space: { eid: string; slug: string; title?: string }
  invite?: PeopleFields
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

// A label for what may be left empty.
let optional = (label: Kids) => [
  typeof label == 'string' ? `${label} ` : label,
  h(Form.Optional, null, '(optional)'),
]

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

let defaults = [
  { name: 'editor', title: 'Editor', body: 'Read and edit all app rows.' },
  { name: 'viewer', title: 'Viewer', body: 'Read all app rows.' },
  { name: 'owner', title: 'Owner', body: 'Manage app data and access.' },
]

let roleChecks = (app: PeopleApp, id: string, selected: string[]) =>
  h(
    'fieldset',
    { className: 'Form_Field' },
    h('legend', { className: 'Form_Label' }, `Roles in ${named(app)}`),
    hidden('app-roles', '1'),
    [...app.roles ?? [], ...defaults].map((role) =>
      h(
        Check,
        { key: role.name, for: `${id}-${role.name}` },
        h(Check.Input, {
          name: 'roles',
          id: `${id}-${role.name}`,
          value: role.name,
          type: 'checkbox',
          defaultChecked: selected.includes(role.name),
        }),
        h(
          'span',
          null,
          role.title,
          role.body ? h(Check.Note, null, role.body) : null,
        ),
      )
    ),
  )

// Inviting someone (member_add): a friend or their address, the whole space
// or one app, what they may do there, and a note for the letter if the owner
// wants one.
let Inviting = memo(({ at, friends, apps, sendInvites }: {
  at: PeopleView
  friends: Invitable[]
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
    null,
    heading('Invite someone'),
    // A seat is no referral (referral.ts `credit` reads only the person's own
    // code), so the month an invite gives is offered where it is earned.
    h(
      Card.Sub,
      null,
      'To bring a friend to yaks.app itself, use ',
      h('a', { href: managePath('invite') }, 'Invite a friend'),
      ': each friend who signs up from it and builds their first app gives ' +
        'your own space one more free month of the Plus plan.',
    ),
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
          choices: friends.map(choice),
          find: (text: string) => matchInvitable(friends, text).map(choice),
          tokens,
          onTokens: setTokens,
          typed,
        }),
      ),
      labeled(
        'invite-app',
        'Invite them to',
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
        'Whole-space invitations include every app, the Operator, and Tasks. Single-app invitations open only the selected app.',
      ),
      choosing
        ? roleChecks(
          choosing,
          `invite-${choosing.eid}`,
          draft.roles?.split(',') ?? ['editor'],
        )
        : labeled(
          'invite-role',
          'Role',
          h(
            Select,
            { id: 'invite-role', name: 'role' },
            option('editor', 'Editor', !draft.role || draft.role == 'editor'),
            option('viewer', 'Viewer', draft.role == 'viewer'),
            option('owner', 'Owner', draft.role == 'owner'),
          ),
          'Owners of the whole space can also manage billing, connections, and people.',
        ),
      labeled(
        'invite-note',
        optional('A note for the email'),
        h(Field, {
          lines: true,
          id: 'invite-note',
          placeholder: 'Tell them why you’re inviting them…',
          name: 'note',
          defaultValue: draft.note,
          rows: 2,
          maxlength: 500,
        }),
      ),
      h(
        Form.Actions,
        null,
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

// One person's row: their name, then one line of where they stand, their
// address first.
let holding = (p: Holder, roles?: string[], app?: PeopleApp) =>
  h(
    Rows.Main,
    null,
    h(Rows.Name, null, p.name || p.email || 'Someone'),
    h(
      Rows.Meta,
      null,
      [p.email, roles ? '' : p.role].filter(Boolean).join(' · '),
      p.held == 'invite'
        ? h(
          'span',
          { className: 'People_Waiting' },
          p.sent
            ? [' · invited ', h(Time, { at: p.sent }), ', not accepted yet']
            : ' · invited, not accepted yet',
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
  )

// A row's button: one form, its act, what it carries, and what it says of
// what came of it.
let pressing = (
  at: PeopleView,
  act: PeopleAct,
  fields: Kids,
  label: string,
  aria: string,
) =>
  acting(
    at,
    act,
    { class: 'Rows_Form' },
    fields,
    h(Button, { type: 'submit', 'aria-label': aria }, label),
    said('', false, 'side'),
  )

// What an owner may do to one person: resend or withdraw an invitation, or
// remove someone who already has access.
let actions = (at: PeopleView, p: Holder, app?: string) => {
  let them = p.email ?? p.name
  let waits = p.held == 'invite'
  let again = waits
    ? pressing(
      at,
      'inviteAgain',
      hidden('again', p.place),
      'Send again',
      `Send the invitation to ${them} again`,
    )
    : null
  let off = p.email
    ? pressing(
      at,
      'memberRemove',
      [hidden('remove', p.email), hidden('app', app)],
      waits ? 'Withdraw' : 'Remove',
      waits ? `Withdraw the invitation to ${them}` : `Remove ${them}`,
    )
    : null
  return again || off ? h(Rows.Actions, { mod: 'feedback' }, again, off) : null
}

let HolderRow = memo(({ at, app, roles, ...p }: Holder & {
  at: PeopleView
  app?: PeopleApp
  roles?: string[]
}) => {
  let [open, show] = useState(false)
  return h(
    Rows.Item,
    { as: 'li', mod: 'feedback' },
    holding(p, roles, app),
    app && p.held != 'invite' && p.email
      ? h(Button, {
        type: 'button',
        'aria-expanded': open,
        'aria-label': `Change ${possessive(p.name || p.email)} roles`,
        onClick: () => show(!open),
      }, 'Roles')
      : null,
    app && p.held == 'seat' ? null : actions(at, p, app?.slug),
    app && open
      ? h(
        Rows.Detail,
        null,
        acting(
          at,
          'memberRoles',
          {},
          hidden('member-roles', p.email),
          hidden('app', app.slug),
          roleChecks(app, p.place, roles ?? []),
          h(
            Form.Hint,
            null,
            'Clear every role to remove app access. A space member keeps the access their seat gives them.',
          ),
          h(
            Form.Actions,
            null,
            send('Save roles'),
            h(Button, {
              type: 'button',
              mod: 'quiet',
              onClick: () => show(false),
            }, 'Cancel'),
          ),
          said(),
        ),
      )
      : null,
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
    { key },
    heading(title),
    groups.length
      ? h(
        Rows,
        { as: 'ul' },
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
    { as: 'li', mod: 'feedback' },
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
        'Remove',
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
  return items.length || form
    ? h(
      Card,
      { key: 'operators' },
      heading('Operators from other spaces'),
      items.length ? h(Rows, { as: 'ul' }, items) : null,
      form,
    )
    : null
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
    h(Inviting, {
      key: 'inviting',
      at,
      sendInvites,
      friends: rows.friends,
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
  h(ErrorNotice, { key: 'status', 'data-people-status': '' }),
  h(Stack, {
    as: 'section',
    key: 'content',
    'data-people-content': '',
    'aria-label': `People in ${named(at.space)}`,
  }, peopleView(at, rows)),
]
