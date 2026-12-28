import { spacedAt } from '@yaks/operator/operator-root'
import { askOperator } from '@yaks/operator/testing-conversations'
import { line as ql } from '@yaks/query'
import { test, until } from '@yaks/testing'
import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert'
import { parseHTML } from 'linkedom'
import { CallError } from '@yaks/tools'
import { rootOf } from '@yaks/operator/operator-root'
import type { Item, Model, Request } from '@yaks/model'
import { comp } from '../../packages/graph/testing.ts'
import { stopAll } from '@yaks/session'
import { preparedPlatform as platform } from './testing.ts'
import { chatted } from '@yaks/operator/testing-conversations'
import { hostedOperatorMemory } from './testing.ts'
import { operatorModel } from '@yaks/operator/operator-in-memory'
import { appStore } from './directory.ts'
import { operating } from './operator-lent.ts'
import {
  conversationOf,
  frameOf,
  operatorRead,
  workOf,
} from '@yaks/operator/operator-host'
import { sentRows } from '@yaks/operator/operator-view'
import { TOOLS } from './tools.ts'
import { operatorContext } from './operator-lent.ts'
import { servingCopy } from '../../packages/directory/testing.ts'
import { KERNEL } from '@yaks/store/meta'
import { appDoc } from './vocab.ts'
import { withKinds } from '@yaks/connector/app-commands'
import { declared } from './testing.ts'
import { trashSpace } from './erase.ts'
import { within } from '@yaks/workerd/defects'

let operatorMemory = await hostedOperatorMemory()

let owner = crypto.randomUUID()
let fixture = async () => {
  let rpc = servingCopy()
  let p = platform('operator-test', {
    SERVING_COPY: { idFromName: (name) => name, get: () => rpc },
  })
  let { env, dir } = p
  await dir.apply({
    entities: [
      { entity: { eid: owner }, person: {} },
      ...[
        ['clerk', 'owner'],
        ['other', 'owner'],
        ['home', 'owner', true],
        ['peek', 'viewer'],
      ].flatMap(([slug, role, own]) => [
        {
          entity: { eid: `$${slug}` },
          space: { slug, store: slug },
          doc: { title: slug },
        },
        {
          entity: { eid: `$seat-${slug}` },
          member: {
            person: owner,
            space: `$${slug}`,
            role,
            ...own ? { own } : {},
          },
        },
      ]),
      {
        entity: { eid: '$notices' },
        doc: { title: 'Notices' },
        app: {
          slug: 'notices',
          space: '$clerk',
          version: 1,
          access: 'public',
          store: 'clerk/notices',
        },
        former: { slug: 'notices' },
      },
    ],
  }, { 'x-yak-person': owner, 'x-yak-role': 'owner' })
  let space = (await dir.space('clerk'))!
  let held = { person: owner, role: 'owner' as const, space: space.eid }
  let app = (await dir.app(space, 'notices'))!
  let words = appDoc({
    $defs: {
      meeting: {
        properties: {
          subject: { type: 'string' },
          at: { type: 'string' },
        },
      },
    },
  })
  let accepted = await appStore(env.STORE, space, app)('/vocab', {
    method: 'POST',
    body: JSON.stringify(words),
  }, KERNEL)
  assertEquals(accepted.status, 200)
  await declared(env, space, app, {
    vocab: words,
    tools: withKinds({}, words, 'clerk/notices'),
  })
  let store = operatorMemory()
  return { env, dir, space, held, store }
}
let operate = (
  store: Parameters<typeof operating>[0],
  p: Pick<ReturnType<typeof platform>, 'env' | 'dir'>,
  options: Parameters<typeof operating>[2],
) => operating(store, p.env, { ...options, directory: () => p.dir })
let f = await fixture()
let calls = (
  name: string,
  args: unknown,
): Item[] => [{
  kind: 'call',
  id: crypto.randomUUID(),
  name,
  args: JSON.stringify(args),
}]
let eid = crypto.randomUUID()
let script = [
  calls('graph_schema', { component: 'doc' }),
  calls('graph_query', { q: '.doc&*' }),
  calls('app_files', { app: 'notices', op: 'list' }),
  calls('graph_apply', {
    bundles: [{
      entity: { eid },
      doc: { title: 'Special meeting Thursday at 7: road millage' },
    }],
  }),
  calls('command', {
    name: 'add_meeting',
    app: 'notices',
    args: {
      title: 'Road millage',
      subject: 'Road millage',
      at: 'November 5, 2026 at 7 pm America/Detroit',
    },
  }),
  [{
    kind: 'assistant',
    text: 'The special meeting notice is posted.',
  } as Item],
]
let asked: Request[] = []
let finished = false
let model: Model = async (req) => {
  asked.push(req)
  if (script.length == 1 && !finished) {
    finished = true
    let task = (await f.store.g.read('.task'))[0].entity.eid
    script.unshift(calls('task_update', { task, status: 'done' }))
  }
  return Promise.resolve({
    id: crypto.randomUUID(),
    model: req.model,
    items: script.shift()!,
    cost: 0.001,
    usage: { input_tokens: 10, output_tokens: 5 },
  })
}
let answer = model
let operator = operate(f.store, f, operatorModel((req) => answer(req)))
let out = await chatted(operator, f.held, f.space, {
  say:
    'Post a special meeting Thursday at 7 about the road millage in notices.',
})

