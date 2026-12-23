// Managed Codex runs read their conversation from stdout, but their model
// requests from the rollout. A stdout completion reports the thread total,
// not the cost of even one turn, and must never become a request.
import { onDisk } from '@yaks/file/local'
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { archive } from './archive.ts'
import { imported, merge } from './imported.ts'
import { records } from './log.ts'
import { fix, step, walker } from './parts.ts'
import { codexRolloutReader, type Event } from './readers.ts'

type Request = { at: string; turn?: string }
type Scope = {
  since?: string
  until?: string
  signal?: AbortSignal
  ask?: Comp | ((request: Request) => Comp | undefined)
}

let eventOf = (raw: string): Event => {
  try {
    let value = JSON.parse(raw)
    return value && typeof value == 'object' ? value : {}
  } catch {
    return {}
  }
}

/** Append each model request in the rollout within this run's bounds. A
 * replay finds the same response IDs. Requests are passive: recording spend
 * after the run ended must not change what the transcript owes. Returns the
 * number observed, including requests already stored. */
export let codexRequests = async (
  g: Graph,
  session: Eid,
  path: string,
  scope: Scope = {},
): Promise<number> => {
  let [file] = await onDisk(g, path)
  let read = codexRolloutReader()
  let walk = walker()
  let stream = path.endsWith('.zst') ? archive(path, scope.signal) : undefined
  let ids = new Set<string>()
  let count = 0, turn: string | undefined, line = 0
  let batch = new Map<Eid, Bundle>()
  let flush = async () => {
    let held = new Set(
      (await g.get([...batch.keys()], ['entry', 'model']))
        .filter((b) => b.entry || b.model).map((b) => b.entity.eid),
    )
    let fresh = [...batch.values()].filter((b) =>
      (b.entry || b.model) && !held.has(b.entity.eid)
    )
    let fixed = batch.get(session)
    if (fixed?.fixed && fresh.some((b) => b.entry)) fresh.push(fixed)
    batch.clear()
    if (fresh.length) await g.apply([file, ...fresh], { trusted: true })
  }
  try {
    for await (let raw of records(path, stream)) {
      if (scope.signal?.aborted) break
      line++
      let e = eventOf(raw)
      let p = e.payload as Event | undefined
      if (p?.type == 'task_started') turn = String(p.turn_id ?? '')
      let said = read(e)
      for (let f of said.fixed ?? []) fix(walk, f)
      let at = said.at
      let used = said.entries.find((c) => c.ask && c.usage)
      let place = { session, path, file: file.entity.eid, line, own: false }
      if (!used) {
        for (let b of imported({ entries: said.entries }, place)) step(walk, b)
        continue
      }
      let id = e.type == 'token_usage_record' && p?.turn_id
      let inside = at && !(scope.since && at < scope.since) &&
        !(scope.until && at >= scope.until)
      let ask = at && inside &&
        (typeof scope.ask == 'function'
          ? scope.ask({ at, turn: id ? String(id) : turn })
          : scope.ask ?? {})
      if (ids.has(String(used.ask.id))) continue
      ids.add(String(used.ask.id))
      let { to, ...boundary } = ask || {}
      let rows = imported({
        entries: [{ ...used, ask: { ...boundary, ...used.ask }, notice: {} }],
      }, place)
      for (let b of rows) {
        if (b.ask && to && !used.ask.to) b.ask = { ...b.ask as Comp, to }
        let owed = step(walk, b)
        if (!ask) continue
        batch.set(b.entity.eid, { ...b, $at: at })
        for (let part of owed) {
          let prior = batch.get(part.entity.eid)
          batch.set(part.entity.eid, prior ? merge(prior, part) : part)
        }
      }
      if (ask) count++
      if (batch.size >= 100) await flush()
    }
    if (batch.size) await flush()
  } finally {
    await stream?.close()
  }
  return count
}
