// The duty a host runs at `@yaks/session/service` for as long as it is up:
// every session a harness ran on this machine, read into the graph from the
// transcript file the harness keeps (./tail.ts), and pending addressed items
// delivered to native sessions as the graph's commits make them due
// (./bus.ts `follow`), beside the transcripts and never waiting on them.
//
// The duty opens by freeing the locks whose holder is gone (./reap.ts). Start-up
// is the one moment that answer is fresh, and holding the duty is what makes
// this process the one to give it: the lease is renewed for as long as the
// process that stays up runs, so a command started beside it leaves the reap
// to it rather than writing the same releases again. A one-shot command reaps
// and reads nothing: its tails would outlive the lease it gives back.
//
// Claude Code keeps each session as `<project>/<session>.jsonl` under its
// projects directory, and appends to it as the session runs. A transcript
// written to in the last `full` days is followed as it grows, at full depth:
// what the person typed, what the harness put in front of the model, what the
// model said and thought, and every tool call with its result. An older one is
// read in lazily, one file per pass, and only its prose. A look reads each
// file for a slice of time, so a long backlog is read over many looks and what
// a live session says never waits behind it. A session the graph has not met
// is created under the harness's id for it, and one a person typed into is
// marked `operator`, which is what tells the person's words apart from an
// agent's brief.
//
// A session whose transcript asks a provider for a run (`using{provider}` on
// an entry nobody imported) is a managed run: @yaks/spawn launched it and reads
// its stdout, and its transcript file is left alone.
//
// A subagent keeps a transcript of its own, `<session>/subagents/agent-<id>.jsonl`
// beside its parent's, and is a session of its own: spawned by the session
// whose directory holds it, from the call its `agent-<id>.meta.json` names,
// and read like any other, as it is written.
//
// A session keeps its full depth for `full` days after it last said anything.
// Once an hour the duty finds every imported session older than that, from
// whichever importer, and strips it to its prose: each imported entry the
// prose-only read would have left out goes, a small batch between looks, so
// what a session says now never waits behind it. What a person typed and what
// the model said stay, and so does everything nobody imported.

import { type Built, line, sub } from '@yaks/query'
import * as fs from '@yaks/file/io'

import { sleep } from '@yaks/fp'
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import type { Feed, Host } from '@yaks/host'
import { TOMBSTONE } from '@yaks/graph/bundle'
import { follow } from './bus.ts'
import { recallQuality } from './recall-quality.ts'
import { SESSION } from './comp.ts'
import {
  accounted,
  antigravity,
  claude,
  codexRolloutReader,
  grok,
  type Reader,
  subagent,
} from './readers.ts'
import { reapLeases } from './reap.ts'
import { endGone } from './ended.ts'
import { absolute } from '@yaks/file/local'
import {
  behind,
  callOf,
  pull,
  quote,
  recount,
  rest,
  type Tail,
  tail,
  transcriptOf,
} from './tail.ts'
import { sessionEid, sessionFor } from './who.ts'
import { step, walker } from './parts.ts'
import { archive, type Chunks } from './archive.ts'
import {
  accountRows,
  type Found,
  header,
  held,
  type Home,
  homes,
  runningOf,
  transcriptsOf,
  versionOf,
} from './files.ts'
export { codexRequests } from './codex-usage.ts'
export {
  type Found,
  held,
  type Home,
  homes,
  rollouts,
  transcripts,
} from './files.ts'

let str = (v: unknown): string => typeof v == 'string' ? v : ''

/** What a config file can set for this plugin's duty. */
export type Options = {
  /** how often transcripts are looked at, in milliseconds (default one
   * second) */
  every?: number
  /** how long what a native session is owed waits for more before it is
   * given, in milliseconds (default ./listen.ts `QUIET`) */
  quiet?: number
  /** more accounts to read, beside the ones found on their own: each a
   * Claude Code `CLAUDE_CONFIG_DIR` or a Codex `CODEX_HOME` (./files.ts
   * `homes`) */
  homes?: string[]
  /** whether the `~/.claude*` and `~/.codex*` accounts, and the ones the
   * environment names, are found on their own (default true) */
  find?: boolean
  /** how long a session keeps its full depth after it was last written, in
   * milliseconds (default 14 days) */
  full?: number
  /** how often every transcript is listed again, in milliseconds (default
   * {@link SCAN}) */
  scan?: number
}

/** How long a session keeps its full depth once it stops being written. */
export let FULL = 14 * 24 * 60 * 60 * 1000

/** What one process knows about the files it reads: the tail on each one it
 * follows (`null` for a managed run's), and the older ones read to the end. */
