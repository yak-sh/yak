import { line } from '@yaks/query'
import { equal, test } from '@yaks/testing'
import type { Comp } from '@yaks/graph'
import { ram } from '@yaks/ram'
import {
  CARRIER,
  COMPILE,
  RAN,
  REMOTE,
  stagesOf,
  turnRows,
  WAKE,
} from '@yaks/operator/operator-timing'
import { compilerStages, TRANSLATED } from '@yaks/platform/stages'
import { options, platform, store, vocab } from './core.ts'
import { consume } from './queue.ts'

let tracker = store(ram(vocab, options), { sink: () => {}, store: platform })
let turn = { turn: crypto.randomUUID(), space: crypto.randomUUID() }
// Keep this turn inside the digest's window. Grouping clears older warnings.
let at = Date.now() - 30_000
let parts = [
  turnRows(turn, { at, phase: 'wake store', ms: 85 }),
  // Past its budget, a first word is a warning: no bug.
  turnRows(turn, { at, phase: 'first word', ms: 3000, name: 'acknowledgment' }),
  turnRows(turn, { at, phase: 'context', ms: 2500 }),
  turnRows(turn, { at, phase: 'fork start', ms: 35, name: 'fork' }),
  turnRows(turn, {
    at,
    phase: 'tool',
    ms: 2500,
    name: 'read_open',
    stages: stagesOf(
      'tool_open;dur=2400, tool_hops;dur=0, tool_total;dur=2500',
    ),
  }),
  // Over budget only by the app's page load and the waits it was asked for:
  // no warning.
  turnRows(turn, {
    at,
    phase: 'tool',
    ms: 30_000,
    name: 'app_preview',
    key: 'tool|asked-waits',
    stages: stagesOf('tool_browser;dur=17000, tool_waited;dur=12000'),
  }),
  // Over budget only by the tools its script called, each a part of its own.
  turnRows(turn, {
    at,
    phase: 'tool',
    ms: 7500,
    name: 'code_mode',
    key: 'tool|nested-calls',
    stages: 'compile;dur=300, reach;dur=400, calls;dur=6200',
  }),
  turnRows(turn, {
    at,
    phase: 'model',
    ms: 2300,
    first: 1000,
    last: 2250,
    model: 'model',
    cache: 'warm',
    cached: 1000,
    uncached: 100,
  }),
]
await consume(
  [...parts, ...parts].map((body) => ({
    body,
    ack: () => {},
    retry: () => {
      throw Error('Operator timing did not reach the tracker')
    },
  })),
  (scope) => {
    equal(scope, platform)
    return tracker
  },
  (error) => Promise.reject(error),
  (_, error) => Promise.reject(error),
)
await tracker.drain()

test('over-budget turn parts keep their trace and file warnings without bugs', async () => {
  let rows = await tracker.graph.read(line`.turn_part.turn=${turn.turn} *`)
  equal(rows.length, 8)
  let model = rows.find((row) => (row.turn_part as Comp).phase == 'model')!
  equal((model.turn_part as Comp).cached, 1000)
  equal(await tracker.bugs(), [])
  let errors = await tracker.graph.read(
    line`.during.entity=${turn.turn} .error *`,
  )
  equal(
    errors.map((row) => [
      (row.error as Comp).fault,
      (row.error as Comp).level,
    ]).sort(),
    [
      ['operator turn|context', 'warning'],
      ['operator turn|first word acknowledgment', 'warning'],
      ['operator turn|tool read_open', 'warning'],
    ],
  )
  let tool = rows.find((row) => (row.turn_part as Comp).name == 'read_open')!
  let slow = errors.find((row) =>
    (row.error as Comp).fault == 'operator turn|tool read_open'
  )!
  let stages = 'open;dur=2400, total;dur=2500'
  equal(
    [
      (tool.turn_part as Comp).stages,
      ((slow.error as Comp).tags as Comp).stages,
    ],
    [stages, stages],
  )
})