let history = (await operatorRead(f.store, f.held, { task: out.task }))!
let listing = (await operatorRead(f.store, f.held, {}))!
let talked = (await operatorRead(f.store, f.held, { task: out.session }))!
let afterHistory = new Date(
  Math.max(
    ...history.entries!.map((b) => Date.parse(String(comp(b, 'created')?.at))),
  ) + 1,
).toISOString()
let caughtUp = await operatorRead(f.store, f.held, {
  task: out.task,
  since: afterHistory,
})
let drawn = await conversationOf(f.store, '/manage/clerk/operator', out.task)
let work = await workOf(f.store, f.space.eid, f.held.person)
test('operator_read lists the conversations and reads one by its session, as its task reads it', () => {
  assertEquals(
    listing.conversations?.map((b) => b.entity.eid).sort(),
    [
      out.session,
      rootOf(f.space.eid, f.held.person),
    ].sort(),
  )
  assertEquals(talked.entries, history.entries)
})
test('operator_read lists the wake-ups and subscriptions set for its reader, which operator_remove takes', async () => {
  let at = new Date(Date.now() + 3_600_000).toISOString()
  let set = (person: string, watch?: object) => ({
    entity: { eid: crypto.randomUUID() },
    wake: { for: person, at, note: 'look' },
    ...watch ? { watch } : {},
  })
  let [wake, watch, other] = [
    set(f.held.person),
    set(f.held.person, { query: '.task' }),
    set(crypto.randomUUID()),
  ]
  await f.store.g.apply([wake, watch, other], { trusted: true })
  let read = (await operatorRead(f.store, f.held, {}))!
  assertEquals(
    [read.wakes, read.subscriptions].map((l) => l?.map((b) => b.entity.eid)),
    [[wake.entity.eid], [watch.entity.eid]],
  )
  await f.store.g.apply(
    [wake, watch, other].map((b) => ({ entity: b.entity, $delete: true })),
    { trusted: true },
  )
})
test('a caught-up task read keeps its task, comments and sessions', () => {
  assertEquals(caughtUp, { ...history, entries: [] })
})
test('the Operator page lists its work by how each stands, each opening on a page of its own', () => {
  assertEquals(work.map((w) => [w.open, w.standing]), [
    [rootOf(f.space.eid, f.held.person), undefined],
    [out.task, 'done'],
  ])
})
test("a member sees the outside agent's request, what each of the Operator's steps did and the reply", () => {
  let { document } = parseHTML(drawn.html)
  let summaries = [...document.querySelectorAll('.Transcript_StepText')]
    .map((summary) => summary.textContent ?? '')
  let request = [...document.querySelectorAll('.Transcript_Note')].find(
    (note) => note.textContent?.includes('Post a special meeting'),
  )
  assertEquals(
    request?.querySelector('.Transcript_Source')?.textContent,
    'From an outside agent',
  )
  assertEquals(document.querySelector('.Transcript_Bubble'), null)
  assertEquals(
    summaries.some((text) =>
      text.startsWith('Checked what the data looks like')
    ),
    true,
  )
  assertEquals(
    summaries.some((text) => text.startsWith('Listed the files of notices')),
    true,
  )
  let schema = [...document.querySelectorAll('details.More-step')].find((
    fold,
  ) =>
    fold.querySelector(':scope > summary')?.textContent?.startsWith(
      'Checked what the data looks like',
    )
  )
  assertEquals(
    [...schema!.querySelectorAll(':scope > .More_Body > .More_Label')].map(
      (label) => label.textContent,
    ),
    ['What it asked for', 'What came back'],
  )
  assertEquals(schema!.querySelector('dt')?.textContent, 'Component')
  assertEquals(schema!.querySelector('dd')?.textContent, 'doc')
  assertStringIncludes(drawn.html, 'notice is posted')
  assertEquals(drawn.html.includes('data-pending'), false)
  assertEquals(drawn.task, out.task)
})
test("the admin transcript keeps the Operator's tool arguments", async () => {
  let admin = await conversationOf(f.store, '/admin/clerk/operator', out.task, {
    everyone: () => Promise.resolve('Clerk'),
  })
  let { document } = parseHTML(admin.html)
  let component = [...document.querySelectorAll('dt')]
    .find((key) => key.textContent == 'Component')
  assertEquals(component?.nextElementSibling?.tagName, 'DD')
  assertEquals(component?.nextElementSibling?.textContent, 'doc')
})
let ctx = await operatorContext(f.env, f.held, f.space, () => f.dir)
let { reaching } = await import('./agent.ts')
let { inReach } = await import('./declared.ts')
let g = await reaching(ctx, await inReach(ctx))
let docs = await g.read('.doc ?created *')
let said = await g.read('.content&*')
let meetings = await g.read('.meeting ?created *')
let tasks = await g.read('.task&*')
let other = await ctx.dir.space('other')

