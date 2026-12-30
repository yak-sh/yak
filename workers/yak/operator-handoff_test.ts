import { acrossSpaces } from './build-door.ts'
import { askOperator } from '@yaks/operator/testing-conversations'
import { assertEquals, assertMatch } from '@std/assert'
import { test } from '@yaks/testing'
import type { Item, Request } from '@yaks/model'
import {
  HANDOFF,
  type Handoff,
  handoffTask,
} from '@yaks/operator/operator-handoff'
import { line } from '@yaks/query'
import { preparedPlatform as platform } from './testing.ts'
import { directoryOf } from './directory.ts'
import { handleChannels } from './channels-host.ts'
import {
  acceptHandoff,
  acceptHandoffReport,
} from '@yaks/operator/operator-handoff-door'
import { rootAt } from '@yaks/operator/operator-root'
import { drain } from '@yaks/operator/operator-drain'
import { hostedOperatorMemory } from './testing.ts'
import { operatorModel } from '@yaks/operator/operator-in-memory'
import { operating } from './operator-lent.ts'

let operatorMemory = await hostedOperatorMemory()

let { env } = platform('operator-handoff')
let dir = directoryOf(env.STORE)
let person = crypto.randomUUID()
let mint = (owner: string, slug: string) =>
  dir.mint(owner, slug, slug, {
    'x-yak-person': owner,
    'x-yak-role': 'owner',
  })
let [home, away, other] = await Promise.all([
  mint(person, 'handoff-home'),
  mint(person, 'handoff-away'),
  mint(crypto.randomUUID(), 'handoff-other'),
])
let source = operatorMemory()
let target = operatorMemory()
let sent: Handoff[] = []
env.BUILDER = {
  idFromName: (name) => name,
  get: (space) => ({
    fetch: async (request) => {
      assertEquals(new URL(request.url).pathname, '/operator/handoff')
      assertEquals(request.headers.get('x-yak-kernel'), '1')
      let { kind, ...message } = await request.json() as Handoff & {
        kind: string
      }
      if (kind == 'request') {
        sent.push(message)
        assertEquals(space, away)
        await acceptHandoff(acrossSpaces(env), target, away, message)
      } else {
        assertEquals(space, home)
        await acceptHandoffReport(acrossSpaces(env), source, home, message)
      }
      return Response.json({ ok: true })
    },
  }),
}
let call = (name: string, args: object): Item[] => [
  { kind: 'call', id: crypto.randomUUID(), name, args: JSON.stringify(args) },
]
let say = (text: string): Item[] => [{ kind: 'assistant', text }]
let model = (script: (r: Request) => Item[]) =>
  operatorModel((req) =>
    Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      items: script(req),
      cost: 0.001,
    })
  )
let work = 'Rename this space to Handoff result.'
let report = 'The space is now Handoff result.'
let followup = 'Please confirm the new title.'
let confirmed = 'Confirmed: Handoff result.'
let sourceCalls: Request[] = []
let operator = operating(
  source,
  env,
  model((ask) => {
    sourceCalls.push(ask)
    switch (sourceCalls.length) {
      case 1:
        return call('session_send', { space: other, say: work })
      case 3:
        return call('session_send', { space: away, say: work })
      case 5:
        return call('operator_handoffs', {})
      case 7:
        return call('session_send', {
          session: handoffTask(sent[0].id),
          say: followup,
        })
      default:
        return say('Got it.')
    }
  }),
)
let targetCalls = 0
let receiver = operating(
  target,
  env,
  model(() => {
    if (targetCalls++ == 0) {
      return call('space_set', { title: 'Handoff result' })
    }
    return say(targetCalls == 2 ? report : confirmed)
  }),
)
handleChannels(operator, env)
handleChannels(receiver, env)
let from = (await dir.at(home))!
let withholds = { outputs: ['image' as const], why: 'Draw it on yaks.app.' }
let ask = (say: string, held = {}) =>
  askOperator(operator, { person, ...held }, from, { say })

await ask('Hand off to another person.')
await drain(source)
let callsBefore = sent.length
await ask('Hand off to my other space.', { withholds })
await drain(source)
let titleBefore = (await dir.at(away))!.title
let [waiting] = await source.g.get([sent[0].id])
await drain(target)
await drain(source)
let listed = sourceCalls.at(-1)!
await ask('Follow up on the handoff.')
await drain(source)
await drain(target)
await drain(source)
let requests = await target.g.read(
  line`.operator_arrival.channel=${HANDOFF} ?withholds`,
)
let sourceRoot = await rootAt(source, home, person)
let targetRoot = await rootAt(target, away, person)
let messages = async (store: typeof source, session: string) =>
  JSON.stringify(
    await store.g.read(
      line`.entry.session=${session}&.channel.name=${HANDOFF}&.content`,
    ),
  )
