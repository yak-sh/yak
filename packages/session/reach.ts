// What a step reads of a transcript. A status, a runner step and a tool
// snapshot each decide from the newest part of a transcript and the few older
// entries that part names; reading all of it made a step cost more with every
// line the transcript had ever held (T-128248).
//
// `reach` reads newest first, a page at a time, and stops at the oldest seq
// any of those decisions still looks at: the newest ask and the boundary it
// was sent from, the turns a retry counts back through, the last stop, and for
// a model turn the summary a checkpoint left and everything after the line it
// replaced, the lines after the newest answered ask where its model continues
// from it (`anchored`), or the lines a finite `sending.window` sends. Beyond
// that edge it
// adds only the entries those name (a call a result answers, the ask a line
// came from, the newest `using` and `sending`, the prompts a checkpoint
// retains), each by one query. A tool that asks for the turn its call came from
// (./react.ts `ToolContext.entries`) is given those prompts, `using` and
// `sending`, down to where a status stops: a call sends no window, so it never
// reads one. Nor does a model
// turn where none is owed: a transcript running its calls, settled, stopped
// or failed is sent nothing, so its turn reads what a tool call's does, and
// only a pending one reads on to its window. What it returns answers every
// function of ./state.ts and ./compact.ts the step asks as the whole
// transcript would; ./reach_test.ts holds the two together.
//
// Those lookups beyond the edge are remembered, so a step costs the lines
// appended since the last, not the transcript's length. A line is appended at
// the next seq (./append.ts), and what each lookup selects changes only by a
// line appended (a call, the result answering it, a stop, a checkpoint) or by
// the lines it found: the next reading asks only those and the lines appended
// since, each by name. A lookup on a transcript whose newest lines were
// deleted, which may append at those seqs again, or that more lines landed on
// than a lookup asks for by name, reads it whole. A mark set on an older line
// (`provisional` on an ask) is read each time.
//
// The lines below every one a decision reads (the newest ask, the newest
// answered one, the turns a retry counts) are what a model is sent and what a
// status looks over for their shapes: an ask, a call, its result. They are read
// without their lifecycles, an ask's `attempt` and a call's `execution`, which
// nothing decides by there and which a store derives again on every read
// (`attempt.state`, `execution.state`). An open call, a provisional ask and
// what the newest lines name are read whole by their own lookups, and those
// readings stand over the line's. The lines a reading reached below its pages
// are remembered too, as the lookups are: while the newest line it read stands
// where it was, the next reading asks them again by name, in one get the store
// answers from memory, and reads them by query again once one is no longer
// the line it was or holds other components.
//
// No page reads a result's `value` either: what a tool answered as data,
// which can hold a page's screenshot or another search's whole rows, megabytes
// a result, while a model is sent its words. A turn held every one it reached
// at once, and a Builder stepping several such transcripts ran out of memory
// (T-1786). A page reads `result` without it, and a model's view of a result
// reads its value by name where it needs it (@yaks/context `outputView`).
//
// No page reads a line's `sending`. An ask once recorded the instructions it
// sent as text, tens of kilobytes the same from one ask to the next, and a
// model turn's reading held one copy an ask: a Builder stepping a handful of
// long transcripts at once ran out of memory (T-1572). An ask now names them
// (./told.ts), and an ask written before keeps its text until it is moved. A
// step reads what was sent of the newest ask, the ask still in flight and each
// ask an open call came from, and what is in force (`aspect`); those are read
// by name.
//
// Nor does a reading bring a line's `authorship`, the spans saying who wrote
// each of its words (@yaks/provenance): nothing a step decides or sends reads
// it, and one turn loaded 8 MB of it for 1,282 lines just before its Builder
// ran out of memory (bug 00881102). Nor the provider's evidence for an ask,
// `model_result`: a whole second copy of each reply, kept so an answer can be
// recovered, which its recovery reads by name (@yaks/model `modelResults`).
//
// A fork reads through its segments (./window.ts): the parent up to the
// anchor, then its own. A pending transcript with no checkpoint, no anchor and
// no window is its own context, so its turn reads it all: the model is sent
// all of it too. Entries without a `seq` belong to the oldest end and are reached when
// the reading is.

import { tablesOf } from '@yaks/archetype/sets'
import type { Bundle, Comp, Eid, Graph, Row } from '@yaks/graph'
import { type Built, line, sub } from '@yaks/query'
import { given } from './answer.ts'
import { stoppedNotice } from './claude-control.ts'
import { askingOf, lines } from './compact.ts'
import { checkpointOf } from './pruning.ts'
import { ASK, CALL, CONTENT, ENTRY, OUTPUT, RESULT, USING } from './native.ts'
import {
  attemptState,
  kinded,
  kindOf,
  type Marks,
  marksOf,
  newestAsk,
  openCalls,
  ordered,
  outranking,
  RETRIES,
  sendingBefore,
  seqOf,
  statusOf,
  textOf,
  type TranscriptStatus,
  UNFINISHED,
  usingBefore,
} from './state.ts'
import { silent } from './turn.ts'
import { past, type Segment, transcriptSegments, within } from './window.ts'

const SENDING = 'sending'
const PROGRESS = 'tool_progress'
// What no reading of a transcript brings.
const UNREAD = ['authorship', 'model_result']
// What the lines below a decision's are read without.
const LIFECYCLES = ['attempt', 'execution']
const FIRST = 64
// The most lines appended since a lookup that it asks for by name; past them
// (an import, a run another process wrote) it reads the transcript whole.
const SINCE = 256

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

