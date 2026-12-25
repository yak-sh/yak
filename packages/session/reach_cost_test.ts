// A step reads what was appended since the last, not the transcript's length:
// on a transcript of thousands of lines it costs what it costs on a short one.
import { line, sub } from '@yaks/query'
import { type Bundle, graph, identityEid } from '@yaks/graph'
import { loadVocab } from '@yaks/vocab'
import { storage } from '@yaks/sqlite'
import { ok, test } from '@yaks/testing'
import { archetypeDoc } from '@yaks/archetype/vocab'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { modelDoc } from '@yaks/model'
import { toolsDoc } from '@yaks/tools/vocab'
import { effectDoc } from '@yaks/effects'
import { stepping } from '../sqlite/testing.ts'
import { sessionDoc } from './comp.ts'
import { sessions } from './plugin.ts'
import { reach } from './reach.ts'
import { currentStatus, react } from './react.ts'
import { running } from './run.ts'
import { toolEid } from '@yaks/tools'
import type { Event } from '@yaks/effects'
import { sessionDerived } from './status.ts'
import { past, transcriptSegments, within } from './window.ts'

let vocab = loadVocab(
  [sessionDoc, toolsDoc, modelDoc, effectDoc, kernelDoc, archetypeDoc],
  [kernelKeywords],
)
let { driver, steps } = stepping()
let s = storage(driver, vocab, { derived: sessionDerived(vocab) })
s.install()
let g = graph({ storage: s, vocab, plugins: [sessions()] })
// What a step asks the graph, counted at its door: every read, row read and get.
let asked = 0
for (let door of ['read', 'rows', 'get'] as const) {
  let through = g[door].bind(g) as (...a: unknown[]) => unknown
  ;(g as unknown as Record<string, unknown>)[door] = (...a: unknown[]) => (
    asked++, through(...a)
  )
}
let M = identityEid('model', ['fake'])

// A native transcript of `n` lines, as the box holds them: background tool
// steps answered as they go, a checkpoint leaving the model its last `kept`
// lines, and no `sending` or stop anywhere, so a lookup for one finds none.
let lines = (session: string, n: number, kept = 30): Bundle[] => {
  let out: Bundle[] = [{ entity: { eid: session }, session: {} }]
  let line = (seq: number, parts: Record<string, unknown>) =>
    out.push({
      entity: { eid: `${session}.${seq}` },
      entry: { session, seq },
      ...parts,
    })
  line(1, { content: { body: 'go' }, using: { model: M } })
  let seq = 1
  while (seq < n - 3) {
    let ask = `${session}.${seq + 1}`, call = `${session}.${seq + 2}`
    line(++seq, {
      ask: { to: M, through: `${session}.${seq - 1}` },
      using: { model: M },
    })
    line(++seq, { call: { id: call, source: ask }, tool_async: {} })
    line(++seq, { result: { call }, content: { body: 'ok' } })
  }
  line(++seq, {
    checkpoint: { through: `${session}.${seq - kept}`, seq: seq - kept },
    notice: {},
    content: { body: 'summary' },
  })
  return out
}
await s.tx((tx) =>
  tx.patch([
    { entity: { eid: M }, model: { name: 'fake' } },
    ...lines('short', 60),
    ...lines('long', 200),
    ...lines('whole', 600),
    ...lines('tools', 60),
    ...lines('turn', 200, 150),
    ...lines('window', 200, 100),
  ])
)

// A step's reads, status and turn, and the VM steps they took.
let read = async (session: string) => {
  let before = steps()
  let status = await currentStatus(g, session)
  await reach(g, session, { turn: true })
  return { status, steps: steps() - before }
}

