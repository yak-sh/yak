// What an agent can ask for here, exported as `@yaks/persona/tools`: the
// implementations behind `persona_read` and `persona_sync` in ./vocab.json.
//
// `persona_read` returns text — a `content{body}` entity with `output{source}`
// naming the call it came from (@yaks/tools' components, the shape every
// transport already renders) — not a file and not a path. `persona_sync` is
// where that text becomes files: each project's personas in its checkout
// (./files.ts), and a line for each file that moved.

import * as systemProcess from '@yaks/process/system'

import type { Bundle, Graph } from '@yaks/graph'
import { argsOf } from '@yaks/graph/call'
import { Arguments, Refused } from '@yaks/graph/errors'
import type { Runs } from '@yaks/graph/tools'
import { plan, sync } from '@yaks/mirror'
import { link, personaMirror, remembered } from './files.ts'
import { voice } from './voice.ts'
import { wear } from './worn.ts'

let answer = (call: Bundle, body: string): Bundle[] => [{
  entity: { eid: '$voice' },
  content: { body },
  output: { source: call.entity.eid },
}]

let CURRENT = 'every persona file is current'

// What a sync did. A file that could not be written is not the caller's to
// fix, so it throws, and the call is recorded as failed.
let synced = async (graph: Graph, db?: string): Promise<string> => {
  let m = await personaMirror(graph, remembered(db))
  let done = await sync(m.binding)
  let links = await link(m.links)
  let failed = [...done.failed, ...links.failed]
  if (failed.length) throw new Error(failed.join('\n'))
  let lines = [
    ...done.wrote.map((p) => `wrote ${p}`),
    ...done.removed.map((p) => `removed ${p}`),
    ...links.linked.map((p) => `linked ${p}`),
    ...links.unlinked.map((p) => `unlinked ${p}`),
    ...done.conflicts.map((p) =>
      `left ${p}: edited by hand while the graph moved; delete it to take ` +
      "the graph's"
    ),
  ]
  return lines.join('\n') || CURRENT
}

// What a sync would do, without doing it.
let drift = async (graph: Graph, db?: string): Promise<string> => {
  let m = await personaMirror(graph, remembered(db))
  return [
    ...(await plan(m.binding))
      .filter((p) => p.act != 'same')
      .map((p) =>
        `${
          p.act == 'conflict' ? 'conflict' : p.text == null ? 'remove' : 'write'
        } ${p.path}`
      ),
    ...m.links.map((l) => `${l.to == null ? 'unlink' : 'link'} ${l.path}`),
  ].join('\n') || CURRENT
}

/** The implementations behind the tools ./vocab.json declares. The host's
 * config names the database, beside which `persona_sync` remembers what each
 * file last agreed on. */
export let runs = (host?: { config?: { db?: string } }): Runs => {
  let db = host?.config?.db ?? systemProcess.env.get('DB_PATH')
  return {
    persona_read: async (call, graph): Promise<Bundle[]> => {
      let said = String(argsOf(call).persona ?? '').trim()
      if (!said) throw new Arguments('Give a persona.')
      // Read through the graph, never its storage: a graph narrowed to one
      // reader answers only what they may see.
      let worn = await wear(graph, graph.vocab)(said)
      // An entity that is not a persona is refused rather than rendered as an
      // empty document: a caller that named a task would otherwise read the
      // task's own body as instructions.
      if (!worn) throw new Refused(`no persona called ${said}`)
      return answer(call, voice(graph.vocab)(worn))
    },
    persona_sync: async (call, graph): Promise<Bundle[]> =>
      answer(
        call,
        argsOf(call).check == true
          ? await drift(graph, db)
          : await synced(graph, db),
      ),
  }
}