export type Reach = {
  /** read prose too: the lines a model is sent, their bodies in hand */
  bodies?: boolean
  /** a model turn: its context (checkpoint, prompts, window) is reached too,
   * where the transcript owes one (it is pending); elsewhere what `call`
   * reaches */
  turn?: boolean
  /** with `turn`: read the turn's context (checkpoint, prompts, window)
   * whatever the transcript's status, as a new thread given the conversation
   * so far is sent it (@yaks/spawn `conversation`) */
  owed?: boolean
  /** a tool call: what a tool reads of the turn it came from (the prompts a
   * transcript keeps whole, the model selection and `sending` in force), but
   * not the window that turn sent */
  call?: boolean
  /** the components to read of each entry; every one but prose by default */
  comps?: string[]
  /** whether the model that answered an ask can continue from it
   * (@yaks/model `Model.anchor`): a model turn after such an ask is sent only
   * what followed it, so its reading stops there */
  anchored?: (ask: Bundle) => boolean | Promise<boolean>
}

// One reading: the chain of segments and what of each entry it brings.
type Read = {
  g: Graph
  segs: Segment[]
  names?: string[]
  /** read `result` without its `value` */
  valueless?: boolean
  fields: Built
  found: Map<string, Promise<Bundle | undefined>>
  shapes: Map<string, string[]>
  /** the lines of a segment it looked at, by the query naming them */
  lines: Map<string, Promise<Line[]>>
}

type Line = { eid: Eid; seq: number }

// What a lookup found in a segment, and the line it was true through.
type Known = Line & { found: Eid[] }

const KEPT = 1024
let memories = new WeakMap<Graph, Map<string, Known>>()

// The components each archetype holds, by its eid, as the graph names them.
// An archetype is named by the components it holds (@yaks/archetype), so what
// one says never changes, and every reading of a graph shares what any has
// read.
let shaped = new WeakMap<Graph, Map<string, string[]>>()
let shapesOf = (g: Graph) => {
  let held = shaped.get(g)
  if (!held || held.size > KEPT) shaped.set(g, held = new Map())
  return held
}

// Learn the components of each archetype among `keys` that `shapes` lacks, by
// name: a descriptor names them by identity (@yaks/archetype `tablesOf`).
let learn = async (g: Graph, shapes: Map<string, string[]>, keys: Eid[]) => {
  let missing = keys.filter((key) => !shapes.has(key))
  if (!missing.length) return
  for (let b of await g.get(missing, ['archetype'])) {
    let text = comp(b, 'archetype')?.tables
    if (typeof text == 'string') {
      shapes.set(b.entity.eid, tablesOf(text, g.vocab))
    }
  }
}

let chain = async (g: Graph, session: Eid, o: Reach): Promise<Read> => {
  let names = o.bodies
    ? o.comps ? [...new Set([...o.comps, CONTENT])] : undefined
    // A runner needs private execution pins too; `comps` is only the
    // wire-writable component list and omits inference recovery authority.
    : o.comps ??
      g.vocab.all.filter((n) =>
        n != CONTENT && n != 'session' && !UNREAD.includes(n)
      )
  return {
    g,
    segs: await transcriptSegments(g, session),
    names,
    fields: names
      ? names.reduce<Built>(
        (q, n, i) => i ? line`${sub(q)}&?${n}` : line`?${n}`,
        line``,
      )
      : line`*`,
    found: new Map(),
    shapes: shapesOf(g),
    lines: new Map(),
  }
}

// Select identities separately, then gather the components actually present.
// Projecting every optional component forces a scalar read for each declared
// component, even though an entry carries only a handful of them. Several
// queries' entities are gathered at once; a query asked of named entities
// alone carries them beside it.
type Ask = Built | { q: Built; eids: Eid[] }
let selected = async (r: Read, ...asks: Ask[]): Promise<Bundle[]> => {
  let fields = r.g.vocab.comp('archetype')
    ? line`&.fields=entity.eid,entity.archetype`
    : line`&.fields=entity.eid`
  let owners = []
  for (let a of asks) {
    owners.push(
      ...typeof a == 'string'
        ? await r.g.rows(line`${sub(a)}${sub(fields)}`)
        : await r.g.rows(line`${sub(a.q)}${sub(fields)}`, { eids: a.eids }),
    )
  }
  return await gathered(r, owners)
}

// The entities of `owners`, rows naming each one's eid and archetype, holding
// the components of `r.names` their archetypes hold.
// A page's lines (`r.valueless`) hold `result` without its value: read by
// query, or as a reading before found it (`results`), since a result's call
// and time are kept as it landed.
let gathered = async (
  r: Read,
  owners: Row[],
  results?: Map<Eid, Comp>,
): Promise<Bundle[]> => {
  let ids = owners.map((b) => String(b['entity.eid']))
  if (!ids.length) return []
  let names = r.names
  if (names && r.g.vocab.comp('archetype')) {
    let keys = [...new Set(owners.map((b) => b['entity.archetype']))]
    if (!keys.includes(undefined)) {
      await learn(r.g, r.shapes, keys.map(String))
      if (keys.every((key) => r.shapes.has(String(key)))) {
        let present = new Set(
          keys.flatMap((key) => r.shapes.get(String(key))!),
        )
        names = names.filter((n) => present.has(n))
      }
    }
  }
  let light = r.valueless && names?.includes(RESULT)
  if (light) names = names!.filter((n) => n != RESULT)
  let rows = new Map((await r.g.get(ids, names)).map((b) => [b.entity.eid, b]))
  if (light) {
    let asked: Eid[] = []
    for (let [id, b] of rows) {
      let held = results?.get(id)
      if (held) b[RESULT] = { ...held }
      else if (
        r.shapes.get(String(b.entity.archetype))?.includes(RESULT) ?? true
      ) asked.push(id)
    }
    for (let b of await valueless(r.g, asked)) {
      let row = rows.get(b.entity.eid)
      if (row) row[RESULT] = b[RESULT]
    }
  }
  return ids.flatMap((id) => rows.get(id) ?? [])
}

// The results among `ids`, each carrying every property of `result` but its
// value.
let valueless = async (g: Graph, ids: Eid[]) =>
  !ids.length ? [] : await g.read(
    line`.${RESULT}&.fields=${[
      'entity.eid',
      ...g.vocab.props(RESULT).filter((p) => p != 'value').map((p) =>
        `${RESULT}.${p}`
      ),
    ]}`,
    { eids: ids },
  )

