// What a restored platform owed at its cut, settled before it starts. The
// source ran on after the cut, so a letter, payment or model call still owed
// here may already have gone out: nothing is run again from its row alone.
// Each thing owed is listed with the patches that settle it, for an owner to
// read against the providers' receipts before they are applied. Nothing here
// runs an effect or arms an alarm.
import type { Bundle, Comp, Graph } from '@yaks/graph'
import type { StoreAddress } from '@yaks/platform/restore'
import { line } from '@yaks/query'
import { OPEN, READY, results } from '@yaks/tools/result'
import { cadence, due, next, soonest, wakeOf } from '@yaks/wake'
import { remakeRow } from './release-remake.ts'

/** One thing a store still owed. */
export type Owed = {
  kind: 'effect' | 'call' | 'wake'
  eid: string
  /** the effect's handler, the call's tool, or the wake's note */
  what: string
  /** the entity it was about */
  target?: string
  /** when it was owed, or due */
  at?: string
  /** the attempts begun by the cut; with none, it may still have run since */
  attempts?: number
  /** the patches that settle it */
  settle: Bundle[]
}

/** The stores of one staged platform, each by its graph. */
export type StagedGraphs = Iterable<readonly [StoreAddress, Graph]>

export let UNSENT =
  'This was still owed when the backup this platform was restored from was ' +
  'made, and may have run since. Check before running it again.'

let comp = (row: Bundle, name: string) => row[name] as Comp | undefined
let said = (value: unknown) => typeof value == 'string' ? value : undefined
let iso = (at: number) => new Date(at).toISOString()

// A run left failed keeps its record, and effect_retry can run it once
// someone has checked that it never ran.
let effects = async (g: Graph): Promise<Owed[]> =>
  g.vocab.comp('effect')
    ? (await g.read(line`.effect.state=pending`)).map((row) => {
      let run = comp(row, 'effect')!
      return {
        kind: 'effect',
        eid: row.entity.eid,
        what: String(run.handler),
        target: said(run.target),
        at: said(run.at),
        attempts: Number(run.attempts ?? 0),
        settle: [{
          entity: { eid: row.entity.eid },
          effect: {
            state: 'failed',
            error: UNSENT,
            next: null,
            waiting: null,
            lease_owner: null,
            lease_token: null,
            lease_expiry: null,
            resource: null,
          },
        }],
      }
    })
    : []

// A call claimed at the cut, or whose run was still owed, answers that it was
// cut off, so the conversation waiting on it can go on.
let calls = async (
  g: Graph,
  runs: readonly Owed[],
  at: number,
): Promise<Owed[]> => {
  if (!g.vocab.comp('execution')) return []
  let { ending } = results(g.vocab, () => at)
  let waiting = runs.flatMap(({ what, target }) =>
    what == READY && target ? [target] : []
  )
  let rows = new Map(
    [...await g.read(OPEN), ...waiting.length ? await g.get(waiting) : []]
      .map((row) => [row.entity.eid, row]),
  )
  let open = (await g.get([...rows.keys()])).filter((row) =>
    row.call && !row.returned && !row.interrupted
  )
  return open.map((call) => {
    let fault: Bundle = {
      entity: { eid: '$fault' },
      content: { body: UNSENT },
      output: { source: call.entity.eid },
      ...g.vocab.comp('notice') ? { notice: {} } : {},
    }
    return {
      kind: 'call',
      eid: call.entity.eid,
      what: String(comp(call, 'call')!.to),
      settle: [
        fault,
        ...ending(
          call,
          undefined,
          'interrupted',
          [fault],
          call.execution ? 'running' : null,
        ),
      ],
    }
  })
}

// A wake whose time passed while the source still ran has fired there. One
// that recurs moves to its next time; one that doesn't is cleared.
let wakes = async (g: Graph, through: number): Promise<Owed[]> => {
  if (!g.vocab.comp('wake')) return []
  let owed: Owed[] = []
  for (let row of await due(g, through)) {
    let wake = wakeOf(row)!
    let every = await cadence(g, wake, through) ?? wake.every
    owed.push({
      kind: 'wake',
      eid: row.entity.eid,
      what: wake.note ?? '',
      target: said(wake.target),
      at: said(wake.at),
      settle: [{
        entity: { eid: row.entity.eid },
        wake: { at: next({ ...wake, every }, through) },
      }],
    })
  }
  return owed
}

/** What one store owes: its pending effect runs, the calls left open, and the
 * wakes due by `through`, when the source is known to have stopped. */
export let owedIn = async (g: Graph, through: number): Promise<Owed[]> => {
  let runs = await effects(g)
  return [...runs, ...await calls(g, runs, through), ...await wakes(g, through)]
}

/** Everything a staged platform owes, by store. Changes nothing. */
export let owedAcross = async (
  stores: StagedGraphs,
  through: number,
): Promise<Map<StoreAddress, Owed[]>> => {
  let all = new Map<StoreAddress, Owed[]>()
  for (let [address, g] of stores) {
    let owed = await owedIn(g, through)
    if (owed.length) all.set(address, owed)
  }
  return all
}

// What named the source account: each app's worker is made again from its
// release, and each database, bucket or index it binds is found or made again
// by name. A deploy under way at the cut ended with the source. A store copied
// after the directory may hold eids the filter named here lacks, so none is
// named until the store tells its next one (./eid-filter.ts).
let rehomed = async (g: Graph, at: number): Promise<Bundle[]> => {
  let apps = await g.read(line`.app&?trashed&?eids`)
  let bindings = await g.read(line`.binding`)
  return [
    ...apps.flatMap((row): Bundle[] => {
      let app = comp(row, 'app')!, { eid } = row.entity
      return [
        ...app.fence ? [{ entity: { eid }, app: { fence: null } }] : [],
        ...row.eids ? [{ entity: { eid }, eids: null }] : [],
        ...said(app.source) && app.version && app.worker !== '' && !row.trashed
          ? [remakeRow(
            { app: eid, source: app.source as string, lost: true },
            iso(at),
          )]
          : [],
      ]
    }),
    ...bindings.map(({ entity: { eid } }) => ({
      entity: { eid },
      binding: { id: '' },
    })),
  ]
}

/** Settle what `owed` lists, then ready the directory for its new account.
 * No alarm is armed: the directory is told when each store's next wake is due,
 * and its hourly check (./store-alarm.ts) has the store arm it then. */
export let settleAcross = async (
  stores: StagedGraphs,
  owed: ReadonlyMap<StoreAddress, readonly Owed[]>,
  now: number,
): Promise<void> => {
  let directory: Graph | undefined
  let alarms: Bundle[] = []
  for (let [address, g] of stores) {
    for (let { settle } of owed.get(address) ?? []) {
      await g.apply(settle, { trusted: true })
    }
    if (address.kind == 'directory') directory = g
    let eid = address.kind == 'operator'
      ? address.space
      : address.kind == 'app'
      ? address.app
      : undefined
    if (!eid || !g.vocab.comp('wake')) continue
    let at = await soonest(g, now)
    alarms.push({
      entity: { eid },
      store_alarm: { at: at == null ? null : iso(at) },
    })
  }
  if (!directory) throw new Error('a staged platform has no directory')
  for (let row of [...alarms, ...await rehomed(directory, now)]) {
    await directory.apply([row], { trusted: true })
  }
}
