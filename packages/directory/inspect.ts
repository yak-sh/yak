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

// Each opens in a tab of its own, since none is a page of the inspector.
let head = (props: Props, links: [string, string][]) =>
  h(EntityHead, {
    ...props,
    ctx: {
      ...props.ctx,
      sub: links.map(([href, said], i) =>
        h(
          Fragment,
          { key: href },
          i ? ' · ' : null,
          h('a', { href, target: '_blank' }, said),
        )
      ),
    },
  })

let personOf = (seat: Bundle): string => {
  let person = (seat.member as Comp).person as string | { eid: string }
  return typeof person == 'string' ? person : person.eid
}

let SpaceHead = (props: Props): JSX.Element => {
  let { e, got, io } = props
  let eid = e.entity.eid
  let ids = (got.owners?.rows ?? []).map(personOf)
  let { people } = io.ask(
    ids.length ? { people: `.entity.eid=${ids.join(',')}&.person&*` } : {},
  )
  return head(props, [
    [`${ADMIN}/${eid}/_web/sessions`, 'Operator store'],
    [`${ADMIN}/visits/${eid}`, 'Visits'],
    [`${ADMIN}/support-contracts/${eid}`, 'Support contract'],
    ...(people?.rows ?? []).map((p): [string, string] => [
      adminConnectionsPath(nameOf(e), p.entity.eid),
      `Connections as ${nameOf(p)}`,
    ]),
  ])
}

let AppHead = (props: Props): JSX.Element =>
  head(props, [[`${ADMIN}/visits/${props.e.entity.eid}`, 'Visits']])

/** The head of a space's and an app's page. */
export let inspectViews: View[] = [
  {
    view: 'Inspect.Head',
    match: parse('.space'),
    asks: (e) => ({
      owners: `.member.space=${e.entity.eid}&.member.role=owner&*`,
    }),
    Render: SpaceHead,
  },
  { view: 'Inspect.Head', match: parse('.app'), Render: AppHead },
]
