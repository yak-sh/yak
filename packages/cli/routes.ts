// The routes facet, exported as `@yaks/cli/routes`: a command line, run by the
// `yak serve` that holds this graph and the CLI loaded. ./host.ts composes it
// into every web host opened from a config file.
//
// The line runs through `cli` (./run.ts), the same grammar, pages and printing
// as a line run in its own process, with what that process would have read (its
// environment, directory and terminal) handed in. Its tool is a call to this
// host's own `/mcp`, the one a command makes of a running server (./warm.ts),
// so the route adds a way to type a call and no new authority.
//
// It answers 204 to every line it does not run whole, having run nothing, and
// the client starts the CLI for it (./line.ts): one that reads a file or
// stdin, starts a process, holds the terminal, waits, asks yaks.app, or that
// the grammar refuses, since the server may be older than the checkout.

import type { Handler, Route } from '@yaks/api'
import { readBody, within } from '@yaks/api'
import { DB } from '@yaks/api/address'
import { resolve } from 'node:path'
import { type Line, PATH, type Said } from './line.ts'
import type { Command, Ctx } from './run.ts'

/** What this facet reads off its host. */
export type Hosting = {
  config: { db?: string }
  handler?: Handler
  early?: (make: () => Promise<unknown>) => void
}

/** The config file the host was opened from. */
export type Options = { config?: string }

// The built-in commands that only print what this process already holds.
let PRINTS = new Set(['help', 'version', 'completion', 'complete'])

/** A line's start in this process's monotonic clock.
 *
 * Legacy lines carry only `ms`, a duration from the caller's process clock;
 * that clock has a different origin, so use this process's current time for
 * the server-side portion instead.
 */
export let lineStart = (
  line: Pick<Line, 'ms' | 'started'>,
  now: number = performance.now(),
  origin: number = performance.timeOrigin,
): number => line.started === undefined ? now : line.started - origin

let loaded = () =>
  Promise.all([
    import('./main.ts'),
    import('./run.ts'),
    import('./show.ts'),
  ])

/** `line`, run over the graph of the config file at `path`, its tool called
 * through `fetch`, or, without one, run here where it only reads. Undefined
 * where it is left to a process of its own. */
export let answer = async (
  line: Line,
  path: string,
  fetch?: (request: Request) => Promise<Response>,
): Promise<Said | undefined> => {
  let [{ TOOLS, YAK }, { cli, parentVia, via }, { safe }] = await loaded()
  let left = false
  let leave = (): never => {
    left = true
    throw new Error('left to a process of its own')
  }
  let env = (name: string) => line.env[name]
  let said: Said['said'] = []
  let own = TOOLS.map((tool): Command =>
    PRINTS.has(tool.name ?? '') ? tool : { ...tool, run: leave }
  )
  let code = await cli(own, {
    name: YAK.name,
    version: YAK.version,
    host: YAK.host,
    nouns: YAK.nouns,
    elsewhere: YAK.elsewhere,
    account: YAK.account,
    argv: line.argv,
    // Translate a new line's epoch-based timestamp across process clock
    // origins. Legacy lines start timing when they reach this process.
    started: lineStart(line),
    env,
    // '' is a line that speaks for no session; undefined would ask this
    // process's own surroundings.
    via: via(
      env,
      line.cwd,
      () => line.parent ? parentVia(env, line.parent) : undefined,
    ) ?? '',
    ask: () => Promise.resolve().then(leave),
    reads: { cwd: () => line.cwd, file: leave, stdin: leave },
    out: (text) => said.push([1, safe(text)]),
    note: (text) => said.push([2, safe(text)]),
    tty: line.columns
      ? { columns: line.columns, write: (text) => said.push([1, text]) }
      : undefined,
    more: async (c: Ctx) => {
      if (!c.config || resolve(line.cwd, c.config) != resolve(path)) leave()
      c.config = path
      c.server = { fetch, leave }
      return await YAK.more!(c)
    },
  })
  // 2 is a line the grammar refused, before anything ran.
  return left || code == 2 ? undefined : { code, said }
}

/** `POST /command`: a {@link Line} in, what it {@link Said} back. */
export let routes = (host: Hosting, { config }: Options = {}): Route[] => {
  let { db } = host.config
  if (!config || !db) return []
  host.early?.(loaded)
  return [{
    method: 'POST',
    path: PATH,
    handle: async (request) => {
      let none = () => new Response(null, { status: 204 })
      // The header is one no page of another origin can send unasked.
      if (request.headers.get(DB) != db) return none()
      // A client leaves a server that is slow to start reading (./line.ts
      // WAIT), so its body may be gone: a refusal, with nothing run.
      let line = JSON.parse(await readBody(request)) as Line
      let fetch = async (call: Request) => {
        // What the request arrived with goes on to the call, so a filter or a
        // link that marked it (@yaks/tunnel) knows the call as well.
        let headers = new Headers(request.headers)
        for (let name of ['content-length', 'expect', 'connection']) {
          headers.delete(name)
        }
        call.headers.forEach((value, name) => headers.set(name, value))
        let answered = await host.handler!(
          within(request, new Request(call, { headers })),
        )
        let back = new Headers(answered.headers)
        back.set(DB, db)
        return new Response(answered.body, {
          status: answered.status,
          headers: back,
        })
      }
      let said = await answer(line, config, fetch)
      return said ? Response.json(said) : none()
    },
  }]
}