test('the operator edits app rows through agent tools and records its work privately', () => {
  let posted = docs.find((b) => b.entity.eid == eid)
  let created = comp(posted, 'created')
  assertEquals(out.status, 'settled')
  assertStringIncludes(out.text, 'notice is posted')
  assertEquals(out.cost, 0.007)
  assertEquals(comp(history.task, 'task').status, 'done')
  assertEquals(comp(history.task, 'completed').by, f.space.eid)
  assertEquals(history.comments?.length, 1)
  assertEquals(history.entries?.filter((b) => b.call).length, 6)
  // A tool that may write answers in words, which are the call's own and
  // never a row in the space's apps.
  let listed = history.entries?.find((b) =>
    (comp(b, 'call')?.args as { op?: string })?.op == 'list'
  )
  assertEquals(comp(listed, 'execution').state, 'done')
  assertEquals(said, [])
  let tools = asked[0].tools.map((t) => t.name)
  assertEquals(tools.includes('graph_query'), true)
  assertEquals(posted?.doc, {
    title: 'Special meeting Thursday at 7: road millage',
  })
  assertEquals(created.by, f.space.eid)
  assertEquals(created.via, out.session)
  assertEquals(comp(meetings[0], 'created').by, f.space.eid)
  assertEquals(comp(meetings[0], 'created').via, out.session)
  assertEquals(tasks.length, 0)
  assertEquals(other, null)
  assertEquals(
    String(asked[0].instructions).includes('their personal assistant'),
    false,
  )
})

answer = (req) =>
  Promise.resolve({
    id: crypto.randomUUID(),
    model: req.model,
    items: [{ kind: 'assistant', text: 'Which date and time?' }],
    cost: 0.001,
  })
let continued = await chatted(operator, f.held, f.space, {
  task: out.task,
  say: 'Schedule another meeting.',
})
let clarified = (await operatorRead(f.store, f.held, { task: out.task }))!
test('a follow-up reopens completed work and a clarification leaves it open', () => {
  assertEquals(continued.status, 'settled')
  assertEquals(comp(clarified.task, 'task').status, 'open')
  assertStringIncludes(continued.text, 'Which date')
})

// Model rounds and concurrent input need a scoped graph, without app storage.
let roundsPlatform = platform('operator-rounds')
let roundsDir = roundsPlatform.dir
let roundsId = await roundsDir.mint(owner, 'rounds', 'Rounds', {
  'x-yak-person': owner,
  'x-yak-role': 'owner',
})
let roundsSpace = (await roundsDir.at(roundsId))!
let roundsHeld = { person: owner, role: 'owner' as const, space: roundsId }
let rounds = 0
let pastTwelve = await chatted(
  operate(
    operatorMemory(),
    roundsPlatform,
    operatorModel((req) =>
      Promise.resolve({
        id: crypto.randomUUID(),
        model: req.model,
        items: ++rounds < 14
          ? calls('graph_query', { q: '.doc&.limit=1' })
          : [{ kind: 'assistant', text: 'Inspected.' }],
        cost: 0.001,
      })
    ),
  ),
  roundsHeld,
  roundsSpace,
  { say: 'Inspect the app.' },
)
test('the space budget, rather than twelve model rounds, bounds the operator', () => {
  assertEquals(rounds, 14)
  assertEquals(pastTwelve.status, 'settled')
})

let efforts: (string | undefined)[] = []
let reasoned = (effort?: string) =>
  chatted(
    operate(
      operatorMemory(),
      roundsPlatform,
      operatorModel((req) => {
        efforts.push(req.effort)
        return Promise.resolve({
          id: crypto.randomUUID(),
          model: req.model,
          items: [{ kind: 'assistant', text: 'Done.' }],
          cost: 0.001,
        })
      }),
    ),
    roundsHeld,
    roundsSpace,
    { say: 'Look.', ...effort ? { effort } : {} },
  )
await reasoned('xhigh')
await reasoned()
test("a run's effort is what its model is asked with, and the model's default where it names none", () => {
  assertEquals(efforts, ['xhigh', undefined])
})

let homeSpace = (await f.dir.space('home'))!
let pa = await operatorContext(
  f.env,
  f.held,
  homeSpace,
  () => f.dir,
)
let paGraph = await reaching(pa, await inReach(pa))
let paMeetings = await paGraph.read('.meeting')
let paAsked: Request[] = []
await chatted(
  operate(
    operatorMemory(),
    f,
    operatorModel((req) => {
      paAsked.push(req)
      return Promise.resolve({
        id: crypto.randomUUID(),
        model: req.model,
        items: [{ kind: 'assistant', text: 'Your spaces.' }],
        cost: 0.001,
      })
    }),
  ),
  f.held,
  homeSpace,
  { say: 'What can you reach?' },
)
let refused = await TOOLS.find((t) => t.name == 'app_new')!
  .run(pa, { space: 'peek', slug: 'notes', title: 'Notes' })
  .then(() => null, (e: Error) => e.message)

