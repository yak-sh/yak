// Grouping decides patches from records; graph admission commits them together.
// The occurrence link is the receipt: resends and retried effects never count
// twice. Retention moves older occurrences into recoverable graph trash.

import { type ByDay, kept } from '@yaks/ui/chart'
import type { Bundle, Comp } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { after, each, groupBy, same } from '@yaks/fp'
import {
  absent,
  and,
  eq,
  fields,
  ge,
  le,
  limit,
  lt,
  order,
  present,
  want,
} from '@yaks/query'
import { bugEid, faultOf, rerunOf, stablePlace } from './fault.ts'
import { enrichFrames } from './frames.ts'
import { comp, type Desk, type Frame, str, title } from './model.ts'
import { SPAN } from './digest.ts'
import { minuteHit, minutes } from './activity.ts'
import { persisting } from './upstream.ts'

export type Enrich = (row: Bundle) => Bundle | Promise<Bundle>
export let release = (row: Bundle): string => {
  let e = comp(row, 'error')
  return e.commit
    ? `commit:${e.commit}`
    : e.version != null
    ? `version:${e.version}`
    : ''
}
let imported = (row: Bundle): boolean =>
  (comp(row, 'error').tags as Record<string, unknown> | undefined)?.migration ==
    'exception/1'

/** Only a group made wholly from imported samples inherits their lifecycle.
 * Each mark requires every sample; its latest historical stamp is retained. */
let migrationMarks = (rows: Bundle[]): Record<string, Comp | null> => {
  if (!rows.length || !rows.every(imported)) return {}
  return Object.fromEntries(['archived', 'notified', 'resolved'].map((name) => [
    name,
    rows.every((row) => row[name])
      ? rows.toSorted((a, b) =>
        str(comp(b, name).at).localeCompare(str(comp(a, name).at)) ||
        a.entity.eid.localeCompare(b.entity.eid)
      )[0][name] as Comp
      : null,
  ]))
}
let inherited = (row: Bundle, bug: Bundle | undefined, before: Bundle[]) => {
  if (!imported(row)) return {}
  let marks = migrationMarks([row, ...before])
  if (!bug) return marks
  let was = migrationMarks(before)
  // A person's later action belongs to the group, not to the imported samples.
  return Object.fromEntries(
    Object.entries(marks).filter(([name]) =>
      Object.hasOwn(was, name) && same(bug[name] ?? null, was[name])
    ),
  )
}
let windowStart = (row: Bundle): string => str(comp(row, 'error').window_start)

// An interval can cover many releases. The reporter's commit identifies the
// code that read the interval.
let eventRelease = (row: Bundle): string => windowStart(row) ? '' : release(row)

let past = (row: Bundle, bug: Bundle): boolean => {
  if (imported(row) || !bug.resolved) return false
  let resolved = comp(bug, 'resolved')
  let start = windowStart(row)
  return start
    ? Date.parse(start) >= Date.parse(str(resolved.live ?? resolved.at))
    : str(comp(row, 'error').at) > str(resolved.at)
}

/** A measured interval can reopen a bug when it starts at or after the fix
 * went live. Other occurrences must follow resolution and name a release the
 * group has not seen by then, if they name one. */
export let regresses = (row: Bundle, bug: Bundle, before: Bundle[]): boolean =>
  past(row, bug) &&
  !(eventRelease(row) &&
    before.some((old) => eventRelease(old) == eventRelease(row)))

/** Where frames place a bug: their top in-app symbol is its culprit, or
 * else the top in-app frame, or the top frame, its spot. */
let placed = (frames: Frame[]): Comp => {
  let culprit = frames.find((f) => f.app && f.symbol)?.symbol
  let top = frames.find((f) => f.app) ?? frames[0]
  return culprit ? { culprit, spot: null } : top
    ? {
      spot: `${stablePlace(top.file)}${top.line ? `:${top.line}` : ''}${
        top.function ? ` ${top.function}` : ''
      }`,
    }
    : {}
}