export type Seen = {
  tails: Map<string, Tail | null>
  done: Set<string>
  versions?: Map<string, string>
  retry?: Map<string, number>
  turns?: Map<string, number>
  turn?: number
  /** every transcript, as the last listing found them */
  listed?: { at: number; files: Found[] }
  /** when each transcript was last seen written */
  written?: Map<string, number>
}

/** Whether a session is a managed run: one @yaks/spawn launches, claiming
 * its `process` before the launch, and reads from the run's own stream, so
 * the transcript file the run also keeps is not read a second time. A model
 * taking a conversation over here (./send.ts `session_send`) makes none:
 * the harness that ran it may write to its file again. */
export let managed = async (g: Graph, session: Eid): Promise<boolean> => {
  if (!g.vocab.comp('process')) return false
  let [s] = await g.get([session], ['process'])
  return !!s?.process
}

// What the harness says of a subagent in the meta file beside its
// transcript: the call that started it, and what that call said it was for.
let meta = (path: string): { call?: string; title?: string } => {
  try {
    let m = JSON.parse(
      fs.readTextFileSync(`${path.slice(0, -'.jsonl'.length)}.meta.json`),
    )
    let said = (v: unknown) => typeof v == 'string' && v ? v : undefined
    return { call: said(m?.toolUseId), title: said(m?.description) }
  } catch {
    return {} // no meta file: the link names no call
  }
}

// A subagent's session, linked to the session that started it and to the call
// that did, where the graph holds it, and titled by what that call said it
// was for: written the first time its transcript is opened, with the parent
// where the graph has not met it yet. One the hook door met first, or one
// opened before it was titled, gains its call and title then.
let spawned = async (g: Graph, f: Found & { parent: string }) => {
  let eid = sessionEid(f.id, f.parent)
  let { call: id, title } = meta(f.path)
  let doc = title && g.vocab.comp('doc') ? { doc: { title } } : {}
  let [s] = await g.get([eid], ['spawned', 'doc'])
  let parent = s?.spawned && s[TOMBSTONE] == null
    ? str((s.spawned as Comp).parent)
    : (await sessionFor(g, f.parent, ['session.id']))?.entity.eid
  let call = parent && id ? callOf(parent, id) : undefined
  let [made] = call && !(s?.spawned as Comp | undefined)?.call
    ? await g.get([call])
    : []
  let linked = made?.entry && made[TOMBSTONE] == null ? { call } : {}
  if (s?.spawned && s[TOMBSTONE] == null) {
    let more = {
      ...s.doc ? {} : doc,
      ...linked.call ? { spawned: linked } : {},
    }
    if (Object.keys(more).length) {
      await g.apply([{ entity: { eid }, ...more }], {
        trusted: true,
        stamp: false,
      })
    }
    return eid
  }
  await g.apply([
    ...parent
      ? []
      : [{ entity: { eid: '$parent' }, [SESSION]: { id: f.parent } }],
    {
      entity: { eid },
      [SESSION]: { id: f.id },
      spawned: { parent: parent ?? '$parent', ...linked },
      ...doc,
    },
  ] as Bundle[])
  return eid
}

// Write what the graph does not already hold as given. A row it holds is being
// corrected, which is no edit to it, so its `updated` stays; only a new row is
// stamped. A write stamps even when it changes nothing, so a transcript opened
// again by each new process would otherwise rewrite every session it names.
let correct = async (g: Graph, bundles: Bundle[]) => {
  let held = new Map(
    (await g.get(bundles.map((b) => b.entity.eid))).map((b) => [
      b.entity.eid,
      b,
    ]),
  )
  let isNew = (b: Bundle) => {
    let had = held.get(b.entity.eid)
    return !had || had[TOMBSTONE] != null
  }
  let lacking = bundles.filter((b) =>
    isNew(b) || Object.entries(b).some(([c, comp]) =>
      c != 'entity' &&
      Object.entries(comp as Comp).some(([p, v]) =>
        (held.get(b.entity.eid)![c] as Comp | undefined)?.[p] !== v
      )
    )
  )
  let fresh = lacking.filter(isNew)
  let known = lacking.filter((b) => !isNew(b))
  if (fresh.length) await g.apply(fresh, { trusted: true })
  if (known.length) await g.apply(known, { trusted: true, stamp: false })
}

