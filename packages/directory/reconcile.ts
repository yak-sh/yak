// What a directory held at one moment that the same directory, put back to an
// earlier one, does not: compared entity by entity from two copies of its file,
// so a deletion or a cancelled credential is found without a timestamp. The
// changes are data, read and checked before `replay` lands them.
//
// Nothing here runs an effect. Each effect's own row is carried like any other,
// so a run that finished after the earlier moment is not owed again.
import { bites, same } from '@yaks/fp'
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { comps, dead } from '@yaks/graph/bundle'
import { purgeEntities } from '@yaks/graph/trash'
import { ADMIN } from '@yaks/platform/bots'
import { PLATFORM_SPACE } from '@yaks/platform/names'
import { line } from '@yaks/query'
import { col, type Driver, select, table } from '@yaks/sql'
import type { Vocab } from '@yaks/vocab'

/** One copy of the directory: its file, and the graph over it. */
export type Copy = { sql: Driver; graph: Graph }

/** What takes the earlier copy to the later one. */
export type Changes = {
  /** entities the earlier copy never had, by identity and number */
  born: Bundle[]
  /** patches of what stands in the later copy */
  put: Bundle[]
  /** entities deleted since */
  deleted: string[]
  /** entities deleted since whose saved copies and history were erased too */
  erased: string[]
  /** rows dropped since with no tombstone */
  dropped: string[]
  /** entities made and deleted since: only their tombstones are put back, since
   * a row that stands may still name one */
  passed: string[]
}

// A read or a write names at most this many entities.
let SOME = 100

// Every entity but the archetype records, which each file writes for itself as
// it classifies its rows (@yaks/sqlite archetype.ts).
let eidsOf = ({ sql }: Copy): string[] => {
  let own = new Set(
    sql.query(select({ cols: [col('entity')], from: table('archetype') }))
      .map((r) => Number(r.entity)),
  )
  return sql.query(
    select({ cols: [col('id'), col('eid')], from: table('entity') }),
  )
    .filter((r) => !own.has(Number(r.id)))
    .map((r) => String(r.eid))
}

/** An entity as stored: no computed component or property, and no null. */
export let stored = (vocab: Vocab, row: Bundle): Record<string, Comp> =>
  Object.fromEntries(
    comps(row).flatMap(([name, value]) =>
      !value || name == 'tombstone' || vocab.comp(name)?.computed ? [] : [[
        name,
        Object.fromEntries(
          Object.entries(value).filter(([prop, v]) =>
            v != null && !vocab.prop(name, prop)?.computed
          ),
        ) as Comp,
      ]]
    ),
  )

let identity = ({ entity: { eid, num, prefix } }: Bundle): Bundle => ({
  entity: { eid, ...num != null ? { num, prefix } : {} },
} as Bundle)

let patch = (
  row: Bundle,
  was: Record<string, Comp>,
  now: Record<string, Comp>,
): Bundle | undefined => {
  let out: Bundle = { entity: { eid: row.entity.eid } }
  for (let name of new Set([...Object.keys(was), ...Object.keys(now)])) {
    if (same(was[name], now[name])) continue
    out[name] = now[name]
      ? {
        ...Object.fromEntries(
          Object.keys(was[name] ?? {}).map((prop) => [prop, null]),
        ),
        ...now[name],
      }
      : null
  }
  return Object.keys(out).length > 1 ? out : undefined
}

// Of these deleted entities, those nothing still tells of.
let forgotten = async ({ graph }: Copy, eids: string[]): Promise<string[]> => {
  let told = new Set<string>()
  for (let after: string | undefined;;) {
    let page = await graph.storage.trash?.(eids, { limit: 100, after }) ?? []
    for (let { bundles } of page) {
      for (let b of bundles) told.add(b.entity.eid)
    }
    if (page.length < 100) break
    after = page.at(-1)!.id
  }
  if (graph.vocab.comp('_change')) {
    for (
      let b of await graph.read(
        line`._change.target=${eids}&.fields=_change.target`,
      )
    ) told.add(String((b._change as Comp).target))
  }
  return eids.filter((eid) => !told.has(eid))
}

/** What `now` holds that `was` does not, and what it no longer holds. */
export let changes = async (was: Copy, now: Copy): Promise<Changes> => {
  let out: Changes = {
    born: [],
    put: [],
    deleted: [],
    erased: [],
    dropped: [],
    passed: [],
  }
  let { vocab } = now.graph
  let of = async ({ graph }: Copy, eids: string[]) =>
    new Map((await graph.storage.get(eids)).map((b) => [b.entity.eid, b]))
  for (
    let eids of bites([...new Set([...eidsOf(was), ...eidsOf(now)])], SOME)
  ) {
    let [before, after] = await Promise.all([of(was, eids), of(now, eids)])
    let died: string[] = []
    for (let eid of eids) {
      let b = before.get(eid), a = after.get(eid)
      if (!a) {
        if (b) out.dropped.push(eid)
        continue
      }
      if (dead(a)) {
        if (!b) {
          out.born.push(identity(a))
          out.passed.push(eid)
        } else if (!dead(b)) died.push(eid)
        continue
      }
      if (!b) out.born.push(identity(a))
      let row = patch(
        a,
        b && !dead(b) ? stored(vocab, b) : {},
        stored(vocab, a),
      )
      if (row) out.put.push(row)
    }
    if (!died.length) continue
    let gone = new Set(await forgotten(now, died))
    for (let eid of died) (gone.has(eid) ? out.erased : out.deleted).push(eid)
  }
  return out
}