test('a slow step several turns share is one occurrence, its waits aside', () => {
  let turns = [crypto.randomUUID(), crypto.randomUUID()]
  let step = {
    at,
    phase: 'tool',
    ms: 30_000,
    name: 'app_preview',
    key: `tool|${crypto.randomUUID()}|${at}`,
    stages: 'preview_files_job;dur=21000, waited;dur=9000',
  }
  let errors = turns.flatMap((turn) => turnRows({ turn }, step))
    .filter((row) => row.error)
  equal(new Set(errors.map((row) => row.entity.eid)).size, 1)
  equal(
    (errors[0].error as Comp).message,
    'Slow turn: tool app_preview took 30000 ms (budget 12000 ms, beside 9000 ms of waits it was asked for)',
  )
})

test('a script slow beyond the tools it called names both asides', () => {
  let [, error] = turnRows({ turn: turn.turn }, {
    at,
    phase: 'tool',
    ms: 13000,
    name: 'code_mode',
    stages: 'compile;dur=4000, waited;dur=1000, calls;dur=2500',
  })
  equal(
    (error.error as Comp).message,
    'Slow turn: tool code_mode took 13000 ms (budget 2000 ms, beside 1000 ms of waits it was asked for and 2500 ms in the tools it called and 4000 ms reading its script and 5500 ms no stage named)',
  )
})

test("a script's read into modules is not the tool's own time", () => {
  let script = (ms: number) =>
    turnRows({ turn: turn.turn }, {
      at,
      phase: 'tool',
      ms,
      name: 'code_mode',
      stages: 'compile;dur=6000',
    }).flatMap((row) => row.error ? [(row.error as Comp).message] : [])
  equal(script(8000), [])
  equal(script(9000), [
    'Slow turn: tool code_mode took 9000 ms (budget 2000 ms, beside 6000 ms reading its script and 3000 ms no stage named)',
  ])
})

test('a script that drives its browser is slow only beyond that time', () => {
  let script = (ms: number) =>
    turnRows({ turn: turn.turn }, {
      at,
      phase: 'tool',
      ms,
      name: 'code_mode',
      stages: 'compile;dur=24, calls;dur=500, browser;dur=7000',
    })
  equal(script(9000).length, 1)
  let [, error] = script(10_000)
  equal(
    (error.error as Comp).message,
    'Slow turn: tool code_mode took 10000 ms (budget 2000 ms, beside 500 ms in the tools it called and 7000 ms driving its browser and 24 ms reading its script and 2476 ms no stage named)',
  )
})

test('a sandbox call is slow beyond its wake, and the wake on its own budget', () => {
  let shell = (ms: number, wake: number) =>
    turnRows({ turn: turn.turn }, {
      at,
      phase: 'tool',
      ms,
      name: 'sandbox_shell',
      stages: `workbench_prepare;dur=${wake + 100}, wake;dur=${wake}`,
    }).flatMap((row) => row.error ? [(row.error as Comp).message] : [])
  equal(shell(WAKE, WAKE - 1000), [])
  equal(shell(WAKE + 4000, WAKE + 1000), [
    `Slow turn: tool sandbox_shell took ${
      WAKE + 4000
    } ms (budget 2000 ms, beside ${WAKE + 1000} ms waking its sandbox)`,
    `Slow turn: tool sandbox_shell wake took ${
      WAKE + 1000
    } ms (budget ${WAKE} ms)`,
  ])
})

test("an MCP tool is slow only beyond its server's own time", () => {
  let mcp = (ms: number, remote: number) =>
    turnRows({ turn: turn.turn }, {
      at,
      phase: 'tool',
      ms,
      name: 'DeepWiki__read_wiki_structure',
      stages: `directory_wait;dur=195, ${REMOTE};dur=${remote}`,
    }).flatMap((row) => row.error ? [(row.error as Comp).message] : [])
  equal(mcp(2881, 2600), [])
  equal(mcp(4000, 1500), [
    'Slow turn: tool DeepWiki__read_wiki_structure took 4000 ms (budget 2000 ms, beside 1500 ms in the MCP server)',
  ])
})

