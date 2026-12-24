import { line } from '@yaks/query'
import { equal, match, ok, test } from '@yaks/testing'
import { addressed, type Bundle, type Comp } from '@yaks/graph'
import type { Request } from '@yaks/model'
import { evaluate } from '../../packages/code-mode/testing.ts'
import { platform } from './directory-probe.ts'
import { directoryOf } from './directory.ts'
import { compiler } from '../../packages/esbuild/testing.ts'
import { operatorModel, operatorService } from './operator-testing.ts'
import { fired, wakeTools } from './operator-schedules.ts'
import { helperInput } from '@yaks/operator/operator-offering'
import { seenBy } from '@yaks/operator/operator-access'
import { within } from '@yaks/workerd/defects'
import { occurrenceOf } from '@yaks/wake'
import { runner, toolEid } from '@yaks/tools'
import { short } from '@yaks/id'
import { remove } from '@yaks/operator/operator-remove'

let { env } = platform('operator-work', {
  CODE_MODE: evaluate,
  ESBUILD: compiler(),
})
let person = crypto.randomUUID()
let dir = directoryOf(env.STORE)
let eid = await dir.mint(person, 'work-home', 'Work home', {
  'x-yak-person': person,
  'x-yak-role': 'owner',
})
let reports: Bundle[] = []
env.ERRORS = { send: (rows) => (reports.push(...rows), Promise.resolve()) }
let models: Request[] = []
let writes = 0
let service = operatorService(env, { person, role: 'owner', space: eid }, {
  ...operatorModel((req) => {
    models.push(req)
    return Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      items: [{ kind: 'assistant', text: 'Checked the scheduled result.' }],
      cost: 0.001,
    })
  }),
  tools: () => [{
    name: 'work_write',
    description: 'Record work.',
    parameters: { type: 'object', properties: {} },
    run: () => {
      writes++
      return Promise.resolve('written')
    },
  }],
})
env.BUILDER = service.binding
let { store } = service
let session = crypto.randomUUID()
await store.g.apply([{
  entity: { eid: session },
  session: {},
  operator_session: { space: eid, person },
}], { trusted: true })
let tools = wakeTools(store, () => Promise.resolve(false))
let context = {
  session,
  call: { entity: { eid: crypto.randomUUID() } },
  entries: () => Promise.resolve([]),
}
let setting = async (args: Comp) => {
  let answer = JSON.parse(
    String(
      await tools[0].run(
        { every: '0 18 * * 6 America/Detroit', ...args },
        context,
      ),
    ),
  )
  return (await store.g.get(await addressed(store.g, [answer.wake])))[0]
}
let ring = async (row: Bundle) => {
  await store.g.apply([{
    entity: row.entity,
    wake: { at: new Date().toISOString() },
  }], { trusted: true })
  await within(env, { request: 'scheduled test' }, () => service.drain())
  return (await store.g.read(line`.occurrence.wake=${row.entity.eid}&*`)).at(
    -1,
  )!
}

let script = await setting({
  tool: 'code_mode',
  args: { script: 'await tools.yaks.app_list({}); return {upserted: 2}' },
})
let before = models.length
let scriptRun = await ring(script)
let afterScript = models.length
let scriptCall =
  (await store.g.get([String((scriptRun.occurrence as Comp).call)]))[0]
let scriptOutputs = await store.g.read(
  line`.output.source=${scriptCall.entity.eid}&*`,
)
let nested = await store.g.read(line`.call.source=${scriptCall.entity.eid}&*`)
let nestedOutputs = (await Promise.all(
  nested.map((b) => store.g.read(line`.output.source=${b.entity.eid}&*`)),
)).flat()
let nestedResults = (await Promise.all(
  nested.map((b) => store.g.read(line`.result.call=${b.entity.eid}&*`)),
)).flat()
let snapshot = crypto.randomUUID()
let memory = crypto.randomUUID()
await store.g.apply([
  {
    entity: { eid: snapshot },
    context_output: {
      reader: person,
      source: scriptCall.entity.eid,
      body: JSON.stringify({ secret: 'a kept result' }),
    },
  },
  {
    entity: { eid: memory },
    memory: {},
    doc: { title: 'Shared instruction' },
    $actor: { by: eid, via: scriptRun.entity.eid },
  },
], { trusted: true })

