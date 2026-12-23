/** Person waits through real CLI processes and the box MCP HTTP door. The fixed
 * corpus is 2,000 tasks and a 1 MiB Claude transcript, not the live graph. All
 * databases and owned processes go away in finally. Timings include the
 * response, not merely dispatch. No detached duties.
 */
import { line } from '@yaks/query'
import { type Samples, stopwatch } from '@yaks/benchmark'
import { compose } from '../packages/cli/host.ts'
import { read } from '../packages/cli/config.ts'
import { starter } from '../packages/cli/init.ts'
import { initialize, rpc } from '../packages/cli/rpc.ts'
import { runtimeCache } from './runtime.ts'
import { selected } from './selected.ts'

export let PERSON_COMMANDS = [
  'cli/help',
  'cli/task-list',
  'cli/graph-show',
  'cli/graph-query',
  'cli/graph-apply',
  'hook/UserPromptSubmit',
  'connector/graph-query',
  'connector/graph-apply',
]
let root = new URL('../', import.meta.url).pathname
let decoder = new TextDecoder()
let PERSON = '1d55ab2c-76da-4b66-9c37-e871a427f100'
let TARGET = '1d55ab2c-76da-4b66-9c37-e871a427f101'
export let TASKS = 2000

/** Refuse an empty/error hook answer: shell `|| true` must not hide a failed
 * hook and accidentally bank a fast failure as a performance improvement. */
export let hookAnswer = (text: string): boolean =>
  text.includes('previous reply ended:') &&
  (text.includes('Prompt sent:') || text.includes('Prompt observed:'))