// A tail on a transcript, or null where its session is a managed run.
let opened = async (
  g: Graph,
  f: Found,
  signal?: AbortSignal,
): Promise<Tail | null> => {
  if (f.runner == 'codex') {
    let s = await sessionFor(g, f.id, [
      'session.id',
      'session.actor',
      'session.persona',
    ])
    if (s && await managed(g, s.entity.eid)) return null
    let version = f.path.endsWith('.zst')
      ? versionOf(await stat(f.path))
      : undefined
    let read = version ? await transcriptOf(g, f.path) : undefined
    if (version && read?.finished == version) return null
    let stream = version ? archive(f.path, signal) : undefined
    let prefix = ''
    let meta: Record<string, unknown>
    try {
      if (stream) {
        while (
          !prefix.includes('\n') && !stream.done && !signal?.aborted &&
          prefix.length < 1024 * 1024
        ) {
          prefix += await stream.read() ?? ''
        }
        try {
          meta = JSON.parse(prefix.split('\n')[0]).payload ?? {}
        } catch {
          meta = {}
        }
      } else meta = header(f.path)
      if (signal?.aborted) {
        await stream?.close()
        return null
      }
      let source = meta.source as {
        subagent?: { thread_spawn?: { parent_thread_id?: string } }
      } | undefined
      f.parent = source?.subagent?.thread_spawn?.parent_thread_id
      // A thread is the session that already holds its id, a managed run's
      // above all, whose eid is its own and not the thread's; only one the
      // graph has not met takes its eid from the id. A subagent's parent is
      // found the same way, so it is spawned by the run that started it and
      // works as that run's persona.
      let eid = s?.entity.eid ?? sessionEid(f.id)
      let up = f.parent
        ? (await sessionFor(g, f.parent, ['session.id']))?.entity.eid
        : undefined
      let parent = f.parent && (up ?? sessionEid(f.parent))
      // `codex exec` is a program's run, so its first words are a brief, not a
      // person's. A session wears what its checkout carries, as a hook says it
      // does for Claude Code (./tools.ts); Codex has no hook to say it.
      let automatic = !!parent || meta.source == 'exec'
      let named = s?.[SESSION] as Comp | undefined
      let worn = !parent && !named?.actor && !named?.persona &&
          typeof meta.cwd == 'string'
        ? await (await import('@yaks/persona')).carried(g, meta.cwd)
        : undefined
      await correct(g, [
        ...(parent && !up
          ? [{ entity: { eid: parent }, session: { id: f.parent } }]
          : []),
        {
          entity: { eid },
          session: {
            id: f.id,
            ...(automatic ? { operator: false } : {}),
            ...(worn ? { persona: worn.persona.entity.eid } : {}),
          },
          ...(parent ? { spawned: { parent } } : {}),
        },
      ])
      return await tail(g, f.path, {
        session: eid,
        id: f.id,
        stream,
        prefix,
        version,
      })
    } catch (error) {
      await stream?.close()
      throw error
    }
  }
  if (f.parent) {
    return tail(g, f.path, {
      session: await spawned(g, { ...f, parent: f.parent }),
      id: f.id,
    })
  }
  let s = await sessionFor(g, f.id, ['session.id'])
  if (s && await managed(g, s.entity.eid)) return null
  return tail(g, f.path, {
    ...(s ? { session: s.entity.eid } : {}),
    id: f.id,
  })
}

// A rollout reader belongs to one tail, including across bounded pulls.
let rolloutReaders = new WeakMap<Tail, Reader>()

let rollout = (f: Found, t?: Pick<Tail, 'operator'>): Reader => {
  let read = accounted(codexRolloutReader(), f.account)
  return (e) => {
    if (
      e.type == 'session_meta' &&
      (e.payload as { id?: string })?.id != f.id
    ) return { entries: [] }
    let said = read(e)
    if (f.parent || t?.operator === false) {
      said.entries = said.entries.map((c) =>
        c.content && !c.output && !c.result ? { ...c, notice: {} } : c
      )
    }
    return said
  }
}

let format = (f: Found, t?: Tail): Reader => {
  if (f.runner == 'grok') return accounted(grok, f.account)
  if (f.runner == 'antigravity') return accounted(antigravity, f.account)
  if (f.runner != 'codex') return f.parent ? subagent : claude
  if (!t) return rollout(f)
  let read = rolloutReaders.get(t) ?? rollout(f, t)
  rolloutReaders.set(t, read)
  return read
}

let stat = async (path: string) => {
  try {
    return await fs.stat(path)
  } catch {
    return undefined
  }
}

let pending = (t: Tail, size: number) =>
  behind(t) || (t.stream ? !t.stream.done : t.at < size)

/** How long a look reads one transcript before it turns to the next, in
 * milliseconds. */
export let SLICE = 100

/** How long a transcript is unwritten before a look marks the lines it read
 * that made no entry (./tail.ts `rest`), in milliseconds. */
