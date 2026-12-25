// What a finished session, its task and a Claude Code subagent say they cost.
import { type Bundle, graph } from '@yaks/graph'
import { identityEid } from '@yaks/graph/identity'
import { ram } from '@yaks/ram'
import { loadVocab } from '@yaks/vocab'
import { kernelDoc, kernelKeywords } from '@yaks/kernel'
import { provenanceDoc } from '@yaks/provenance'
import { docDoc } from '@yaks/doc'
import { modelDoc } from '@yaks/model/vocab'
import { notifyDoc } from '@yaks/notify/vocab'
import { toolsDoc } from '@yaks/tools/vocab'
import { taskDoc } from '@yaks/task/vocab'
import { edgeDoc, edgeKeywords } from '@yaks/edge'
import { equal, test } from '@yaks/testing'
import { sessionDoc } from './comp.ts'
import { statusComputed } from './state.ts'
import { sessions } from './plugin.ts'
import { deliverChild } from './children.ts'
import { costLine, taskCost } from './cost-line.ts'
import { PATH, routes } from './routes.ts'
import { sessionEid } from './who.ts'

let vocab = loadVocab([
  kernelDoc,
  provenanceDoc,
  docDoc,
  modelDoc,
  notifyDoc,
  sessionDoc,
  toolsDoc,
  taskDoc,
  edgeDoc,
], [kernelKeywords, edgeKeywords])
let g = graph({
  storage: ram(vocab, { computed: statusComputed }),
  vocab,
  plugins: [sessions()],
})
let haiku = identityEid('model', ['claude-haiku-5-5'])
let session = (eid: string, rest: object = {}, parent?: string): Bundle => ({
  entity: { eid },
  session: rest,
  ...parent ? { spawned: { parent } } : {},
})
let ask = (session: string, dollars: number): Bundle => ({
  entity: { eid: `ask-${session}` },
  entry: { session },
  ask: { to: haiku },
  cost: { dollars },
})
let agent = sessionEid('abc', 'outside')
await g.apply([
  { entity: { eid: haiku }, model: { name: 'claude-haiku-5-5' } },
  ...['gate', 'other', 'solo'].map((eid) => ({ entity: { eid }, task: {} })),
  session('first', { task: 'gate' }),
  session('second', { task: 'gate' }),
  session('helper', {}, 'second'),
  session('apart', { task: 'other' }, 'second'),
  session('boss', { operator: true }),
  session('quiet', { task: 'solo' }),
  session('outside', { id: 'outside' }),
  session(agent, { id: 'abc' }, 'outside'),
  ask('first', 0.5),
  ask('second', 0.03),
  ask('helper', 0.1),
  ask('apart', 2),
  ask('boss', 90),
  ask(agent, 0.03),
  ...['helper', 'apart'].map((s) => ({
    entity: { eid: `stop-${s}` },
    entry: { session: s },
    stop: {},
  })),
], { trusted: true })
// The operator held the task a while, and `first` worked another too.
await g.apply([{ entity: { eid: 'gate' }, claim: { session: 'boss' } }], {
  trusted: true,
})
await g.apply([{ entity: { eid: 'other' }, claim: { session: 'first' } }], {
  trusted: true,
})

await deliverChild(g, 'helper', undefined, true)
await deliverChild(g, 'apart')

test("a helper's report says its cost only where its host asks", async () => {
  let told = await g.read('.delivery *')
  let costly = (child: string) =>
    told.filter((b) => (b.delivery as { child: string }).child == child)
      .map((b) => (b.content as { body: string }).body.includes('Haiku 5.5'))
  equal([costly('helper'), costly('apart')], [[true], [false]])
})

let hook = async (event: object): Promise<string> => {
  let answer = await routes({ graph: g }).find((r) => r.path == PATH)!.handle(
    new Request(`http://door${PATH}`, {
      method: 'POST',
      body: JSON.stringify({ session_id: 'outside', ...event }),
    }),
  )
  return (await answer.json()).hookSpecificOutput?.additionalContext ?? ''
}

test('a session says its model, its cost, its tree and its task', async () => {
  equal(
    await costLine(g, 'second', { task: 'gate' }),
    'Finished on Haiku 5.5 for 3¢, $2.13 with the 2 sessions it started. ' +
      'gate has cost 38¢ over 3 sessions.',
  )
  equal(
    await costLine(g, 'helper', { status: 'failed' }),
    'Ran on Haiku 5.5 for 10¢.',
  )
})

test('a session whose requests record no cost says nothing', async () => {
  equal(await costLine(g, 'quiet', { task: 'solo' }), '')
})

test("a task's cost shares a session's among its tasks and leaves out an operator's", async () => {
  equal(await taskCost(g, 'other'), { dollars: 2.25, sessions: 2 })
})

let said = 'Finished on Haiku 5.5 for 3¢.'
test('a finished background subagent is told with its cost', async () => {
  let text = await hook({
    hook_event_name: 'UserPromptSubmit',
    prompt: '<task-notification>\n<task-id>abc</task-id>\n' +
      '<status>completed</status>\n</task-notification>',
  })
  equal(text.includes(said), true)
})
test("an Agent call's answer carries its subagent's cost, a command's nothing", async () => {
  let done = (tool_response: object) =>
    hook({ hook_event_name: 'PostToolUse', tool_response })
  equal(
    (await done({ status: 'completed', agentId: 'abc' })).includes(said),
    true,
  )
  equal(await done({ stdout: 'ok' }), '')
})