test("the Operator on a person's own space is their PA, reaching each of their spaces with their role there", () => {
  assertEquals(paMeetings.length, meetings.length)
  assertStringIncludes(refused ?? '', 'peek')
  let told = String(paAsked[0].instructions)
  assertStringIncludes(told, 'their personal assistant')
  for (let said of ['clerk (owner)', 'other (owner)', 'peek (viewer)']) {
    assertStringIncludes(told, said)
  }
  assertEquals(told.includes('home ('), false)
})

// A second message while the model is answering the first: one session takes
// both, the second as its next input, and it answers after both.
let steered = operatorMemory()
let steering: Request[] = []
let given: { task: string; session: string } | undefined
let mid: Awaited<ReturnType<typeof frameOf>> = null
let steerer = operate(
  steered,
  roundsPlatform,
  operatorModel(async (req) => {
    steering.push(req)
    if (steering.length == 1) {
      mid = await frameOf(steered, given!.session)
      await askOperator(steerer, roundsHeld, roundsSpace, {
        task: given!.task,
        say: 'Make it Friday instead.',
      })
    }
    return {
      id: crypto.randomUUID(),
      model: req.model,
      items: [{
        kind: 'assistant',
        text: steering.length == 1 ? 'Thursday it is.' : 'Friday it is.',
      }],
      cost: 0.001,
    }
  }),
)
given = await askOperator(steerer, roundsHeld, roundsSpace, {
  say: 'Post the meeting.',
}, { task: crypto.randomUUID() })
let before = steering.length
let { drain } = await import('@yaks/operator/operator-drain')
await drain(steered)
let steeredRead =
  (await operatorRead(steered, roundsHeld, { task: given.task }))!
test('words given while the Operator works land in its running session, which answers after them', () => {
  assertEquals(before, 0)
  assertEquals(steeredRead.sessions?.length, 1)
  assertEquals(mid?.frame.operator.now, 'Thinking…')
  assertStringIncludes(
    sentRows(mid!.frame.operator.lines)[0].html,
    'Post the meeting.',
  )
  assertEquals(steering.length, 2)
  assertStringIncludes(
    JSON.stringify(steering[1].items),
    'Make it Friday instead.',
  )
  assertEquals(
    steeredRead.comments?.map((b) => comp(b, 'doc').body)[0],
    'Friday it is.',
  )
})

// Words given while a tool runs: the step after it sees them and does what
// they say, in the same session, with no run queued behind it.
let toolSteered = operatorMemory()
let toolSteering: Request[] = []
let toolGiven: { task: string; session: string } | undefined
let painter = operate(toolSteered, roundsPlatform, {
  ...operatorModel((req) => {
    toolSteering.push(req)
    let heard = JSON.stringify(req.items).includes('No, warmer colors.')
    return Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      items: toolSteering.length == 1 ? calls('paint', { colors: 'cool' }) : [{
        kind: 'assistant',
        text: heard ? 'Repainting it warm.' : 'Painted it cool.',
      }],
      cost: 0.001,
    })
  }),
  tools: () => [{
    name: 'paint',
    title: 'Paint the app',
    description: 'Paint the app in the colors given.',
    parameters: { type: 'object', properties: { colors: { type: 'string' } } },
    run: async () => {
      await askOperator(painter, roundsHeld, roundsSpace, {
        task: toolGiven!.task,
        say: 'No, warmer colors.',
      })
      return 'painted'
    },
  }],
})
toolGiven = await askOperator(painter, roundsHeld, roundsSpace, {
  say: 'Paint the notices app.',
}, { task: crypto.randomUUID() })
await drain(toolSteered)
let toolRead = (await operatorRead(toolSteered, roundsHeld, {
  task: toolGiven.task,
}))!
test('words given during a tool call change what the running turn does next', () => {
  assertEquals(toolRead.sessions?.length, 1)
  assertEquals(toolSteering.length, 2)
  assertEquals(
    toolRead.comments?.map((b) => comp(b, 'doc').body)[0],
    'Repainting it warm.',
  )
})

// Stopped while the model answers: the step withdrawn, one answer,
// and new words take the same session up again.
let halted = operatorMemory()
let halting: Request[] = []
let begun: { task: string; session: string } | undefined
let halter = operate(
  halted,
  roundsPlatform,
  operatorModel(async (req) => {
    halting.push(req)
    if (halting.length == 1) {
      await stopAll(halted.g, begun!.session, roundsHeld.person)
    }
    return {
      id: crypto.randomUUID(),
      model: req.model,
      items: halting.length == 1
        ? calls('graph_query', { q: '.doc&.limit=1' })
        : [{ kind: 'assistant', text: 'Picked up again.' }],
      cost: 0.001,
    }
  }),
)
begun = await askOperator(halter, roundsHeld, roundsSpace, {
  say: 'Look at every app.',
}, { task: crypto.randomUUID() })
await drain(halted)
let afterStop = halting.length
let stopRead = (await operatorRead(halted, roundsHeld, { task: begun.task }))!
let again = await chatted(halter, roundsHeld, roundsSpace, {
  task: begun.task,
  say: 'Go on.',
})
test('Stop ends the run at once with one answer, and new words reopen the session', () => {
  assertEquals(afterStop, 1)
  assertEquals(
    stopRead.entries?.some((b) => b.stop),
    true,
  )
  assertEquals(stopRead.comments?.length, 1)
  assertEquals(again.session, begun!.session)
  assertEquals(again.text, 'Picked up again.')
})