export let QUIET = 5000

/** How long one look reads in all, in milliseconds. */
export let BUDGET = 1000

/** How often a look lists every transcript again, in milliseconds. Listing
 * and asking after each of the thousands a box keeps is a look's dearest
 * part, so the looks between listings ask only after the transcripts open or
 * written in the last {@link HOT}, and the next one to read in. A new
 * transcript, or an old one written again, is found by the next listing. */
export let SCAN = 30_000

/** How lately a transcript was written for the looks between listings to ask
 * after it, in milliseconds. */
export let HOT = 10 * 60_000

// Every transcript, listed again once `scan` has passed since the last
// listing; `all` says whether this look listed them.
let listed = async (
  from: Home[],
  seen: Seen,
  now: number,
  scan: number,
): Promise<{ files: Found[]; all: boolean }> => {
  let last = seen.listed
  if (last && now - last.at < scan) return { files: last.files, all: false }
  let files = await held(from)
  seen.listed = { at: now, files }
  return { files, all: true }
}

/**
 * One look at every transcript the accounts `from` keep: each written to in the last
 * `full` milliseconds is read on at full depth, and one older transcript not
 * yet read to its end is read in, its prose only. The one least behind is read
 * first, each for a `slice` (and at least a line), until the look has read for
 * its `budget`: a long backlog is read over many looks, and what a live
 * session says next never waits behind it. A look whose `signal` aborts stops
 * between lines, and the next process reads on from there. Every transcript is
 * listed again only each `scan` ({@link SCAN}).
 */
export let look = async (
  g: Graph,
  from: Home[],
  seen: Seen,
  o: {
    person?: Eid
    full?: number
    scan?: number
    now?: number
    signal?: AbortSignal
    slice?: number
    budget?: number
    report?: (error: unknown) => void
  } = {},
): Promise<void> => {
  let now = o.now ?? Date.now()
  let full = o.full ?? FULL
  let start = performance.now()
  let spent = () => performance.now() - start >= (o.budget ?? BUDGET)
  type Due = { f: Found; lag?: number; at: number; prose?: boolean }
  let old: Due | undefined
  let read = () => ({
    person: o.person,
    signal: o.signal,
    until: performance.now() + (o.slice ?? SLICE),
  })
  // Each transcript with lines to read: how far behind a tail on it is, or
  // when it was written where none is open yet.
  let owed: Due[] = []
  let { files, all } = await listed(from, seen, now, o.scan ?? SCAN)
  let written = seen.written ??= new Map()
  for (let f of files) {
    let t = seen.tails.get(f.path)
    if (!all) {
      // Between listings: what is open or written lately, and the next old
      // transcript to read in.
      let was = written.get(f.path)
      let hot = !!t || (was != null && now - was < HOT)
      let next = !old && was != null && !seen.done.has(f.path)
      if (!hot && !next) continue
    }
    let st = await stat(f.path)
    if (st) written.set(f.path, st.mtime?.getTime() ?? 0)
    if (f.path.endsWith('.zst')) {
      let version = versionOf(st)
      seen.versions ??= new Map()
      if (seen.versions.has(f.path) && seen.versions.get(f.path) != version) {
        await t?.stream?.close()
        seen.tails.delete(f.path)
        seen.done.delete(f.path)
        seen.retry?.delete(f.path)
        t = undefined
      }
      seen.versions.set(f.path, version)
    }
    if ((seen.retry?.get(f.path) ?? 0) > now) continue
    let at = st?.mtime?.getTime() ?? 0
    if (!st || t === null) continue
    if (t && !pending(t, st.size)) {
      // Read to a file now quiet: its last lines are marked read.
      if (now - at >= QUIET) await rest(g, t).catch(o.report ?? console.error)
      continue
    }
    if (now - at >= full) {
      if (!seen.done.has(f.path)) old ??= { f, at, prose: true }
      continue
    }
    owed.push({ f, at, ...t ? { lag: st.size - t.at + t.rest.length } : {} })
  }
  // The tails already open, least behind first, then the rest, most recently
  // written first: a live session's next lines lead every look. Of the rest,
  // sessions come before subagents, as `transcripts()` lists them: a subagent
  // writes after the call that started it, so its transcript is the newer one,
  // and opened first it would find no call to link to.
  owed.sort((a, b) =>
    a.lag != null && b.lag != null
      ? a.lag - b.lag
      : a.lag != null
      ? -1
      : b.lag != null
      ? 1
      : Number(!!a.f.parent) - Number(!!b.f.parent) || b.at - a.at
  )
  // One slice cannot be monopolized by growing tails. The rest of the look
  // retains live priority; a cold source and old backfill both get a turn.
  let turns = seen.turns ??= new Map()
  let candidates = [...owed, ...old ? [old] : []].filter(({ f }) =>
    !f.parent || !owed.some((parent) =>
      parent.f.id == f.parent &&
      !parent.f.parent && !seen.tails.has(parent.f.path)
    )
  )
  // New sources join behind those already waiting, including when the old
  // backfill finishes a small file and discovers the next one.
  for (let { f } of candidates.toSorted((a, b) => a.at - b.at)) {
    if (!turns.has(f.path)) turns.set(f.path, seen.turn = (seen.turn ?? 0) + 1)
  }
  let fair =
    candidates.sort((a, b) => turns.get(a.f.path)! - turns.get(b.f.path)!)[0]
  if (fair) {
    owed = [fair, ...owed.filter((d) => d != fair)]
    if (fair == old) old = undefined
  }
  for (let [i, { f, prose }] of owed.entries()) {
    if (o.signal?.aborted || i && spent()) return
    let t = seen.tails.get(f.path)
    try {
      t ??= await opened(g, f, o.signal)
      seen.tails.set(f.path, t)
      if (t) await pull(g, t, format(f, t), { ...read(), prose })
      turns.set(f.path, seen.turn = (seen.turn ?? 0) + 1)
      if (
        prose && !o.signal?.aborted &&
        !(t && pending(t, (await stat(f.path))?.size ?? 0))
      ) {
        seen.done.add(f.path)
        seen.tails.delete(f.path)
      }
    } catch (error) {
      seen.tails.delete(f.path)
      await t?.stream?.close()
      if (!f.path.endsWith('.zst')) throw error
      ;(seen.retry ??= new Map()).set(f.path, now + 60000)
      ;(o.report ?? console.error)(error)
    }
  }
  if (!old || o.signal?.aborted || owed.length && spent()) return
  // Keep the cursor and unread bytes between backfill slices.
  let f = old.f
  let t = seen.tails.get(f.path)
  try {
    t ??= await opened(g, f, o.signal)
    seen.tails.set(f.path, t)
    if (t) await pull(g, t, format(f, t), { ...read(), prose: true })
    turns.set(f.path, seen.turn = (seen.turn ?? 0) + 1)
  } catch (error) {
    seen.tails.delete(f.path)
    await t?.stream?.close()
    if (!f.path.endsWith('.zst')) throw error
    ;(seen.retry ??= new Map()).set(f.path, now + 60000)
    ;(o.report ?? console.error)(error)
    return
  }
  if (
    !o.signal?.aborted && !(t && pending(t, (await stat(f.path))?.size ?? 0))
  ) {
    seen.done.add(f.path)
    seen.tails.delete(f.path)
  }
}