// A segment's lines a reading reached, newest first from the segment's newest,
// with their shapes, and the seq they were read down to.
type Shape = Line & { archetype: Eid; result?: Comp }
type Reached = { from: number; lines: Shape[] }
const WINDOWS = 64
let windows = new WeakMap<Graph, Map<string, Reached>>()

// The lines of `s` from `at` up and below `under`, as the last reading to reach
// them found them, asked again by name. While that reading's newest line is
// where it was, the segment holds its lines and those appended since, which a
// page has read. Each must still be the line it was, of the same shape; if one
// is not, or a line appended since lies below the pages, it is undefined.
let recalled = async (
  r: Read,
  s: Segment,
  at: number,
  under: number,
): Promise<Bundle[] | undefined> => {
  let known = windows.get(r.g)?.get(within(s))
  if (!known || at < known.from) return
  let edge = known.lines[0]
  let lines = await tail(r, s, edge.seq)
  let last = lines.at(-1)
  if (last?.eid != edge.eid || last.seq != edge.seq) return
  let range = (l: Line) => l.seq >= at && l.seq < under
  if (lines.slice(0, -1).some(range)) return
  let wanted = known.lines.filter(range)
  let found = await gathered(
    r,
    wanted.map((l) => ({
      'entity.eid': l.eid,
      'entity.archetype': l.archetype,
    })),
    new Map(wanted.flatMap((l) => l.result ? [[l.eid, l.result]] : [])),
  )
  let stands = found.length == wanted.length &&
    found.every((b, k) =>
      b.entity.eid == wanted[k].eid &&
      b.entity.archetype == wanted[k].archetype &&
      comp(b, ENTRY)?.session == s.session && seqOf(b) == wanted[k].seq
    )
  return stands ? found : undefined
}

// Older rows of the whole chain, `n` at a time, newest first, without what
// they sent or a result's value.
let pages = (r: Read) => {
  let { segs } = r
  let i = segs.length - 1, after = line``
  let without = (...gone: string[]): Read => ({
    ...r,
    names: (r.names ?? r.g.vocab.all).filter((n) => !gone.includes(n)),
    valueless: true,
  })
  let page = without(SENDING, ...UNREAD)
  let below = without(SENDING, ...UNREAD, ...LIFECYCLES)
  // What each segment was read down to, and its rows, newest first.
  let reached = segs.map(() => ({ from: Infinity, rows: [] as Bundle[] }))
  let took = (k: number, rows: Bundle[], from: number) => {
    reached[k].rows.push(...rows)
    reached[k].from = Math.min(reached[k].from, from)
  }
  let reaching = false
  return {
    get done() {
      return i < 0
    },
    next: async (n: number): Promise<Bundle[]> => {
      let got: Bundle[] = []
      while (i >= 0 && got.length < n) {
        let want = n - got.length
        let rows = await selected(
          page,
          line`${sub(within(segs[i]))}&.order=-entry.seq&.limit=${want}${
            sub(after)
          }`,
        )
        got.push(...rows)
        if (rows.length < want) {
          took(i, rows, -Infinity)
          i--
          after = line``
        } else {
          took(i, rows, seqOf(rows.at(-1)!))
          after = past(segs[i], rows.at(-1)!.entity.eid)
        }
      }
      return got
    },
    // Every row from `at` up that is still unread, a query for each segment
    // it spans: a segment is read whole when the one before it still holds
    // seqs at or above `at`, since the seqs of a segment all pass those before.
    // They lie below every line a decision reads, so without lifecycles, and
    // the lines a reading reached before are asked again by name.
    until: async (at: number): Promise<Bundle[]> => {
      reaching = true
      let got: Bundle[] = []
      while (i >= 0) {
        let s = segs[i], oldest = reached[i].rows.at(-1)
        let rows =
          await recalled(below, s, at, oldest ? seqOf(oldest) : Infinity) ??
            await selected(
              below,
              line`${sub(within(s))}&.entry.seq>=${at}&.order=-entry.seq${
                sub(after)
              }`,
            )
        got.push(...rows)
        took(i, rows, at)
        if (rows.length) after = line`&.after=${rows.at(-1)!.entity.eid}`
        if (i == 0 || segs[i - 1].through < at) break
        i--
        after = line``
      }
      return got
    },
    // What a reading that reached below its pages read of each segment, for
    // the next to ask again: lines of a seq and a known shape.
    keep: () => {
      if (!reaching || !r.g.vocab.comp('archetype')) return
      let kept = windows.get(r.g) ?? new Map<string, Reached>()
      windows.set(r.g, kept)
      reached.forEach(({ from, rows }, k) => {
        if (from == Infinity) return
        let key = within(segs[k])
        kept.delete(key)
        let lines = rows.map((b) => ({
          eid: b.entity.eid,
          seq: Number(comp(b, ENTRY)?.seq),
          archetype: String(b.entity.archetype ?? ''),
          ...b.result && !('value' in (b.result as Comp))
            ? { result: b.result as Comp }
            : {},
        }))
        if (
          !lines.length ||
          lines.some((l) => !Number.isSafeInteger(l.seq) || !l.archetype)
        ) return
        kept.set(key, { from, lines })
        if (kept.size > WINDOWS) kept.delete(kept.keys().next().value!)
      })
    },
  }
}

// A segment's lines from `seq` up, newest first, as many as SINCE lines
// appended after it, or its newest line alone: their identities, read once a
// reading.
let tail = (r: Read, s: Segment, seq?: number): Promise<Line[]> => {
  let q = seq == null
    ? line`${sub(within(s))}&.limit=1`
    : line`${sub(within(s))}&.entry.seq>=${seq}&.limit=${SINCE + 1}`
  let held = r.lines.get(q)
  if (held) return held
  let read = (async () =>
    (await r.g.rows(
      line`${sub(q)}&.order=-entry.seq&.fields=entity.eid,entry.seq`,
    ))
      .map((row) => ({
        eid: String(row['entity.eid']),
        seq: Number(row['entry.seq']),
      })))()
  r.lines.set(q, read)
  return read
}

