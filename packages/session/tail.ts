// The importer: a harness's own log, read into a session's transcript. One
// importer serves every session run outside the graph's own daemon, whatever
// started it: @yaks/spawn follows a managed run's stdout with it, and the
// package's duty (./service.ts) follows the transcript file an interactive
// harness keeps for itself. A reader (./readers.ts) says what each line means;
// this decides which entities it becomes, and writes them.
//
// The log is the durable record, and the graph holds the transcript read out
// of it. The log is a file (@yaks/file's `file{path, root}`, on the volume that
// holds it), and each entry wears the line it came from, `lines{file, start}`.
// The file carries `transcript{session, consumed, version, finished}`: how many
// of its lines have been read, written in the transaction that writes each
// line's entries, and on its own once lines that make none are read past. A
// resume begins there, whatever has become of the entries since: a line that
// made none, or one whose entries a strip deleted, is never read again.
//
// Codex compresses a finished rollout from `X.jsonl` to `X.jsonl.zst`. That is
// another file holding the same lines, so its reading moves with it: the
// transcript, and the session's `session.transcript` where it named the old
// file.
//
// Each entry's eid is derived from its session, its line and its place in the
// line, and a call's from the harness's own id for it, which is what its result
// names. Reading a line twice writes the same entities twice, which changes
// nothing, and a result finds its call without a lookup. A harness can write
// one session's id into two files (two processes under one id), and their
// lines would collide: the session's first file (`session.transcript`) names
// its entries by session and line alone, and an entry of any other file names
// that file's path too.
//
// A call arrives already running, held by the session itself
// (`execution{state, by}`): the harness ran it in its own process, and a tool
// runner (@yaks/tools) leaves a call somebody else holds alone. Its result
// says whether it went through.
//
// This module reads files; it is reached through `@yaks/session/tail`, never
// the main module, which a browser loads.

import { line as query } from '@yaks/query'
import { after, batches, missing, records } from './log.ts'

import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { derivedEid, identityEid } from '@yaks/graph/identity'
import { onDisk } from '@yaks/file/local'
import { status } from '@yaks/graph/errors'
import { TOMBSTONE } from '@yaks/graph/bundle'
import { who } from '@yaks/graph/call'
import { metering } from '@yaks/model'
import type { Reader, Said } from './readers.ts'
import { humanCaller } from './who.ts'
import type { Chunks } from './archive.ts'
import { fix, step, type Walk, walker } from './parts.ts'
import {
  imported,
  merge,
  type Open,
  pieced,
  retained,
  typed,
} from './imported.ts'

export { askOf, callOf, imported, pieced, prose } from './imported.ts'

/** A log being read, and the session it is read into. */
export type Tail = {
  /** the file */
  path: string
  /** an immutable source read in bounded asynchronous chunks */
  stream?: Chunks
  version?: string
  skip?: number
  /** the session; a transcript file can name one the graph has not met yet,
   * and it is created with the first line that says something, or once the
   * lines read say nothing */
  session?: Eid
  /** the harness's own id for the session, which a created one carries */
  id?: string
  /** the file, as the bundle that makes it one; its entity keeps how far it
   * has been read */
  file: Bundle
  /** whether this is the file the session was first read from, whose entries
   * are named by session and line alone */
  own: boolean
  /** whether the file's transcript is written yet: its first write says whose
   * transcript it is */
  known: boolean
  /** whether a person drives it; false preserves an automatic opening */
  operator?: boolean
  /** the operator mark already stored on the session */
  operatorStored?: boolean
  /** the lines read so far */
  line: number
  /** how many of them earlier logs at this path held (`transcript.before`) */
  before: number
  /** the line the file's `consumed` stands at */
  marked: number
  /** the byte the next read starts at */
  at: number
  /** when the newest line that says so was written */
  time?: string
  /** when the compaction the lines read now follow was written, while they
   * repeat lines it kept (`fresh`) */
  since?: string
  /** the model the newest line that says so named as answering */
  model?: string
  rest: string
  dec: TextDecoder
  /** what the requests read so far carried (./parts.ts), followed from the
   * log's first line */
  walk?: Walk
  /** a resumed walk, followed in slices before any new entries are read */
  replay?: {
    line: number
    lines: AsyncGenerator<string>
    part?: Open
    since?: string
  }
  /** the run of parts read so far and not yet ended (./readers.ts
   * `Said.part`), which no `consumed` passes */
  part?: Open
}

