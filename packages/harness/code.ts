// code_mode for a session here: a script over the host's tools, which filters,
// joins, repeats and waits where a shell command would pipe, loop and sleep.
import { expiredNote } from '@yaks/tools/expired'
import { type Evaluate, LOCAL_LIMITS, type Strip, tool } from '@yaks/code-mode'
import { evaluator } from '@yaks/code-mode/deno'
import { outputValue } from '@yaks/context'
import type { Comp, Graph, Tool as GraphTool } from '@yaks/graph'
import type { Host } from '@yaks/host'
import type { Tool, ToolContext } from '@yaks/session'
import { ToolError } from '@yaks/session'
import { registry, type Reply, runner } from '@yaks/tools'
import { namedRow } from './results.ts'
import { graphTools, placed, placeOf } from './tools.ts'

let stripped: Strip = async (path, source) =>
  (await import('@yaks/esbuild/strip')).compiled(path, source)

/** The tool that runs a script over `tools`, each call it makes attributed to
 * the session that asked and made in its directory, as a direct one is. The
 * session's withdrawal ends the script. */
export let codeTool = (
  g: Graph,
  opts: {
    tools: GraphTool[]
    reply?: Reply
    readable?: Host['readable']
    evaluate?: Evaluate
    strip?: Strip
  },
): Tool => {
  let tools = registry([{ name: 'yaks', tools: opts.tools }])
  let nested = runner(g, { tools, host: g })
  let evaluate = opts.evaluate ?? evaluator()
  let made = (ctx?: ToolContext): Tool =>
    graphTools(g, {
      reply: opts.reply,
      readable: opts.readable,
      tools: [tool(tools, nested, evaluate, opts.strip ?? stripped, {
        limits: LOCAL_LIMITS,
        signal: ctx?.signal,
        current: async () => {
          let cwd = await placeOf(g, ctx?.session)
          return {
            admit: (asked) => {
              let call = asked.call as Comp
              let found = tools.get(String(call.to))
              return nested.admit(
                found
                  ? {
                    ...asked,
                    call: { ...call, args: placed(found, call.args, cwd) },
                  }
                  : asked,
              )
            },
          }
        },
        kept: {
          keep: (value) => Promise.resolve(value),
          read: async (id) => {
            let row = await namedRow(g, id, ctx?.session)
            let gone = row && expiredNote(row)
            if (gone) throw new ToolError('result', gone)
            let output = row?.context_output as Comp | undefined
            if (!output || output.reader) {
              throw new ToolError('result', `No kept result has the id ${id}`)
            }
            return (row!.result as Comp | undefined)?.value ??
              outputValue(String(output.body))
          },
        },
      })],
    })[0]
  return {
    ...made(),
    run: (args, ctx) => made(ctx).run(args, ctx),
  }
}
