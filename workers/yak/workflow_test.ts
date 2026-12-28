// A workflow is builders reading each other's current outputs (D-467): each
// step's query matches the take of a step it requires, so a text that arrives
// runs every step to the chain's end, however many steps there are. The
// store's bound on effect generations (graph.ts `depth`) is never reached: the
// tool runner writes each answer as a request of its own (@yaks/tools
// runner.ts), at generation zero, so each step starts the count again. Steps
// that require none of each other run at once.
import { updatesFound, updatesRead } from '@yaks/dashboard/updates-read'
import { actedOf, updateAct } from '@yaks/dashboard/updates-act'
import { cleanup, test, until } from '@yaks/testing'
import { assertEquals, assertStringIncludes } from '@std/assert'
import { toolEid } from '@yaks/tools'
import { valueIn } from '@yaks/tools/value'
import { agentToolEid } from '@yaks/builders/agent'
import { parseTools } from '@yaks/tools/declared'
import type { Bundle, Comp } from '@yaks/graph'
import type { Binding as Mail } from '@yaks/cloudflare-mail'
import type { Dispatch } from '@yaks/store/door'
import { appStore } from './directory.ts'
import { appArrived } from './app-texts.ts'
import { seeded, signedPlatform as platform } from './testing.ts'
import { ADA, ADA_OWNS } from '../../packages/identity/testing.ts'
import { SPACE } from './build-door.ts'
import { KERNEL } from '@yaks/store/meta'
import { plainAddress } from '@yaks/serving/open-script'
import { alertsRow, pushRow } from '@yaks/notify/alerts'
import { vapidKey } from '@yaks/push'
import { browser } from '@yaks/push/testing'
import { endpoints } from './endpoints.ts'

let NUMBER = '+12695550100'
let words = {
  $defs: {
    step: {
      tool: true,
      title: 'Run a workflow step',
      worker: '/step',
      input: { binding: { type: 'object' }, template: { type: 'string' } },
    },
  },
}

type Comps = Record<string, Comp>
type Vars = { body: string; [name: string]: string }
type Binding = { entities: string[]; vars: Vars }
// A step is the app's worker's, or the person's own agent's (`agent`).
type Step = { slot: string; reads?: string; query?: string; agent?: boolean }

