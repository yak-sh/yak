// T-11286: drop the writer spans of components the journal keeps no history of
// (`journal: false` in the config's composed vocabulary, what @yaks/provenance's
// `journaled` attributes nothing for).
//
//   deno run -A bin/authorship-trim.ts <config> <originals.jsonl>
//     counts what would change, and writes nothing
//   ... --write     trims, appending each row's original to the file first
//   ... --restore   puts the saved originals back, on rows nobody wrote since
//
// A row loses its `authorship` when no span is left, and its stamps answer for
// it. `authors()` may stop naming only a process with no actor, which is an
// instrument and which a new row of these components does not record either. A
// row that would lose an actor or a session, or whose stamps would name an actor
// its spans never did, stays as it is.
import { compose } from '@yaks/cli/host'
import { same } from '@yaks/fp'
import { line } from '@yaks/query'
import type { Bundle } from '@yaks/graph'
import { authors, type Fields } from '@yaks/provenance/authorship'
import { read } from '../packages/cli/config.ts'

let [config, saved, mode] = Deno.args
if (!config || !saved || ![undefined, '--write', '--restore'].includes(mode)) {
  throw new Error('usage: <config> <originals.jsonl> [--write | --restore]')
}

type Saved = { eid: string; before: Fields; after: Fields | null }
// Rows a transaction takes. Between two, the script rests as long as the last
// one ran (at least PAUSE ms), so other writers and the checkpoint get turns.
let WINDOW = 50, PAUSE = 50, SLOW = 1000
// The limit can be lowered for a rehearsal, never raised for a live run.
let LOCK_LIMIT = Math.min(
  2000,
  Number(Deno.env.get('TRIM_LOCK_LIMIT_MS') ?? 2000),
)
let MAX_WINDOWS = Number(Deno.env.get('TRIM_MAX_WINDOWS') ?? Infinity)
if (!Number.isFinite(LOCK_LIMIT) || LOCK_LIMIT < 0 || !(MAX_WINDOWS > 0)) {
  throw new Error('Invalid lock limit or window count')
}

let host = await compose(read(config), ['graph'])
let keeps = (comp: string) => host.vocab.comp(comp)?.journal !== false
let fieldsOf = (row: Bundle) =>
  (row.authorship as { fields?: Fields } | undefined)?.fields
let writers = (row: Bundle) =>
  new Set(authors(row).map(({ by, via }) => JSON.stringify([by, via])))

// Whether a writer is a process and no one more: no actor, and no session.
let processes = new Map<string, boolean>()
let instrument = ({ by, via }: { by?: string; via?: string }) => {
  if (by || !via) return false
  let is = processes.get(via)
  if (is === undefined) {
    let [row] = host.storage.get([via], ['process', 'session']) as Bundle[]
    processes.set(via, is = !!row?.process && !row.session)
  }
  return is
}

// What a row's spans become: `null` to remove them all, `held` when that would
// lose a writer, nothing when none are on an exempt component.
let trimmed = (row: Bundle) => {
  let fields = fieldsOf(row)
  if (!fields) return
  let all = Object.entries(fields)
  let kept = all.filter(([key]) => keeps(JSON.parse(key)[0]))
  if (all.length && kept.length == all.length) return
  let next = kept.some(([, spans]) => spans.length)
    ? Object.fromEntries(kept)
    : null
  let before = writers(row)
  let now = writers({
    ...row,
    authorship: next ? { fields: next } : undefined,
  })
  let lost = [...before].filter((w) => !now.has(w)).map((w) => {
    let [by, via] = JSON.parse(w)
    return { by: by ?? undefined, via: via ?? undefined }
  })
  let actors = new Set(authors(row).map((a) => a.by))
  let named = [...now].some((w) => {
    let [by] = JSON.parse(w)
    return by != null && !actors.has(by)
  })
  if (!lost.every(instrument) || named) return 'held' as const
  return {
    fields: next,
    drops: lost.length > 0,
    gains: [...now].some((w) => !before.has(w)),
  }
}

let tally = {
  rows: 0,
  trimmed: 0,
  removed: 0,
  dropAProcess: 0,
  gainAStamp: 0,
  held: 0,
  restored: 0,
  changedSince: 0,
  charsBefore: 0,
  charsAfter: 0,
}
let times: number[] = []
let slow: Record<string, number>[] = []