// A reply streamed: its host is told each piece once the transcript keeps it,
// so what a page shows of a reply is what survives the object.
let pieces: [string, string][] = [], kept: unknown[] = []
let streamed = operatorMemory()
let keeping = async (call?: string) => {
  let [line] = await streamed.g.read(ql`.output.source=${call!}&*`, {
    durable: true,
  })
  kept.push(comp(line, 'content')?.body)
}
let writer = operate(streamed, roundsPlatform, {
  ...operatorModel(async (req) => {
    req.onText?.({ index: 0, text: 'Posting ' })
    await until(() => pieces.length == 1)
    await keeping(req.call)
    req.onText?.({ index: 0, text: 'it now.' })
    await until(() => pieces.length == 2)
    await keeping(req.call)
    return {
      id: crypto.randomUUID(),
      model: req.model,
      items: [{ kind: 'assistant', text: 'Posting it now.' }],
      cost: 0.001,
    }
  }),
  typing: (session, text) => void pieces.push([session, text]),
})
let written = await chatted(writer, roundsHeld, roundsSpace, {
  say: 'Post it.',
})
test('the Operator tells its host each piece of a reply once it is stored', () => {
  assertEquals(pieces, [[written.session, 'Posting '], [
    written.session,
    'it now.',
  ]])
  assertEquals(kept, ['Posting ', 'Posting it now.'])
  assertEquals(written.text, 'Posting it now.')
})

// A deploy resets the object under a reply: the next incarnation, over the
// same rows, keeps what was shown and takes the turn up again.
let shown: string[] = []
let resetting = operatorMemory()
let dying = operate(resetting, roundsPlatform, {
  ...operatorModel((req) => {
    req.onText?.({ index: 0, text: 'Got it, ' })
    // Never answered: the object it was asked from is gone.
    return new Promise(() => {})
  }),
  typing: (_, text) => void shown.push(text),
})
let cut = await askOperator(dying, roundsHeld, roundsSpace, {
  say: 'Set the icon.',
})
void drain(resetting)
await until(() => shown.length)
let incarnation = operatorMemory(resetting.storage)
spacedAt(incarnation, roundsSpace.eid)
operate(
  incarnation,
  roundsPlatform,
  operatorModel((req) =>
    Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      items: [{ kind: 'assistant', text: 'The icon is set.' }],
      cost: 0.001,
    })
  ),
)
await drain(incarnation)
let resumed = (await incarnation.g.read(ql`.entry.session=${cut.session}&*`, {
  durable: true,
})).map((b) => comp(b, 'content')?.body).filter(Boolean)
test('a reply a reset cut off keeps the words it showed, and its turn is taken up again', () => {
  assertEquals(shown, ['Got it, '])
  assertEquals(resumed.includes('Got it, '), true)
  assertEquals(resumed.at(-1), 'The icon is set.')
})

// Two Operators at work over one store, as where workers run its steps: the
// second is told the first still stands, so it waits rather than asking again.
let answering = Promise.withResolvers<void>()
let requests: string[] = [], judged: string[] = []
let [firstHolder, secondHolder] = [crypto.randomUUID(), crypto.randomUUID()]
let sharing = (me: string) => ({
  ...operatorModel(async (req) => {
    requests.push(me)
    await answering.promise
    return {
      id: crypto.randomUUID(),
      model: req.model,
      items: [{ kind: 'assistant', text: 'The page is up.' }],
      cost: 0.001,
    }
  }),
  holding: {
    me,
    gone: (holder: string) => {
      judged.push(holder)
      return false
    },
  },
})
let working = operatorMemory()
let shared = await askOperator(
  operate(working, roundsPlatform, sharing(firstHolder)),
  roundsHeld,
  roundsSpace,
  { say: 'Put the page up.' },
)
let firstDrain = drain(working)
await until(() => requests.length)
let beside = operatorMemory(working.storage)
spacedAt(beside, roundsSpace.eid)
operate(beside, roundsPlatform, sharing(secondHolder))
let secondDrain = drain(beside)
await until(() => judged.length || requests.length > 1)
answering.resolve()
await Promise.all([firstDrain, secondDrain])
let sharedLines = await beside.g.read(ql`.entry.session=${shared.session}&*`, {
  durable: true,
})
test('an Operator leaves alone the request another one still at work has in flight', () => {
  assertEquals(judged.includes(firstHolder), true)
  assertEquals(requests, [firstHolder])
  assertEquals(sharedLines.filter((b) => b.interrupted).length, 0)
  assertEquals(
    sharedLines.map((b) => comp(b, 'content')?.body)
      .filter((body) => body == 'The page is up.').length,
    1,
  )
})