let helper = await setting({ helper: 'Check the weekly records.' })
let helperRun = await ring(helper)
let [assignment] = await store.g.get([helperInput(helperRun.entity.eid)])
let checked = await setting({
  tool: 'code_mode',
  args: { script: 'return {upserted: 3}' },
  helper: 'Verify this import.',
})
let checkedRun = await ring(checked)
let checkInput = await store.g.read(
  line`.entry.session=${checkedRun.entity.eid} .content .order=entry.seq&*`,
)

let broken = await setting({
  tool: 'code_mode',
  args: { script: 'throw new Error("weekly import broke")' },
  helper: 'Inspect the failure.',
})
let brokenRun = await ring(broken)
let recoveries = await store.g.read(
  line`.intake.item=${broken.entity.eid} .channel.name=wake&*`,
)

let privateIds = [
  scriptRun.entity.eid,
  scriptCall.entity.eid,
  ...scriptOutputs.map((b) => b.entity.eid),
  checkedRun.entity.eid,
  ...nested.map((b) => b.entity.eid),
  ...nestedOutputs.map((b) => b.entity.eid),
  ...nestedResults.map((b) => b.entity.eid),
  snapshot,
]
let outsider = await seenBy(store, {
  person: crypto.randomUUID(),
  member: true,
}).get(privateIds)
let mine = await seenBy(store, { person, member: true }).get(privateIds)
let shared = await seenBy(store, { person: crypto.randomUUID(), member: true })
  .get([memory])
let listed = JSON.parse(String(await tools[1].run({}, context)))
await tools[2].run({ wake: short(script.entity.eid) }, context)
let afterCancel = await seenBy(store, {
  person: crypto.randomUUID(),
  member: true,
}).get(privateIds)
await remove(store, [scriptRun.entity.eid])
let removedHistory = (await store.g.get([
  scriptCall.entity.eid,
  ...scriptOutputs.map((b) => b.entity.eid),
  ...nested.map((b) => b.entity.eid),
  ...nestedOutputs.map((b) => b.entity.eid),
  ...nestedResults.map((b) => b.entity.eid),
  snapshot,
])).filter((b) => !b.tombstone)

let revoked = await setting({ tool: 'work_write', args: {} })
let memberships = await dir.read(line`.member.person=${person}`)
let successor = crypto.randomUUID()
await dir.apply({
  entities: [
    { entity: { eid: successor }, person: {} },
    {
      entity: { eid: crypto.randomUUID() },
      member: { space: eid, person: successor, role: 'owner' },
    },
    ...memberships.map((b) => ({ entity: b.entity, $delete: true })),
  ],
}, { 'x-yak-person': person, 'x-yak-role': 'owner' })
let revokedRun = await ring(revoked)
let [revokedWake] = await store.g.get([revoked.entity.eid])

let once = 0, outcomes: string[] = []
let replay = {
  entity: { eid: crypto.randomUUID() },
  wake: { for: person, brief: 'Check it.' },
  call: { to: toolEid('count_once'), args: {} },
}
await store.g.apply([replay], { trusted: true })
// A runner under an owner of its own, as each incarnation of the object is.
let counting = (owner = crypto.randomUUID()) => () =>
  Promise.resolve(runner(store.g, {
    owner,
    gone: () => true,
    tools: [{
      name: 'count_once',
      description: 'Count once.',
      run: (call: Bundle) => {
        once++
        return [{
          entity: { eid: '$said' },
          content: { body: 'counted once' },
          output: { source: call.entity.eid },
        }]
      },
    }],
  }))