// One transaction: the rows as they stand under the write lock, and their patch.
let window = async (
  eids: string[],
  patch: (rows: Bundle[]) => Bundle[],
) => {
  let rows = (tx: { get: typeof host.storage.get }) =>
    tx.get(eids, ['authorship', 'created', 'updated']) as Bundle[]
  if (!mode) return void patch(rows(host.storage))
  // Read once before the lock, so the pages it needs are not fetched under it.
  rows(host.storage)
  let began = performance.now(), locked = 0, read = 0, wrote = 0
  await host.storage.tx((tx) => {
    locked = performance.now()
    let found = rows(tx as never)
    read = performance.now()
    let out = patch(found)
    if (out.length) tx.book!(out)
    wrote = performance.now()
  })
  let done = performance.now(), ms = done - locked
  times.push(ms)
  if (done - began > SLOW) {
    slow.push({
      window: times.length,
      enter: Math.round(locked - began),
      read: Math.round(read - locked),
      patch: Math.round(wrote - read),
      commit: Math.round(done - wrote),
    })
  }
  if (ms > LOCK_LIMIT) {
    throw new Error(
      `Stopped: write lock ${ms.toFixed(1)} ms exceeded ${LOCK_LIMIT} ms`,
    )
  }
  await new Promise((next) => setTimeout(next, Math.max(PAUSE, ms)))
}

let trim = (rows: Bundle[]) => {
  let originals: Saved[] = []
  let out = rows.flatMap((row): Bundle[] => {
    let before = fieldsOf(row)
    if (!before) return []
    tally.rows++
    let chars = JSON.stringify(before).length
    tally.charsBefore += chars
    let next = trimmed(row)
    if (!next || next == 'held') {
      if (next) tally.held++
      tally.charsAfter += chars
      return []
    }
    let { fields, drops, gains } = next
    if (drops) tally.dropAProcess++
    if (gains) tally.gainAStamp++
    if (fields) {
      tally.trimmed++
      tally.charsAfter += JSON.stringify(fields).length
    } else {
      tally.removed++
    }
    originals.push({ eid: row.entity.eid, before, after: fields })
    let authorship = fields ? { fields } : null
    return [{ entity: { eid: row.entity.eid }, authorship } as Bundle]
  })
  if (mode && originals.length) {
    let lines = originals.map((o) => JSON.stringify(o) + '\n').join('')
    Deno.writeTextFileSync(saved, lines, { append: true })
  }
  return out
}

let restore = (held: Map<string, Saved>) => (rows: Bundle[]) =>
  rows.flatMap((row): Bundle[] => {
    let { eid } = row.entity
    let was = held.get(eid)!
    let now = fieldsOf(row) ?? null
    if (same(now, was.before)) return []
    if (!same(now, was.after)) return (tally.changedSince++, [])
    tally.restored++
    return [{ entity: { eid }, authorship: { fields: was.before } } as Bundle]
  })

try {
  if (mode == '--restore') {
    // The first original a row was saved with is the one to put back.
    let held = new Map<string, Saved>()
    for (let line of Deno.readTextFileSync(saved).split('\n')) {
      if (!line) continue
      let row = JSON.parse(line) as Saved
      if (!held.has(row.eid)) held.set(row.eid, row)
    }
    let eids = [...held.keys()]
    for (let i = 0; i < eids.length; i += WINDOW) {
      if (times.length >= MAX_WINDOWS) break
      await window(eids.slice(i, i + WINDOW), restore(held))
    }
  } else {
    let eids: string[] = []
    let query = line`.authorship&.fields=entity&.limit=5000`
    while (true) {
      let page = await host.graph.read(query)
      eids.push(...page.map((b) => b.entity.eid))
      if (page.length < 5000) break
      let last = page.at(-1)!.entity.eid
      query = line`.authorship&.fields=entity&.limit=5000&.after=${last}`
    }
    for (let i = 0; i < eids.length; i += WINDOW) {
      if (mode && times.length >= MAX_WINDOWS) break
      await window(eids.slice(i, i + WINDOW), trim)
    }
  }
} finally {
  times.sort((a, b) => a - b)
  console.log(JSON.stringify({
    mode: mode ?? 'count',
    ...tally,
    windows: times.length,
    medianMs: Math.round(times[times.length >> 1] ?? 0),
    maxMs: Math.round(times.at(-1) ?? 0),
    over1s: slow.length,
    over5s: slow.filter((w) => w.read + w.patch + w.commit > 5000).length,
    slowest: slow.sort((a, b) =>
      b.read + b.patch + b.commit - a.read - a.patch - a.commit
    ).slice(0, 6),
  }))
  await host.close()
}