// An app whose worker answers each step with `step(slot, body)`'s words in its
// step's slot, or the components it gives, and whose builders are `steps`: one
// reading each text to NUMBER, or the current take in the slot it `reads`
// (by `query` where it gives one), joined to it by a `requires` edge.
let workflow = async (
  steps: Step[],
  step: (
    slot: string,
    body: string,
    vars: Vars,
  ) => string | Comps | Promise<string | Comps>,
) => {
  let p = platform()
  let { env } = p
  let { dir, space, app } = await seeded(env, 'private')
  env.DISPATCH = {
    get: () => ({
      fetch: async (req: Request) => {
        // Each step's builder names its slot as its template.
        let { binding, template: slot } = await req.json() as {
          binding: Binding
          template: string
        }
        let said = await step(slot, binding.vars.body, binding.vars)
        return Response.json({
          outputs: [{
            slot,
            inputs: [binding.entities[0]],
            components: typeof said == 'string'
              ? { doc: { body: said } }
              : said,
          }],
        })
      },
    }),
  } as Dispatch
  let store = appStore(env.STORE, space, app)
  let send = async (path: string, body: unknown) => {
    let res = await store(path, {
      method: 'POST',
      body: JSON.stringify(body),
    }, ADA_OWNS)
    assertEquals(res.status, 200, await res.text())
  }
  let rows = async (q: string): Promise<Bundle[]> =>
    (await store(
      `/query?q=${encodeURIComponent(q)}`,
      {},
      ADA_OWNS,
    )).json()
  await send('/tools', parseTools(words, ['doc']))
  // Each step builds as soon as what it reads exists (`immediate`).
  let eids = new Map(steps.map((s) => [s.slot, crypto.randomUUID()]))
  await send('/apply', [
    ...steps.map((s) => ({
      entity: { eid: eids.get(s.slot) },
      doc: { title: s.slot },
      content: { body: s.slot },
      builder: {
        query: s.query ??
          (s.reads
            ? `$o .built.slot=${s.reads}, built.current=true, doc.body=$body`
            : `$t .text.to=${NUMBER}, doc.body=$body`),
        to: s.agent ? agentToolEid() : toolEid('step'),
        immediate: true,
      },
    })),
    ...steps.filter((s) => s.reads).map((s) => ({
      entity: { eid: crypto.randomUUID() },
      edge: { from: eids.get(s.slot), to: eids.get(s.reads!) },
      requires: {},
    })),
  ])
  let text = (id: string, words: string) =>
    appArrived(env, { space, app }, {
      id,
      from: '+12695550142',
      to: NUMBER,
      text: words,
      at: new Date().toISOString(),
      via: 'voipms',
      rcs: false,
      media: [],
    })
  // The words of the current takes in `slot`, once there are `n`.
  let takes = (slot: string, n: number) =>
    until(async () => {
      let found = await rows(`.built.slot=${slot}, built.current=true&*`)
      return found.length == n
        ? found.map((r) => (r.doc as Comp).body as string).sort()
        : null
    }, { label: `${slot}'s takes`, timeout: 10_000 })
  let operator = async <T>(path: string, args?: object): Promise<T> => {
    let res = await p.builder(space.eid).fetch(
      new Request('https://builder' + path, {
        headers: { ...ADA_OWNS, [SPACE]: space.eid },
        ...(args ? { method: 'POST', body: JSON.stringify(args) } : {}),
      }),
    )
    let body = await res.text()
    assertEquals(res.status, 200, body)
    return JSON.parse(body)
  }
  // A store tool, called as Ada's own agent calls it through the connector.
  let call = async (name: string, args: object = {}) => {
    let res = await store('/call', {
      method: 'POST',
      body: JSON.stringify({ name, args, id: crypto.randomUUID() }),
    }, { ...ADA_OWNS, ...KERNEL })
    let body = await res.text()
    assertEquals(res.status, 200, body)
    return valueIn(JSON.parse(body)) as Record<string, unknown>
  }
  return {
    apply: (bundles: Bundle[]) => send('/apply', bundles),
    call,
    rows,
    takes,
    text,
    updates: async () =>
      updatesFound(
        await operator<Bundle[]>('/api/query', {
          q: updatesRead({ space: space.eid }),
        }),
      )!.updates!,
    choose: async (update: string, choice: string) => {
      let acted = await operator<Bundle[]>('/api/apply', [
        updateAct({ update, act: 'choose', choice }),
      ])
      assertEquals(actedOf(acted).refused, undefined)
    },
    questions: () => operator<Bundle[]>('/api/query?q=.app_decision%26*'),
    dir,
    space,
    env,
    settled: p.settled,
    [Symbol.asyncDispose]: () => p[Symbol.asyncDispose](),
  }
}

test('a five-step chain of builders runs to its end', async () => {
  let steps = ['s1', 's2', 's3', 's4', 's5'].map((slot, i) => ({
    slot,
    reads: i ? `s${i}` : undefined,
  }))
  await using w = await workflow(
    steps,
    (slot, body) => `${body} ${slot.slice(1)}`,
  )
  await w.text('msg-1', 'go')
  assertEquals(await w.takes('s5', 1), ['go 1 2 3 4 5'])
  // Every text runs the whole chain, not only one there when it was made.
  await w.text('msg-2', 'again')
  assertEquals(await w.takes('s5', 2), ['again 1 2 3 4 5', 'go 1 2 3 4 5'])
  assertEquals((await w.rows('.requires&*')).length, steps.length - 1)
})

test("a build whose worker command fails says so, and isn't left waiting", async () => {
  let asked = 0
  await using w = await workflow([{ slot: 'only' }], () => {
    asked++
    return Promise.reject(new Error('the press is out of ink'))
  })
  await w.text('msg-1', 'go')
  let build = await until(
    async () => (await w.rows('.build&.failed&*'))[0],
    { label: 'the build failed', timeout: 5_000 },
  )
  assertEquals(!!(build.failed as Comp).reason, true)
  assertEquals(asked, 1)
})

test('steps that require none of each other run at once', async () => {
  // Three steps read the first; each waits until all three are running, so
  // they finish together only when they started together.
  let wide = 3, running = 0
  let release = Promise.withResolvers<void>()
  await using w = await workflow(
    [
      { slot: 'first' },
      ...Array.from({ length: wide }, (_, i) => ({
        slot: `side${i}`,
        reads: 'first',
      })),
    ],
    async (slot, body) => {
      if (slot == 'first') return body
      running++
      await release.promise
      return `${body} ${slot}`
    },
  )
  try {
    await w.text('msg-1', 'go')
    await until(() => running == wide, { label: 'all three parallel steps' })
  } finally {
    release.resolve()
  }
  for (let i = 0; i < wide; i++) {
    assertEquals(await w.takes(`side${i}`, 1), [`go side${i}`])
  }
})

