// The app's Operator gets each message. Its reply reaches the same thread,
// and the visiting user's own Operator, outside the app's space; nothing
// posts it to their Updates.
import { equal, ok, test } from '@yaks/testing'
import { assertRejects, assertStringIncludes } from '@std/assert'
import { talkPath } from '@yaks/platform/routes'
import { mint } from '@yaks/graph'
import { toolEid } from '@yaks/tools'
import { connector, fresh, seed, unique } from './probe.ts'
import { operatorContext, operatorRoster } from './operator-lent.ts'
import { operatorMemory } from '@yaks/operator/testing'
import { ai } from './testing.ts'
import type { Env } from './env.ts'

let first = 'Thanks for reporting that the board cuts off the last column.'
let next = 'Thanks for narrowing this down to your phone.'
// A first answer is the next of these; the Operator's own turns say nothing.
let answers = [first, next]
let scripted = ai([])
let model = {
  ...scripted,
  run: async (name: string, input: unknown) => {
    let out = await scripted.run(name, input) as object
    if (isAnswer(input)) return { ...out, response: answers.shift() }
    if (!JSON.stringify(input).includes('You translate the interface')) {
      return out
    }
    let { messages } = input as { messages: { content: string }[] }
    let { source } = JSON.parse(messages[1].content)
    return { ...out, response: JSON.stringify({ copy: source }) }
  },
}
let isAnswer = (input: unknown) =>
  JSON.stringify(input).includes('answering visitor feedback')
// Each message here is sent after the last was answered, so none waits for more.
let k = await fresh({ AI: model as Env['AI'], OPERATOR_GATHER_MS: 0 })
let slug = unique('books')
let owner = await seed(k, [{ slug, apps: ['board'] }])
let visitor = await k.account()
let home = await k.dir.own(visitor.person)
let say = async (body: object) => {
  let r = await k.at(`${slug}.${k.host}`, '/board/api/feedback', {
    method: 'POST',
    headers: {
      cookie: visitor.cookie,
      'sec-fetch-site': 'same-origin',
      'content-type': 'application/json',
    },
    body: JSON.stringify(body),
  })
  if (!r.ok) throw new Error(`feedback ${r.status} ${await r.text()}`)
  return await r.json()
}
let get = async (path: string, cookie: string) =>
  await (await k.at(k.host, path, { headers: { cookie } })).text()

let text = 'The board cuts off the last column.'
let step = 'click Calendar'
let { thread } = await say({ text, trail: [step] })
await k.settled()
let opened = await say({ thread })
let more = 'Only on my phone.'
await say({ thread, text: more })
await k.settled()
let followed = await say({ thread })
// What the model was asked to answer the visitor with, before anyone closed
// the thread.
let answering = model.asked.filter(({ input }) => isAnswer(input))
let path = `/support/${thread}`
let notices = await get(talkPath('updates', slug), owner.cookie)
let form = await get(path, owner.cookie)
let read = async (args: object) =>
  String(
    (await connector(k, owner.cookie).answer('operator_read', {
      space: slug,
      ...args,
    })).text,
  )
let [begun] = JSON.parse(await read({})).conversations
let heard = await read({ task: begun.entity.eid })

test('visitor feedback and followups reach the owner’s Operator, not their Updates, with the page context on the thread', () => {
  // Each message asks their Operator, which decides whether they need to know.
  for (let line of [text, more]) {
    ok(
      model.asked.some(({ input }) => {
        let sent = JSON.stringify(input)
        return sent.includes('may need this person to act') &&
          sent.includes(line)
      }),
    )
  }
  for (let line of [text, more, path]) {
    assertStringIncludes(heard, line)
    ok(!notices.includes(line))
  }
  for (let line of [step, 'Reply and resolve']) assertStringIncludes(form, line)
})

test('the app’s Operator answers visitors using only their support thread', () => {
  equal(opened.messages.at(-1).words, first)
  equal(followed.messages.at(-1).words, next)
  equal(followed.messages.at(-1).reply_to, followed.messages.at(-2).message)
  equal(answering.length, 2)
  for (let { input } of answering) {
    ok(!Array.isArray(input.tools) || input.tools.length == 0)
    ok(!JSON.stringify(input).includes(step))
  }
})

let progress = 'We reproduced this on a narrow screen.'
let args = { thread, text: progress, reply: true }
test('opening feedback does not authorize the visitor to answer as the app', async () => {
  await assertRejects(() =>
    connector(k, visitor.cookie).answer('feedback', args)
  )
})

let space = (await k.dir.space(slug))!
let ctx = await operatorContext(
  k.env,
  { person: owner.person },
  space,
  () => k.dir,
)
let tools = await operatorRoster(ctx, operatorMemory(), { space: space.eid })
let out = await tools.find((t) => t.name == 'feedback')!.run(args, {
  session: mint(),
  call: { entity: { eid: mint() }, call: { to: toolEid('feedback') } },
  entries: () => Promise.resolve([]),
})
let current = await say({ thread })

test('the Operator can post progress, and the transcript contains untrusted visitor input', () => {
  ok(typeof out == 'object' && out.with?.heard)
  assertStringIncludes(typeof out == 'string' ? out : out.text, step)
  equal(current.messages.at(-1).words, progress)
  equal(current.completed, null)
})

let fixed = 'Fixed the last column on phones.'
let r = await k.at(k.host, path, {
  method: 'POST',
  redirect: 'manual',
  headers: { cookie: owner.cookie, 'sec-fetch-site': 'same-origin' },
  body: new URLSearchParams({ text: fixed, act: 'complete' }),
})
await k.settled()
let latest = await say({ thread })
let updates = await get(talkPath('updates', home.slug), visitor.cookie)
test('the owner can resolve in the same conversation, and the visitor’s Operator hears it while their Updates hold nothing', () => {
  equal(r.status, 303)
  equal(latest.messages.at(-1).words, fixed)
  ok(latest.completed)
  ok(model.asked.some(({ input }) => JSON.stringify(input).includes(fixed)))
  for (let line of [progress, fixed, path]) ok(!updates.includes(line))
})

let agent = connector(k, owner.cookie)
let app = { space: slug, app: 'board' }
await agent.tool('app_files', {
  ...app,
  files: [
    { path: 'index.html', content: '<h1 data-copy="hero">Hi</h1>' },
    { path: 'copy.json', content: '{"hero":"Hi"}' },
    {
      path: 'copy.locale.json',
      content: '{"default":"en","suggestions":true,"languages":{"fr":{}}}',
    },
  ],
})
await agent.tool('app_deploy', app)
let note = 'Say salut, not bonjour.'
let suggested = await k.at(`${slug}.${k.host}`, '/board/api/copy/suggest', {
  method: 'POST',
  headers: { 'content-type': 'application/json' },
  body: JSON.stringify({ locale: 'fr', key: 'hero', note }),
})
await k.settled()
let after = await get(talkPath('updates', slug), owner.cookie)

test('a visitor’s translation suggestion asks the owner’s Operator, not their Updates', () => {
  equal(suggested.status, 200)
  ok(
    model.asked.some(({ input }) => {
      let sent = JSON.stringify(input)
      return sent.includes('may need this person to act') &&
        sent.includes('salut, not bonjour')
    }),
  )
  ok(!after.includes('salut, not bonjour'))
})