/** How many of each kind of change there are, by component. */
export let tallied = (c: Changes) => ({
  born: c.born.length,
  put: c.put.length,
  deleted: c.deleted.length,
  erased: c.erased.length,
  dropped: c.dropped.length,
  passed: c.passed.length,
  components: Object.fromEntries(
    [...Map.groupBy(
      c.put.flatMap((b) => Object.keys(b).filter((k) => k != 'entity')),
      (name) => name,
    )].map(([name, all]) => [name, all.length]).sort(),
  ) as Record<string, number>,
})

/** One page of a replay, small enough for one request to land. */
export type Step =
  | { rows: Bundle[] }
  | { purge: string[] }
  | { discard: string[] }

/** `changes` in the order they land: every identity first, so a patch may name
 * an entity from a later page. */
export let stepsOf = (c: Changes): Step[] => [
  ...[
    c.born,
    c.put,
    [...c.deleted, ...c.erased, ...c.passed].map((eid) => ({
      entity: { eid },
      $delete: true,
    })),
  ].flatMap((rows) =>
    [...bites(rows as Bundle[], SOME)].map((rows) => ({ rows }))
  ),
  ...[...bites(c.erased, SOME)].map((purge) => ({ purge })),
  ...[...bites(c.dropped, SOME)].map((discard) => ({ discard })),
]

/** Land one page. It says what should stand, not what to add, so a page sent
 * twice changes nothing more. */
export let land = async (graph: Graph, step: Step): Promise<void> => {
  if ('rows' in step) {
    await graph.apply(step.rows, { trusted: true, replica: true, stamp: false })
  } else if ('purge' in step) await purgeEntities(graph, step.purge)
  else {
    await graph.storage.tx((tx) =>
      tx.discard!(step.discard.map((eid) => ({ eid })))
    )
  }
}

/** Land `changes` on the earlier copy. */
export let replay = async (graph: Graph, c: Changes): Promise<void> => {
  for (let step of stepsOf(c)) await land(graph, step)
}

let eidOf = (ref: unknown): string =>
  typeof ref == 'string' ? ref : (ref as { eid?: string } | null)?.eid ?? ''

// What lets somebody in: rows that go, and credentials a mark ends.
let SEATS = [
  'member',
  'grant',
  'invite',
  'invite_link',
  'play_invite',
  'preview_link',
  'operator_reach',
  'passkey',
]
let CREDENTIALS = [
  'browser_session',
  'cli_grant',
  'oauth_grant',
  'standing_link',
]

/** The changes that close a directory whose latest access changes cannot be
 * read: nobody holds a seat, a link, an offer or a sign-in, every app is
 * private and no tunnel reaches a machine.
 * `verified` names the seats known to stand. What is taken out is answered in
 * `held`, to be put back once somebody has verified it.
 *
 * It throws unless a verified owner of the platform's own space remains beside
 * the admin: a platform nobody else belongs to is given to whoever signs in
 * next (@yaks/identity signin-door `founding`). */
export let closing = async (
  { graph }: Copy,
  verified: readonly string[] = [],
): Promise<{ changes: Changes; held: Bundle[] }> => {
  let { vocab } = graph
  let every = async (names: string[]) => {
    let found = new Map<string, Bundle>()
    for (let name of names.filter((n) => vocab.comp(n))) {
      for (let b of await graph.read(`.${name}` as never) as Bundle[]) {
        found.set(b.entity.eid, b)
      }
    }
    for (let eid of verified) found.delete(eid)
    return [...found.values()]
  }
  let admins = new Set(
    (await graph.read(line`.email.address=${ADMIN}`)).map((b) => b.entity.eid),
  )
  let platform = await graph.read(
    line`.member.space.space.store=${PLATFORM_SPACE}`,
  )
  if (
    !platform.some((b) => {
      let { role, person } = b.member as Comp
      return role == 'owner' && verified.includes(b.entity.eid) &&
        !admins.has(eidOf(person))
    })
  ) {
    throw new Error(
      'name a verified owner of the platform other than its admin: without one, whoever signs in next is given the platform',
    )
  }
  let seats = await every(SEATS), credentials = await every(CREDENTIALS)
  let apps = (await every(['app'])).filter((b) =>
    (b.app as Comp).access != 'private'
  )
  // An offer nobody has answered could still be accepted.
  for (let offer of ['app_transfer', 'domain_transfer']) {
    seats.push(
      ...(await every([offer])).filter((b) => !b[`${offer}_answer`]),
    )
  }
  // A tunnel is worn by its space, so it is closed by its mark.
  let tunnels = (await every(['tunnel'])).filter((b) => !b.tunnel_trashed)
  let at = new Date().toISOString()
  let rows = await graph.storage.get(
    [...seats, ...apps].map((b) => b.entity.eid),
  )
  return {
    changes: {
      born: [],
      put: [
        ...credentials.filter((b) => !b.cancelled).map((b) => ({
          entity: { eid: b.entity.eid },
          cancelled: {},
        })),
        ...apps.map((b) => ({
          entity: { eid: b.entity.eid },
          app: { access: 'private' },
        })),
        ...tunnels.map((b) => ({
          entity: { eid: b.entity.eid },
          tunnel_trashed: { at },
        })),
      ],
      deleted: seats.map((b) => b.entity.eid),
      erased: [],
      dropped: [],
      passed: [],
    },
    held: rows.map((b) => ({ ...identity(b), ...stored(vocab, b) })),
  }
}