// What an occurrence adds to its bug's counters, `old` holding them.
let counts = (old: Comp, e: Comp): Comp => {
  let at = str(e.at), hits = Number(e.hits ?? 1)
  let last = str(old.last) > at ? str(old.last) : at
  return {
    first: str(old.first) && str(old.first) < at ? old.first : at,
    last,
    minutes: minutes(
      Date.parse(last),
      old.minutes,
      minuteHit(Date.parse(at), hits),
    ),
    hits: Number(old.hits ?? 0) + hits,
    days: kept(old.days as ByDay, hits, Date.parse(at) || Date.now()),
  }
}

// The session whose work opened the bug, the work it was doing, and what kind
// of work that was (`ci`: CI on main blamed the commit it landed): a new bug's
// first occurrence, or the occurrence that reopened it. An opening that names
// no session clears an earlier one's.
let whose = (during: Comp, before: boolean): Record<string, unknown> =>
  during.session
    ? {
      during: {
        session: during.session,
        entity: during.entity ?? null,
        kind: during.kind ?? null,
      },
    }
    : before
    ? { during: null }
    : {}

export let grouped = (
  row: Bundle,
  bug: Bundle | undefined,
  before: Bundle[],
): Bundle[] => {
  let e = comp(row, 'error')
  let x = comp(row, 'exception')
  let context = comp(row, 'during')
  let fault = faultOf(row)
  let reset = fault.startsWith('reset:')
  let app = str(context.app)
  let eid = bug?.entity.eid ?? bugEid(app, fault)
  let old = comp(bug, 'bug')
  let at = str(e.at)
  let frames = Array.isArray(x.frames) ? x.frames as Frame[] : []
  let back = !!bug && regresses(row, bug, before)
  let marks = inherited(row, bug, before)
  // A probe proves the path here and stops: its receipt, and no bug.
  if (row.probe) {
    return [{
      entity: row.entity,
      $was: { probe: { grouped: null } },
      probe: { grouped: new Date().toISOString() },
    }]
  }
  return [
    {
      // Only what grouping decides: the rest of the occurrence stands as
      // intake wrote it, so its write owes `error_frames` one run, not one
      // for each component it rewrote unchanged.
      entity: row.entity,
      $was: { error: { bug: null } },
      error: { ...e, fault, bug: eid },
      ...frames.length ? { exception: { frames } } : {},
    },
    {
      entity: { eid },
      $was: {
        bug: { hits: token(old.hits) },
        resolved: {
          at: token(comp(bug, 'resolved').at),
          live: token(comp(bug, 'resolved').live),
        },
        ...Object.fromEntries(
          Object.keys(marks).map((name) => [
            name,
            Object.fromEntries(
              ['at', 'by', 'via'].map((
                prop,
              ) => [prop, token(comp(bug, name)[prop])]),
            ),
          ]),
        ),
      },
      ...!bug || reset
        ? {
          doc: {
            title: reset
              ? `${str(x.type) || 'Error'}: ${fault.slice('reset:'.length)}`
              : title(row),
          },
        }
        : {},
      bug: {
        ...!bug
          ? {
            fault,
            ...(app ? { app } : {}),
            first: at,
            ...placed(frames),
          }
          : {},
        ...counts(old, e),
        ...(app && (e.tags as Comp | undefined)?.mirror
          ? { mirror: (e.tags as Comp).mirror }
          : {}),
      },
      ...marks,
      ...!bug || back ? whose(context, !!bug) : {},
      ...back
        ? {
          resolved: null,
          notified: null,
          regressed: {
            at: null,
            by: null,
            via: null,
            error: row.entity.eid,
            message: title(row) || null,
            commit: windowStart(row) ? null : e.commit ?? null,
          },
        }
        : {},
    },
  ]
}

// Grouping reads only what it decides by: of the occurrence, what its fault
// is made of, what grouping writes back and the marks an imported sample
// carries; of its bug, the counters it moves and when it was resolved, and
// its marks whole only for an imported sample.
let MARKS = ['archived', 'notified', 'resolved']
let ITS = [
  'error',
  'exception',
  'during',
  'refusal',
  'probe',
  'unanswered',
  ...MARKS,
]
let COUNTED = fields(
  'bug.hits',
  'bug.days',
  'bug.minutes',
  'bug.first',
  'bug.last',
  'bug.culprit',
  'bug.spot',
  'resolved.at',
  'resolved.live',
)

