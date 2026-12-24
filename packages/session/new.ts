// `session_new`: open a session with its first words, and wait for its reply. It
// writes the line that asks for a turn; the runner takes it wherever the host's
// effects are worked.
import type { Bundle } from '@yaks/graph'
import { argsOf, who } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { Refused } from '@yaks/graph/errors'
import type { Workspaces } from '@yaks/machine/targets'
import { WORK, type Work } from '@yaks/model/route'
import { ORACLE } from '@yaks/topic'
import { begin } from './begin.ts'
import { defaultUsing, usingFor } from './default.ts'
import { openingFor } from './instructions.ts'
import { settled } from './reply.ts'
import { usingNamed } from './using.ts'

/** What a new session takes from its host: the machines its instruction files
 * are read from, and the signal that ends a wait. */
export type Opens = { workspaces?: Workspaces; stopping?: AbortSignal }

let word = (args: Record<string, unknown>, name: string) => {
  let v = args[name]
  return typeof v == 'string' ? v : undefined
}

/** Open a session as `call` asks, answering its reply or the session. */
export let opened = async (
  call: Bundle,
  graph: Parameters<Runs[string]>[1],
  host: Opens = {},
): Promise<Bundle[]> => {
  let args = argsOf(call)
  let prompt = word(args, 'prompt')
  if (!prompt && args.tui !== true) {
    throw new Refused('session new needs a prompt without --tui')
  }
  let provider = word(args, 'provider')
  let model = word(args, 'model')
  let tier = word(args, 'tier')
  let kind = word(args, 'kind') as Work | undefined
  let work = word(args, 'work')
  let using = model || provider
    ? await usingNamed(graph, provider, model)
    : tier || kind
    ? { grade: tier ?? WORK[kind!], work: kind ?? 'code' }
    : work
    ? await usingFor(graph, work)
    : await defaultUsing(graph)
  let effort = word(args, 'effort')
  // A session opened on a topic wears the oracle unless it names another.
  let topic = word(args, 'topic')
  let persona = word(args, 'persona') ?? (topic ? ORACLE : undefined)
  let home = args.workspace
    ? {
      workspace: String(args.workspace),
      ...args.cwd ? { cwd: String(args.cwd) } : {},
    }
    : args.cwd
    ? { cwd: String(args.cwd) }
    : {}
  let id = crypto.randomUUID()
  let via = who(call)?.via
  let opening = await openingFor(
    graph,
    home,
    host.workspaces,
    { persona, work, topic, starter: via },
  )
  let s = await begin(graph, prompt || undefined, {
    eid: id,
    home,
    ...opening,
    work,
    ...topic ? { topic } : {},
    by: who(call)?.by,
    via,
    using: { ...using, ...effort ? { effort } : {} },
  })
  return prompt && args.wait !== false
    ? await settled(graph, s, host.stopping)
    : await graph.get([s])
}