/** How a line is read in. */
export type Pull = {
  /** who a prompt typed into this transcript is signed by */
  person?: Eid
  /** whether the line is of the session's first file; an entry of any other
   * file names its path in its eid too (default true) */
  own?: boolean
  /** keep only the prose: what was typed and what the model said */
  prose?: boolean
  /** flush a last line the harness never ended with a newline */
  final?: boolean
  /** where a line the graph refuses is reported (default the console) */
  report?: (err: unknown) => void
  /** stop between lines once this aborts: what is left stays with the tail,
   * for the next pull, and the session's `consumed` says where the read
   * stood */
  signal?: AbortSignal
  /** stop between lines past this moment (`performance.now()`), the way an
   * abort stops it, once a line is read: a long log is read over several
   * pulls */
  until?: number
}

/** Whether a tail is behind its file: a pull stopped before its end, and
 * holds lines it has not read into the graph yet. */
export let behind = (t: Tail): boolean => t.rest.includes('\n')

let comp = (b: Bundle | undefined, name: string) =>
  b?.[name] as Comp | undefined

// One line's rows, and when the harness wrote it.
type Line = { bundles: Bundle[]; at?: string }

// What a line says, its plan-limit readings timed and placed: a line that
// reports limits and says no time of its own (Claude's `rate_limit_event`)
// was written after the newest line that said one, and a limit on one model
// is on the model the log last said answers it. `last` keeps both.
// After a compaction a harness writes again the lines it kept, each under the
// date it was first written: a line dated before the boundary that comes
// before it repeats one already read, and says nothing new. The first line
// dated after the boundary ends the run of them.
let fresh = (said: Said, s: { since?: string }): Said => {
  if (said.compacted) s.since = said.at
  else if (s.since && said.at) {
    if (Date.parse(said.at) < Date.parse(s.since)) return { entries: [] }
    s.since = undefined
  }
  return said
}

let timed = (said: Said, last: { time?: string; model?: string }): Said => {
  last.time = said.at ?? last.time
  last.model = said.model ?? last.model
  if (!said.limits) return said
  let model = last.model && identityEid('model', [last.model])
  return {
    ...said,
    ...!said.at && last.time ? { at: last.time } : {},
    limits: metering(said.limits, model),
  }
}

// How many lines one transaction writes at most, and how much text: a line
// to a transaction rewrites the same index pages once per line, which is
// most of what reading a long log in costs.
let RUN = 500
let RUN_TEXT = 4 * 1024 * 1024