/** The bug an occurrence joins, as grouping reads it. */
let joined = (
  g: Desk,
  row: Bundle,
  fault: string,
  app: string,
): Bundle | undefined | Promise<Bundle | undefined> =>
  after(
    g.read(and(
      eq('bug.fault', fault),
      app ? eq('bug.app', app) : absent('bug.app'),
      COUNTED,
    )),
    ([bug]) =>
      bug && imported(row)
        ? after(g.get([bug.entity.eid], MARKS), ([marks]) => ({
          ...bug,
          ...marks,
        }))
        : bug,
  )

/** The earlier occurrences grouping decides by, and only as many as decide:
 * an imported sample weighs every one's marks, and any other occurrence
 * asks, only when it comes after its bug's resolution, for one that shares
 * its release. */
let earlier = (
  g: Desk,
  row: Bundle,
  bug: Bundle | undefined,
): Bundle[] | Promise<Bundle[]> => {
  if (!bug) return []
  let of = eq('error.bug', bug.entity.eid)
  if (imported(row)) return g.read(and(of, ...MARKS.map((m) => want(m))))
  if (!past(row, bug) || !eventRelease(row)) return []
  return sharing(g, bug, row)
}

/** One occurrence of a bug from before its resolution that shares this one's
 * release, if any is kept. */
let sharing = (g: Desk, bug: Bundle, row: Bundle) => {
  let e = comp(row, 'error')
  return g.read(and(
    eq('error.bug', bug.entity.eid),
    le('error.at', str(comp(bug, 'resolved').at)),
    absent('error.window_start'),
    ...e.commit
      ? [eq('error.commit', str(e.commit))]
      : [absent('error.commit'), eq('error.version', Number(e.version))],
    fields('error.commit', 'error.version'),
    limit(1),
  ))
}

/** How many occurrences a bug keeps, besides the first of each release. */
export let RETAIN = 100
// How long a probe's receipt is kept for its sender to read.
let PROBE_KEPT = 60 * 60 * 1000
/** The deletes of the probes whose receipts their senders have had an hour to
 * read: each probe's grouping clears the ones before it, so they never pile
 * up. A delete says what it was by its guard. */
let spent = (g: Desk): Bundle[] | Promise<Bundle[]> =>
  after(
    g.read(and(
      lt('probe.grouped', new Date(Date.now() - PROBE_KEPT).toISOString()),
      fields('probe.grouped'),
    )),
    (rows) =>
      rows.map((b) => ({
        entity: b.entity,
        $delete: true,
        $was: { probe: { grouped: token(comp(b, 'probe').grouped) } },
      })),
  )

/** Whether an occurrence is a warning: a failure near its line, such as a
 * press a little past its budget. It files under no bug unless it is a
 * service's silence that {@link lasts} or an outage (./upstream.ts
 * `persisting`), and the digest's chart counts it on
 * its day (./digest.ts `series`). */
let warning = (row: Bundle | undefined): boolean =>
  comp(row, 'error').level == 'warning'

/** How long a service may keep not answering before its warnings open a bug,
 * for a caller that does not call it through @yaks/outside. */
export let LASTING: number = 15 * 60_000
// The most warnings one look back reads.
let LOOK = 100
/** Whether the silence these warnings of one fault tell of has lasted: the
 * same fault, in any app, also arrived within {@link LASTING} before the
 * newest of them, and in the LASTING before that. The kept warnings are the
 * record, so nothing else is stored, and a silence that ended is forgotten
 * once its warnings are that old. Only an `Unsent` (@yaks/host/senders)
 * counts: a `ServFail` is a customer's own DNS, and a `Busy` is a call still
 * running. */
