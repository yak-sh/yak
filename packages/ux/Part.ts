/**
 * A part of a reply, drawn in place (@yaks/markdown's `show` block): a stored
 * entity by its id, the rows of a query, or a bundle that is not stored. Each
 * draws through the registry as `Conversation.Part`, unless the part names a
 * view.
 *
 * An unstored bundle holds CamelCase components (./vocab.json). It is kept in
 * the page's graph, marked `local{}` so it never leaves the page, on an eid
 * derived from its entry and name, and what a person changes in it stays
 * there.
 *
 * What the reader may not read is not drawn, but for an app's rows, where the
 * part says why in the words its store gives (`Front` `refused`). A part nothing can draw (a query
 * the page cannot read, a component with no renderer) is its words.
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
  useMemo,
  useState,
} from 'react'
import { entire } from '@yaks/client/named'
import type { Bundle } from '@yaks/graph'
import { derivedEid } from '@yaks/graph/identity'
import { parse } from '@yaks/id'
import { orderOf, parse as asked, windowOf } from '@yaks/query/core'
import type { Part as Spec } from '@yaks/markdown'
import { type HostRegistry, Registry, render } from '@yaks/react'
import { resolve } from '@yaks/render'
import { views } from '@yaks/render/views'
import { Notice } from '@yaks/ui/Notice'
import { Rows } from '@yaks/ui/Rows'
import { Answer } from './Answer.ts'
import { type Front, type Host, useHost, Ux } from './host.ts'
import { useAnswered } from './rows.ts'

/** A part that is a bundle the page has not stored. */
type Unstored = { bundle: Record<string, unknown>; name?: string }

/** The eid an unstored part is kept under, derived from the entry it is in and
 * the name it was given, or from what it holds when it was given none. */
export let partEid = (entry: string, part: Unstored): string =>
  derivedEid(
    ['Part', entry, part.name ?? JSON.stringify(part.bundle)].join('|'),
  )

let VIEW = 'Conversation.Part'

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
    link: host.link,
    when: host.when,
    get: (eid: string) => host.front.ent(eid),
    show: (next: Bundle, v: string) => drawn(host, registry, next, v),
  })

let words = (said: string): ReactNode => h('code', null, said)

// A query the page's graph cannot read throws where it is asked; answered so,
// it is told apart from one the server refused.
let UNREADABLE = 'unreadable'
let asking = (front: Front): Pick<Front, 'watch'> => ({
  watch: (query) => {
    try {
      return front.watch(query)
    } catch {
      return { value: [], refused: UNREADABLE, subscribe: () => () => {} }
    }
  },
})

// The query for one entity. A person's id (`T-9`) is asked as the number and
// letter it stores, which a page's graph can match.
let one = (id: string): string => {
  let said = parse(id)
  return said?.prefix
    ? `.entity.num=${said.num}&.entity.prefix=${said.prefix}&*`
    : `.entity.eid=${id}&*`
}

// How many rows a part lists when its query names no limit of its own.
let MOST = 20

// The line a query's part asks: its newest MOST rows where it says neither
// how many nor in what order, so a broad query never lists all it matches.
let bounded = (
  query: string,
  dated: boolean,
): { query: string; most?: number } => {
  try {
    let q = asked(query)
    if (windowOf(q).limit != null) return { query }
    return {
      query: [
        query,
        dated && !orderOf(q) && '.order=-created.at',
        `.limit=${MOST}`,
      ].filter(Boolean).join('&'),
      most: MOST,
    }
  } catch {
    return { query }
  }
}

type FoundProps = {
  front: Front
  query: string
  view: string
  listed: boolean
  said: string
  // where the list stops, when the part named no limit of its own
  most?: number
  // a refusal is said, in the words the watch gives
  told?: boolean
}

// The rows a query answers, each drawn as the view says.
let Found = (
  { front, query, view, listed, said, most, told }: FoundProps,
): ReactNode => {
  let host = useHost()
  let registry = useRegistry()
  let asked = useMemo(() => asking(front), [front])
  let answered = useAnswered(asked, query)
  if (answered.refused == UNREADABLE) return words(said)
  if (told && answered.refused !== undefined) {
    return h(Notice, {}, answered.refused)
  }
  // One the reader may not read is refused, or answers no rows.
  if (answered.refused !== undefined) return null
  if (!listed && answered.ready && !answered.rows.length) return null
  return h(Answer<Bundle>, {
    answered,
    empty: 'Nothing here.',
    children: (rows: Bundle[]) =>
      listed
        ? h(
          Fragment,
          {},
          h(
            Rows,
            {},
            rows.map((b) =>
              h(
                Rows.Item,
                { key: b.entity.eid },
                drawn(host, registry, b, view),
              )
            ),
          ),
          most && rows.length >= most
            ? h(Notice, {}, `The list stops at ${most}.`)
            : null,
        )
        : rows.map((b) =>
          h(Fragment, { key: b.entity.eid }, drawn(host, registry, b, view))
        ),
  })
}

type BundledProps = { part: Unstored; entry: string; view?: string }

// An unstored bundle, drawn as the page holds it, and as it was written until
// it does.
let Bundled = ({ part, entry, view }: BundledProps): ReactNode => {
  let host = useHost()
  let registry = useRegistry()
  let eid = partEid(entry, part)
  let { entity: _, ...components } = part.bundle
  let names = Object.keys(components)
  let said = part.name ?? (names.join(' ') || 'part')
  let written = { ...components, local: {}, entity: { eid } } as Bundle
  let [held] = useAnswered(host.front, `.entity.eid=${eid}&.local&*`).rows
  let [refused, setRefused] = useState(false)
  // a stored component would join the page's own rows of that kind
  let ux = names.length > 0 && names.every((name) => /^[A-Z]/.test(name))
  useEffect(() => {
    // what the page already holds has what the person changed
    if (!ux || host.front.ent(eid)) return
    void Promise.resolve()
      .then(() => host.front.mutate([written]))
      .catch(() => setRefused(true))
  }, [eid, ux])
  // what its own controls change stays on the page
  let own = useMemo((): Host => ({
    ...host,
    write: (b) =>
      b.entity.eid == eid && !b.Refused
        ? host.front.mutate([{ ...b, local: {} }])
        : host.write(b),
  }), [host, eid])
  let row = held ?? written
  let as = view ?? VIEW
  // the views every entity has would say nothing of a row nobody stored
  if (
    !ux || refused ||
    (!view && resolve(registry, row, as, host.vocab)?.match === true)
  ) return words(said)
  return h(Ux, { host: own }, drawn(own, registry, row, as))
}

/** A reply's part, drawn in place. `entry` is the eid of the entry whose words
 * hold it. */
export let Part = (
  props: { part: Spec; entry: string },
): JSX.Element => h(Fragment, {}, h(Placed, props))

let Placed = (
  { part, entry }: { part: Spec; entry: string },
): ReactNode => {
  let host = useHost()
  if ('bundle' in part) {
    return h(Bundled, { part, entry, view: part.view })
  }
  let view = part.view ?? VIEW
  if ('id' in part) {
    let query = one(part.id)
    return h(Found, {
      front: host.front,
      query,
      view,
      listed: false,
      said: part.id,
    })
  }
  let said = part.app ? `${part.app}: ${part.query}` : part.query
  let front = part.app ? host.app?.(part.app) : host.front
  let list = bounded(part.query, !part.app && !!host.vocab.comp('created'))
  return front
    ? h(Found, {
      front,
      query: entire(list.query),
      most: list.most,
      view,
      listed: true,
      said,
      told: !!part.app,
    })
    : words(said)
}