let startupRecovery: string[] = []
let capabilities = {
  give: (_: unknown, words: string) => {
    startupRecovery.push(words)
    return Promise.resolve(true)
  },
  runner: counting(),
  helper: (_: string, __: unknown, brief: string) => {
    outcomes.push(brief)
    return Promise.resolve()
  },
}
let at = new Date().toISOString()
await fired(store, eid, replay, at, capabilities)
await fired(store, eid, replay, at, { ...capabilities, runner: counting() })
let cannotStart = { ...replay, entity: { eid: crypto.randomUUID() } }
await store.g.apply([cannotStart], { trusted: true })
await within(
  env,
  { request: 'helper startup test' },
  () =>
    fired(store, eid, cannotStart, at, {
      ...capabilities,
      helper: () => Promise.reject(new Error('helper model unavailable')),
    }),
)
let [startupRun] = await store.g.get([
  occurrenceOf(cannotStart.entity.eid, at),
])

let told = async (run: Bundle) =>
  (await store.g.read(line`.notification.about=${run.entity.eid}`)).length
let scriptTold = await told(scriptRun)
let helperTold = await told(helperRun)

test('a run keeps its outcome in its own chat, and tells the person only through notification_send', () => {
  equal([scriptTold, helperTold], [0, 0])
})

test('a weekly code_mode call keeps its outcome without asking a model', () => {
  equal(afterScript, before)
  ok(scriptRun.completed)
  equal((scriptCall.execution as Comp).state, 'done')
  match(scriptOutputs[0], {
    output: { value: { structuredContent: { value: { upserted: 2 } } } },
  })
})

test('weekly helpers run fresh and a checking helper receives the call outcome', () => {
  ok(helperRun.completed)
  ok(checkedRun.completed)
  ok(
    checkInput.some((b) => b.entity.eid == helperInput(checkedRun.entity.eid)),
  )
  ok(JSON.stringify(checkInput).includes('upserted'))
  ok(JSON.stringify(checkInput).includes('Call outcome'))
  ok(models.length >= 3)
})

test('a scheduled helper without a preceding call receives only its assignment and time', () => {
  let brief = String((assignment.content as Comp).body)
  ok(brief.includes('Check the weekly records.'))
  ok(brief.includes(String((helperRun.occurrence as Comp).at)))
  ok(!brief.includes('Call outcome'))
})

test('a script failure reaches the tracker and Operator even when its checking helper succeeds', () => {
  ok(brokenRun.failed)
  equal(recoveries.length, 1)
  ok(reports.length > 0)
  ok(JSON.stringify(reports).includes('weekly import broke'))
})

test('run records are private and wake_list exposes recent occurrences', () => {
  equal(outsider.length, 0)
  equal(mine.length, privateIds.length)
  equal(nested.length, 1)
  equal(nestedResults.length, 1)
  equal(shared.length, 1)
  equal(afterCancel.length, 0)
  equal(removedHistory.length, 0)
  ok(
    listed.some((w: { runs: Bundle[] }) =>
      w.runs.some((r) => r.entity.eid == scriptRun.entity.eid)
    ),
  )
  ok(listed.some((w: { call?: Comp }) => w.call?.args))
})

test('a removed person’s scheduled tool never runs, and its schedule is cancelled', () => {
  equal(writes, 0)
  equal(revokedRun, undefined)
  equal(!!revokedWake?.wake, false)
})

test('an interrupted occurrence reuses its recorded call outcome for the checking helper', () => {
  equal(once, 2) // one call for replay, one for cannotStart
  equal(outcomes.length, 2)
  ok(outcomes.every((outcome) => outcome.includes('counted once')))
})

test('a helper that cannot start leaves a failed run and a recovery request', () => {
  ok(startupRun.failed)
  equal(startupRecovery.length, 1)
  ok(JSON.stringify(startupRecovery).includes('helper model unavailable'))
})