let lasts = async (g: Desk, rows: Bundle[]): Promise<boolean> => {
  if (comp(rows[0], 'exception').type != 'Unsent') return false
  let fault = faultOf(rows[0])
  let newest = Math.max(
    ...rows.map((r) => Date.parse(str(comp(r, 'error').at))),
  )
  if (!Number.isFinite(newest)) return false
  let ago = (n: number) => new Date(newest - n * LASTING).toISOString()
  let met = async (from: string, to: string) =>
    (await g.read(and(
      eq('error.level', 'warning'),
      ge('error.at', from),
      lt('error.at', to),
      eq('exception.type', 'Unsent'),
      want('error'),
      want('exception'),
      want('during'),
      order('-error.at'),
      limit(LOOK),
    ))).some((row) => faultOf(row) == fault)
  return await met(ago(2), ago(1)) && await met(ago(1), ago(0))
}
// The most faded warnings one grouping clears.
let FADED = 100
/** The deletes of the warnings older than the digest's chart, which no letter
 * counts again: each warning's grouping clears them, as a probe's clears the
 * spent receipts. */
let faded = (g: Desk, now = Date.now()): Bundle[] | Promise<Bundle[]> =>
  after(
    g.read(and(
      eq('error.level', 'warning'),
      lt('error.at', new Date(now - SPAN * 86_400_000).toISOString()),
      absent('error.bug'),
      fields('error.at'),
      limit(FADED),
    )),
    (rows) =>
      rows.map((b) => ({
        entity: b.entity,
        $delete: true,
        $was: { error: { at: token(comp(b, 'error').at) } },
      })),
  )

/** Where a host with no resolver says this occurrence puts its bug: its
 * grouping has the only frames there will be, so what reframing would write
 * goes with the count. A culprit, once named, stays. */
let shifted = (row: Bundle, bug: Bundle): Comp => {
  let frames = comp(row, 'exception').frames
  return Array.isArray(frames) && !resolverFailed(row) &&
      !comp(bug, 'bug').culprit
    ? placed(frames)
    : {}
}

// What a batch has decided so far: the bug as its occurrences so far leave
// it, the one patch that writes it, and those occurrences' receipts.
type Fold = {
  bug?: Bundle
  rollup?: Bundle
  marks: Bundle[]
  seen: Bundle[]
}

// One patch laid over an earlier one of the same bug, a component at a time.
let over = (was: Bundle, next: Bundle): Bundle =>
  Object.fromEntries(
    Object.entries({ ...was, ...next }).map(([name, value]) => [
      name,
      was[name] && value && name != 'entity'
        ? { ...was[name] as Comp, ...value as Comp }
        : value,
    ]),
  ) as Bundle

/** Occurrences of one fault, each decided as if those before it had landed,
 * written in one transaction: every receipt keeps its guard, and the bug is
 * guarded as it was read and written once. */
let fold = (
  g: Desk,
  rows: Bundle[],
  place: boolean,
): string | undefined | Promise<string | undefined> => {
  let [row] = rows
  let step = (f: Fold, row: Bundle): Fold | Promise<Fold> =>
    after(earlier(g, row, f.bug), (stored) => {
      let until = str(comp(f.bug, 'resolved').at)
      let before = [
        ...stored,
        ...f.seen.filter((b) => str(comp(b, 'error').at) <= until),
      ]
      let [mark, joins] = grouped(row, f.bug, before)
      let { $was, ...patch } = joins
      if (place && f.bug) {
        patch.bug = { ...patch.bug as Comp, ...shifted(row, f.bug) }
      }
      return {
        bug: over(f.bug ?? { entity: joins.entity }, patch),
        rollup: f.rollup ? over(f.rollup, patch) : { ...patch, $was },
        marks: [...f.marks, mark],
        seen: [...f.seen, row],
      }
    })
  return after(
    joined(g, row, faultOf(row), str(comp(row, 'during').app)),
    (bug) =>
      after(
        each<Bundle, Fold>(rows, { bug, marks: [], seen: [] }, step),
        ({ marks, rollup }) =>
          after(
            g.apply([...marks, rollup!], { trusted: true }),
            () => rollup!.entity.eid,
          ),
      ),
  )
}

