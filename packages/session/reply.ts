// Waiting on a session somebody else runs: until it replies, or until the
// command its provider runs has started, and whether it runs outside the graph
// at all.
import type { Bundle, Comp, Eid, Graph } from '@yaks/graph'
import { PROVIDER } from '@yaks/model'
import { newestOf } from './reach.ts'
import { requested } from './wake.ts'
import { seqOf } from './state.ts'
import { changes } from './wait.ts'

// What a session is doing while it is still working: owing a turn, owing a
// tool's answer, or waiting for a place to run.
export let WORKING: string[] = ['pending', 'running', 'queued']

// A transcript's newest entry, read alone: a reply to a long transcript never
// reads the rest of it.
let newest = async (graph: Graph, s: Eid): Promise<Bundle[]> => {
  let last = await newestOf(graph, s)
  return last ? [last] : []
}

// Wait for the reply: once the session's own computed status (@yaks/session
// status.ts, one statement over the store) says it is no longer working, where
// it settled — the newest entry, which is the model's reply, or the error or
// stop it ended on. A host winding down stops waiting and answers the newest
// entry as it stands; the session goes on wherever it runs.
export let settled = async (
  graph: Graph,
  s: Eid,
  stopping?: AbortSignal,
): Promise<Bundle[]> => {
  for await (let done of changes(graph, { signal: stopping })) {
    let [self] = await graph.get([s], ['session'])
    let status = (self?.session as Comp | undefined)?.status
    if (!WORKING.includes(String(status)) || done) {
      return await newest(graph, s)
    }
  }
  throw new Error('wait ended without a final read')
}

// Wait for the run a send asked a command to start: once its process is
// launched (@yaks/spawn stamps a pid and clears the last run's exit), the
// session as it stands, for that run gives no reply until it ends; one that
// failed to launch answers where it settled.
export let begun = async (
  graph: Graph,
  s: Eid,
  request: Eid,
  stopping?: AbortSignal,
): Promise<Bundle[]> => {
  let comps = ['process', 'exit', 'session', 'stop'].filter((c) =>
    graph.vocab.comp(c)
  )
  for await (let done of changes(graph, { signal: stopping })) {
    let [row] = await graph.get([s], comps)
    let status = (row?.session as Comp | undefined)?.status
    let process = row?.process as Comp | undefined
    let active = process?.request
    if (process?.pid != null && !row?.exit && typeof active == 'string') {
      if (active == request) return await graph.get([s])
      let [running, asked] = await graph.get([active, request], ['entry'])
      if (running?.entry && asked?.entry && seqOf(running) >= seqOf(asked)) {
        return await graph.get([s])
      }
    }
    if (
      done || row?.stop ||
      (!WORKING.includes(String(status)) && !await requested(graph, s))
    ) {
      return await newest(graph, s)
    }
  }
  throw new Error('wait ended without a final read')
}

// Whether a provider is a command its runs are processes of (@yaks/spawn).
export let commanded = async (graph: Graph, using?: Comp): Promise<boolean> => {
  if (!using?.provider) return false
  let [p] = await graph.get([String(using.provider)], [PROVIDER])
  return (p?.[PROVIDER] as Comp | undefined)?.transport == 'process'
}

// A transcript's statuses once its run is over.
let OVER = ['stopped', 'failed']

// Whether a session's run goes on outside the graph: a command its provider
// runs (@yaks/spawn), started or about to be, or a harness that reads its own
// file. A command's run that has ended is asked for its next run instead; a
// harness's file never is.
export let elsewhere = async (
  graph: Graph,
  s: Eid,
  using?: Comp,
): Promise<boolean> => {
  if (!graph.vocab.comp('knock')) return false
  let comps = ['native', 'process', 'exit', 'session']
  let [row] = await graph.get([s], comps.filter((c) => graph.vocab.comp(c)))
  let self = row?.session as Comp | undefined
  // A harness's own file is never ours to run, over or not.
  if (row && !row.process && self?.transcript) return true
  if (
    !row || row.native || row.exit || self?.ended == true ||
    OVER.includes(String(self?.status))
  ) return false
  return !!row.process || !!self?.transcript || await commanded(graph, using)
}
