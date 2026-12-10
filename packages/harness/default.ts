// What a native session asks when nothing names a model, exported alone as
// `@yaks/harness/default` so a package that requests sessions (@yaks/heal's
// fixers) reads the same default without loading the agent loop. A session
// opened on a piece of work asks what that work's project says its work runs
// on ({@link usingFor}), and the default where the project says nothing.
// A tier is resolved by the native runner. Existing graph profiles may
// instead name an offering or route a list of offerings.

import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { type Built, line } from '@yaks/query'
import { identityEid } from '@yaks/graph/identity'
import { onward, type Reading, type Route, route } from '@yaks/model/route'
import { CallError } from '@yaks/tools/errors'

/** The native harness's own entity, @yaks/code's row for this package: its
 * eid is derived from the package's name, so every graph names it alike. */
export let HARNESS: string = identityEid('package', ['@yaks/harness'])

let comp = (b: Bundle | undefined, name: string) => (b?.[name] ?? {}) as Comp

/** An offering a row routes, and the `routes` edge that routes it. */
export type Routing = Route & { edge: Eid }

type Reads = Pick<Graph, 'get'> & {
  read: (q: Built) => Bundle[] | Promise<Bundle[]>
}

/** The offerings a row (otherwise {@link HARNESS}) routes: the `serves` edges
 * its `routes` edges point at, each with the provider whose plan meters it, in
 * the edges' order (`edge.ord`, then the earliest routed), so offerings that
 * weigh alike keep one order. */
export let routing = async (
  g: Reads,
  of: Eid = HARNESS,
): Promise<Routing[]> => {
  let at = (b: Bundle) => String(comp(b, 'created').at ?? '')
  let links = (await g.read(line`.routes .edge.from=${of} *`)).sort((a, b) =>
    Number(comp(a, 'edge').ord ?? 0) - Number(comp(b, 'edge').ord ?? 0) ||
    at(a).localeCompare(at(b))
  )
  if (!links.length) return []
  let offers = new Map(
    (await g.get(links.map((b) => String(comp(b, 'edge').to))))
      .filter((b) => b?.serves).map((b) => [b.entity.eid, b]),
  )
  let providers = await g.get(
    [...new Set([...offers.values()].map((b) => String(comp(b, 'edge').from)))],
    ['provider'],
  )
  let plans = new Map(
    providers.filter(Boolean).map((b) => [
      b.entity.eid,
      String(comp(b, 'provider').plan ?? b.entity.eid),
    ]),
  )
  return links.flatMap((link) => {
    let offer = offers.get(String(comp(link, 'edge').to))
    if (!offer) return []
    let provider = String(comp(offer, 'edge').from)
    let pinned = comp(link, 'routes').pinned
    return [{
      edge: link.entity.eid,
      provider,
      model: String(comp(offer, 'edge').to),
      name: String(comp(offer, 'serves').name),
      plan: plans.get(provider) ?? provider,
      ...pinned ? { pinned: String(pinned) } : {},
    }]
  })
}

let configuredUsing = async (
  g: Reads,
  of: Eid,
  using?: Comp,
): Promise<Comp | undefined> => {
  let routes = await routing(g, of)
  let pin = route({ routes, readings: [], now: 0 })
  if (pin) return pin
  if (using?.grade) {
    let { grade, work, effort } = using
    return { grade, ...work ? { work } : {}, ...effort ? { effort } : {} }
  }
  return await legacyUsing(g, using, routes)
}

let legacyUsing = async (
  g: Reads,
  using?: Comp,
  routes: Routing[] = [],
): Promise<Comp | undefined> => {
  if (!routes.length) return using?.provider && using.model ? using : undefined
  let readings = (await g.read(line`.rate_limit`)).map((b) =>
    b.rate_limit as Reading
  )
  return route({ routes, readings, now: Date.now() }) ??
    (using?.provider && using.model ? using : undefined)
}

/** Where a session asking `using` goes on once that model's plan is spent:
 * of the offerings {@link HARNESS} routes, one on another plan with room
 * (@yaks/model `onward`), keeping the effort it asked with; nothing where the
 * harness routes no other, or every other plan is spent too. */
export let movedOn = async (
  g: Graph,
  using: Comp | undefined,
  options: { passed?: ReadonlySet<Eid>; available?: ReadonlySet<Eid> } = {},
): Promise<Comp | undefined> => {
  if (!using?.provider) return undefined
  let routes = await routing(g, HARNESS)
  if (!routes.length) return undefined
  let readings = (await g.read('.rate_limit')).map((b) =>
    b.rate_limit as Reading
  )
  let next = onward({
    ...options,
    routes,
    readings,
    now: Date.now(),
    from: {
      provider: String(using.provider),
      ...using.model ? { model: String(using.model) } : {},
    },
  })
  return next && { ...next, ...using.effort ? { effort: using.effort } : {} }
}

/** Pin what `of` (otherwise {@link HARNESS}) asks by default to the offering
 * it routes of that model name, whatever the plans read, or with no name clear
 * the pin so routing resumes. A pin is the `routes.pinned` mark on one `routes`
 * edge, and the router reads it as it reads the rest. A name `of` does not
 * route is refused, since only a routed offering can be pinned. */
export let pin = async (
  g: Graph,
  name?: string,
  { of = HARNESS, by }: { of?: Eid; by?: Eid } = {},
): Promise<void> => {
  let routes = await routing(g, of)
  let names = routes.map((r) => r.name)
  if (name && !names.includes(name)) {
    throw new CallError(
      'model',
      `${name} is not a model the default routes: ${
        names.join(', ') || 'it routes none'
      }`,
    )
  }
  let at = new Date().toISOString()
  let marks = routes.filter((r) => r.name == name || r.pinned).map((r) => ({
    entity: { eid: r.edge },
    routes: { pinned: r.name == name ? at : null },
    ...by ? { $actor: { by } } : {},
  }))
  if (marks.length) await g.apply(marks, { trusted: true })
}

/** The native work default on the harness package row. A model pin
 * explicitly overrides the tier. */
export let defaultUsing = async (g: Reads): Promise<Comp> => {
  let [row] = await g.get([HARNESS], ['using'])
  let using = await configuredUsing(g, HARNESS, row?.using as Comp | undefined)
  if (!using) {
    throw new CallError(
      'model',
      `Choose a model or tier: no default using on ${HARNESS}`,
    )
  }
  return using
}

/** Compatibility for commands explicitly naming one half of an offering. */
export let defaultOffering = async (g: Graph): Promise<Comp | undefined> => {
  let [row] = await g.get([HARNESS], ['using'])
  return await legacyUsing(g, row?.using as Comp | undefined, await routing(g))
}

/** What a session opened on a piece of work asks: what the project a task is
 * filed in, or the project itself, routes or names (`using{provider, model}`),
 * so the session runs as that project's other work does; {@link defaultUsing}
 * where the project says neither. */
export let usingFor = async (g: Graph, work: string): Promise<Comp> => {
  let [row] = await g.get([work], ['project', 'filed', 'using'])
  let project = row?.project ? row : (await g.get(
    [String((row?.filed as Comp | undefined)?.project ?? '')].filter(Boolean),
    ['using'],
  ))[0]
  let using = project && await configuredUsing(
    g,
    project.entity.eid,
    project.using as Comp | undefined,
  )
  return using ?? await defaultUsing(g)
}