/** Probes get their receipts and join no bug. */
let receipts = (g: Desk, rows: Bundle[]): undefined | Promise<undefined> =>
  after(spent(g), (gone) =>
    after(
      g.apply(
        [...rows.flatMap((row) => grouped(row, undefined, [])), ...gone],
        {
          trusted: true,
        },
      ),
      () => undefined,
    )) as undefined | Promise<undefined>

// What is grouped together: an app's occurrences of a fault. An imported
// sample weighs every other sample's marks, so it goes alone.
let together = (row: Bundle): string =>
  row.probe ? 'probe' : JSON.stringify([
    str(comp(row, 'during').app),
    faultOf(row),
    imported(row) ? row.entity.eid : '',
  ])

/** Group these occurrences, those of one fault in one transaction, in the
 * order given. Existing groups can have migrated eids. New groups have
 * deterministic ids; guarded counters serialize competing workers without
 * process-local locks. Contention rebases here, without spending the effect's
 * failure attempts: a batch that lost reads its receipts again and counts only
 * what is still ungrouped. A warning joins none, unless it tells of a silence
 * that {@link lasts} or an outage. `place` moves each bug to where its latest occurrence
 * broke, for a host that will not reframe them. Answers the bugs this call's
 * occurrences joined. */
export let groupAll = async (
  g: Desk,
  eids: string[],
  enrich: Enrich = enrichFrames(),
  place = false,
): Promise<string[]> => {
  let bugs = new Set<string>()
  let left = [...new Set(eids)]
  while (left.length) {
    let found = new Map(
      (await g.get(left, ITS)).map((row) => [row.entity.eid, row]),
    )
    let rows = left.flatMap((eid) => {
      let row = found.get(eid)
      return !row?.error || row.refusal || comp(row, 'error').bug ||
          comp(row, 'probe').grouped
        ? []
        : [row]
    })
    left = []
    // Lost to another writer: read again on the next turn of the loop.
    let landing = async <T>(rows: Bundle[], write: () => T) => {
      try {
        return await write()
      } catch (error) {
        if (!(error instanceof Stale)) throw error
        left.push(...rows.map((row) => row.entity.eid))
      }
    }
    let warnings = rows.filter(warning)
    if (warnings.length) {
      await landing(warnings, async () => {
        let gone = await faded(g)
        if (gone.length) await g.apply(gone, { trusted: true })
      })
    }
    let lasting: Bundle[] = []
    for (let batch of groupBy(warnings, faultOf).values()) {
      if (batch[0].unanswered) {
        lasting.push(
          ...await landing(batch, () => persisting(g, batch)) ?? [],
        )
      } else if (await lasts(g, batch)) lasting.push(...batch)
    }
    let full = await Promise.all(
      rows.filter((row) => !warning(row) || lasting.includes(row))
        .map((row) => enrich(row)),
    )
    for (let batch of groupBy(full, together).values()) {
      // Local reads and admission stay in one turn. Other processes still
      // compete through the guards.
      let bug = await landing(
        batch,
        () => batch[0].probe ? receipts(g, batch) : fold(g, batch, place),
      )
      if (bug) bugs.add(bug)
    }
  }
  return [...bugs]
}

/** Group one occurrence ({@link groupAll}). Answers the bug it joined, if
 * this call grouped it. */
export let group = async (
  g: Desk,
  eid: string,
  enrich?: Enrich,
): Promise<string | undefined> => (await groupAll(g, [eid], enrich))[0]

/** Newest hundred, plus the first occurrence of each release and the newest
 * of each owner whose stopped work it names (`rerunOf`), which its bug's
 * resolution hands back (./effects.ts `settle`). */
export let retained = (rows: Bundle[], count = RETAIN): Set<string> => {
  let sorted = [...rows].sort((a, b) =>
    str(comp(a, 'error').at).localeCompare(str(comp(b, 'error').at)) ||
    a.entity.eid.localeCompare(b.entity.eid)
  )
  let keep = new Set(sorted.slice(-count).map((b) => b.entity.eid))
  let seen = new Set<string>()
  for (let row of sorted) {
    let key = release(row)
    if (!key || seen.has(key)) continue
    seen.add(key)
    keep.add(row.entity.eid)
  }
  let owners = new Map<string, string>()
  for (let row of sorted) {
    let owner = rerunOf(row)
    if (owner) owners.set(owner, row.entity.eid)
  }
  for (let eid of owners.values()) keep.add(eid)
  return keep
}

