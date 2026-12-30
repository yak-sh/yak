// A conversation a yaks.app bug stopped is taken up again once the bug is
// fixed, once, and its turn decides what its person hears of it.
import { receive } from '@yaks/operator/operator-receive'
import { workingFrom } from '@yaks/operator/operator-working'
import { test } from '@yaks/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import type { Bundle, Comp } from '@yaks/graph'
import { line as q } from '@yaks/query'
import { ModelError } from '@yaks/model'
import { recordStatuses, recordThread } from '@yaks/operator/operator-record'
import { askedOf } from '@yaks/operator/operator-arrival'
import { readyTasks } from '@yaks/operator/operator-tasks'
import { directoryOf } from './directory.ts'
import { platform } from './testing.ts'
import { operatorMemory, operatorModel } from '@yaks/operator/testing'
import { drain } from '@yaks/operator/operator-drain'
import { operating } from './operator-lent.ts'
import { handleChannels, hear } from './channels-host.ts'
import { SUPPORT_CHANNEL } from '@yaks/operator/operator-trust'
import { breakTask } from '@yaks/operator/task-rows'
import { repairStands } from '@yaks/operator/operator-repairs'
import { rerun } from '@yaks/operator/operator-rerun'
import { conversationOf } from '@yaks/operator/operator-host'
import { within } from '@yaks/workerd/defects'
import { faultOf } from '@yaks/tracker'

let reports: Bundle[] = []
let p = platform('operator-rerun')
p.env.ERRORS = { send: (rows) => (reports.push(...rows), Promise.resolve()) }
let owner = crypto.randomUUID()
let space = await directoryOf(p.env.STORE).mint(owner, 'reran', 'Reran', {
  'x-yak-person': owner,
  'x-yak-role': 'owner',
})
let broken = true
// A step that throws, not a model's refusal: a query yaks.app wrote, refused
// by a directory a deploy reached first, carries a refusal's status.
let threw: Error | undefined
let heard: string[] = []
let store = operatorMemory()
let operator = operating(
  store,
  p.env,
  operatorModel((req) => {
    heard.push(JSON.stringify(req.items))
    if (threw) throw threw
    if (broken) throw new ModelError('claude_tool', 'an unoffered tool')
    return Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      items: [{ kind: 'assistant', text: 'Your app is built.' }],
      cost: 0.001,
    })
  }),
)
handleChannels(operator, p.env)
let run = <T>(work: () => Promise<T>) => within(p.env, {}, work)

// The conversations stalled now, each with the fault it was filed under.
let stalled = async () =>
  (await store.g.read(q`.stalled .fields=stalled.fault`)).map((b) => ({
    session: b.entity.eid,
    fault: String((b.stalled as Comp).fault),
  }))

await run(async () => {
  await receive(store, { space, person: owner, channel: 'chat' }, 'Build it')
  await drain(store)
})
let errors = () => reports.filter((r) => r.error)
let tags = errors().map((r) => (r.error as Comp).tags as Record<string, string>)
  .find((t) => t.request == 'operator conversation')!
let [stall] = await stalled()
broken = false
let said = { cause: 'Claude named a tool bare', recur: 'no' }
let fixed = { faults: [stall.fault], bug: 'b1', said }
let made = await run(async () => {
  let made = await rerun(store, space, fixed)
  await drain(store)
  return made
})
let told = await store.g.read(q`.notification.to=${owner} .fields=doc`)
let stuck = await store.g.read(q`.effect.state=failed .fields=effect.handler`)

test("a conversation's report names its space, and the conversation keeps the fault it was filed under", () => {
  assertEquals(tags.rerun, space)
  assertEquals(stall, {
    session: tags.session,
    fault: faultOf(
      errors().find((r) => (r.error as Comp).tags == tags as unknown)!,
    ),
  })
})

test('a fixed bug takes the conversation up again, telling the model what went wrong', async () => {
  assertEquals([made.length, stuck, await stalled()], [1, [], []])
  assertStringIncludes(heard.at(-1)!, 'that problem is now fixed')
  assertStringIncludes(heard.at(-1)!, said.cause)
})

test('its turn is asked to tell the person how it ended, and nothing is posted for it', () => {
  assertEquals(told, [])
  assertStringIncludes(heard.at(-1)!, 'tell them with notification_send')
})

test('the same fix handed back again asks nothing more', async () => {
  assertEquals(await rerun(store, space, fixed), [])
})

test('a fixed app record turn resumes its own thread and answers the saved request', async () => {
  let app = 'township'
  let thread = recordThread(space, app, owner, crypto.randomUUID())
  let words = 'Read the saved record.'
  broken = true
  await run(async () => {
    await receive(store, {
      space,
      person: owner,
      channel: 'page',
      app,
      resume: thread,
    }, words)
    await drain(store)
  })
  let [stopped] = await stalled()
  assertEquals(stopped.session, thread)
  assertEquals(
    (await recordStatuses(store.g, [thread])).get(thread)?.state,
    'failed',
  )
  broken = false
  let [retry] = await run(async () => {
    let made = await rerun(store, space, {
      faults: [stopped.fault],
      bug: 'record',
      said,
    })
    await drain(store)
    return made
  })
  let [request, session] = await Promise.all([
    store.g.get([retry]),
    store.g.get([thread]),
  ])
  assertEquals((request[0].operator_arrival as Comp).session, thread)
  assertEquals(workingFrom(session[0])?.record_app, app)
  assertEquals(workingFrom(session[0])?.channel, 'page')
  assertStringIncludes(heard.at(-1)!, words)
  let status = (await recordStatuses(store.g, [thread])).get(thread)
  assertEquals([status?.request, status?.state, status?.summary], [
    retry,
    'answered',
    'Your app is built.',
  ])
})

