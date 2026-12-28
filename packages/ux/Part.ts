/**
 * A part of a reply, drawn in place (@yaks/markdown's `show` block): a stored
 * entity by its id in its `Conversation.Part` view, the rows of a query, or a
 * bundle the page has not stored, kept in the page's graph under an eid derived
 * from its entry and name. What the reader may not read is not drawn; a query's
 * loading and empty states are shown.
 *
 * @module
 */

import {
  createElement as h,
  Fragment,
  type JSX,
  type ReactNode,
  useContext,
  useEffect,
} from 'react'
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import type { Part as Spec } from '@yaks/markdown'
import { type HostRegistry, Registry, render } from '@yaks/react'
import { views } from '@yaks/render/views'
import { Rows } from '@yaks/ui/Rows'
import { Answer } from './Answer.ts'
import { type Host, useHost } from './host.ts'
import { useAnswered } from './rows.ts'

/** A part that is a bundle the page has not stored. */
type Unstored = { bundle: Record<string, unknown>; name?: string }

/** The eid an unstored part is kept under, derived from its entry and name. */
export let partEid = (part: Unstored): string =>
  derivedEid(['Part', part.name ?? '', JSON.stringify(part.bundle)].join('|'))

// The registry the page draws with, else the views every entity has.
let useRegistry = (): HostRegistry =>
  useContext(Registry) ?? (views as unknown as HostRegistry)

// One entity drawn through the registry, with what the host holds of it.
let drawn = (
  host: Host,
  registry: HostRegistry,
  b: Bundle,
  view: string,
): ReactNode =>
  render(registry, b, view, host.vocab, {
    id: host.id,
    kind: host.kind,
    name: host.name,
    when: host.when,
    get: (eid: string) => host.front.ent(eid),
    show: (next: Bundle, v: string) => drawn(host, registry, next, v),
  })

type FoundProps = { query: string; view: string; listed: boolean }

// The rows a query answers, each drawn as the view says. A refused read draws
// nothing: the reader may not read it.
let Found = ({ query, view, listed }: FoundProps): JSX.Element => {
  let host = useHost()
  let registry = useRegistry()
  let answered = useAnswered(host.front, query)
  if (answered.refused !== undefined) return h(Fragment, {})
  return h(Answer<Bundle>, {
    answered,
    empty: 'Nothing here.',
    children: (rows: Bundle[]) =>
      listed
        ? h(
          Rows,
          {},
          rows.map((b) =>
            h(Rows.Item, { key: b.entity.eid }, drawn(host, registry, b, view))
          ),
        )
        : rows.map((b) =>
          h(Fragment, { key: b.entity.eid }, drawn(host, registry, b, view))
        ),
  })
}

// A bundle the page keeps under its derived eid, then reads back as a stored one.
let Bundled = (
  { part, view }: { part: Unstored; view: string },
): JSX.Element => {
  let host = useHost()
  let eid = partEid(part)
  let { entity: _, ...components } = part.bundle
  useEffect(() => {
    void host.front.mutate([{ ...components, entity: { eid } }] as Bundle[])
  }, [eid])
  return h(Found, { query: `.entity.eid=${eid}`, view, listed: false })
}

/** A reply's part, drawn in place: an entity by its id, the rows of a query,
 * or a bundle that is not stored, which takes the view named for its component. */
export let Part = ({ part }: { part: Spec }): JSX.Element => {
  if ('id' in part) {
    return h(Found, {
      query: `.entity.eid=${part.id}`,
      view: part.view ?? 'Conversation.Part',
      listed: false,
    })
  }
  if ('query' in part) {
    return h(Found, {
      query: part.query,
      view: part.view ?? 'Conversation.Part',
      listed: true,
    })
  }
  let name = Object.keys(part.bundle).find((k) => k != 'entity') ?? 'Part'
  return h(Bundled, { part, view: part.view ?? name })
}