// Each line of a run, without the rows it only touches where the graph or a
// line before it in the run has settled them: a tool's row is written where it
// is missing, since writing it again moves its stamp for nothing, and so is a
// request, which every line of its reply names again; an answer's state only
// where its call is there, or the patch alone would make an entity; a
// plan-limit reading only over an older one. A line `worth` refuses is left
// out of what the lines after it see. Answers the eids the graph held too.
let settled = async (
  g: Graph,
  run: Line[],
  worth: (bundles: Bundle[], i: number) => boolean = () => true,
): Promise<{ lines: Bundle[][]; held: Set<Eid> }> => {
  let eids = new Set(run.flatMap((l) => l.bundles.map((b) => b.entity.eid)))
  let read = new Map<Eid, Comp>()
  let held = new Set<Eid>()
  for (let r of eids.size ? await g.get([...eids], ['rate_limit']) : []) {
    if (!r || r[TOMBSTONE] != null) continue
    held.add(r.entity.eid)
    let meter = comp(r, 'rate_limit')
    if (meter) read.set(r.entity.eid, meter)
  }
  let there = new Set(held)
  let lines = run.map(({ bundles }, i) => {
    let kept = bundles.flatMap((b) => {
      let eid = b.entity.eid
      let meter = comp(b, 'rate_limit')
      if (meter) {
        let before = read.get(eid)
        let { overage, overage_at, ...usage } = meter
        let newer = (key: string) =>
          String(meter[key] ?? '') >= String(before?.[key] ?? '')
        let patch = {
          ...newer('at') ? usage : {},
          ...typeof overage == 'boolean' && newer('overage_at')
            ? { overage, overage_at }
            : {},
        }
        return Object.keys(patch).length ? [{ ...b, rate_limit: patch }] : []
      }
      if (b.entry ? b.ask : b.tool || b.provider || b.model || b.rate_reading) {
        return there.has(eid) ? [] : [b]
      }
      return b.entry || !b.execution || there.has(eid) ? [b] : []
    })
    if (!worth(kept, i)) return []
    for (let b of kept) {
      there.add(b.entity.eid)
      let meter = comp(b, 'rate_limit')
      if (meter) read.set(b.entity.eid, { ...read.get(b.entity.eid), ...meter })
    }
    return kept
  })
  return { lines, held }
}

// A run's lines as one batch, each entity dated as a transaction per line
// would date it (@yaks/graph `$at`): one the graph held, when the last line
// that writes it was written; a new one, when the first was.
let joined = (run: Line[], held: Set<Eid>): Bundle[] => {
  let at = new Map<Eid, string>()
  for (let { bundles, at: when } of run) {
    if (!when) continue
    for (let { entity: { eid } } of bundles) {
      if (held.has(eid) || !at.has(eid)) at.set(eid, when)
    }
  }
  return fold([], run.flatMap((l) => l.bundles)).map((b) =>
    at.has(b.entity.eid) ? { ...b, $at: at.get(b.entity.eid) } : b
  )
}

let live = (b: Bundle | undefined) => b && b[TOMBSTONE] == null ? b : undefined

/** How far the file at `path` has been read, and into which session: its
 * `transcript`, if it has one. */
export let transcriptOf = async (
  g: Graph,
  path: string,
): Promise<Comp | undefined> => {
  let [file] = await onDisk(g, path)
  let [row] = await g.get([file.entity.eid], ['transcript'])
  return comp(live(row), 'transcript')
}

// Whether a file is its session's first: the one the session names, or any
// file of a session that names none yet.
let owns = async (g: Graph, session: Eid | undefined, file: Eid) => {
  if (!session) return true
  // Ownership needs one stored reference, not the derived transcript status.
  let [s] = await g.read(
    query`.entity.eid=${session} .fields=session.transcript`,
  )
  let first = comp(s, 'session')?.transcript
  return !first || first == file
}

// Codex compresses a finished rollout from `X.jsonl` to `X.jsonl.zst`: another
// file, holding the same lines. A compressed file not read yet takes over the
// reading of the one it was compressed from, and the session's first file
// moves with it.
let compressed = async (
  g: Graph,
  file: Bundle,
  path: string,
): Promise<Comp | undefined> => {
  if (!path.endsWith('.zst')) return undefined
  let [was] = await onDisk(g, path.slice(0, -'.zst'.length))
  let from = was.entity.eid
  let [row] = await g.get([from], ['transcript'])
  let held = comp(live(row), 'transcript')
  if (!held) return undefined
  let session = held.session as Eid | undefined
  let [s] = session
    ? await g.read(
      query`.entity.eid=${session} .fields=session.transcript`,
    )
    : []
  // Compressing a log is no edit to its session, so `updated` stays. The session
  // moves first: stopped between the two, the next read moves the file.
  if (comp(s, 'session')?.transcript == from) {
    await g.apply([{
      entity: { eid: session! },
      session: { transcript: file.entity.eid },
    }], { trusted: true, stamp: false })
  }
  await g.apply([
    { ...file, transcript: held },
    { entity: { eid: from }, transcript: null },
  ], { trusted: true })
  return held
}