// What a strip takes from an imported entry: all of it where there is no
// prose, and each whose prose sits beside a kind the prose-only read leaves out
// (`prose` in ./tail.ts), of the kinds the vocabulary has. A call and its
// result stay as the record of what ran; what the result said goes by its age
// (@yaks/tools/expire). An entry that records what a turn cost stays, since the
// session's `cost` is its sum.
let STRIPPED = [
  'reasoning',
  'notice',
  'error',
  'refusal',
  'exception',
  'stop',
]
let stripped = (g: Graph): Built => {
  let kept = STRIPPED.filter((c) => g.vocab.comp(c))
    .reduce<Built>((q, c) => line`${sub(q)}|.${c}`, line`!content`)
  let charges = g.vocab.comp('usage') ? line`!usage` : line``
  let receipt = g.vocab.comp('ask') ? line`(!stop | !ask.through)` : line``
  let cost = g.vocab.comp('cost') ? line`!cost` : line``
  let ran = ['call', 'result'].filter((c) => g.vocab.comp(c))
    .reduce<Built>((q, c) => line`${sub(q)} !${c}`, line``)
  return line`.lines !using ${sub(ran)} ${sub(cost)} ${sub(charges)} ${
    sub(receipt)
  } (${sub(kept)})`
}

/**
 * One bounded page of imported entries to strip from a quiet session. Empty
 * pages give the duty its turn back after a recent or already stripped session.
 * The newest entry is checked before every page, so a session that speaks again
 * keeps its remaining depth. Identity cursors survive the entries' deletion.
 */