// What a lookup in a segment found before, while the line it was true through
// is still that line, and the segment's newest line now. `ask` is what the
// lookup asks again: the lines it found and those appended since.
let recall = async (
  r: Read,
  s: Segment,
  qualifier: Built,
): Promise<{ known?: Known; edge?: Line; ask: Eid[] }> => {
  let known = memories.get(r.g)?.get(within(s) + qualifier)
  let lines = await tail(r, s, known?.seq)
  let at = lines.at(-1)
  if (!known || at?.seq != known.seq || at?.eid != known.eid) {
    return { edge: lines[0], ask: [] }
  }
  return {
    known,
    edge: lines[0],
    ask: [...lines.slice(0, -1).map((l) => l.eid), ...known.found],
  }
}

// What a lookup found, true through `edge`, the newest line before it looked.
let keep = (
  r: Read,
  s: Segment,
  qualifier: Built,
  edge: Line | undefined,
  found: Bundle[],
) => {
  let kept = memories.get(r.g) ?? new Map<string, Known>()
  memories.set(r.g, kept)
  let key = within(s) + qualifier
  kept.delete(key)
  if (!edge) return
  kept.set(key, { ...edge, found: found.map((b) => b.entity.eid) })
  if (kept.size > KEPT) kept.delete(kept.keys().next().value!)
}

// The newest entry a qualifier selects, and every one of them.
let newest = (r: Read, qualifier: Built): Promise<Bundle | undefined> => {
  let seen = r.found.get(qualifier)
  if (seen) return seen
  let found = (async () => {
    for (let s of r.segs.toReversed()) {
      let { known, edge, ask } = await recall(r, s, qualifier)
      let q = line`${sub(within(s))}${
        sub(qualifier)
      }&.order=-entry.seq&.limit=1`
      let page = async (eids?: Eid[]) =>
        (await selected(r, eids ? { q, eids } : q))[0]
      let row = !known ? await page() : ask.length ? await page(ask) : undefined
      // What it found before is gone or no longer one: read it all again.
      if (known?.found.length && !row) row = await page()
      keep(r, s, qualifier, edge, row ? [row] : [])
      if (row) return row
    }
  })()
  r.found.set(qualifier, found)
  return found
}
let every = async (
  r: Read,
  qualify: (segment: Segment) => Built | undefined,
): Promise<Bundle[]> =>
  (await Promise.all(r.segs.map(async (s) => {
    let qualifier = qualify(s)
    if (!qualifier) return []
    let { known, edge, ask } = await recall(r, s, qualifier)
    let q = line`${sub(within(s))}${sub(qualifier)}`
    let found = !known
      ? await selected(r, q)
      : ask.length
      ? await selected(r, { q, eids: ask })
      : []
    keep(r, s, qualifier, edge, found)
    return found
  }))).flat()

// The named entries that are lines of this transcript: an entry another
// transcript holds, or one a fork left behind, is not among its entries.
let fetch = async (r: Read, eids: Iterable<Eid>): Promise<Bundle[]> => {
  let ids = [...new Set(eids)]
  if (!ids.length) return []
  let found = await r.g.get(
    ids,
    r.names && !r.names.includes(ENTRY) ? [ENTRY, ...r.names] : r.names,
  )
  return found.filter((b) => {
    let at = comp(b, ENTRY)
    return r.segs.some((s) =>
      s.session == at?.session && Number(at.seq) <= s.through
    )
  })
}

// The entries `aspectBefore` (./state.ts) reads to say what `name` is in force:
// the newest to carry it, the newest that is not an ask, and the line the
// newest ask was sent through. `near` is the newest entries already read.
let aspect = async (
  r: Read,
  name: string,
  near: Bundle[] = [],
): Promise<Bundle[]> => {
  if (!r.g.vocab.comp(name)) return []
  let carry = near.filter((b) => name in b)
  let latest = carry.at(-1) ?? await newest(r, line`&.${name}`)
  if (!latest) return []
  let chosen = !latest.ask ? undefined : carry.findLast((b) => !b.ask) ??
    await newest(r, line`&.${name}&!${ASK}`)
  let through = comp(latest, ASK)?.through
  let sent = through == null ? [] : near.filter((b) => b.entity.eid == through)
  return [
    latest,
    ...chosen ? [chosen] : [],
    ...through == null
      ? []
      : sent.length
      ? sent
      : await fetch(r, [String(through)]),
  ]
}

// What `statusOf` reads of an entry.
const STATUS = [
  ENTRY,
  ASK,
  CALL,
  RESULT,
  PROGRESS,
  'tool_async',
  'ends_turn',
  OUTPUT,
  USING,
  SENDING,
  'attempt',
  'execution',
  'interrupted',
  'failed',
  'provisional',
  'notice',
  'stop',
  'exception',
  'refusal',
  'lines',
]

/** The entries a transcript's status reads ({@link reach}), with `also` of
 * each: what it is doing now is read off these, never off a window of its
 * newest lines, which can hold a call without its answer or no turn at all.
 *
 * ```ts
 * import { statusEntries, statusOf } from '@yaks/session'
 *
 * // statusOf(await statusEntries(graph, session, ['created']))
 * ```
 */
export let statusEntries = (
  g: Graph,
  session: Eid,
  also: string[] = [],
): Promise<Bundle[]> =>
  reach(g, session, {
    comps: [...STATUS, ...also].filter((name) => g.vocab.comp(name)),
  })

// How many times a status that reads as over is read while the store moves
// under it.
const READS = 3