/**
 * A tail on `path`, placed after the lines its transcript says were read.
 *
 * ```ts
 * import { tail } from '@yaks/session/tail'
 *
 * // let t = await tail(graph, '/logs/run.out', { session })
 * ```
 */
export let tail = async (
  g: Graph,
  path: string,
  o: {
    session?: Eid
    id?: string
    stream?: Chunks
    prefix?: string
    version?: string
  } = {},
): Promise<Tail> => {
  let [file] = await onDisk(g, path)
  let [row] = await g.get([file.entity.eid], ['transcript'])
  let held = comp(live(row), 'transcript') ??
    await compressed(g, file, path)
  let previous = held?.version ?? held?.finished
  let changed = o.version && previous && previous != o.version
  let line = changed ? 0 : Number(held?.consumed ?? 0)
  if (changed) {
    await g.apply([{
      entity: { eid: file.entity.eid },
      transcript: {
        consumed: 0,
        before: null,
        finished: null,
        version: o.version,
      },
    }], { trusted: true })
  }
  let before = changed ? 0 : Number(held?.before ?? 0)
  // A log removed since it was read starts again empty, its lines numbered on.
  // That is written down now, for whoever reads the new one from here.
  if (!o.stream && line != before && await missing(path)) {
    before = line
    await g.apply([{
      entity: { eid: file.entity.eid },
      transcript: { before },
    }], { trusted: true, stamp: false })
  }
  let fields = [
    'session.operator',
    'session.source',
    'spawned.parent',
    'created.by',
    'created.via',
  ]
    .filter((name) => {
      let [c, p] = name.split('.')
      return g.vocab.props(c).includes(p)
    })
  let [session] = o.session
    ? await g.read(
      fields.length
        ? query`.entity.eid=${o.session} .fields=${fields}`
        : query`.entity.eid=${o.session} .fields=`,
    )
    : []
  let operatorStored = comp(session, 'session')?.operator as
    | boolean
    | undefined
  let automatic = session && (
    comp(session, 'session')?.source || comp(session, 'spawned')?.parent ||
    !await humanCaller(g, who(session), session.entity.eid)
  )
  return {
    path,
    ...o,
    operator: automatic ? false : operatorStored,
    operatorStored,
    file,
    own: await owns(g, o.session, file.entity.eid),
    known: !!held,
    line,
    marked: line,
    before,
    at: o.stream ? 0 : await after(path, line - before),
    ...(o.stream ? { skip: line } : {}),
    rest: o.prefix ?? '',
    dec: new TextDecoder(),
  }
}

let parsed = (text: string): Record<string, unknown> | undefined => {
  try {
    let e = JSON.parse(text)
    return e && typeof e == 'object' ? e : undefined
  } catch {
    return undefined // not JSON: diagnostics, not transcript
  }
}

/** Keep one authored line where the importer will find it. The duty still
 * owns transcript order and the cursor, so it adds the entry in sequence. */
export let quote = async (
  g: Graph,
  t: Tail,
  read: Reader,
  person: Eid,
  matches: (body: string) => boolean,
): Promise<Bundle | undefined> => {
  if (!t.session || t.operator === false) return
  for await (let batch of batches(t)) {
    for (let raw of batch) {
      let line = ++t.line
      let event = parsed(raw)
      if (!event) continue
      let said = fresh(read(event), t)
      if (
        !said.entries.some((c) => typed(c) && matches(String(c.content.body)))
      ) {
        continue
      }
      let rows = imported(said, {
        session: t.session,
        file: t.file.entity.eid,
        path: t.path,
        own: t.own,
        person,
        line,
      })
      let input = rows.find((b) =>
        b.$actor?.by == person && matches(String(comp(b, 'content')?.body))
      )
      if (!input) continue
      let [existing] = await g.get([input.entity.eid])
      if (existing?.[TOMBSTONE] != null) continue
      if (existing?.content) return existing
      let { entry: _entry, ...source } = input
      let [kept] = await g.apply([
        { ...source, ...said.at ? { $at: said.at } : {} },
      ], { trusted: true })
      return kept
    }
  }
}