export async function measure(
  args: string[] = [],
): Promise<Record<string, Samples>> {
  let n = Number(args[0] ?? 1)
  if (!Number.isInteger(n) || n < 1) {
    throw new Error('positive sample count required')
  }
  let dir = await Deno.makeTempDir({ prefix: 'T-127095-person-' })
  let configPath = `${dir}/yak.json`
  let transcript = `${dir}/transcript.jsonl`
  let env = {
    TASKS_HOME: `${dir}/tasks`,
    HARNESS_HOME: `${dir}/harness`,
    HARNESS_WORKTREE_DIR: `${dir}/worktrees`,
    PROCESS_DIR: `${dir}/process`,
    YAK_RUNTIME_CACHE: runtimeCache(),
    TASKS_SESSION: '',
    CLAUDE_CODE_SESSION_ID: '',
  }
  let command = [
    Deno.execPath(),
    'run',
    '-A',
    '--config',
    `${root}deno.json`,
    `${root}packages/cli/yak.ts`,
    '--config',
    configPath,
    '--no-duties',
  ]
  let cli = async (argv: string[], input?: string) => {
    let child = new Deno.Command(command[0], {
      args: [...command.slice(1), ...argv],
      cwd: root,
      env,
      stdin: input == null ? 'null' : 'piped',
      stdout: 'piped',
      stderr: 'piped',
    }).spawn()
    if (input != null) {
      let writer = child.stdin.getWriter()
      await writer.write(new TextEncoder().encode(input))
      await writer.close()
    }
    let result = await child.output()
    if (!result.success) {
      throw new Error(`${argv.join(' ')}: ${decoder.decode(result.stderr)}`)
    }
    return decoder.decode(result.stdout)
  }
  let results: Record<string, Samples> = {}
  let timed = async (
    name: string,
    run: () => Promise<void | (() => Promise<void>)>,
  ) => {
    if (!selected(name)) return
    let samples = []
    for (let i = 0; i < n; i++) {
      let took = stopwatch()
      let cleanup = await run()
      let reading = took()
      await cleanup?.()
      samples.push({
        ...reading,
        source: 'end-to-end',
        counts: { tasks: TASKS },
        details: {
          fixture: 'starter SQLite; duties disabled; own ephemeral HTTP',
        },
      })
    }
    results[name] = samples
    console.error(name, JSON.stringify(samples))
  }
  let host: Awaited<ReturnType<typeof compose>> | undefined
  let server: Deno.HttpServer<Deno.NetAddr> | undefined
  try {
    let config = starter(PERSON)
    config.db = `${dir}/yak.db`
    config.duties = false
    config.plugins!.push('@yaks/inspect')
    // No live transcript import or filesystem persona service is ever run.
    config.plugins = config.plugins?.map((p) =>
      p == '@yaks/session'
        ? {
          use: '@yaks/session',
          with: { transcripts: `${dir}/empty-transcripts` },
        }
        : p
    )
    await Deno.mkdir(`${dir}/empty-transcripts`)
    await Deno.writeTextFile(configPath, JSON.stringify(config))
    host = await compose(read(configPath), ['graph', 'web'])
    let task = (eid: string, title: string) => ({
      entity: { eid },
      task: {},
      doc: {
        title,
        body: 'A task whose read and edit cross the real command boundary.',
      },
    })
    await host.graph.apply([
      {
        entity: { eid: PERSON },
        person: {},
        doc: { title: 'Benchmark person' },
      },
      ...Array.from(
        { length: TASKS - 1 },
        (_, i) => task(crypto.randomUUID(), `Benchmark task ${i + 1}`),
      ),
    ])
    // Written last: `task list` answers the newest page, which must hold it.
    await host.graph.apply([task(TARGET, 'Person benchmark target')])
    // Enough old turns to catch whole-transcript scanning, followed by a real
    // completed reply and pending matching prompt as Claude writes them.
    let old = JSON.stringify({
      type: 'assistant',
      timestamp: '2026-10-16T12:00:00.000Z',
      message: { content: 'x'.repeat(2048), stop_reason: 'end_turn' },
    }) + '\n'
    let ended = '2026-10-17T12:00:00.000Z'
    await Deno.writeTextFile(
      transcript,
      old.repeat(512) +
        JSON.stringify({
          type: 'assistant',
          timestamp: ended,
          message: { stop_reason: 'end_turn' },
        }) + '\n' +
        JSON.stringify({
          type: 'queue-operation',
          operation: 'enqueue',
          timestamp: '2026-10-17T12:00:01.000Z',
          content: 'benchmark prompt',
        }) + '\n',
    )
    let hook = JSON.stringify({
      hook_event_name: 'UserPromptSubmit',
      session_id: 'benchmark-person',
      transcript_path: transcript,
      cwd: root,
      prompt: 'benchmark prompt',
    })
    // Real HTTP server; the production MCP handler prepares, authenticates,
    // executes and serializes each response. No fake tool implementation.
    if (!host.handler) throw new Error('web host has no handler')
    server = Deno.serve(
      { hostname: '127.0.0.1', port: 0, onListen() {} },
      host.handler,
    )
    let url = `http://127.0.0.1:${server.addr.port}`
    // Composition starts the browser bundle in the background. Finish that
    // fixture work before timing commands, so its compiler cannot compete
    // with CLI startup or the connector on this same host.
    let asset = await fetch(`${url}/web/app.js`)
    if (!asset.ok) throw new Error(`fixture asset: ${asset.status}`)
    if (!(await asset.arrayBuffer()).byteLength) {
      throw new Error('fixture asset is empty')
    }
    // The checkout's runtime slot is written by the first command, untimed.
    if (!(await cli(['help'])).includes('yak')) throw new Error('missing help')
    // First: preserve today's cost before the independent hook fix changes it.
    await timed('hook/UserPromptSubmit', async () => {
      let out = await cli(['session', 'context', '--hook', '-'], hook)
      if (!hookAnswer(out)) {
        throw new Error(`hook returned no timing context: ${out}`)
      }
    })
    await timed('cli/help', async () => {
      if (!(await cli(['help'])).includes('yak')) {
        throw new Error('missing help')
      }
    })
    await timed('cli/task-list', async () => {
      if (!(await cli(['task', 'list'])).includes('Person benchmark target')) {
        throw new Error('missing task list')
      }
    })
    await timed('cli/graph-show', async () => {
      if (
        !(await cli(['graph', 'show', TARGET])).includes(
          'Person benchmark target',
        )
      ) throw new Error('missing shown task')
    })
    await timed('cli/graph-query', async () => {
      if (
        !(await cli(['graph', 'query', '.task .count', '--json'])).includes(
          String(TASKS),
        )
      ) throw new Error('wrong task count')
    })
    let edit = 0
    await timed('cli/graph-apply', async () => {
      let body = `CLI edit ${++edit}`
      await cli([
        'graph',
        'apply',
        '--bundles',
        JSON.stringify([{ entity: { eid: TARGET }, doc: { body } }]),
      ])
      if (
        JSON.stringify(await host!.graph.read(line`.entity.eid=${TARGET} ?doc`))
          .includes(body) == false
      ) throw new Error('CLI write not committed')
    })
    let ask = rpc({ url: `${url}/mcp` })
    await initialize(ask)
    await timed('connector/graph-query', async () => {
      let answer = await ask('tools/call', {
        name: 'graph_query',
        arguments: { q: '.task .count' },
      })
      if (answer.isError || !JSON.stringify(answer).includes(String(TASKS))) {
        throw new Error(`MCP query: ${JSON.stringify(answer)}`)
      }
    })
    await timed('connector/graph-apply', async () => {
      let body = `Connector edit ${++edit}`
      let answer = await ask('tools/call', {
        name: 'graph_apply',
        arguments: { bundles: [{ entity: { eid: TARGET }, doc: { body } }] },
      })
      if (answer.isError || !JSON.stringify(answer).includes(body)) {
        throw new Error(`MCP apply: ${JSON.stringify(answer)}`)
      }
    })
    return results
  } finally {
    await server?.shutdown()
    await host?.close()
    await Deno.remove(dir, { recursive: true })
  }
}

if (import.meta.main) console.log(JSON.stringify(await measure(Deno.args)))