test("a tool that texts is slow only beyond its carrier's own time", () => {
  let texting = (ms: number, carrier: number) =>
    turnRows({ turn: turn.turn }, {
      at,
      phase: 'tool',
      ms,
      name: 'approval_request',
      stages: `directory_wait;dur=288, ${CARRIER};dur=${carrier}`,
    }).flatMap((row) => row.error ? [(row.error as Comp).message] : [])
  equal(texting(5766, 5400), [])
  equal(texting(4000, 1500), [
    'Slow turn: tool approval_request took 4000 ms (budget 2000 ms, beside 1500 ms at the phone carrier)',
  ])
})

test("a deploy that translates is slow only beyond the copy model's time", () => {
  let deploy = (ms: number, model: number) =>
    turnRows({ turn: turn.turn }, {
      at,
      phase: 'tool',
      ms,
      name: 'app_deploy',
      stages: `staged;dur=107, ${TRANSLATED};dur=${model}`,
    }).flatMap((row) => row.error ? [(row.error as Comp).message] : [])
  equal(deploy(11532, 5200), [])
  equal(deploy(14000, 2000), [
    'Slow turn: tool app_deploy took 14000 ms (budget 10000 ms, beside 2000 ms in the copy model)',
  ])
})

test('a shell call is slow only beyond the command it ran', () => {
  let shell = (ms: number, ran: number) =>
    turnRows({ turn: turn.turn }, {
      at,
      phase: 'tool',
      ms,
      name: 'sandbox_shell',
      stages: `wake;dur=10, ${RAN};dur=${ran}`,
    }).flatMap((row) => row.error ? [(row.error as Comp).message] : [])
  equal(shell(3700, 3000), [])
  equal(shell(6000, 3000), [
    'Slow turn: tool sandbox_shell took 6000 ms (budget 2000 ms, beside 10 ms waking its sandbox and 3000 ms running its command)',
  ])
})

test("a deploy is slow only beyond its compiler's container, cold start and compile", () => {
  let deploy = (ms: number, header: string) =>
    turnRows({ turn: turn.turn }, {
      at,
      phase: 'tool',
      ms,
      name: 'app_deploy',
      stages: compilerStages(header) ?? undefined,
    }).flatMap((row) => row.error ? [(row.error as Comp).message] : [])
  let header =
    'compiler_total;dur=3650.1, compiler_container;dur=5725.000, compiler_start;dur=1767.000'
  equal(compilerStages(header), 'wake;dur=1767, compiler;dur=3958')
  equal(compilerStages('compiler_total;dur=3'), null)
  // The call to a cold compiler waits on its object's wake before the
  // container's clock starts: that wait is the wake's too.
  let cold = `${header}, compiler_call;dur=9500`
  equal(compilerStages(cold), 'wake;dur=5542, compiler;dur=3958')
  equal(deploy(18_000, cold), [])
  equal(
    compilerStages('compiler_container;dur=3000, compiler_call;dur=3040'),
    'wake;dur=40, compiler;dur=3000',
  )
  equal(deploy(12_536, header), [])
  equal(deploy(16_000, header), [
    'Slow turn: tool app_deploy took 16000 ms (budget 10000 ms, beside 1767 ms starting its compiler and 3958 ms in the compiler)',
  ])
  equal(
    deploy(COMPILE + 3000, `compiler_container;dur=${COMPILE + 1000}`),
    [`Slow turn: tool app_deploy compiler took ${
      COMPILE + 1000
    } ms (budget ${COMPILE} ms)`],
  )
})

test("a stage's desc keeps the commas of the query it names", () => {
  equal(
    stagesOf(
      'tool_store_wait;dur=900;desc="a/b /query?q=.entity.eid=x,y", tool_hops;dur=0, tool_total;dur=950',
    ),
    'store_wait;dur=900;desc="a/b /query?q=.entity.eid=x,y", total;dur=950',
  )
})