/** Deletes the occurrences of a bug that retention no longer keeps, reading
 * only each one's time and release, and none while the bug's hits, which
 * count every occurrence it ever grouped, are within the newest it keeps. */
export let trim = async (
  g: Desk,
  bug: string,
  count = RETAIN,
): Promise<void> => {
  let [held] = await g.read(
    and(eq('entity.eid', bug), present('bug'), fields('bug.hits')),
  )
  let hits = comp(held, 'bug').hits
  if (typeof hits == 'number' && hits <= count) return
  let rows = await g.read(and(
    eq('error.bug', bug),
    fields('error.at', 'error.commit', 'error.version', 'error.tags'),
  ))
  let keep = retained(rows, count)
  let gone = rows.filter((b) => !keep.has(b.entity.eid))
  if (gone.length) {
    await g.apply(
      gone.map((b) => ({
        entity: b.entity,
        $delete: true,
      })),
      { trusted: true },
    )
  }
}

// Whether an occurrence is a frame resolver's own failure.
let resolverFailed = (row: Bundle): boolean => {
  let tags = comp(row, 'error').tags
  return !!tags && typeof tags == 'object' &&
    'handler' in tags && tags.handler == 'error_frames'
}

/** A frame resolver's own failure remains grouped text, not another catalog job.
 * Reporting still records terminal failures; it cannot feed enrichment itself. */
export let frameable = (row: Bundle | undefined): row is Bundle =>
  !!row?.error && !!row.exception && !!comp(row, 'error').bug &&
  !resolverFailed(row)

// What reframing reads of an occurrence: the frames, and what they come from.
let FRAMED = ['error', 'exception']
let inputs = (row: Bundle) => ({
  error: { commit: token(comp(row, 'error').commit) },
  exception: {
    stack: token(comp(row, 'exception').stack),
    frames: token(comp(row, 'exception').frames),
  },
})

/** Catalog awaits cannot freeze the group or the source. Re-read both before
 * committing and keep guards through admission; contention never recounts. */
export let reframe = async (
  g: Desk,
  eid: string,
  enrich: Enrich,
): Promise<void> => {
  for (let tries = 0; tries < 3; tries++) {
    let [source] = await g.get([eid], FRAMED)
    if (!frameable(source)) return
    let full = await enrich(source)
    let frames = comp(full, 'exception').frames
    if (!Array.isArray(frames)) return
    let [row] = await g.get([eid], FRAMED)
    if (!frameable(row)) return
    if (JSON.stringify(inputs(source)) != JSON.stringify(inputs(row))) continue
    let bug = str(comp(row, 'error').bug)
    let patch: Bundle[] = [{
      entity: row.entity,
      $was: {
        ...inputs(row),
        error: { ...inputs(row).error, bug: token(bug) },
      },
      exception: { frames },
    }]
    let place = placed(frames)
    let [known] = await g.read(and(
      eq('entity.eid', bug),
      present('bug'),
      fields('bug.culprit', 'bug.spot'),
    ))
    let held = comp(known, 'bug')
    // A culprit, once named, stays; a spot is written only where it moved.
    if (
      known && !held.culprit &&
      (place.culprit || (place.spot && place.spot != held.spot))
    ) {
      patch.push({
        entity: { eid: bug },
        $was: {
          bug: { culprit: token(held.culprit), spot: token(held.spot) },
        },
        bug: place,
      })
    }
    // A repeated request mostly finds what is already written.
    let same = JSON.stringify(frames) ==
      JSON.stringify(comp(row, 'exception').frames)
    if (same && patch.length == 1) return
    try {
      await g.apply(patch, { trusted: true })
      return
    } catch (error) {
      if (!(error instanceof Stale)) throw error
    }
  }
  throw Object.assign(new Error('frame inputs kept moving'), { retry: {} })
}