let [outgoing, incoming] = await Promise.all([
  messages(source, sourceRoot),
  messages(target, targetRoot),
])
let told = JSON.stringify(
  await source.g.read(line`.notification.to=${person}&.doc`),
)

test('a handoff uses the person’s own seat and reports back after the receiving Operator works', async () => {
  assertEquals(callsBefore, 0)
  assertEquals(sent.length, 2)
  assertEquals(sent[0].person, person)
  assertEquals(waiting.completed, undefined)
  // What the asker withholds goes with the work, and only that work.
  assertEquals(sent.map((s) => s.withholds), [withholds, undefined])
  assertEquals(
    requests.filter((row) => row.withholds).map((row) => row.withholds),
    [withholds],
  )
  assertMatch(JSON.stringify(listed.items), /replied/)
  assertEquals(
    new Set(
      requests.map((row) =>
        (row.operator_arrival as { session: string }).session
      ),
    ).size,
    1,
  )
  assertMatch(
    JSON.stringify(sourceCalls.at(-1)?.items),
    /Confirmed: Handoff result/,
  )
  assertEquals(titleBefore, 'handoff-away')
  assertEquals((await dir.at(away))!.title, 'Handoff result')
  for (let transcript of [outgoing, incoming]) {
    assertMatch(transcript, /Rename this space to Handoff result/)
    assertMatch(transcript, /The space is now Handoff result/)
    assertMatch(transcript, /Confirmed: Handoff result/)
  }
})

test('a reply between Operators is the asking Operator’s, never a notice in its person’s Updates', () => {
  assertMatch(outgoing, /The space is now Handoff result/)
  assertEquals(told.includes('The space is now Handoff result'), false)
})

// A handoff whose Operator starts the work with `start` and passes: every
// report the asking Operator is sent.
let delegated = async (start: Item[]) => {
  let result = 'The page is added.'
  let reports: Handoff[] = []
  let from = operatorMemory(), to = operatorMemory()
  let held = {
    ...env,
    BUILDER: {
      idFromName: (name: string) => name,
      get: () => ({
        fetch: async (request: globalThis.Request) => {
          let { kind, ...message } = await request.json() as Handoff & {
            kind: string
          }
          if (kind == 'request') {
            await acceptHandoff(acrossSpaces(env), to, away, message)
          } else {
            reports.push(message)
            await acceptHandoffReport(acrossSpaces(env), from, home, message)
          }
          return Response.json({ ok: true })
        },
      }),
    },
  } as typeof env
  let asking = operating(
    from,
    held,
    model((r) =>
      r.items.some((i) => i.kind == 'call')
        ? say('Got it.')
        : call('session_send', { space: away, say: 'Add a page.' })
    ),
  )
  let steps = 0
  let working = operating(
    to,
    held,
    model((r) => {
      let words = JSON.stringify(r.items)
      let parent = words.includes('Handed off by') &&
        !/fork of (?:the|this) conversation/.test(words)
      if (parent) {
        return words.includes(result)
          ? say(result)
          : r.items.at(-1)?.kind == 'result'
          ? say('(listening)')
          : start
      }
      // Progress, beside a call, is no report.
      return steps++ == 0
        ? [...say('Adding it.'), ...call('graph_query', { q: '.task' })]
        : say(result)
    }),
  )
  handleChannels(asking, held)
  handleChannels(working, held)
  await askOperator(asking, { person }, (await dir.at(home))!, {
    say: 'Hand off the page.',
  })
  await drain(from)
  await drain(to)
  return reports.map((r) => [r.text, !!r.failed])
}
let byFork = await delegated(call('fork', { title: 'Add the page' }))
let byHelper = await delegated(
  call('spawn', { title: 'Add the page', prompt: 'Add the page.' }),
)
let bySilence = await delegated(say('(listening)'))

test('a handoff worked by a fork or a helper is reported once, by its result', () => {
  assertEquals(byFork, [['The page is added.', false]])
  assertEquals(byHelper, [['The page is added.', false]])
})

test('a handoff nobody works on and nobody answers is reported as failed', () => {
  assertEquals(bySilence, [['The Operator gave no reply.', true]])
})