// A person's step: the first step asks whoever set the workflow up with a
// decision among its outputs, which reaches their Updates through the
// space's Operator, and the next step builds once they answer.
let personStep = () =>
  workflow([
    { slot: 'ask' },
    {
      slot: 'reply',
      reads: 'ask',
      query:
        '$d .built.slot=ask, built.current=true, decided.choice=$choice, decision.question=$body',
    },
  ], (slot, body, vars) =>
    slot == 'reply' ? `${vars.choice}: ${body}` : {
      task: {},
      doc: { title: `Reply to “${body}”?` },
      decision: {
        question: `A text says “${body}”. Reply?`,
        choices: [
          { label: 'Reply', description: 'Text them back.' },
          { label: 'Ignore', description: 'Send nothing.' },
        ],
        recommended: 'Reply',
      },
    })
for (let from of ['Updates', 'the app']) {
  test(`a workflow decision answered in ${from} closes in Updates and the workflow continues`, async () => {
    await using w = await personStep()
    await w.text('msg-1', 'lunch?')
    let asked = await until(async () => {
      let [app] = await w.rows('.decision&*')
      let updates = await w.updates()
      let question = updates.find((u) => u.needs)
      return app && question ? { app, question } : null
    }, { label: 'the question in Updates' })
    assertEquals(asked.question.words, 'A text says “lunch?”. Reply?')
    assertEquals(await w.rows('.built.slot=reply'), [])

    if (from == 'Updates') {
      await w.choose(asked.question.eid, 'Reply')
    } else {
      await w.apply([{
        entity: asked.app.entity,
        decided: { choice: 'Reply' },
      }])
    }
    assertEquals(await w.takes('reply', 1), [
      'Reply: A text says “lunch?”. Reply?',
    ])
    let [row] = await w.rows(`.entity.eid=${asked.app.entity.eid}&.decided`)
    let { choice, by } = row.decided as Comp
    assertEquals([choice, by], ['Reply', ADA])
    let copies = await until(async () => {
      let found = await w.questions()
      return found[0]?.decided ? found : undefined
    }, { label: 'the decision in Updates' })
    assertEquals(copies.map((copy) => copy.entity.eid), [asked.question.eid])
    assertEquals(copies[0].decided, row.decided)
    let updates = await w.updates()
    assertEquals(updates.filter((u) => u.needs), [])
  })
}

test('a workflow decision given another person is asked of them', async () => {
  await using w = await personStep()
  await w.text('msg-1', 'lunch?')
  let [app] = await until(() => w.rows('.decision&*').then((r) => r[0] && r), {
    label: 'the decision',
  })
  let bo = crypto.randomUUID()
  await w.apply([{ entity: app.entity, filed: { assignee: bo } }])
  await until(async () => {
    let [copy] = await w.questions()
    return (copy?.filed as Comp | undefined)?.assignee == bo || null
  }, { label: 'the question asked of Bo' })
})

let onPhone = async (person: string) => {
  let w = await workflow([], () => '')
  let received: Request[] = []
  let push = endpoints(globalThis).open((request) => {
    received.push(request)
    return new Response(null, { status: 201 })
  })
  cleanup(push.stop)
  let phone = await browser(push.url)
  w.env.PUSH_VAPID_KEY = JSON.stringify(await vapidKey())
  await w.dir.apply({
    entities: [
      ...person == ADA ? [] : [{ entity: { eid: person }, person: {} }],
      alertsRow(person, 'push'),
      pushRow(person, phone.subscription),
    ],
  }, ADA_OWNS)

  return {
    ...w,
    received,
    notice: async (i: number) =>
      JSON.parse((await phone.opened(received[i])).payload),
  }
}

test('only the customer receives a review link, and their alert opens inside the asking app', async () => {
  let customer = crypto.randomUUID()
  await using w = await onPhone(customer)
  let root = 'https://ada.yaks.app/cookbook/'
  let page = root + 'studio/book/' + crypto.randomUUID()
  let ask = () =>
    w.apply([{
      entity: { eid: crypto.randomUUID() },
      task: {},
      doc: { title: 'Review the book' },
      decision: {
        question:
          `[External](https://example.com/) [Other](${root}../other/) [Review](${page})`,
        choices: [{ label: 'Print' }, { label: 'Change' }],
      },
      filed: { assignee: customer },
    }])
  await ask()
  await w.settled()
  assertEquals(w.received.length, 1)
  assertEquals(plainAddress((await w.notice(0)).url), page)
  assertEquals((await w.updates()).filter((u) => u.needs), [])
  assertEquals(await w.dir.role(w.space, customer), null)
  let letters: Parameters<Mail['send']>[0][] = []
  w.env.MAIL = {
    send: (letter) => {
      letters.push(letter)
      return Promise.resolve({ messageId: 'review' })
    },
  } satisfies Mail
  await w.dir.apply({
    entities: [
      { entity: { eid: customer }, email: { address: 'customer@bot.yak.sh' } },
      alertsRow(customer, 'email'),
    ],
  }, ADA_OWNS)
  await ask()
  await w.settled()
  assertEquals(letters.map((l) => l.subject), ['Review the book'])
  assertStringIncludes(String(letters[0].text), page)
  assertEquals(String(letters[0].text).includes('/ada/updates'), false)

  await w.dir.apply({ entities: [alertsRow(customer, 'updates')] }, ADA_OWNS)
  await ask()
  await w.settled()
  assertEquals(w.received.length, 1)
  assertEquals(letters.length, 1)
})