export let stale = async function* (
  g: Graph,
  o: { full?: number; now?: number; signal?: AbortSignal } = {},
): AsyncGenerator<Eid[]> {
  let before = new Date((o.now ?? Date.now()) - (o.full ?? FULL))
    .toISOString()
  let page = (query: Built, after?: Eid, limit = 1) =>
    after
      ? line`${
        sub(query)
      } .fields=entity.eid .order=entity.eid .limit=${limit} .after=${after}`
      : line`${sub(query)} .fields=entity.eid .order=entity.eid .limit=${limit}`
  let after: Eid | undefined
  while (!o.signal?.aborted) {
    let [found] = await g.rows(
      page(line`.session`, after),
    ) as { eid: Eid }[]
    if (!found) return
    after = found.eid
    let cursor: Eid | undefined
    while (!o.signal?.aborted) {
      let [last] = await g.rows(
        line`.entry.session=${after} .order=-entry.seq .limit=1 .fields=created.at`,
      ) as { 'created.at'?: string }[]
      if ((last?.['created.at'] ?? '') >= before) break
      let rows = await g.rows(
        page(line`${sub(stripped(g))} .entry.session=${after}`, cursor, BATCH),
      ) as { eid: Eid }[]
      if (!rows.length) break
      cursor = rows[rows.length - 1].eid
      yield rows.map((b) => b.eid)
    }
    yield []
  }
}

/** How many entries one step of a strip deletes. */
export let BATCH = 50

/** One step of a strip: these entries, deleted. */
export let strip = async (g: Graph, eids: Eid[]): Promise<void> => {
  if (eids.length) {
    await g.apply(eids.map((eid) => ({ entity: { eid }, $delete: true })))
  }
}

// How often the duty looks for sessions to strip.
let HOUR = 60 * 60 * 1000

/** Free the locks whose holder is gone, then read transcripts in, end the
 * sessions whose process is gone and strip the stale sessions until `signal`
 * aborts. A pass that fails is logged and
 * made again on the next, where the transcript stands. What the config's
 * `person` typed is signed with them. */
export let service = async (
  host: {
    graph: Graph
    config?: { person?: string }
    feed?: Feed
    report?: Host['report']
  },
  options: Options = {},
  signal: AbortSignal = AbortSignal.abort(),
): Promise<void> => {
  await reapLeases(host.graph.storage)
  if (signal.aborted) return
  let bus = follow(host, signal, {
    every: options.every,
    quiet: options.quiet,
  })
  let said = host.config?.person
  let person = said && ((await host.graph.address([said])).get(said) ?? said)
  let checkRecall = person && host.report
    ? recallQuality(host.graph, person, host.report)
    : undefined
  let nextRecall = 0
  let seen: Seen = { tails: new Map(), done: new Set() }
  let trimming: AsyncGenerator<Eid[]> | undefined
  let due = 0
  let reconcile = 0
  let from: Home[] = []
  let named = new Set<string>()
  let found = 0
  try {
    while (!signal.aborted) {
      try {
        // The accounts are found again as often as transcripts are listed,
        // so one signed in while the server runs is read too.
        if (Date.now() >= found) {
          found = Date.now() + (options.scan ?? SCAN)
          from = await homes(options.homes, options.find)
          let fresh = from.filter((h) => !named.has(h.dir))
          if (fresh.length) {
            await host.graph.apply(accountRows(fresh), { trusted: true })
          }
          for (let h of fresh) named.add(h.dir)
        }
        await look(host.graph, from, seen, {
          ...(person ? { person: person as Eid } : {}),
          full: options.full,
          scan: options.scan,
          signal,
        })
        let now = Date.now()
        if (checkRecall && now >= nextRecall) {
          nextRecall = now + 60_000
          await checkRecall(now).catch((error) =>
            host.report?.(error, { tags: { step: 'recall quality check' } })
          )
        }
        if (Date.now() >= reconcile) {
          reconcile = Date.now() + HOUR
          await endGone(host.graph, {
            claude: from.filter((h) => h.runner == 'claude').map((h) => ({
              projects: transcriptsOf(h),
              running: runningOf(h),
            })),
          })
        }
        if (!trimming && Date.now() >= due) {
          trimming = stale(host.graph, { full: options.full, signal })
        }
        if (trimming) {
          let page: IteratorResult<Eid[]>
          try {
            page = await trimming.next()
          } catch (e) {
            trimming = undefined
            throw e
          }
          if (page.done) {
            trimming = undefined
            due = Date.now() + HOUR
          } else {
            // The iterator has advanced before deletion, so a failed page is
            // skipped until the next hourly pass rather than retried forever.
            await strip(host.graph, page.value)
          }
        }
      } catch (e) {
        console.error('transcripts —', e)
      }
      await sleep(options.every ?? 1000, signal)
    }
  } finally {
    await bus
    await Promise.all([...seen.tails.values()].map((t) => t?.stream?.close()))
  }
}