// What reading to `line` writes beside the line's own entities: how far the
// file is read, and, the first time, the file itself and whose transcript it
// holds; the session learns its first file, and that a person typed into it.
let marks = (t: Tail, line: number, typed = false): Bundle[] => {
  let operator = typed && t.operator == null ? true : t.operator
  return [
    {
      ...(t.known ? { entity: t.file.entity } : t.file),
      transcript: {
        consumed: line,
        ...(t.version ? { version: t.version } : {}),
        ...(t.known ? {} : { session: t.session }),
      },
    },
    ...(t.own && !t.known || operator != t.operatorStored
      ? [{
        entity: { eid: t.session! },
        session: {
          ...(t.own && !t.known ? { transcript: t.file.entity.eid } : {}),
          ...(operator != t.operatorStored ? { operator } : {}),
        },
      }]
      : []),
  ]
}

// Bundles for entities a list already names folded into those.
let fold = (list: Bundle[], more: Bundle[]): Bundle[] => {
  let out = new Map(list.map((b) => [b.entity.eid, b]))
  for (let b of more) {
    let was = out.get(b.entity.eid)
    out.set(b.entity.eid, was ? merge(was, b) : b)
  }
  return [...out.values()]
}

// A file's first write learns again whether it is its session's first:
// another file of the session may have been written first since the tail was
// opened.
let settle = async (g: Graph, t: Tail) => {
  if (!t.known) t.own = await owns(g, t.session, t.file.entity.eid)
}

// The session a file names, created now that it has said something, as the
// entity the harness's id for it names (./who.ts `sessionEid`).
let created = async (g: Graph, t: Tail): Promise<Eid> => {
  let made = await g.apply([{
    entity: { eid: '$session' },
    session: { id: t.id },
  }])
  return made.find((b) => b.session)!.entity.eid
}

// What a line's entries owe the requests they carry (./parts.ts).
let walked = (w: Walk, made: Bundle[]): Bundle[] =>
  made.filter((b) => b.entry || b.tool).flatMap((b) => step(w, b))

// The walk a tail keeps, begun before it reads a line: a log read from its
// start begins one empty, and one taken up partway first follows the lines
// already read, writing nothing, so its next request knows what came before.
let follow = async (t: Tail, read: Reader, o: Pull): Promise<boolean> => {
  if (!t.walk) {
    t.walk = walker()
    if (t.line > t.before && !t.stream && t.session) {
      t.replay = { line: t.before, lines: records(t.path) }
    }
  }
  let replay = t.replay
  if (!replay) return true
  let breath = performance.now(), from = replay.line
  while (replay.line < t.line) {
    if (
      o.signal?.aborted ||
      replay.line > from && performance.now() > (o.until ?? Infinity)
    ) return false
    if (performance.now() - breath > 50) {
      await new Promise((go) => setTimeout(go, 0))
      breath = performance.now()
    }
    let raw = await replay.lines.next()
    if (raw.done) break
    let line = ++replay.line
    let event = parsed(raw.value)
    if (!event) continue
    let said = fresh(read(event), replay)
    for (let f of said.fixed ?? []) fix(t.walk, f)
    for (let [one, at] of pieced(replay, said, line)) {
      walked(
        t.walk,
        imported(one, {
          ...o,
          session: t.session!,
          file: t.file.entity.eid,
          path: t.path,
          line: at,
          own: t.own,
        }),
      )
    }
  }
  await replay.lines.return(undefined)
  t.replay = undefined
  return true
}