test('an app decision alerts its assignee and clears the push after they answer', async () => {
  await using w = await onPhone(ADA)
  let question = 'A paid order waits. Print it?'
  await w.apply([{
    entity: { eid: crypto.randomUUID() },
    task: {},
    doc: { title: question },
    decision: { question, choices: [{ label: 'Print' }] },
    filed: { assignee: ADA },
  }])
  await w.settled()
  let [copy] = await w.questions()
  assertEquals(w.received.length, 1)
  let notice = await w.notice(0)
  assertEquals(notice.body, question)
  assertEquals(new URL(notice.url).hash, `#u-${copy.entity.eid}`)

  await w.choose(copy.entity.eid, 'Print')
  await w.settled()
  let closed = await w.notice(1)
  assertEquals(closed.close, [copy.entity.eid])
})

test("a decision the app's own code writes, naming nobody, is asked of the space's owner, not the fleet's", async () => {
  await using w = await workflow([], () => '')
  // The platform's admin and a bot co-own the space, as on yaks.app, and
  // are seated before Ada, who takes her seat again after them.
  let seat = (person: string) => ({
    entity: { eid: crypto.randomUUID() },
    member: { space: w.space.eid, person, role: 'owner' },
  })
  let [ada] = await w.dir.seats(ADA, 'owner')
  await w.dir.apply({
    entities: [
      ...['admin@bot.yak.sh', 'shop@bot.yak.sh'].flatMap((address) => {
        let eid = crypto.randomUUID()
        return [{ entity: { eid }, person: {}, email: { address } }, seat(eid)]
      }),
      { entity: { eid: ada.seat }, member: null },
    ],
  }, ADA_OWNS)
  await w.dir.apply({ entities: [seat(ADA)] }, ADA_OWNS)
  await w.apply([{
    entity: { eid: crypto.randomUUID() },
    task: {},
    doc: { title: 'Print it?' },
    decision: { question: 'A paid order waits. Print it?', choices: [] },
  }])
  await until(async () => {
    let [copy] = await w.questions()
    return (copy?.filed as Comp | undefined)?.assignee == ADA || null
  }, { label: "the question asked of the space's owner" })
})

// An agent step: the middle step is the person's own agent's (Claude Code over
// the connector, on their own subscription). It waits as a task until their
// agent lists it and answers it, and the next step builds on that answer.
test("a step the person's own agent takes waits for it, and its answer carries the workflow on", async () => {
  await using w = await workflow([
    { slot: 'first' },
    { slot: 'middle', reads: 'first', agent: true },
    { slot: 'last', reads: 'middle' },
  ], (slot, body) => `${body} ${slot}`)
  await w.text('msg-1', 'go')
  type Waiting = {
    step: string
    title: string
    instructions: string
    binding: { entities: string[]; vars: Vars }
  }
  let [step] = await until(async () => {
    let { steps } = await w.call('step_list') as { steps: Waiting[] }
    return steps.length ? steps : null
  }, { label: 'the step in step_list' })
  assertEquals(step.title, 'middle')
  assertEquals(step.binding.vars.body, 'go first')
  assertEquals(await w.rows('.built.slot=last'), [])
  await w.call('step_answer', {
    step: step.step,
    outputs: [{
      slot: 'middle',
      inputs: [step.binding.entities[0]],
      components: { doc: { body: `${step.binding.vars.body} by agent` } },
    }],
  })
  assertEquals(await w.takes('last', 1), ['go first by agent last'])
  assertEquals(await w.call('step_list'), { steps: [] })
  let [task] = await w.rows(`.entity.eid=${step.step}&*`)
  assertEquals((task.task as Comp).status, 'done')
})