/** What a transcript is doing, read off the entries a status looks at. The
 * adapter's derived `session.status` is this rule too, but it computes it over
 * every entry each time it is asked, so the cost of asking grows with the
 * transcript; this reads the newest part. Besides entries, only the marks its
 * row wears ({@link Marks}) bear on it: a stop observed from outside
 * (`session.ended`), and a process of its own still running it.
 *
 * The entries are read in parts (which lines, then what they carry), so a
 * write landing between the parts can pair an ask that has just completed
 * with none of the calls it made, and read settled while the turn goes on:
 * the box answered yaks.app's turn "ended without an answer" while its
 * session was still working (tracker bug 5c5574ba). A status that reads as
 * over while the store's revision moved is read again, since a reading begun
 * after a write sees all of it. */
export let entryStatus = async (
  g: Graph,
  session: Eid,
): Promise<TranscriptStatus> => {
  for (let read = 1;; read++) {
    let at = await g.revision?.()
    let status = await statusRead(g, session)
    if (UNFINISHED.includes(status) || read == READS) return status
    if (at === undefined || at === await g.revision?.()) return status
  }
}

/** The {@link Marks} a transcript's row wears, as its status reads them: a
 * reader that judges entries on its own (`statusOf`) reads these beside them,
 * or a stopped transcript reads as still owing work. */
export let marksRead = async (g: Graph, session: Eid): Promise<Marks> => {
  // The session component itself is never read whole: it wears the status.
  let run = ['process', 'exit'].filter((name) => g.vocab.comp(name))
  let [[row], [ran]] = await Promise.all([
    g.rows(line`.entity.eid=${session}&.fields=session.ended`),
    run.length ? g.get([session], run) : [],
  ])
  return { ...marksOf(ran), ended: row?.['session.ended'] === true }
}

// One reading of a status ({@link entryStatus}).
let statusRead = async (
  g: Graph,
  session: Eid,
): Promise<TranscriptStatus> =>
  statusOf(await statusEntries(g, session), await marksRead(g, session))

/** The model selection in force on a transcript, as the whole of it would say. */
export let usingOf = async (
  g: Graph,
  session: Eid,
): Promise<Comp | undefined> =>
  usingBefore(
    await aspect(
      await chain(g, session, { comps: [ENTRY, USING, ASK] }),
      USING,
    ),
  )

/** The newest entry of a transcript, prose and all. */
export let newestOf = async (
  g: Graph,
  session: Eid,
): Promise<Bundle | undefined> =>
  newest(await chain(g, session, { bodies: true }), line``)

/** The entry that ended a turn, which names that end to whoever is told of it.
 * A call's result can land long after the end (./run.ts), and is no new one: a
 * stopped turn ended at its stop, unless an ask went on from it, a turn a
 * tool's result ended (`ends_turn`) at that result, and any other at its
 * newest entry that answers no call. */
export let endOf = async (
  g: Graph,
  session: Eid,
  status: TranscriptStatus,
): Promise<Bundle | undefined> => {
  let r = await chain(g, session, { bodies: true })
  if (status == 'stopped') {
    let stop = await newest(r, line`&.stop`)
    let ask = stop && await newest(r, line`&.${ASK}`)
    if (stop && !(ask && seqOf(ask) > seqOf(stop))) return stop
  }
  return later(await newest(r, without(g, RESULT)), await ending(r))
}

// The newest result that ended a turn.
let ending = async (r: Read): Promise<Bundle | undefined> =>
  r.g.vocab.comp('ends_turn')
    ? await newest(r, line`&.ends_turn&.${RESULT}`)
    : undefined

let later = (a: Bundle | undefined, b: Bundle | undefined) =>
  a && b ? seqOf(a) > seqOf(b) ? a : b : a ?? b

/** Whether a transcript holds an ask. */
export let hasAsk = async (g: Graph, session: Eid): Promise<boolean> =>
  !!await newest(await chain(g, session, { comps: [ENTRY] }), line`&.${ASK}`)

// The oldest entry a qualifier selects: what was said first never moves, so
// nothing of it is remembered.
let oldest = async (
  r: Read,
  qualifier: Built,
): Promise<Bundle | undefined> => {
  for (let s of r.segs) {
    let [row] = await selected(
      r,
      line`${sub(within(s))}${sub(qualifier)}&.order=entry.seq&.limit=1`,
    )
    if (row) return row
  }
}

// A qualifier leaving out entries that carry any of `names` the vocabulary
// declares: an undeclared one is carried by none.
let without = (g: Graph, ...names: string[]): Built =>
  names.filter((n) => g.vocab.comp(n))
    .reduce<Built>((q, n) => line`${sub(q)}&!${n}`, line``)

// A request: an entry choosing the model a run goes on with, not an ask and
// not a line read from a provider's log.
let request = (g: Graph) => line`&.${USING}${sub(without(g, ASK, 'lines'))}`

/** The first request of a transcript, prose and all: what a run was started
 * with. */
export let firstRequest = async (
  g: Graph,
  session: Eid,
): Promise<Bundle | undefined> =>
  oldest(await chain(g, session, { bodies: true }), request(g))

/** The newest request of a transcript: the one a run going on answers. */
export let latestRequest = async (
  g: Graph,
  session: Eid,
): Promise<Bundle | undefined> =>
  newest(await chain(g, session, { comps: [ENTRY, USING] }), request(g))

/** The first input of a transcript, prose and all: what it was first told. */
export let firstInput = async (
  g: Graph,
  session: Eid,
): Promise<Bundle | undefined> =>
  oldest(
    await chain(g, session, { bodies: true }),
    line`&.${CONTENT}${sub(without(g, OUTPUT, 'lines', 'notice'))}`,
  )

/** The newest receipt of a transcript: the stop that says a run ended, naming
 * the request it answered (`ask.through`), or the one answering `through`. */
export let receiptOf = async (
  g: Graph,
  session: Eid,
  through?: Eid,
): Promise<Bundle | undefined> =>
  newest(
    await chain(g, session, { comps: [ENTRY, ASK, 'stop'] }),
    through == null
      ? line`&.stop${sub(without(g, 'lines'))}&.${ASK}.through`
      : line`&.stop${sub(without(g, 'lines'))}&.${ASK}.through=${through}`,
  )