/**
 * Read what the log holds past the tail into its session, a run of lines to a
 * transaction, each entity dated when the harness wrote the line that wrote it
 * where the line says. A line the reader does not recognize, or one that is not
 * JSON at all, becomes nothing: the file keeps it. Answers how many lines were
 * read.
 *
 * ```ts
 * import { claude } from '@yaks/session'
 * import { pull, tail } from '@yaks/session/tail'
 *
 * // let t = await tail(graph, path, { id })
 * // await pull(graph, t, claude, { person })
 * ```
 */
export let pull = async (
  g: Graph,
  t: Tail,
  read: Reader,
  o: Pull = {},
): Promise<number> => {
  let from = t.line
  let breath = performance.now()
  let run: (Line & { line: number; person: boolean })[] = []
  let text = 0
  // What a run of lines writes, in one transaction. Trusted: `transcript` is
  // server-owned, and this is the server reading a file on its own machine. A
  // run the graph refuses is written again a line at a time, so only the line
  // it refuses is left out: reported, and left in the file, since it would be
  // refused again. Any other failure ends the read, past lines this tail has
  // already taken, so the caller opens a new tail where the transcript stands.
  let write = async (lines: typeof run) => {
    let { lines: kept, held } = await settled(g, lines)
    let last = lines.at(-1)!
    let person = lines.some((l) => l.person)
    await g.apply(
      fold(
        joined(lines.map((l, i) => ({ ...l, bundles: kept[i] })), held),
        marks(t, last.line, person),
      ),
      { trusted: true },
    )
    t.marked = last.line
    t.known = true
    if (person && t.operator == null) t.operator = true
    t.operatorStored = t.operator
  }
  // A run written, or, when the graph refuses it, each of its lines alone.
  let land = async (lines: typeof run): Promise<void> => {
    try {
      await write(lines)
    } catch (e) {
      if (status(e) >= 500) throw e
      if (lines.length == 1) return void (o.report ?? console.error)(e)
      for (let l of lines) await land([l])
    }
  }
  let flush = async () => {
    let lines = run
    run = []
    text = 0
    if (lines.length) await land(lines)
  }
  // What a line says, its entries sitting at line `at`, into the run that
  // reading `line` writes: a run of parts is placed at its first line, and
  // read once the line that ends it is.
  let take = async (said: Said, at: number, line: number) => {
    let kept = o.prose ? said.entries.filter(retained) : said.entries
    if (!kept.length && !said.about && !said.limits?.length) return
    t.session ??= await created(g, t)
    // A run is one write, so one reading of `own` holds for all its lines.
    if (!run.length) await settle(g, t)
    let made = imported(said, {
      ...o,
      session: t.session,
      file: t.file.entity.eid,
      path: t.path,
      line: at,
      own: t.own,
    })
    let signed = made.some((b) => b.$actor)
    // A line a person signed is a transaction of its own: in a batch, an
    // entity nobody signs is written by the first writer the batch names
    // (@yaks/graph `writers`), and nothing else in the run is theirs.
    if (signed) await flush()
    run.push({
      bundles: fold(made, t.walk ? walked(t.walk, made) : []),
      at: said.at,
      line,
      person: kept.some(typed),
    })
    if (signed || run.length >= RUN || text >= RUN_TEXT) await flush()
  }
  reading: for await (let all of batches(t, o.final)) {
    if (!o.prose && !await follow(t, read, o)) {
      t.rest = [...all, t.rest].join('\n')
      break
    }
    for (let [i, raw] of all.entries()) {
      if (
        o.signal?.aborted ||
        t.line > from && performance.now() > (o.until ?? Infinity)
      ) {
        t.rest = [...all.slice(i), t.rest].join('\n')
        break reading
      }
      // A long read hands the event loop back every so often: the lease its duty
      // holds and every other duty in the process renew and fire on timers.
      if (performance.now() - breath > 50) {
        await new Promise((go) => setTimeout(go, 0))
        breath = performance.now()
      }
      let line = ++t.line
      let event = parsed(raw)
      if (!event) continue
      let said = timed(fresh(read(event), t), t)
      if (t.walk) { for (let f of said.fixed ?? []) fix(t.walk, f) }
      for (let [one, at] of pieced(t, said, line)) await take(one, at, line)
      text += raw.length
    }
  }
  // A run of parts the log ends on is all it will say.
  if (t.part && (o.final || o.prose || t.stream?.done)) {
    let open = t.part
    t.part = undefined
    await take({ entries: [open.entry] }, open.line, t.line)
  }
  await flush()
  // Lines past the last that made an entry, or refused ones, are marked read
  // where the file is done or not yet known; a file still being written has
  // its next entry carry the mark, or `rest` write it once the file is quiet.
  if (o.final || o.prose || t.stream?.done || !t.known) await rest(g, t)
  if (t.stream?.done && !behind(t) && !t.skip && t.version) {
    await g.apply([{
      entity: t.file.entity,
      transcript: { finished: t.version },
    }], { trusted: true })
  }
  return t.line - from
}