// A step's reads after the step before it appended its ask, its call and the
// call's result; and the first reading, which nothing was remembered for.
let step = async (session: string) => {
  let whole = (await read(session)).steps
  let [last] = await g.rows(
    line`.entry.session=${session}&.order=-entry.seq&.limit=1&.fields=entity.eid`,
  )
  let [ask] = await g.apply([{
    entity: { eid: `${session}.ask` },
    entry: { session },
    ask: { to: M, through: String(last['entity.eid']) },
    using: { model: M },
  }])
  await g.apply([{
    entity: { eid: `${session}.call` },
    entry: { session },
    call: { id: 'last', source: ask.entity.eid },
    tool_async: {},
  }])
  await g.apply([{
    entity: { eid: `${session}.result` },
    entry: { session },
    result: { call: `${session}.call` },
    content: { body: 'ok' },
  }])
  return { ...await read(session), whole }
}
let short = await step('short'), long = await step('long')
let wide = await step('window')

// A transcript a step read, that more lines than a reading asks for by name
// (reach.ts `SINCE`, 256) then landed on at once (an import, a run another
// process wrote), read again.
let landed = async () => {
  let all = lines('landed', 600)
  await s.tx((tx) => tx.patch(all.slice(0, 61)))
  await read('landed')
  await s.tx((tx) => tx.patch(all.slice(61)))
  return (await read('landed')).steps
}
let bulk = await landed(), whole = (await read('whole')).steps

// A call the newest ask made, after a step before it read the transcript, run
// by `run`, and the VM steps and the reads that took.
let echo = {
  name: 'echo',
  description: 'say it',
  parameters: { type: 'object', properties: {} },
  run: () => 'ok',
}
let tool = async (
  session: string,
  n: number,
  run: (call: string) => unknown,
  // What the ask says it sent, as every ask the runner writes does.
  sent: Record<string, unknown> = {},
) => {
  await read(session)
  let [last] = await g.rows(
    line`.entry.session=${session}&.order=-entry.seq&.limit=1&.fields=entity.eid`,
  )
  let [ask] = await g.apply([{
    entity: { eid: `${session}.tool-ask-${n}` },
    entry: { session },
    ask: { to: M, through: String(last['entity.eid']) },
    using: { model: M },
    ...sent,
  }])
  let call = `${session}.tool-call-${n}`
  await g.apply([{
    entity: { eid: call },
    entry: { session },
    call: { to: toolEid('echo'), id: 'tool', args: {}, source: ask.entity.eid },
    tool_async: {},
  }])
  let before = steps(), was = asked
  await run(call)
  let spent = steps() - before, reads = asked - was
  let ran = (await g.read(line`.result.call=${call}&.fields=entity.eid`)).length
  return { ran: ran == 1, steps: spent, reads }
}
let deps = {
  model: () => Promise.reject(new Error('a tool step asks no model')),
  tools: [echo],
}
// The step alone, and the pass the pool runs it in (`session_tool`).
let alone = (session: string) => (call: string) =>
  react(g, session, { ...deps, runCall: call })
let pool = running(g, { ...deps, holder: 'turn' })
let pass = async (call: string) => {
  await pool.session_tool(
    { entity: { eid: call } } as Event,
    undefined as never,
    undefined as never,
  )
}
// The pass of a call once `lines` have landed since it was recorded, and
// whether its tool ran.
let since = async (n: number, ...lines: Bundle[]) => {
  let ran = false
  let pool = running(g, {
    ...deps,
    holder: 'turn',
    tools: [{ ...echo, run: () => (ran = true, 'ok') }],
  })
  let { ran: answered } = await tool('turn', n, async (call) => {
    for (let b of lines) await g.apply([b], { trusted: true })
    await pool.session_tool(
      { entity: { eid: call } } as Event,
      undefined as never,
      undefined as never,
    )
  }, { sending: {} })
  return { ran, answered }
}
// A page of a transcript past one of its lines, as a reading pages back
// through it, and the VM steps it took.
let after = async (session: string, eid: string) => {
  let [s] = await transcriptSegments(g, session)
  let before = steps()
  let rows = await g.read(
    line`${sub(within(s))}&.order=-entry.seq&.limit=32${sub(past(s, eid))}&*`,
  )
  return { rows: rows.length, steps: steps() - before }
}
let older = await after('whole', 'whole.50'),
  newer = await after('whole', 'whole.550')

