// A store's tools as a worker beside it uses them (./hired.ts), over the
// store's door. The body of a tool runs in the store, whose reader, index and
// machine it was written for; checking its arguments, signing what it answers
// and landing that stay with the worker's own runner, under its run's claim.
import { refusal } from '@yaks/api/refuse'
import type { Bundle, Graph, NamedTool } from '@yaks/graph'
import { within } from '@yaks/tools/call-door'
import { CallError, statusOf } from '@yaks/tools/errors'
import { type Go, posting } from '@yaks/tools/over'
import type { Vocab } from '@yaks/vocab'
import { decode, stringify } from '@yaks/vocab/wire'
import type { Meaning } from './facets.ts'
import type { Host } from './mod.ts'

/** Where a store answers for its tools. */
export let TOOLS = '/host/tools'

// The status of what a tool threw. The door itself answered, so its own status
// says so: one past 500 would be reported here as well as by the worker.
let THREW = 'x-threw'

type Asked =
  | { verb: 'list' }
  | { verb: 'run' | 'recover'; tool: string; call: Bundle }
  | { verb: 'reply'; call: Bundle; answer: Bundle[]; wrote: Bundle[] }
  | { verb: 'meaning'; words: string; opts?: Parameters<Meaning>[1] }

type Listed = {
  tools: Omit<NamedTool, 'run'>[]
  recovers: string[]
  replies: boolean
  means: boolean
}

/** What a store lends a worker of its tools. */
export type StoreTools = Pick<Host, 'tools' | 'reply' | 'meaning'>

/** That path, for a host to serve beside its effects door to requests it
 * trusts and to nobody else. */
export let toolDoor = (
  host: () => StoreTools,
): Record<string, (request: Request, graph: Graph) => Promise<Response>> => ({
  [TOOLS]: async (request, graph) => {
    let bundles = (all: Bundle[]) => decode(graph.vocab, all)
    let answer = async (asked: Asked): Promise<unknown> => {
      let { tools, reply, meaning } = host()
      if (asked.verb == 'list') {
        return {
          tools,
          recovers: tools.filter((t) => t.recover).map((t) => t.name),
          replies: !!reply,
          means: !!meaning,
        }
      }
      if (asked.verb == 'meaning') {
        return await meaning?.(asked.words, asked.opts) ?? []
      }
      let [call] = bundles([asked.call])
      if (asked.verb == 'reply') {
        let { answer, wrote } = asked
        return await reply?.(call, bundles(answer), bundles(wrote)) ?? []
      }
      let tool = tools.find((t) => t.name == asked.tool)
      if (!tool) throw new CallError('tool', `no such tool: ${asked.tool}`)
      return await within(
        tool,
        call,
        () =>
          asked.verb == 'recover'
            ? tool.recover!(call, graph)
            : tool.run(call, graph, request.signal),
      )
    }
    // What it throws is the worker's runner's to report, so the door says it
    // to the worker alone.
    let headers = { 'content-type': 'application/json' }
    try {
      let said = await answer(await request.json())
      return new Response(stringify(said), { headers })
    } catch (error) {
      return new Response(stringify(refusal(error)), {
        headers: { ...headers, [THREW]: String(statusOf(error)) },
      })
    }
  },
})

/** The other half: the tools of the store `go` reaches, listed once, each
 * running there. */
export let storeTools = async (
  go: Go,
  vocab: () => Vocab,
): Promise<StoreTools> => {
  let post = posting(async (path, init) => {
    let response = await go(path, init)
    let threw = response.headers.get(THREW)
    return threw
      ? new Response(response.body, { status: Number(threw) })
      : response
  })
  let ask = <T>(asked: Asked, signal?: AbortSignal) =>
    post<T>(TOOLS, asked, signal)
  let bundles = async (asked: Asked, signal?: AbortSignal) =>
    decode(vocab(), await ask<Bundle[]>(asked, signal))
  let { tools, recovers, replies, means } = await ask<Listed>({ verb: 'list' })
  return {
    tools: tools.map((said) => ({
      ...said,
      run: (call, _graph, signal) =>
        bundles({ verb: 'run', tool: said.name, call }, signal),
      ...recovers.includes(said.name)
        ? {
          recover: (call: Bundle) =>
            bundles({ verb: 'recover', tool: said.name, call }),
        }
        : {},
    })),
    ...replies
      ? {
        reply: (call, answer, wrote) =>
          bundles({ verb: 'reply', call, answer, wrote }),
      }
      : {},
    ...means
      ? { meaning: (words, opts) => ask({ verb: 'meaning', words, opts }) }
      : {},
  }
}
