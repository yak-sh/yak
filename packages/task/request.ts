// The person's request a task came from, given as words (`request` on task_new
// and task_update). The graph holds a person's words once, where they were
// said, and a task cites them there, as it cites the memories `from` names. So
// the words are found in what the person wrote here; a host whose caller talks
// with the person somewhere this graph can't read lends `keep`, which keeps
// them under that conversation; and words found nowhere are saved as a memory
// is (@yaks/memory).

import type { Bundle, Comp, Graph } from '@yaks/graph'
import { TOLD, who } from '@yaks/graph/call'
import { linking } from '@yaks/edge'
import type { Host } from '@yaks/host'
import { saved } from '@yaks/memory'
import { spokenAt } from '@yaks/memory/tools'

/** Words a task cites: the entity holding them, and the rows written with the
 * task for it. */
export type Kept = { entry: string; rows?: Bundle[] }

/** What a host says of whose words a call passes on. */
export type Requesting = {
  /** the person, where neither the call nor the config names them */
  person?: string
  /** keeps words said in a conversation this graph has no transcript of */
  keep?: (words: string) => Promise<Kept>
  /** components the host puts on words saved here, such as whom they are for */
  mark?: Record<string, Comp>
}

/** What the task tools read of their host. */
export type Lending = Partial<Pick<Host, 'hear' | 'remotes' | 'report'>> & {
  config?: { person?: string }
}

/** The mark that opens `entry`, a person's words, to whoever may open a task
 * citing it (`task_request{}`). */
export let opened = (entry: string): Bundle => ({
  entity: { eid: entry },
  task_request: {},
})

/** Cite `entry`, the person's own words, as the request `task` came from. */
export let citeRequest = async (
  g: Pick<Graph, 'apply'>,
  task: string,
  entry: string,
): Promise<void> => {
  await g.apply([opened(entry), ...linking(task, 'cites', [entry])], {
    trusted: true,
  })
}

let WORDS = '$task-request'

/** The words `call` passes on as the request, ready to cite: nothing when it
 * passes none, and a line for the caller when nobody can be named as having
 * said them. */
export let requested = async (
  call: Bundle,
  graph: Graph,
  host: Lending,
  lent: Requesting,
): Promise<{ from: string[]; rows: Bundle[] }> => {
  let { args, person } = (call.call ?? {}) as Comp & {
    args?: Record<string, unknown>
    person?: string
  }
  let words = typeof args?.request == 'string' ? args.request.trim() : ''
  if (!words) return { from: [], rows: [] }
  // A rehearsal keeps nothing, and `keep` writes on its own.
  if (lent.keep && args?.check !== true) {
    let { entry, rows = [] } = await lent.keep(words)
    return { from: [entry], rows }
  }
  let named = lent.person ?? person ?? host.config?.person
  let by = named && ((await graph.address([named])).get(named) ?? named)
  let found = by &&
    await spokenAt(host, graph, words, by, {
      via: who(call)?.via,
      latest: true,
    })
  if (found) return { from: [found.entity.eid], rows: [] }
  if (by && graph.vocab.comp('memory')) {
    return {
      from: [WORDS],
      rows: saved({ eid: WORDS, said: words, feedback: by })
        .map((b) => ({ ...b, ...lent.mark })),
    }
  }
  return {
    from: [],
    rows: [{
      entity: { eid: TOLD },
      content: {
        body:
          'The request was not kept: this graph names no person who said it.',
      },
      output: { source: call.entity.eid },
    }],
  }
}