let shortTool = await tool('tools', 1, alone('tools'))
let longTool = await tool('turn', 1, alone('turn'))
let passTool = await tool('turn', 2, pass)
let keyedTool = await tool('turn', 3, pass, { sending: {} })

// The same pass, running a tool that asks for the transcript it came from.
let heard: Bundle[] = []
let asking = running(g, {
  ...deps,
  holder: 'turn',
  tools: [{
    ...echo,
    run: async (_: unknown, ctx?: { entries: () => Promise<Bundle[]> }) => {
      heard = await ctx!.entries()
      return 'ok'
    },
  }],
})
let askingTool = await tool('turn', 4, async (call) => {
  await asking.session_tool(
    { entity: { eid: call } } as Event,
    undefined as never,
    undefined as never,
  )
}, { sending: {} })
let stop = (eid: string): Bundle => ({
  entity: { eid },
  entry: { session: 'turn' },
  stop: {},
})
let stopped = await since(5, stop('turn.stop-5'))
let reopened = await since(6, stop('turn.stop-6'), {
  entity: { eid: 'turn.again' },
  entry: { session: 'turn' },
  content: { body: 'go on' },
  using: { model: M },
})

test('a step on a long transcript reads what one on a short transcript does', () => {
  ok(short.status == 'pending' && long.status == 'pending')
  ok(
    long.steps < short.steps * 1.5,
    `${long.steps} steps on 200 lines, ${short.steps} on 60`,
  )
})

test('a model turn behind a window of 100 lines reads what one on a short transcript does', () => {
  ok(wide.status == 'pending')
  ok(
    wide.steps < short.steps * 1.5,
    `${wide.steps} steps behind a 100-line window, ${short.steps} on 60 lines`,
  )
})

test('a tool step of a long turn reads what one of a short turn does, not the window the turn sent', () => {
  ok(shortTool.ran && longTool.ran)
  ok(
    longTool.steps < shortTool.steps * 1.5,
    `${longTool.steps} steps behind a 150-line window, ${shortTool.steps} on 60 lines`,
  )
})

test("a tool step's pass reads its transcript once, as the step alone does", () => {
  ok(passTool.ran)
  ok(
    passTool.reads < longTool.reads * 1.25,
    `${passTool.reads} reads for the pass, ${longTool.reads} for the step alone`,
  )
})

// Each read queues behind a busy host's others, so their number is what a call
// waits before its tool starts (T-10282).
test('a call whose ask says what it sent runs without reading its transcript', () => {
  ok(keyedTool.ran)
  ok(
    keyedTool.reads < passTool.reads * 0.75,
    `${keyedTool.reads} reads by key, ${passTool.reads} through the transcript`,
  )
})

test('a tool that asks for its transcript is given the turn it came from', () => {
  ok(askingTool.ran)
  let ids = heard.map((b) => b.entity.eid)
  ok(ids.includes('turn.tool-ask-4') && ids.includes('turn.tool-call-4'))
  ok(heard.length > 5, `${heard.length} lines`)
})

test('a call whose transcript stopped before it started is answered as not run', () => {
  ok(stopped.answered && !stopped.ran)
})

test('a call whose transcript stopped and was then spoken to runs', () => {
  ok(reopened.answered && reopened.ran)
})

test('a reading after more lines landed than it asks for by name costs what reading them all does', () => {
  ok(
    bulk < whole * 1.9,
    `${bulk} steps after 539 lines landed, ${whole} reading 600 whole`,
  )
})

test('a page past an old line costs what a page past a new one does', () => {
  ok(older.rows == 32 && newer.rows == 32)
  ok(
    older.steps < newer.steps * 1.5,
    `${older.steps} steps past line 50, ${newer.steps} past line 550`,
  )
})
