/**
 * What the platform's admin opens from a space's or an app's page in the
 * inspector, under its name: what no row of the directory holds.
 *
 * @module
 */
import { createElement as h, Fragment, type JSX } from 'react'
import { EntityHead, type Props, type View } from '@yaks/inspect'
import type { Bundle, Comp } from '@yaks/graph/bundle'
import { parse } from '@yaks/query/core'
import { ADMIN, adminConnectionsPath } from '@yaks/platform/routes'
import { nameOf } from './views.ts'

type Link = [href: string, said: string]

// Each opens in a tab of its own, since none is a page of the inspector.
let opened = (links: Link[]) =>
  links.map(([href, said], i) =>
    h(
      Fragment,
      { key: href },
      i ? ' · ' : null,
      h('a', { href, target: '_blank' }, said),
    )
  )

// Under the name in the inspector's own head, and above the words on the page
// browse opens first, which draws a head of its own.
let head = (links: (props: Props) => Link[]) => (props: Props): JSX.Element =>
  h(EntityHead, { ...props, ctx: { ...props.ctx, sub: opened(links(props)) } })
let body = (links: (props: Props) => Link[]) => (props: Props): JSX.Element =>
  h(
    Fragment,
    null,
    h('p', null, opened(links(props))),
    (props.e.doc as Comp | undefined)?.body && props.io.can(props.e, 'Body')
      ? props.io.show(props.e, 'Body')
      : null,
  )

let personOf = (seat: Bundle): string => {
  let person = (seat.member as Comp).person as string | { eid: string }
  return typeof person == 'string' ? person : person.eid
}

let useSpaceLinks = (props: Props): Link[] => {
  let { e, got, io } = props
  let eid = e.entity.eid
  let ids = (got.owners?.rows ?? []).map(personOf)
  let { people } = io.ask(
    ids.length ? { people: `.entity.eid=${ids.join(',')}&.person&*` } : {},
  )
  return [
    [`${ADMIN}/${eid}/_web/sessions`, 'Operator store'],
    [`${ADMIN}/visits/${eid}`, 'Visits'],
    [`${ADMIN}/support-contracts/${eid}`, 'Support contract'],
    ...(people?.rows ?? []).map((p): Link => [
      adminConnectionsPath(nameOf(e), p.entity.eid),
      `Connections as ${nameOf(p)}`,
    ]),
  ]
}

let appLinks = ({ e }: Props): Link[] => [
  [`${ADMIN}/visits/${e.entity.eid}`, 'Visits'],
]

let owners = (e: Bundle) => ({
  owners: `.member.space=${e.entity.eid}&.member.role=owner&*`,
})
let SpaceBody = body(useSpaceLinks)
let AppBody = body(appLinks)

/** The head of a space's and an app's page, and what its first tab says. */
export let inspectViews: View[] = [
  {
    view: 'Inspect.Head',
    match: parse('.space'),
    asks: owners,
    Render: head(useSpaceLinks),
  },
  { view: 'Inspect.Head', match: parse('.app'), Render: head(appLinks) },
  ...['.space', '.doc .space'].map((q): View => ({
    view: 'Full.Body',
    match: parse(q),
    asks: owners,
    Render: SpaceBody,
  })),
  ...['.app', '.doc .app'].map((q): View => ({
    view: 'Full.Body',
    match: parse(q),
    Render: AppBody,
  })),
]