let acknowledged = operatorMemory()
let generation = Promise.withResolvers<string>()
let purchases: string[] = []
let resumable = Object.assign(
  async (req: Parameters<Model>[0]) => {
    purchases.push(req.call!)
    await req.onSubmit?.()
    await req.onAck?.({ provider: { id: 'original' } })
    req.onText?.({ index: 0, text: 'The icon' })
    generation.resolve(req.call!)
    return await new Promise<never>(() => {})
  },
  {
    retrieve: (mark: Parameters<NonNullable<Model['retrieve']>>[0]) => {
      assertEquals(mark, { provider: { id: 'original' } })
      return Promise.resolve({
        id: 'original',
        model: 'claude-sonnet-5-5',
        items: [{ kind: 'assistant' as const, text: 'The icon is set.' }],
        cost: 0.001,
      })
    },
  },
)
let seenPart = Promise.withResolvers<void>()
let resumeOptions = operatorModel(resumable)
resumeOptions.model.retrieve = resumable.retrieve
let beforeReset = operate(acknowledged, roundsPlatform, {
  ...resumeOptions,
  typing: () => seenPart.resolve(),
})
let originalTurn = await askOperator(beforeReset, roundsHeld, roundsSpace, {
  say: 'Set the icon.',
})
void drain(acknowledged)
let originalAsk = await generation.promise
await seenPart.promise
let afterReset = operatorMemory(acknowledged.storage)
spacedAt(afterReset, roundsSpace.eid)
operate(afterReset, roundsPlatform, resumeOptions)
await drain(afterReset)
let recoveredTurn = await afterReset.g.read(
  ql`.entry.session=${originalTurn.session}&*`,
  { durable: true },
)
test('a replacement Operator completes the acknowledged ask and its streamed entry', () => {
  assertEquals(purchases, [originalAsk])
  let asks = recoveredTurn.filter((row) => row.ask)
  assertEquals(asks.map((row) => row.entity.eid), [originalAsk])
  assertEquals(asks[0].interrupted, undefined)
  assertEquals(
    recoveredTurn.filter((row) => row.stream_item).map((row) =>
      comp(row, 'content')?.body
    ),
    ['The icon is set.'],
  )
})

// A reset under a tool call that never returned: the next incarnation answers
// the call as interrupted and the turn goes on, rather than the session
// staying running with nobody to finish it (Jeff's app_preview, T-145961).
// `finished` is the call's own run having ended before the reset was seen,
// as Jeff's did under the code before: only the incarnation's start-up finds
// it then (T-146044).
let preview = (run: () => Promise<string>) => () => [{
  name: 'preview',
  title: 'Preview the app',
  description: 'Preview the app.',
  parameters: { type: 'object', properties: {} },
  run,
}]
let cutOff = async (finished: boolean) => {
  let hung = operatorMemory()
  let hanging = false
  let frozen = operate(hung, roundsPlatform, {
    ...operatorModel((req) =>
      Promise.resolve({
        id: crypto.randomUUID(),
        model: req.model,
        items: calls('preview', {}),
        cost: 0.001,
      })
    ),
    tools: preview(() => {
      hanging = true
      return new Promise(() => {})
    }),
  })
  let stalled = await askOperator(frozen, roundsHeld, roundsSpace, {
    say: 'Preview it.',
  })
  void drain(hung)
  await until(() => hanging)
  let reborn = operatorMemory(hung.storage)
  spacedAt(reborn, roundsSpace.eid)
  if (finished) {
    let runs = await reborn.g.read('.effect.handler=session_tool')
    await reborn.g.apply(
      runs.map((b) => ({ entity: b.entity, $delete: true })),
      { trusted: true },
    )
  }
  let retold: string[] = []
  operate(reborn, roundsPlatform, {
    ...operatorModel((req) => {
      retold.push(JSON.stringify(req.items))
      return Promise.resolve({
        id: crypto.randomUUID(),
        model: req.model,
        items: [{ kind: 'assistant', text: 'The preview was cut off.' }],
        cost: 0.001,
      })
    }),
    tools: preview(() => Promise.resolve('previewed')),
  })
  await drain(reborn)
  let after = (await reborn.g.read(ql`.entry.session=${stalled.session}&*`, {
    durable: true,
  })).map((b) => comp(b, 'content')?.body).filter(Boolean)
  return { retold: retold.join(), said: after.at(-1) }
}
let reset = await cutOff(false), left = await cutOff(true)
test('a tool call a reset cut off is answered as interrupted, and its turn goes on', () => {
  assertStringIncludes(reset.retold, 'Tool execution was interrupted')
  assertEquals(reset.said, 'The preview was cut off.')
})
test('a call whose run ended under a gone holder is taken up as the next incarnation starts', () => {
  assertStringIncludes(left.retold, 'Tool execution was interrupted')
  assertEquals(left.said, 'The preview was cut off.')
})

