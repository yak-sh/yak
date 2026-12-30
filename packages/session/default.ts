// What a native session asks when nothing names a model, exported alone as
// `@yaks/session/default` so a package that requests sessions (@yaks/heal's
// fixers) reads the same default without loading the agent loop. A session
// opened on a piece of work asks what that work's project says its work runs
// on ({@link usingFor}), and the default where the project says nothing.
// A tier is resolved by the native runner. Existing graph profiles may
// instead name an offering or route a list of offerings.

import type { Comp, Eid, Graph } from '@yaks/graph'
import { line } from '@yaks/query'
import { identityEid } from '@yaks/graph/identity'
import { onward, type Reading, route } from '@yaks/model/route'
import { offerings, type Reads, type Routing } from './routing.ts'

export type { Routing }
import { CallError } from '@yaks/tools/errors'

/** The native harness's own entity, @yaks/code's row for this package: its
 * eid is derived from the package's name, so every graph names it alike. */
export let HARNESS: string = identityEid('package', ['@yaks/harness'])

/** The offerings a row (otherwise {@link HARNESS}) routes (@yaks/session
 * `offerings`). */
export let routing = (g: Reads, of: Eid = HARNESS): Promise<Routing[]> =>
  offerings(g, of)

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
 * where the project says neither. Where the project routes offerings and none
 * can be chosen, since no plan of theirs has a usage reading, the default
 * answers and its `why` says so first. */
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
  if (using) return using
  let usual = await defaultUsing(g)
  let missed = project ? await routing(g, project.entity.eid) : []
  if (!missed.length) return usual
  let names = missed.map((r) => r.name).join(', ')
  let why = `the project routes ${names}, but no plan there has a usage ` +
    'reading, so the harness default answers'
  return { ...usual, why: usual.why ? `${why}: ${usual.why}` : why }
}

/** What a native session's turn asks where the `using` in force names no
 * provider, model or tier (an effort alone, or nothing), as a workflow step's
 * first entry may: what the project the session is filed in runs its work on
 * ({@link usingFor}), keeping what the entry did say. No input holds why that
 * was chosen, so the turn's ask records it. Any other `using` is answered as
 * it is, and so is that of a transcript run elsewhere. */
export let filledUsing = async (
  g: Graph,
  using: Comp | undefined,
  session?: Eid,
): Promise<Comp | undefined> => {
  if (!session || !using || using.provider || using.model || using.grade) {
    return using
  }
  let [row] = await g.get([session], ['native'])
  if (!row?.native) return using
  return { ...await usingFor(g, session), ...using }
}