let repaired = crypto.randomUUID()
test('an interrupted app repair resumes privately with the same app and error', async () => {
  broken = true
  let app = repaired
  let about = crypto.randomUUID()
  let notices = () =>
    store.g.read(q`.notification.to=${owner} .fields=entity.eid`)
  let before = await notices()
  // What the task review would take up after each commit of the repair.
  let { g } = store
  let { apply } = g
  let swept: string[] = []
  g.apply = (async (...a: Parameters<typeof apply>) => {
    let out = await apply(...a)
    swept.push(...(await readyTasks(g, g)).map((b) => b.entity.eid))
    return out
  }) as typeof apply
  await run(async () => {
    await receive(
      store,
      { space, person: owner, channel: 'error', app, about },
      'Fix this error in cookbook',
    )
    await drain(store)
  })
  g.apply = apply
  assertEquals(swept.includes(breakTask(app)), false)
  let [{ session, fault }] = await stalled()
  broken = false
  let [retry] = await run(async () => {
    let made = await rerun(store, space, { faults: [fault], bug: 'b2', said })
    await drain(store)
    return made
  })
  assertEquals(await notices(), before)
  let [row] = await store.g.get([retry])
  let request = row.operator_arrival as Comp
  assertEquals([request.channel, request.app, request.about, request.session], [
    'error',
    app,
    about,
    session,
  ])
  assertStringIncludes(heard.at(-1)!, said.cause)
  assertStringIncludes(heard.at(-1)!, 'Fix this error in cookbook')
  let task = breakTask(app)
  assertEquals((await store.g.read(q`.contains .edge.from=${task}`)).length, 1)
  // Taken up again, the task still says what it repairs.
  let [kept] = await store.g.get([task])
  assertEquals((kept.doc as Comp).title, 'Fix this error in cookbook')
})

test("an app's next failure retitles its repair task and keeps its conversation", async () => {
  let task = breakTask(repaired)
  let say = 'Fix the printing in cookbook.\n\nRead it with app_errors.'
  await run(async () => {
    await receive(store, {
      space,
      person: owner,
      channel: 'error',
      app: repaired,
      about: crypto.randomUUID(),
    }, say)
    await drain(store)
  })
  let [row] = await store.g.get([task])
  let { title, body } = row.doc as Comp
  assertEquals([title, body], ['Fix the printing in cookbook.', say])
  assertStringIncludes(heard.at(-1)!, 'Fix the printing in cookbook.')
  assertEquals((await store.g.read(q`.contains .edge.from=${task}`)).length, 1)
})

test("closing an app's repair and opening it again asks the model nothing", async () => {
  let task = breakTask(repaired)
  let status = async () =>
    ((await store.g.get([task], ['task']))[0].task as Comp).status
  let before = heard.length, seen: unknown[] = []
  for (let open of [false, true]) {
    await run(async () => {
      await repairStands(store.g, repaired, open)
      await drain(store)
    })
    seen.push(await status())
  }
  assertEquals([seen, heard.length], [['done', 'open'], before])
})

test("a turn that threw is filed under its conversation, even with a refusal's status, and stalls until its fix", async () => {
  let presence = 'no component called presence (closest declared: .ref.present)'
  threw = Object.assign(new Error(presence), { status: 400 })
  await run(async () => {
    await receive(store, { space, person: owner, channel: 'chat' }, 'Hi')
    await drain(store)
  })
  threw = undefined
  let filed = errors().filter((r) =>
    ((r.error as Comp).tags as Record<string, string>).request ==
      'operator conversation' && JSON.stringify(r).includes(presence)
  )
  assertEquals(filed.length, 1)
  let [stall] = await stalled()
  assertEquals(stall.fault, faultOf(filed[0]))
  let page = await conversationOf(store, '/operator', stall.session)
  assertStringIncludes(page.html, 'Your message is saved.')
  assertEquals(page.html.includes(presence), false)
  assertEquals(page.html.includes('Send your message again'), false)
  await run(async () => {
    await rerun(store, space, { faults: [stall.fault], bug: 'b3', said })
    await drain(store)
  })
  assertEquals(await stalled(), [])
})

test('a conversation whose words came by a channel that keeps no request is taken up again', async () => {
  let dir = directoryOf(p.env.STORE)
  let person = crypto.randomUUID()
  await dir.apply({
    entities: [
      { entity: { eid: person }, person: {}, doc: { title: 'Bea' } },
      {
        entity: { eid: crypto.randomUUID() },
        member: { person, space, role: 'editor' },
      },
    ],
  }, { 'x-yak-person': owner, 'x-yak-role': 'owner' })
  let at = (await dir.at(space))!
  broken = true
  await run(async () => {
    await hear(
      operator,
      p.env,
      at,
      { space, person, channel: SUPPORT_CHANNEL },
      'Your report is fixed.',
      { entity: { eid: crypto.randomUUID() } },
    )
    await drain(store)
  })
  let [stopped] = await stalled()
  let lines = await store.g.read(
    q`.entry.session=${stopped.session} .notice .content .fields=content.body`,
  )
  assertEquals(
    lines.filter((b) =>
      String((b.content as Comp).body).includes('stopped this work')
    ).length,
    1,
  )
  broken = false
  let made = await run(async () => {
    let made = await rerun(store, space, {
      faults: [stopped.fault],
      bug: 'support',
      said,
    })
    await drain(store)
    return made
  })
  let [row] = await store.g.get(made)
  let request = askedOf(row)!
  assertEquals([request.person, request.session, await stalled()], [
    person,
    stopped.session,
    [],
  ])
})