/**
 * Mark a tail's file read to the line the tail stands at, so a resume starts
 * after it and a quiet file reads as imported to its end: what lines that made
 * no entry leave unwritten while the file is still being written (`pull`).
 *
 * ```ts
 * import { rest } from '@yaks/session/tail'
 *
 * // await rest(graph, t) // once its file has gone quiet
 * ```
 */
export let rest = async (g: Graph, t: Tail): Promise<void> => {
  // A run of parts not yet ended is read again from its first line.
  let read = t.part ? t.part.line - 1 : t.line
  if (read <= t.marked) return
  t.session ??= await created(g, t)
  await settle(g, t)
  await g.apply(marks(t, read), { trusted: true })
  t.known = true
  t.marked = read
}

// What an earlier reading of a line put on an entry that a request now
// carries on its own entry: a run's whole usage on its ending, Codex's usage
// on an entry of its own. The usage comes off, with the cost, request and
// context beside it, and an entry left with nothing of its own goes. `rows`
// holds what the graph holds at the line's entries (`placesOf`).
let unspent = (
  rows: Map<Eid, Bundle>,
  key: string,
  line: number,
  said: Said,
  made: Bundle[],
): Bundle[] => {
  let now = new Map(made.map((b) => [b.entity.eid, b]))
  let plumbing = [
    'entry',
    'lines',
    'usage',
    'cost',
    'ask',
    'context_parts',
    'created',
    'updated',
  ]
  return placesOf(key, line, said).flatMap((eid): Bundle[] => {
    let r = rows.get(eid)
    if (!r || r[TOMBSTONE] != null || !r.usage) return []
    if (now.get(eid)?.usage) return []
    let own = Object.keys(r).some((k) =>
      k != 'entity' && !k.startsWith('$') && !plumbing.includes(k)
    )
    return [
      own
        ? {
          entity: { eid },
          usage: null,
          cost: null,
          ask: null,
          context_parts: null,
        }
        : { entity: { eid }, $delete: true },
    ]
  })
}

// The entries a line's place in the file names.
let placesOf = (key: string, line: number, said: Said): Eid[] =>
  said.entries.map((_, i) => derivedEid(`${key} ${line} ${i}`))

/**
 * Read a log already imported again from its start, for its model requests,
 * fixed context, plan limits, and prompt recall notes. What an earlier
 * reading counted elsewhere (on the
 * line's other entries, or as the whole run's usage on its ending) comes off,
 * so each request is counted once. The log can be a copy of the session's
 * own, such as the transcript a provider keeps of a managed run. The
 * transcript's other entries are followed, never written. A run of lines is
 * read and written at once. Answers how many requests it wrote.
 *
 * ```ts
 * import { claude } from '@yaks/session'
 * import { recount } from '@yaks/session/tail'
 *
 * // await recount(graph, path, claude, { session })
 * ```
 */