/** What a transcript said last, prose and all: its newest spoken output (not a
 * call, a result, reasoning or an ending) or the result that ended a turn
 * (`ends_turn`), whichever is later, else the newest ending that says why. A
 * reply that only passes (./turn.ts) or has no words says nothing, so its own
 * reply before that one stands. */
export let saidOf = async (
  g: Graph,
  session: Eid,
): Promise<Bundle | undefined> => {
  let r = await chain(g, session, { bodies: true })
  let replies = line`&.${OUTPUT}&.${CONTENT}${
    sub(without(g, 'reasoning', CALL, RESULT, 'stop'))
  }`
  let spoken = await newest(r, replies)
  for (let b = spoken; b && silent(textOf(b));) {
    b = await newest(r, line`${sub(replies)}&.entry.seq<${seqOf(b)}`)
    // A fork's transcript goes on into its parent's, whose words are not its.
    if (!b || comp(b, ENTRY)?.session != session) break
    spoken = b
  }
  return later(spoken, await ending(r)) ??
    await newest(r, line`&.stop&.${CONTENT}`)
}

// What a reading holds besides its newest rows, found by one lookup for all:
// its own calls (which no result answers), the prompts a transcript keeps
// whole, and the checkpoints for a model turn; and for a model turn the
// asks the runner owes a retry, by a query of their own, since that mark is
// set on an ask already written. The mark is named first: a query is driven
// by the first component it names, and the few marked entities are read where
// every ask of the graph, or every line of the transcript, would be.
let named = async (r: Read, o: Reach): Promise<Bundle[]> => {
  let has = (name: string) => r.g.vocab.comp(name)
  let turn = !!o.turn
  let parts = [
    ...turn && has('checkpoint') ? [line`.checkpoint`] : [],
    // What a summary's tasks became since (./task-context.ts `admitted`).
    ...turn && has('task_context') ? [line`.task_context`] : [],
    // The prompts a transcript keeps whole (./compact.ts `retained`), but not a
    // turn note. A turn note comes through the pages, which read only as far
    // back as the turn's checkpoint or window needs, so a hop costs what its
    // turn uses, not every note the transcript has held (T-1570). A tool call
    // sends no request, so it reads no turn note.
    ...(turn || o.call) && has('prompt')
      ? [line`.prompt&.prompt.scope!=turn`]
      : [],
  ]
  let own = r.segs.at(-1)
  let calls = has(CALL) && has(RESULT) ? [line`.${CALL} !${RESULT}s`] : []
  return [
    ...await every(r, (s) => {
      let terms = s == own ? [...parts, ...calls] : parts
      if (terms.length) {
        return line`&(${
          sub(terms.reduce((q, p) => line`${sub(q)}|${sub(p)}`))
        })`
      }
    }),
    ...turn && has('provisional')
      ? await selected(
        r,
        ...r.segs.map((s) => line`${sub(within(s))}&.provisional&.${ASK}`),
      )
      : [],
  ]
}

/** The calls of a transcript no result answers. */
export let openOf = async (g: Graph, session: Eid): Promise<Bundle[]> =>
  (await named(await chain(g, session, { comps: [ENTRY, CALL] }), {}))
    .filter((b) => b.call)

// An open call's ask says what it had read. Where the page only has words
// that landed later, look up the newest words as of `ask.through`, so the
// call still knows whose turn it was (./answer.ts `askedFor`).
let callWords = async (
  r: Read,
  entries: Bundle[],
  visible: Bundle[],
  latest: Bundle | undefined,
  input: Built,
): Promise<{ words: Bundle[]; through: Bundle[] }> => {
  let byId = new Map(entries.map((b) => [b.entity.eid, b]))
  let ids = new Set(
    openCalls(entries).flatMap((call) => {
      let source = comp(call, CALL)?.source
      let through = comp(byId.get(String(source)), ASK)?.through
      return typeof through == 'string' ? [through] : []
    }),
  )
  let through = await fetch(
    { ...r, names: [ENTRY] },
    [...ids].filter((eid) => !byId.has(eid)),
  )
  for (let b of through) byId.set(b.entity.eid, b)
  let ends = [...ids].flatMap((eid) => byId.get(eid) ?? [])
  let words = await Promise.all(ends.map((end) => {
    let seq = seqOf(end)
    if (latest && seqOf(latest) <= seq) return latest
    return visible.findLast((b) => seqOf(b) <= seq) ??
      newest(r, line`${sub(input)}&.entry.seq<=${seq}`)
  }))
  return { words: words.filter((b) => b != null), through }
}

// Steering reads the words that began the turn, the notices leading up to
// them, and each `heard` line since. Read below the page by seq only where
// those words or the start of their notices lie there.
let hearing = async (
  r: Read,
  rows: Bundle[],
  entries: Bundle[],
): Promise<Bundle[]> => {
  let { g } = r
  if (!g.vocab.comp('heard')) return []
  let input = line`&.${CONTENT}${
    sub(without(g, OUTPUT, 'notice', ...kinded()))
  }`
  let page = rows.filter(given)
  let latest = page.at(-1) ?? await newest(r, input)
  let { words, through } = await callWords(r, entries, page, latest, input)
  if (latest) words.push(latest)
  let starts = [...new Set(words)].filter((b) => {
    let start = rows.indexOf(b)
    while (start > 0 && rows[start - 1].notice) start--
    return start <= 0
  })
  if (latest && !starts.length) return through
  let before = await Promise.all(
    starts.map((b) =>
      newest(r, line`&.entry.seq<${seqOf(b)}${sub(without(g, 'notice'))}`)
    ),
  )
  let from = before.length
    ? Math.min(...before.map((b) => b ? seqOf(b) : -Infinity))
    : -Infinity
  let under = rows.length ? seqOf(rows[0]) : Infinity
  let heard = await every(
    r,
    () =>
      line`${sub(Number.isFinite(from) ? line`&.entry.seq>${from}` : line``)}${
        sub(Number.isFinite(under) ? line`&.entry.seq<${under}` : line``)
      }&.heard`,
  )
  return [
    ...through,
    ...starts.filter((b) => seqOf(b) < under),
    ...before.filter((b) => b != null),
    ...heard,
  ]
}

