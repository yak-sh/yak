// Rows of the platform admin's Invites and Visitor builds pages (@yaks/admin/admin-door): an
// invite somebody signed up with, a person given the starter, and a visitor's
// build. What a row uses is counted over the whole directory by the page
// (@yaks/admin/census `uses`) and rides as context, since a person's budget is
// other rows. So do the names of what it points at: a reference is drawn by
// name and links to its page.

import { parse } from '@yaks/query'
import { NAMES as NAMED } from '@yaks/ui/navigate'
import { type Days, sparkline } from '@yaks/ui/chart'
import type { Child, Context, H, Renderer } from '@yaks/render'
import { drawRows, time } from '@yaks/ui/parts'
import {
  personName,
  type Stamp,
  stamped as saying,
  stampOf,
  type Writers,
} from '@yaks/dashboard/stamps'
import { count, dollars } from '@yaks/text/money'

/** What one row uses, as the page counted it. */
export type Uses = {
  /** dollars measured this month, the budget they come out of, and what open
   * holds draw beside them, and what was estimated, which draws nothing */
  spend?: { spent: number; limit?: number; held?: number; estimated?: number }
  /** this month's requests */
  requests?: number
  /** page views over the last 30 days; null before the first reading */
  visits?: number | null
  /** when it was last deployed, and by whom */
  deployed?: Stamp | null
  /** when a write last changed its store */
  changed?: string | null
  /** when its code last reported an error */
  errored?: string | null
  /** who owns its space, by name */
  owners?: string[]
  /** dollars and requests, day by day, for their charts */
  spending?: Days
  requesting?: Days
  /** bytes held: databases and files */
  storage?: number
  /** apps held, the trash left out */
  apps?: number
  /** when anything here was last used */
  active?: string | null
  /** nobody's work: every way in is a test account */
  test?: boolean
}

/** Something a row points at, by the name a person reads. */
export type Ref = { eid: string; name: string }

type Comp = Record<string, unknown> | undefined
let str = (v: unknown) => typeof v == 'string' ? v : ''
let num = (v: unknown) => typeof v == 'number' ? v : 0
let uses = (ctx: Context): Uses => (ctx.uses ?? {}) as Uses
let at = (ctx: Context, eid: string) => `${str(ctx.base)}/${eid}`

let spend = (s?: Uses['spend']) =>
  s == null ? '' : [
    s.limit == null
      ? dollars(s.spent)
      : `${dollars(s.spent)} of ${dollars(s.limit)}`,
    s.held ? `${dollars(s.held)} held` : '',
    s.estimated ? `${dollars(s.estimated)} estimated, not counted` : '',
  ].filter(Boolean).join(', ')
let when = <N>(h: H<N>, iso?: string | null) =>
  iso ? time(h, { at: iso }) : 'never'
let stamped = <N>(
  h: H<N>,
  ctx: Context,
  s: unknown,
  _month?: 'long' | 'short',
) => saying(h, stampOf(s), (ctx.writers ?? new Map()) as Writers) || 'never'
// A figure and how it got there, each drawn where the number is.
let trended = <N>(h: H<N>, value: string, days?: Days, noun?: string) =>
  days
    ? [value, sparkline(h, { ...days, ...noun ? { noun } : { money: true } })]
    : value

let tag = <N>(h: H<N>, text: string, warn = false) =>
  h(
    'span',
    { class: warn ? 'State State-negative' : 'Chip Directory_Tag' },
    warn ? h('span', { class: 'Dot Dot-negative' }) : null,
    text,
  )
let tags = <N>(
  h: H<N>,
  b: Record<string, unknown>,
  u: Uses,
  ...more: string[]
) => [
  ...more.filter(Boolean).map((t) => tag(h, t)),
  u.test ? tag(h, 'test') : null,
  b.trashed ? tag(h, 'in the trash', true) : null,
]

// What "Last active" measures, said where it is read.
let ACTIVE =
  "The last sign-in, tool call (an assistant's included), page view, request " +
  'or store write by them or in what they own, to the hour.'
let NOTES: Record<string, string> = {
  'Last active': ACTIVE,
  Deployed: 'When its newest release went up.',
  'Data changed':
    "The last write to the app's store, to the hour, an install or a schema " +
    'move left out.',
  'Last error': "The last error the app's code reported, to the hour.",
}
let noted = (key: string) => NOTES[key] ? { title: NOTES[key] } : null