// A call's words ask for the model the Operator answers calls with, and the
// next words, asking for none, go back to its own; each step's end is told.
let models: string[] = [], steps: string[] = []
let caller = operate(operatorMemory(), roundsPlatform, {
  ...operatorModel((req) => {
    models.push(req.model)
    req.onText?.({ index: 0, text: 'Hi.' })
    return Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      items: [{ kind: 'assistant', text: 'Hi.' }],
      cost: 0.001,
    })
  }),
  name: 'claude-sonnet-5-5',
  stepped: (session) => void steps.push(session),
})
let byCall = await chatted(caller, roundsHeld, roundsSpace, {
  say: 'Hello.',
  model: 'claude-haiku-5-5',
})
await chatted(caller, roundsHeld, roundsSpace, {
  say: 'Hello again.',
  task: byCall.task,
})
test('words given with a model are answered by it, and the next words by the Operator’s own', () => {
  assertEquals(models, ['claude-haiku-5-5', 'claude-sonnet-5-5'])
  assertEquals(steps, [byCall.session, byCall.session])
})

// Helpers forking helpers: Stop on the conversation reaches every one of
// them, however deep, and the conversation waiting on them stops too.
let deep = operatorMemory()
let line = (session: string) => ({
  entity: { eid: crypto.randomUUID() },
  entry: { session },
  content: { body: 'Check the draft.' },
})
let [top, child, grandchild] = [0, 1, 2].map(() => crypto.randomUUID())
await deep.g.apply([
  { entity: { eid: top }, session: { id: top } },
  { entity: { eid: child }, session: { id: child }, spawned: { parent: top } },
  {
    entity: { eid: grandchild },
    session: { id: grandchild },
    spawned: { parent: child },
  },
  ...[child, grandchild].map(line),
], { trusted: true })
let deepStop = await stopAll(deep.g, top, roundsHeld.person)
let stops = await deep.g.read('.stop&.entry')
test('Stop reaches a helper a helper started', () => {
  assertEquals(deepStop, true)
  assertEquals(
    new Set(stops.map((b) => comp(b, 'entry').session)),
    new Set([top, child, grandchild]),
  )
})

// Stop on a helper's own page stops it and the helpers under it, never the
// sessions above, and both the session that started it and the
// conversation it works for hear it from the person, as words of theirs
// that tell it to leave the helper stopped until they talk.
let watched = operatorMemory()
let [root, middle, below] = [0, 1, 2].map(() => crypto.randomUUID())
await watched.g.apply([
  { entity: { eid: root }, session: { id: root } },
  {
    entity: { eid: middle },
    session: { id: middle },
    spawned: { parent: root },
  },
  {
    entity: { eid: below },
    session: { id: below },
    spawned: { parent: middle },
  },
  ...[middle, below].map(line),
], { trusted: true })
let helperStop = await stopAll(watched.g, below, roundsHeld.person)
let heard = await watched.g.read(
  '.notice&.delivery&.entry ?created ?content',
)
test('Stop on a nested helper stops it alone, and the conversation it works for is told in a notice', async () => {
  assertEquals(helperStop, true)
  let stops = await watched.g.read('.stop&.entry ?content')
  assertEquals(stops.map((b) => comp(b, 'entry').session), [below])
  assertStringIncludes(
    String(comp(stops[0], 'content').body),
    `stopped helper ${below}, so leave it stopped`,
  )
  // The session that started it hears it in its report; the conversation
  // above, which no report reaches, in a notice of its end, by them.
  assertEquals(heard.map((b) => comp(b, 'entry').session), [root])
  let [b] = heard
  assertEquals(comp(b, 'created').by, roundsHeld.person)
  assertEquals(comp(b, 'delivery'), { child: below, outcome: 'stopped' })
  assertStringIncludes(String(comp(b, 'content').body), '"Check the draft."')
})

test('a helper’s page says it is one, where its parent opens, and how it stands', async () => {
  let drawn = await conversationOf(watched, '/chat', below, {
    opens: '/chat',
  })
  assertEquals(drawn.helper?.parent, {
    eid: middle,
    href: `/chat/${middle}`,
    asked: 'Check the draft.',
  })
  assertEquals(drawn.aside?.self?.standing, 'stopped')
  let parent = await conversationOf(watched, '/chat', middle, {
    opens: '/chat',
  })
  assertEquals(parent.helper?.parent, {
    eid: root,
    href: `/chat/${root}`,
  })
  let conversation = await conversationOf(watched, '/chat', root, {
    opens: '/chat',
  })
  assertEquals(conversation.helper, undefined)
  assertStringIncludes(
    conversation.html,
    'You stopped this work.',
  )
  assertStringIncludes(
    conversation.html,
    `<a href="/chat/${below}">Open helper conversation</a>`,
  )
})