// What a decision still reads, found as the rows come: the oldest seq the rows
// must reach, undefined while they cannot say.
type Needs = {
  rows: Bundle[]
  stop: () => Promise<number | undefined>
  seqAt: (eid: Eid) => Promise<number | undefined>
  mark?: number
  /** the seq of the newest summary (`checkpoint`) itself */
  summary?: number
  noAsk?: boolean
  window: (rows: Bundle[]) => Promise<unknown>
  anchored?: (ask: Bundle) => boolean | Promise<boolean>
}

let floor = async (n: Needs, turn: boolean): Promise<number | undefined> => {
  let { rows } = n
  let all = rows.filter((b) => !b.notice || stoppedNotice(b))
  let ask = all.findLast((b) => kindOf(b) == 'ask')
  let turns = all.filter((b) => b.ask || kindOf(b) == 'input')
  if (!ask && !n.noAsk) return undefined
  // A completed request ends the retry streak. With no request at all there
  // is no retry history to find among older notices and stops.
  if (ask && turns.length < RETRIES && attemptState(ask) != 'completed') {
    return undefined
  }
  let seqs = ask ? [seqOf(ask)] : []
  if (turns.length >= RETRIES) seqs.push(seqOf(turns.at(-RETRIES)!))
  // The newest input or stop says whether the transcript is stopped. An
  // imported stop is a notice among the lines, found only by reading them.
  let control = all.findLast((b) => ['input', 'stop'].includes(kindOf(b)!))
  if (rows.some((b) => b.lines)) {
    if (!control) return undefined
    seqs.push(seqOf(control))
  } else if (!control) {
    let stop = await n.stop()
    if (stop != null) seqs.push(stop)
  }
  let sent = async (b: Bundle) => {
    let through = comp(b, ASK)?.through
    let at = through == null ? undefined : await n.seqAt(String(through))
    if (at != null) seqs.push(at)
  }
  if (ask) await sent(ask)
  if (turn) {
    let done = rows.findLast((b) => b.ask && attemptState(b) == 'completed')
    if (!done && !n.noAsk) return undefined
    if (done) {
      seqs.push(seqOf(done))
      await sent(done)
    }
    // The provider holds the conversation through an answered ask after the
    // newest summary, which the turn then follows.
    if (
      done && !(seqOf(done) <= (n.summary ?? -Infinity)) &&
      await n.anchored?.(done)
    ) {
      // `done` and the line it was sent through are read already.
    } else if (n.mark != null) seqs.push(n.mark)
    else {
      let size = Math.floor(Number(await n.window(rows)))
      if (!(size >= 1)) return -Infinity
      let said = lines(rows, askingOf(rows))
      if (said.length < size) return undefined
      let from = said.length - size
      while (from > 0 && kindOf(said[from]) != 'input') from--
      if (from == 0 && kindOf(said[0]) != 'input') return undefined
      seqs.push(seqOf(said[from]))
    }
  }
  return Math.min(...seqs)
}