// A row: its name, stretched over the row as its link, a line under it, and
// what it uses, each figure under the word for it.
let row = <N>(
  h: H<N>,
  ctx: Context,
  eid: string,
  name: string,
  sub: string,
  marks: Child<N>[],
  figures: [string, Child<N>][],
) => {
  let Rows = drawRows(h)
  return Rows.Item(
    { as: 'li' },
    Rows.Main(
      null,
      Rows.Name(null, Rows.Open({ href: at(ctx, eid), [NAMED]: name }, name)),
      Rows.Meta(null, sub),
    ),
    marks.some(Boolean) ? Rows.Status(null, ...marks) : null,
    Rows.Detail(
      { as: 'dl', mod: 'plain', class: 'Directory_Uses' },
      ...figures.map(([key, value]) =>
        h(
          'div',
          { class: 'Directory_Figure' },
          h('dt', { ...noted(key), class: 'Directory_Label' }, key),
          h('dd', { class: 'Directory_Value' }, value),
        )
      ),
    ),
  )
}

/** What an admin calls a person: the name they gave, else the front of their
 * address, else their number to text, else the row's own number, which is all
 * an account that kept no address has to tell it apart. */
let personOf = (b: Record<string, unknown>) => ({
  email: str((b.email as Comp)?.address),
  phone: str((b.phone as Comp)?.number),
  name: personName(b),
})

let stamp = (b: Record<string, unknown>, comp: string) =>
  str((b[comp] as Comp)?.at)

// Somebody who signed up through an invite (referral.ts), drawn on the
// admin's Invites page: who invited them and when, and the month their first
// app gave (reward.ts), to which space and through when, a space the payment
// provider bills having had its next charge moved. The row opens the person invited.
let referral: Renderer = {
  view: 'Directory.List.Tile',
  match: parse('.referral'),
  render: (b, h, ctx) => {
    let invitee = ctx.invitee as Ref, inviter = ctx.inviter as Ref
    let given = b.rewarded as Comp
    return row(
      h,
      ctx,
      invitee.eid,
      invitee.name,
      `invited by ${inviter.name}`,
      [given?.subscription ? tag(h, 'charge moved') : null],
      [
        ['Signed up', stamped(h, ctx, b.created)],
        ['First app', given ? when(h, str(given.at)) : 'not yet'],
        ['Month to', given ? str(ctx.space) || 'a space gone' : ''],
        ['Free through', given ? when(h, str(given.until)) : ''],
      ],
    )
  },
}

// Somebody given the starter (@yaks/platform/plans `STARTER`), drawn on the
// admin's Invites page: when, to which space, what of it is left and what their
// spaces spent this month.
let starter: Renderer = {
  view: 'Directory.Starter.Tile',
  match: parse('.started'),
  render: (b, h, ctx) => {
    let u = uses(ctx)
    let p = personOf(b)
    let at = str(ctx.at)
    return row(
      h,
      ctx,
      b.entity.eid,
      p.name,
      p.email || p.phone,
      tags(h, b, u),
      [
        ['Given', at ? time(h, { at }) : 'unknown'],
        ['Space', str(ctx.space) || 'gone'],
        ['Starter left', dollars(num(ctx.left))],
        ['Spent this month', trended(h, spend(u.spend), u.spending)],
      ],
    )
  },
}

// A visitor's build (./newcomer.ts), drawn on the admin's Visitor builds page:
// the space the home page's box opened, when, what its models spent this
// month against its budget, its apps, and who kept it by signing up, if
// anybody has, or that it went to the trash unkept. The row opens the space.
let build: Renderer = {
  view: 'Directory.Build.Tile',
  match: parse('.visitor_build'),
  render: (b, h, ctx) => {
    let space = ctx.space as Ref | undefined
    let u = uses(ctx), keeper = str(ctx.keeper)
    return row(
      h,
      ctx,
      space?.eid ?? b.entity.eid,
      space?.name ?? 'A space gone',
      str(ctx.address),
      [
        keeper ? tag(h, 'kept') : null,
        ctx.trashed ? tag(h, 'in the trash', true) : null,
      ],
      [
        ['Opened', time(h, { at: stamp(b, 'visitor_build') }) || 'unknown'],
        ['Spent this month', trended(h, spend(u.spend), u.spending)],
        ['Apps', count(u.apps ?? 0)],
        ['Kept by', keeper || 'not yet'],
      ],
    )
  },
}

/** Every renderer of a directory row, for the admin's registry. */
export let directory: Renderer[] = [
  referral,
  starter,
  build,
]