// What the person's conversation hears when they stop a helper: on its own,
// a turn whose model reads the stop as the person's, by name, with the
// helper left stopped until they talk.
let heldBack = operatorMemory()
let rootAsks: Request[] = []
let holder = operate(
  heldBack,
  roundsPlatform,
  operatorModel((req) => {
    rootAsks.push(req)
    return Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      items: [{ kind: 'assistant', text: 'Left it stopped.' }],
      cost: 0.001,
    })
  }),
)
let opened = await askOperator(holder, roundsHeld, roundsSpace, {
  say: 'Hello.',
})
await drain(heldBack)
let started = crypto.randomUUID()
await heldBack.g.apply([
  {
    entity: { eid: started },
    session: { id: started },
    spawned: { parent: opened.session },
  },
  line(started),
], { trusted: true })
let asked0 = rootAsks.length
await stopAll(heldBack.g, started, roundsHeld.person)
await drain(heldBack)
let after = rootAsks.slice(asked0)
let read = (r: Request) => (r.items.at(-1) as { text?: string }).text ?? ''
test('a stopped helper reaches its conversation once, from the system, saying the person stopped it and to leave it until they talk', () => {
  // One turn, on the helper's report.
  assertEquals(after.length, 1)
  let said = read(after[0])
  // The person's label stays on the words they typed; the report is the
  // system's, and names them by that label.
  let person = read(rootAsks[0]).match(/^From ([^:\s]+):/)![1]
  assertStringIncludes(said, 'From the system:\n[Sent')
  assertStringIncludes(
    said,
    `child ${started} stopped\nThe person (${person}) stopped helper ${started}, so leave it stopped`,
  )
})

test('the conversation draws the helper’s report as the person’s stop', async () => {
  let drawn = await conversationOf(heldBack, '/chat', opened.session, {
    opens: '/chat',
  })
  assertStringIncludes(
    drawn.html,
    'You stopped this work.',
  )
  assertStringIncludes(
    drawn.html,
    `<a href="/chat/${started}">Open helper conversation</a>`,
  )
})

test('the conversation draws a fork the Operator stopped as the Operator’s stop', async () => {
  let fork = crypto.randomUUID()
  await heldBack.g.apply([
    {
      entity: { eid: fork },
      session: { id: fork },
      spawned: { parent: opened.session },
    },
    line(fork),
  ], { trusted: true })
  await stopAll(heldBack.g, fork, roundsHeld.person, opened.session)
  await drain(heldBack)
  let drawn = await conversationOf(heldBack, '/chat', opened.session, {
    opens: '/chat',
  })
  assertStringIncludes(
    drawn.html,
    'The Operator stopped this work.',
  )
  assertStringIncludes(
    drawn.html,
    `<a href="/chat/${fork}">Open helper conversation</a>`,
  )
})

test('another model working for a person is offered the tools their conversation is, and runs them through the same reach', async () => {
  let store = operatorMemory()
  let op = operate(store, f, operatorModel(() => Promise.reject('no model')))
  let { tools, run } = await op.tools(f.held, f.space)
  let names = tools.map((t) => t.name)
  for (let name of ['graph_query', 'graph_apply', 'wake_new', 'text_send']) {
    assertEquals(names.includes(name), true, name)
  }
  // Starting a helper is the conversation's own.
  assertEquals(names.includes('fork'), false)
  assertEquals(
    await run('app_files', { app: 'notices', op: 'list' }),
    '(no files)\nNothing is released yet, and this conversation has no ' +
      'draft of the app; its first write opens one.',
  )
  await assertRejects(() => run('nope', {}), CallError, 'no tool called nope')
  // Their conversation is begun for the calls to be its own.
  let root = rootOf(f.space.eid, f.held.person)
  assertEquals((await store.g.get([root]))[0]?.session != undefined, true)
})

test('the Operator of a space in the trash asks no model', async () => {
  let eid = crypto.randomUUID()
  await f.dir.apply({
    entities: [
      {
        entity: { eid },
        space: { slug: 'binned', store: 'binned' },
        doc: { title: 'binned' },
      },
      {
        entity: { eid: crypto.randomUUID() },
        member: { person: owner, space: eid, role: 'owner' },
      },
    ],
  }, { 'x-yak-person': owner, 'x-yak-role': 'owner' })
  let held = { ...f.held, space: eid }
  await trashSpace(f.env, f.dir, (await f.dir.space('binned'))!, held)
  let binned = (await f.dir.space('binned'))!
  let asked = 0
  let op = operate(
    operatorMemory(),
    f,
    operatorModel(() => {
      asked++
      return Promise.reject('no model')
    }),
  )
  await chatted(op, held, binned, { say: 'A plant watering log' }).catch(
    () => {},
  )
  assertEquals(asked, 0)
})

test('a turn that reaches a trashed space finishes without filing a defect or rerun', async () => {
  let { env, dir, held, space } = await fixture()
  let store = operatorMemory()
  let op = operate(
    store,
    { env, dir },
    operatorModel(() => {
      throw new Error('the model should never be called')
    }),
  )
  let { session } = await askOperator(op, held, space, {
    say: 'Check my apps.',
  })
  await trashSpace(env, dir, space, held)
  let reports: unknown[] = []
  await within(
    {
      ERRORS: { send: (rows) => Promise.resolve(void reports.push(rows)) },
    },
    { request: 'Builder alarm' },
    () => drain(store),
  )
  assertEquals(reports, [])
  assertEquals((await store.g.get([session]))[0]?.stalled, undefined)
})
