import type { TextTail } from '@yaks/file'
import { tailTextSync } from '@yaks/file/io'
import type { Graph } from '@yaks/graph'
import type { Host } from '@yaks/host'
import { cwd, env } from '@yaks/process/system'
// Prompt timing is local. The hook reads its transcript without retrieving
// historical context or opening a graph.
import { promptContext, promptHook } from './prompt.ts'

/** The graph a command line opens for a local half that reads it. */
type Lent = {
  graph: <T>(use: (g: Graph) => Promise<T>) => Promise<T>
}

type Tools = {
  session_context: (
    args: Record<string, unknown>,
    context: {
      json: boolean
      config?: string
      out: (text: string) => void
      report?: Host['report']
    },
  ) => number | undefined | Promise<number>
  session_new: (
    args: Record<string, unknown>,
    context: Lent,
  ) => Promise<undefined>
}

/** The command line's local halves, reading transcripts through `tail`. */
export let local = (tail: TextTail): Tools => ({
  // The local command supplies its own checkout before the stored call. A
  // remote invocation never observes the server's directory.
  session_new: async (
    args: Record<string, unknown>,
    context: Lent,
  ): Promise<undefined> => {
    if (args.workspace != null) return undefined
    let { homeAt } = await import('./checkout.ts')
    let home = await context.graph((g) => homeAt(g, cwd()))
    if (home.workspace) {
      args.workspace = home.workspace
      args.cwd ??= home.cwd
    }
    return undefined
  },
  session_context: (args, context) => {
    // Structured output retains the ordinary tool runner's bundle contract.
    if (context.json) return undefined
    let prompt = promptHook(args.hook)
    if (prompt) {
      let body = promptContext(prompt, tail)
      if (body) context.out(body)
      let exit = env.get('YAK_PROMPT_HOOK_EXIT')
      // curl reports an HTTP error as 22. The server already handled it.
      if (
        context.report && exit && /^\d+$/.test(exit) &&
        !['0', '22'].includes(exit)
      ) {
        let error = new Error(
          exit == '28'
            ? 'The prompt recall hook timed out before it received an HTTP answer'
            : 'The prompt recall hook could not reach its HTTP door',
        )
        return Promise.resolve(context.report(error, {
          tags: { step: 'prompt recall transport', curl_exit: exit },
        })).then(() => 0)
      }
      return 0
    }
    // Missing/malformed hooks without an explicit session are no-ops too.
    if (args.session) return undefined
    try {
      if (JSON.parse(String(args.hook))?.session_id) return undefined
    } catch { /* A malformed hook says nothing. */ }
    return 0
  },
})

export let tools: Tools = local(tailTextSync)
