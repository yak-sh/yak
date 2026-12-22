/** A private composed host and the doors the box's operations enter by, all in
 * this process: no listener, no child process, no live service. The `connector/`
 * figures are MCP requests answered by the host's own HTTP handler; `runner/`
 * ones are tools no connector offers, run by the host's tool runner. A sample is
 * the median of a few calls, each after an untimed preparation and before an
 * untimed read of what it answered. */
import { median, type Sample, type Samples, stopwatch } from '@yaks/benchmark'
import { type Bundle, mint } from '@yaks/graph'
import { toolEid } from '@yaks/tools'
import { answerOf, faulted } from '@yaks/tools/result'
import { compose, type ComposeOpts } from '../packages/cli/host.ts'
import { type Config, read } from '../packages/cli/config.ts'
import { starter } from '../packages/cli/init.ts'
import { initialize, rpc } from '../packages/cli/rpc.ts'
import {
  OPERATION_TASKS,
  PERSON,
  populate,
  SESSION,
} from './operation-corpus.ts'
import { selected } from './selected.ts'

type Plugin = NonNullable<Config['plugins']>[number]
let named = (p: Plugin) => typeof p == 'string' ? p : p.use
// The page's plugins bundle its script in a child process as a host starts.
let PAGE = ['@yaks/web', '@yaks/browse', '@yaks/canvas']

/** The plugins a new graph starts with, less the page, plus `extra`; an entry
 * of `extra` replaces the starter's of the same name. */
export let plugins = (extra: Plugin[], dir: string): Plugin[] => {
  let given: Plugin[] = [
    '@yaks/sqlite',
    { use: '@yaks/session', with: { transcripts: `${dir}/transcripts` } },
    ...extra,
  ]
  let replaced = new Set([...PAGE, ...given.map(named)])
  return [
    ...starter(PERSON).plugins!.filter((p) => !replaced.has(named(p))),
    ...given,
  ]
}

let opened = async (dir: string, extra: Plugin[], opts: ComposeOpts) => {
  await Deno.mkdir(`${dir}/transcripts`)
  let config: Config = {
    ...starter(PERSON),
    db: `${dir}/yak.db`,
    duties: false,
    plugins: plugins(extra, dir),
  }
  let path = `${dir}/yak.json`
  await Deno.writeTextFile(path, JSON.stringify(config))
  let host = await compose(read(path), ['graph', 'web'], undefined, opts)
  let graph = host.graph
  await populate(graph, OPERATION_TASKS)
  // The connector's caller: the session it names, working for the person.
  await graph.apply([{ entity: { eid: SESSION }, session: { actor: PERSON } }])
  if (!host.handler) throw new Error('missing HTTP handler')
  let ask = rpc({
    url: 'http://127.0.0.1/mcp',
    via: SESSION,
    fetch: (request) => host.handler!(request),
  })
  await initialize(ask)

  let connector = async (name: string, args: Record<string, unknown> = {}) => {
    let said = await ask('tools/call', { name, arguments: args })
    let text = JSON.stringify(said)
    if (said.isError) throw new Error(`${name}: ${text.slice(0, 800)}`)
    return text
  }
  let runner = async (name: string, args: Record<string, unknown> = {}) => {
    await host.runner.ensure([name])
    let id = mint()
    let landed: Bundle[] = await host.runner.call({
      entity: { eid: id },
      call: { to: toolEid(name), args },
      $actor: { by: PERSON },
    })
    let text = JSON.stringify(answerOf(landed, id))
    if (faulted(landed, id)) {
      throw new Error(`${name}: ${text.slice(0, 800)}`)
    }
    return text
  }
  /** The operation named `door/family`, asked through that door. */
  let op = (
    name: string,
    input: () => Record<string, unknown>,
    verify: Operation['verify'],
    prepare?: Operation['prepare'],
  ): Operation => {
    let [door, family] = name.split('/')
    let ask = door == 'runner' ? runner : connector
    return { name, prepare, verify, run: () => ask(toolOf(family), input()) }
  }
  let close = async () => {
    await host.close()
    await Deno.remove(dir, { recursive: true })
  }
  return { dir, path, host, graph, connector, runner, op, close }
}

// The families that time one way of asking a tool.
let VARIANTS: Record<string, string> = {
  'persona-sync-check': 'persona_sync',
  'serve-ready': 'serve',
}

/// toolOf('persona-sync-check') -> 'persona_sync'
/// toolOf('mail-check') -> 'mail_check'
/** The tool a figure's family calls. */
export let toolOf = (family: string): string =>
  VARIANTS[family] ?? family.replaceAll('-', '_')

/** A composed, populated host in a directory of its own, removed with it, or
 * at once when it cannot be made. */
export let open = async (extra: Plugin[], opts: ComposeOpts = {}) => {
  let dir = await Deno.makeTempDir({ prefix: 'bench-operation-' })
  try {
    return await opened(dir, extra, opts)
  } catch (error) {
    await Deno.remove(dir, { recursive: true })
    throw error
  }
}

export type Operation = {
  name: string
  prepare?: () => unknown
  run: () => unknown
  /** throws unless the answer shows the operation was done */
  verify: (answer: string) => unknown
}

export let includes = (text: string, ...marks: string[]): void => {
  for (let mark of marks) {
    if (!text.includes(mark)) {
      throw new Error(`missing ${mark}: ${text.slice(0, 800)}`)
    }
  }
}

/** Calls before the first sample; the fewest calls a sample is the median of,
 * and the CPU milliseconds it keeps calling for, so a quick operation is not
 * timed on a handful. */
export let WARM = 3, CALLS = 5, SPENT = 300, MOST = 100

export let timed = async (
  operations: Operation[],
  args: string[] = [],
): Promise<Record<string, Samples>> => {
  let n = Number(args[0] ?? 1)
  if (!Number.isInteger(n) || n < 1) {
    throw new Error('positive sample count required')
  }
  let results: Record<string, Samples> = {}
  for (let { name, prepare, run, verify } of operations) {
    if (!selected(name)) continue
    let once = async () => {
      await prepare?.()
      let took = stopwatch()
      let answer = await run()
      let spent = took()
      await verify(String(answer))
      return spent
    }
    try {
      for (let i = 0; i < WARM; i++) await once()
      let samples: Sample[] = []
      for (let i = 0; i < n; i++) {
        let spent: { value: number; cpu: number }[] = [], total = 0
        while (
          spent.length < CALLS || (total < SPENT && spent.length < MOST)
        ) {
          let one = await once()
          total += one.cpu
          spent.push(one)
        }
        samples.push({
          value: median(spent.map((s) => s.value)),
          cpu: median(spent.map((s) => s.cpu)),
          source: 'in-process',
          counts: { tasks: OPERATION_TASKS, calls: spent.length },
        })
      }
      results[name] = samples
    } catch (error) {
      // The cause rides in the message: an uncaught error is reported by its
      // message alone.
      let why = error instanceof Error ? error.message : String(error)
      throw new Error(`${name} measurement failed: ${why}`, { cause: error })
    }
  }
  return results
}
