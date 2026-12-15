import { tailTextSync } from '@yaks/file/io'
import type { Host } from '@yaks/host'
import { env } from '@yaks/process/system'
// Prompt timing is local. The hook reads its transcript without retrieving
// historical context or opening a graph.
import { promptContext, promptHook } from './prompt.ts'

export let tools: {
  session_context: (
    args: Record<string, unknown>,
    context: {
      json: boolean
      config?: string
      out: (text: string) => void
      report?: Host['report']
    },
  ) => number | undefined | Promise<number>
} = {
  session_context: (args, context) => {
    // Structured output retains the ordinary tool runner's bundle contract.
    if (context.json) return undefined
    let prompt = promptHook(args.hook)
    if (prompt) {
      let body = promptContext(prompt, tailTextSync)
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
}
