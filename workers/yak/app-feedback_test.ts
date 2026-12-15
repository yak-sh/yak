// The app's Operator gets each message. Its reply reaches the same thread
// and a visiting user's own Updates, outside the app's space.
import { equal, ok, test } from '@yaks/testing'
import { assertRejects, assertStringIncludes } from '@std/assert'
import { talkPath } from '@yaks/platform/routes'
import { mint } from '@yaks/graph'
import { toolEid } from '@yaks/tools'
import { connector, kernel, seed, unique } from './probe.ts'
import { operatorContext, operatorRoster } from './operator.ts'
import { operatorMemory } from './operator-testing.ts'

let k = await kernel()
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
let more = 'Only on my phone.'
await say({ thread, text: more })
await k.settled()
let path = `/support/${thread}`
let notices = await get(talkPath('updates', slug), owner.cookie)
let form = await get(path, owner.cookie)

test('visitor feedback and followups reach the app’s space with the page context', () => {
  for (let line of [text, more, path]) assertStringIncludes(notices, line)
  for (let line of [step, 'Reply and resolve']) assertStringIncludes(form, line)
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
  entries: [],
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
test('the owner can resolve in the same conversation and both answers reach the visitor’s own Updates', () => {
  equal(r.status, 303)
  equal(latest.messages.at(-1).words, fixed)
  ok(latest.completed)
  for (let line of [progress, fixed, path]) assertStringIncludes(updates, line)
})