// How many model requests a session's entries hold.
let requests = async (g: Graph, session?: Eid): Promise<number> =>
  session
    ? (await g.rows(
      line`.entry.session=${session} .ask .usage .fields=entity.eid`,
    ))
      .length
    : 0

// A transcript read to its end, as a look reads it but with no budget: at
// full depth where it was written in the last `full` milliseconds, else its
// prose. A managed run's is left alone. Answers how many requests it read.
let through = async (
  g: Graph,
  f: Found,
  o: { person?: Eid; full: number; now: number; signal?: AbortSignal },
): Promise<number> => {
  let st = await stat(f.path)
  if (!st) return 0
  let prose = o.now - (st.mtime?.getTime() ?? 0) >= o.full
  let t: Tail | null = null
  try {
    t = await opened(g, f, o.signal)
    if (!t || !pending(t, st.size)) return 0
    let had = await requests(g, t.session)
    while (!o.signal?.aborted && pending(t, st.size)) {
      let at = t.at
      await pull(g, t, format(f, t), { ...o, prose })
      if (t.at == at && !behind(t) && !t.stream) break
    }
    await rest(g, t)
    return await requests(g, t.session) - had
  } catch (error) {
    if (!f.path.endsWith('.zst')) throw error
    console.error(error)
    return 0
  } finally {
    await t?.stream?.close()
  }
}

/**
 * Read what a Claude Code session has said into the graph now, to the end of
 * its transcript, rather than at the duty's next look: for a reader that
 * needs words said a moment ago, such as a save marking what a person just
 * typed (@yaks/memory `memory_save`). Only a session the duty has read before
 * names its transcript; any other, and a managed run, is left to the duty.
 * The entries are the ones the duty would write, under the same ids, so the
 * two never write a line twice. What `person` typed is signed with them.
 *
 * ```ts
 * import { caught } from '@yaks/session/service'
 *
 * // await caught(graph, session, { person: 'jeff' })
 * ```
 */
export let caught = async (
  g: Graph,
  session: Eid,
  o: { person?: string; signal?: AbortSignal } = {},
): Promise<void> => {
  let [s] = await g.get([session], [SESSION])
  let { id, transcript } = (s?.[SESSION] ?? {}) as Comp
  if (typeof id != 'string' || typeof transcript != 'string') return
  let [file] = await g.get([transcript])
  let path = file && await absolute(g, file)
  // A subagent's is in its session's directory (./files.ts `transcripts`).
  let parent = path?.match(/\/([^/]+)\/subagents\/agent-[^/]+$/)?.[1]
  if (!path?.endsWith(parent ? `/agent-${id}.jsonl` : `/${id}.jsonl`)) return
  let person = o.person &&
    ((await g.address([o.person])).get(o.person) ?? o.person)
  await through(g, { id, path, ...(parent ? { parent } : {}) }, {
    ...(person ? { person: person as Eid } : {}),
    full: FULL,
    now: Date.now(),
    signal: o.signal,
  })
}

/** A save only needs the matching input, not the rest of the transcript.
 * Only the configured person's actual Claude input can be signed this way. */
export let quoted = async (
  g: Graph,
  session: Eid,
  input: Parameters<NonNullable<Host['hear']>>[1],
  configured?: string,
): Promise<Bundle | undefined> => {
  if (!configured) return
  let named = await g.address([configured, input.by])
  let person = named.get(configured) ?? configured
  if (person != (named.get(input.by) ?? input.by)) return
  let fields = [
    'session.id',
    'session.transcript',
    ...g.vocab.comp('process') ? ['process'] : [],
  ]
  let [s] = await g.read(line`.entity.eid=${session} .fields=${fields}`)
  let { id, transcript } = (s?.[SESSION] ?? {}) as Comp
  if (s?.process || typeof id != 'string' || typeof transcript != 'string') {
    return
  }
  let [file] = await g.get([transcript], ['file'])
  let path = file && await absolute(g, file)
  if (!path?.endsWith(`/${id}.jsonl`)) return
  return await quote(
    g,
    await tail(g, path, { id, session }),
    claude,
    person,
    input.matches,
  )
}

/**
 * Read every transcript written since `since` to its end, as the duty would
 * but at once, then again for its model requests (./tail.ts `recount`), and
 * walk the graph's own sessions for theirs: what was written before requests
 * were read and measured; and title each subagent read before sessions were
 * titled. What `person` typed is signed with them. A managed run's
 * transcript is @yaks/spawn's (`recounted` there). Answers how many requests
 * it measured.
 *
 * ```ts
 * import { recounted } from '@yaks/session/service'
 *
 * // await recounted(graph, '2026-10-13')
 * ```
 */