export let recount = async (
  g: Graph,
  path: string,
  read: Reader,
  o: {
    session: Eid
    person?: Eid
    signal?: AbortSignal
    /** the log's text, where the file at `path` is compressed */
    stream?: Chunks
  },
): Promise<number> => {
  let [file] = await onDisk(g, path)
  let own = await owns(g, o.session, file.entity.eid)
  let key = own ? o.session : `${o.session} ${path}`
  let w = walker()
  let line = 0, wrote = 0, placed = false
  let last: { time?: string; model?: string; since?: string } = {}
  let run: (Line & { line: number; said: Said; made: Bundle[] })[] = []
  let size = 0
  let flush = async () => {
    let lines = run
    run = []
    size = 0
    if (!lines.length) return
    let places = lines.flatMap((l) => placesOf(key, l.line, l.said))
    // Which places hold usage is read alone; a whole entry, with all it
    // says, only where the usage is one this reading does not make.
    let rows = new Map<Eid, Bundle>()
    for (let r of places.length ? await g.get(places, ['usage']) : []) {
      if (r) rows.set(r.entity.eid, r)
    }
    let made = new Set(
      lines.flatMap((l) => l.made.filter((b) => b.usage)).map((b) =>
        b.entity.eid
      ),
    )
    let stale = [...rows.values()].filter((r) =>
      r.usage && !made.has(r.entity.eid)
    ).map((r) => r.entity.eid)
    for (let r of stale.length ? await g.get(stale) : []) {
      if (r) rows.set(r.entity.eid, r)
    }
    let gone = lines.map((l) => unspent(rows, key, l.line, l.said, l.made))
    let { lines: kept, held } = await settled(
      g,
      lines,
      // A line with nothing of its own to write is not written.
      (bundles, i) =>
        !!gone[i].length ||
        bundles.some((b) =>
          b.entry || b.rate_limit || b.rate_reading || b.fixed
        ),
    )
    let all = joined(
      lines.map((l, i) => ({ ...l, bundles: [...kept[i], ...gone[i]] })),
      new Set([...held, ...rows.keys()]),
    )
    if (!all.length) return
    // The entries it writes sit at lines of the file: the first write makes
    // the file an entity too.
    await g.apply([...placed ? [] : [file], ...all], { trusted: true })
    placed = true
    wrote += kept.flat().filter((b) => b.entry && b.ask).length
  }
  let breath = performance.now()
  for await (let raw of records(path, o.stream)) {
    if (o.signal?.aborted) break
    if (performance.now() - breath > 50) {
      await new Promise((go) => setTimeout(go, 0))
      breath = performance.now()
    }
    line++
    let event = parsed(raw)
    if (!event) continue
    let said = timed(fresh(read(event), last), last)
    for (let f of said.fixed ?? []) fix(w, f)
    let made = imported(said, {
      session: o.session,
      person: o.person,
      file: file.entity.eid,
      path,
      line,
      own,
    })
    let owed = walked(w, made)
    let asked = made.filter((b) =>
      b.entry
        ? (b.ask && b.usage) || b.prompt_recall
        : b.provider || b.model || b.rate_limit || b.rate_reading
    )
    run.push({ bundles: fold(asked, owed), at: said.at, line, said, made })
    size += raw.length
    if (run.length >= RUN || size >= RUN_TEXT) await flush()
  }
  await flush()
  let over = await ended(g, o.session)
  if (over.length) await g.apply(over, { trusted: true })
  return wrote
}

// A run's ending that an earlier reading gave the whole run's usage, where
// the session's requests now carry their own: the usage comes off it, with
// the cost, request and context beside it, as `unspent` takes it off a line
// read again. A provider that reports usage only per run keeps it there.
let ended = async (g: Graph, session: Eid): Promise<Bundle[]> => {
  let [counted] = await g.read(
    query`.entry.session=${session} .ask .usage !stop .limit=1`,
  )
  if (!counted) return []
  return (await g.read(query`.entry.session=${session} .stop .usage`)).map((
    b,
  ) => ({
    entity: { eid: b.entity.eid },
    usage: null,
    cost: null,
    ask: null,
    context_parts: null,
  }))
}