let read = async (g: Graph, session: Eid, o: Reach): Promise<{
  entries: Bundle[]
  shapes: Map<string, string[]>
}> => {
  let r = await chain(g, session, o)
  let held = await named(r, o)
  // Archive membership changes without appending a line. Read its metadata
  // afresh, including below checkpoints, without loading the archived prose or
  // a tool answer's value. A checkpoint holds only while the archived lines
  // below it are those its pruning hash names (./pruning.ts), so each model
  // turn reads every archived line's mark: this read grows with the archive
  // (T-1570).
  if (o.turn && g.vocab.comp('archived')) {
    let marks = await selected(
      {
        ...r,
        // An archived answer's value is data no model is sent: its call and
        // time are read here, not the value (T-1570).
        valueless: true,
        names: [ENTRY, 'archived', CALL, RESULT, PROGRESS].filter((n) =>
          g.vocab.comp(n)
        ),
      },
      ...r.segs.map((s) => line`${sub(within(s))}&.archived`),
    )
    // Each held line by eid, the first of each: a search of `held` for every
    // mark costs its length times the marks' count (T-1570).
    let known = new Map<string, Bundle>()
    for (let h of held) {
      let eid = String(h.entity.eid)
      if (!known.has(eid)) known.set(eid, h)
    }
    for (let b of marks) {
      let eid = String(b.entity.eid)
      let found = known.get(eid)
      if (found) Object.assign(found, b)
      else {
        held.push(b)
        known.set(eid, b)
      }
    }
  }
  let rows: Bundle[] = []
  let find = (eid: Eid) =>
    rows.find((b) => b.entity.eid == eid) ??
      held.find((b) => b.entity.eid == eid)
  let stop: Promise<number | undefined> | undefined
  let n: Needs = {
    rows,
    stop: () =>
      stop ??= (async () => {
        let hit = g.vocab.comp('stop') &&
          await newest({ ...r, fields: line`?entry` }, line`&.stop`)
        return hit ? seqOf(hit) : undefined
      })(),
    seqAt: async (eid) => {
      let b = find(eid) ?? (await fetch({ ...r, names: [ENTRY] }, [eid]))[0]
      return b?.entry ? seqOf(b) : undefined
    },
    window: async (rows) =>
      sendingBefore(await aspect(r, SENDING, rows))?.window,
    anchored: o.anchored,
  }
  let page = pages(r), size = FIRST, started = false
  // Rows, newest first, down to the oldest seq a decision still reads: a
  // status's, or with `turn` a model turn's as well.
  let fill = async (turn: boolean) => {
    while (true) {
      if (started) {
        let at = await floor(n, turn)
        if (page.done || at != null && seqOf(rows[0]) <= at) return
        // What the rows settle is a seq: read down to it at once, not by
        // halves.
        if (at != null && at > -Infinity) {
          let older = await page.until(at)
          if (!o.bodies) older = await withContent(g, older, r.shapes) ?? older
          rows.unshift(...older.reverse())
          let again = await floor(n, turn)
          if (page.done || again != null && seqOf(rows[0]) <= again) return
        }
        size *= 2
      }
      started = true
      let next = await page.next(size)
      if (!o.bodies) next = await withContent(g, next, r.shapes) ?? next
      rows.unshift(...next.reverse())
      if (n.noAsk == null && !rows.some((b) => kindOf(b) == 'ask')) {
        n.noAsk = !await newest(
          { ...r, names: [ENTRY], fields: line`?entry` },
          line`&.${ASK}${sub(without(g, ...outranking('ask')))}`,
        )
      }
    }
  }
  // Older entries the rows name: the call a result answers, the ask a reply
  // or call came from, and what the open calls have reported.
  let reported = new Set<Eid>()
  let missing = (of: (b: Bundle) => unknown) => {
    let seen = new Set([...rows, ...held].map((b) => b.entity.eid))
    return [
      ...new Set(
        [...rows, ...held].flatMap((b) => {
          let eid = of(b)
          return eid == null || seen.has(String(eid)) ? [] : [String(eid)]
        }),
      ),
    ]
  }
  let gather = async () => {
    let open = held.filter((b) => b.call && !reported.has(b.entity.eid))
      .map((b) => b.entity.eid)
    for (let eid of open) reported.add(eid)
    if (open.length && g.vocab.comp(PROGRESS)) {
      held.push(
        ...await g.read(line`.${PROGRESS}.call=${open}&${sub(r.fields)}`),
      )
    }
    held.push(
      ...await fetch(r, missing((b) => comp(b, CALL)?.source)),
      ...await fetch(
        r,
        missing((b) => comp(b, RESULT)?.call ?? comp(b, PROGRESS)?.call),
      ),
      ...await fetch(r, missing((b) => comp(b, OUTPUT)?.source)),
    )
    // What the lookups read of a line stands over the rows' reading of it,
    // which may lack its lifecycle and what it sent; each lookup adds what it
    // read, as one may read a line in part that another read whole.
    let looked = new Map<Eid, Bundle>()
    for (let b of held) {
      looked.set(b.entity.eid, { ...looked.get(b.entity.eid), ...b })
    }
    let seen = new Set<Eid>()
    return ordered([...rows, ...held].flatMap((b) => {
      if (seen.has(b.entity.eid)) return []
      seen.add(b.entity.eid)
      return [{ ...b, ...looked.get(b.entity.eid) }]
    }))
  }
  await fill(false)
  // A model turn's context is read where a turn is owed: a transcript running
  // its calls, settled, stopped or failed is sent nothing, so its reading is
  // what a tool call's is.
  if (o.turn && (o.owed || statusOf(await gather()) == 'pending')) {
    let mark = checkpointOf(ordered(held))
    if (mark) {
      // A summary naming no line it replaced through, as a provider's log
      // imports one (./readers.ts), replaces every line before itself
      // (./compact.ts `context`).
      let through = comp(mark, 'checkpoint')?.through
      let at = through == null ? seqOf(mark) : await n.seqAt(String(through)) ??
        Number(comp(mark, 'checkpoint')?.seq)
      n.mark = Number.isSafeInteger(at) && at >= 1 ? at : -Infinity
      n.summary = seqOf(mark)
      if (through != null && !find(String(through))) {
        held.push(...await fetch(r, [String(through)]))
      }
    }
    await fill(true)
  }
  page.keep()
  // And what a model selection and `sending` in force are, and what the asks a
  // step reads sent.
  if (o.turn || o.call) {
    held.push(
      ...await aspect(r, USING, rows),
      ...await aspect(r, SENDING, rows),
    )
    held.push(...await hearing(r, rows, await gather()))
    held.push(
      ...await fetch({ ...r, names: [SENDING] }, unsent(await gather())),
    )
  }
  return { entries: await gather(), shapes: r.shapes }
}

// The asks whose own `sending` a step reads (./react.ts) and a page left out:
// the newest, the one in flight and each an open call came from.
let unsent = (entries: Bundle[]): Eid[] => {
  let newest = newestAsk(entries)
  let sources = new Set(openCalls(entries).map((b) => comp(b, CALL)?.source))
  return entries.filter((b) =>
    b.ask && !(SENDING in b) &&
    (b == newest || attemptState(b) == 'inflight' || sources.has(b.entity.eid))
  ).map((b) => b.entity.eid)
}

// Re-read every membership/kind fact, including legacy rows and mutable fork
// ancestors. Only content presence comes from the immutable archetype; no prose.
let withContent = async (
  g: Graph,
  entries: Bundle[],
  known: Map<string, string[]>,
): Promise<Bundle[] | undefined> => {
  let shapes = [...new Set(entries.map((b) => b.entity.archetype))]
  if (shapes.includes(undefined)) return undefined
  await learn(g, known, shapes as Eid[])
  for (let b of entries) {
    let tables = known.get(b.entity.archetype!)
    if (!tables) return undefined
    if (tables.includes(CONTENT)) b.content = {}
  }
  return entries
}

/**
 * The entries of a transcript a status or a model turn reads, in order: the
 * newest ones down to where they stop mattering, and the older ones they name.
 */
export let reach = async (
  g: Graph,
  session: Eid,
  o: Reach = {},
): Promise<Bundle[]> => {
  // Without prose, a line is an input by the `content` its archetype holds.
  // A graph that keeps no archetypes, or a row without one, is read whole.
  if (!o.bodies && !g.vocab.comp('archetype')) o = { ...o, bodies: true }
  let { entries, shapes } = await read(g, session, o)
  if (o.bodies) return entries
  return await withContent(g, entries, shapes) ??
    await reach(g, session, { ...o, bodies: true })
}