export let recounted = async (
  g: Graph,
  since: string,
  o: Options & { person?: Eid; now?: number; signal?: AbortSignal } = {},
): Promise<number> => {
  let after = Date.parse(since)
  let now = o.now ?? Date.now()
  let from = await homes(o.homes, o.find)
  if (from.length) await g.apply(accountRows(from), { trusted: true })
  let all = await held(from)
  let found: Found[] = []
  for (let f of all) {
    if (((await stat(f.path))?.mtime?.getTime() ?? 0) >= after) found.push(f)
  }
  let wrote = 0
  for (let f of found) {
    if (o.signal?.aborted) break
    wrote += await through(g, f, {
      person: o.person,
      full: o.full ?? FULL,
      now,
      signal: o.signal,
    })
  }
  for (let f of found.filter((f) => !f.path.endsWith('.zst'))) {
    if (o.signal?.aborted) break
    let session = (await transcriptOf(g, f.path))?.session
    if (!session) continue
    if (await managed(g, String(session))) continue
    // A subagent read before sessions were titled is titled now.
    if (f.runner != 'codex' && f.parent) {
      await spawned(g, { ...f, parent: f.parent })
    }
    let [s] = await g.get([String(session)], [SESSION])
    if (f.runner == 'codex') {
      let source = header(f.path).source as {
        subagent?: { thread_spawn?: { parent_thread_id?: string } }
      } | undefined
      f.parent = source?.subagent?.thread_spawn?.parent_thread_id
    }
    let operator = (s?.[SESSION] as Comp | undefined)?.operator as
      | boolean
      | undefined
    wrote += await recount(
      g,
      f.path,
      f.runner == 'codex' ? rollout(f, { operator }) : format(f),
      { session: String(session), person: o.person, signal: o.signal },
    )
  }
  return wrote + await natives(g, since, o.signal)
}

/**
 * The copy each provider keeps of its threads on this machine (Claude Code's
 * transcripts, Codex's rollouts), by the provider's id for the thread: where
 * it is and how its lines read. A managed run's own log can be tidied away
 * while its provider's copy stays (@yaks/spawn `recounted`).
 *
 * ```ts
 * import { kept } from '@yaks/session/service'
 *
 * // let copy = (await kept()).get(thread)
 * ```
 */
export let kept = async (
  o: Options = {},
): Promise<Map<string, Copy>> =>
  new Map(
    (await held(await homes(o.homes, o.find)))
      .filter((f) => !f.parent)
      .map((f): [string, Copy] => [f.id, {
        path: f.path,
        read: format(f),
        runner: f.runner,
        ...f.path.endsWith('.zst')
          ? { stream: (signal) => archive(f.path, signal) }
          : {},
      }]),
  )

/** A provider's copy of a thread: where it is, how its lines read, and, where
 * the file is compressed, its text as a stream. */
export type Copy = {
  path: string
  read: Reader
  stream?: (signal?: AbortSignal) => Chunks
  runner?: Found['runner']
}

// What each request of the graph's own sessions carried (./parts.ts), walked
// from their entries as the graph holds them, for the requests written before
// the runner recorded it at send time (./react.ts). Their fixed part never
// reached the graph, so it is sized from each session's first request.
let natives = async (
  g: Graph,
  since: string,
  signal?: AbortSignal,
): Promise<number> => {
  let owed = await g.rows(
    line`.ask .usage !lines !context_parts .created.at>=${since} .fields=entry.session`,
  ) as { 'entry.session'?: Eid }[]
  let sessions = [...new Set(owed.map((r) => r['entry.session']))]
    .filter((s): s is Eid => !!s)
  let names = new Map(
    (await g.read('.tool *')).map((b) => [
      b.entity.eid,
      String((b.tool as Comp).name),
    ]),
  )
  let wrote = 0
  for (let session of sessions) {
    if (signal?.aborted) break
    let w = walker({ names })
    let [held] = await g.get([session], ['fixed'])
    let bundles: Bundle[] = []
    for (
      let b of await g.read(line`.entry.session=${session} .order=entry.seq *`)
    ) {
      let made = step(w, b)
      if (!b.usage || b.context_parts) continue
      bundles.push(...made.filter((m) => !m.fixed || !held?.fixed))
    }
    for (let i = 0; i < bundles.length; i += BATCH) {
      await g.apply(bundles.slice(i, i + BATCH), {
        trusted: true,
        stamp: false,
      })
    }
    wrote += bundles.filter((b) => b.context_parts).length
  }
  return wrote
}
