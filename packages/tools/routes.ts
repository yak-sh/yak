// A declared tool at an HTTP door. The host resolves the tool and caller;
// this reads the invocation and answers its result or expected refusal.
import { argsOf } from '@yaks/graph/call'
import { mint } from '@yaks/graph/mint'
import type { Actor, Bundle, Comp, Graph } from '@yaks/graph'
import type { ToolArgs } from '@yaks/vocab'
import type { Runs } from '@yaks/graph/tools'
import { errorsText, toolCheck, validateToolOutput } from '@yaks/vocab/tools'
import type { Runner } from './runner.ts'
import { answerOf, faulted, faultOf, structured, toolEid } from './result.ts'
import { valued } from './value.ts'
import { parsed } from './args.ts'
import { CallError, refused } from './errors.ts'

type Handler = (request: Request) => Response | Promise<Response>
type Route = {
  method: string
  path: string
  pattern?: URLPattern
  handle: Handler
}
let object = (v: unknown): v is Record<string, unknown> =>
  !!v && typeof v == 'object' && !Array.isArray(v)

// What runs a command: by its name and arguments, and `at`, where the
// caller named where it is.
type Run = (
  name: string,
  args: Record<string, unknown>,
  at?: string,
) => Promise<Record<string, unknown>>

/** POST `{name,args,at?}` to one caller-scoped command runner. */
let command = (run: Run): Handler => async (req) => {
  if (req.method != 'POST') {
    return Response.json({
      error: { code: 'method_not_allowed', message: 'command takes POST' },
    }, { status: 405 })
  }
  try {
    let body = await bodyOf(req, 'command body')
    if (typeof body.name != 'string' || !body.name) {
      throw new CallError('arguments', 'command needs a name')
    }
    if (body.at != null && typeof body.at != 'string') {
      throw new CallError('arguments', 'command at must be a string')
    }
    let out = await run(body.name, parsed(body.args), body.at ?? undefined)
    return Response.json({ ...out, ok: true })
  } catch (e) {
    return refused(e)
  }
}

/** One HTTP route for a host that offers declared command invocation. */
export let routes = (host: { command?: Run }): Route[] =>
  host.command
    ? [{ method: 'POST', path: '/command', handle: command(host.command) }]
    : []

type Action<A> = (graph: Graph, args: A, call: Bundle) => unknown

/** One value-returning action per tool, typed from the input declarations. */
export type Actions<Defs> = {
  [K in keyof Defs]: Action<ToolArgs<Defs[K]>>
}

/** Implement tools that return values, with the runner supplying the graph
 * and validated arguments and keeping the answer as output{source, value}. */
export let valuedRuns = <A extends Record<string, object>>(
  actions: {
    [K in keyof A]: Action<A[K]>
  },
): Runs => {
  let runs: Runs = {}
  for (let name in actions) {
    runs[name] = async (call, graph) => [
      valued(
        call,
        await actions[name](graph, argsOf(call) as A[typeof name], call),
      ),
    ]
  }
  return runs
}

/** The caller and invocation boundaries of a composed host. */
export type ToolHost = {
  runner: Pick<Runner, 'admit'>
  who: (request: Request) => Actor | null | Promise<Actor | null>
  offers?: (request: Request) => string[] | undefined
}

/** Run an offered tool on behalf of the HTTP caller. Check the JSON itself
 * before the runner can interpret a string as the list or number it spells. */
export let runTool = async (
  host: ToolHost,
  request: Request,
  name: string,
  args: Record<string, unknown>,
): Promise<Record<string, unknown>> => {
  let actor = await host.who(request)
  let offered = host.offers?.(request)
  if (offered && !offered.includes(name)) {
    throw new CallError('access', 'tool unavailable')
  }
  let eid = mint()
  let run = host.runner.admit({
    entity: { eid },
    call: { to: toolEid(name), args },
    ...actor && { $actor: actor },
  })
  if (!run || run.tool.name != name) {
    throw new CallError('missing', 'unknown tool')
  }
  let { tool } = run
  if (tool.inputSchema) {
    let errors = toolCheck(tool.inputSchema)(args)
    if (errors.length) {
      throw new CallError(
        'arguments',
        errorsText(errors, tool.inputSchema, args),
      )
    }
  }
  if (!tool.readOnly) await run.ensure()
  let landed = await (tool.readOnly ? run.read() : run.call())
  if (faulted(landed, eid)) {
    let fault = faultOf(landed, eid)
    let code = (fault?.refusal as Comp | undefined)?.code
    if (code) {
      throw new CallError(String(code), String((fault?.content as Comp)?.body))
    }
    throw new Error(`Tool ${name} failed`)
  }
  let value = structured(tool, answerOf(landed, eid))
  validateToolOutput(tool, value)
  return value
}

/** A named route whose JSON body and decoded :parameters are tool arguments.
 * A name in the path wins over the same name in the body. */
export type Binding<Name extends string = string> = {
  method: string
  path: string
  tool: Name
  body?: 'json'
  status?: number
  /** Default to {error: message}. 'detail' keeps the /command error object. */
  error?: 'message' | 'detail'
}

let parameters = (pattern: URLPattern, request: Request) => {
  let hit = pattern.exec(request.url)
  if (!hit) throw new CallError('missing', 'unknown route')
  try {
    return Object.fromEntries(
      Object.entries(hit.pathname.groups).flatMap(
        ([name, value]) =>
          value == null ? [] : [[name, decodeURIComponent(value)]],
      ),
    )
  } catch (e) {
    if (!(e instanceof URIError)) throw e
    throw new CallError('arguments', 'invalid path encoding')
  }
}

let bodyOf = async (request: Request, label = 'body') => {
  let value: unknown = await request.json().catch((e) => {
    if (!(e instanceof SyntaxError)) throw e
    throw new CallError('arguments', label + ' must be JSON')
  })
  if (!object(value)) {
    throw new CallError('arguments', label + ' must be an object')
  }
  return value
}

/** The routes facet for one plugin's named tool bindings. */
export let toolRoutes =
  (bindings: readonly Binding[]): (host: ToolHost) => Route[] => (host) =>
    bindings.map(({ method, path, tool, body, status = 200, error }) => {
      let pattern = path.includes('/:')
        ? new URLPattern({ pathname: path })
        : undefined
      return {
        method,
        path,
        pattern,
        async handle(request) {
          try {
            let args = {
              ...body && await bodyOf(request),
              ...pattern && parameters(pattern, request),
            }
            return Response.json(await runTool(host, request, tool, args), {
              status,
            })
          } catch (e) {
            return refused(e, error ?? 'message')
          }
        },
      }
    })
