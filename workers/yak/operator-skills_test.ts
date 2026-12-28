// A space keeps skills in its Operator's store: its Operator is offered them
// by title and loads one with skill_read, and a person's connected Claude is
// offered those of each space they write in.
import { receive } from '@yaks/operator/operator-receive'
import { equal, test } from '@yaks/testing'
import { assert } from '@std/assert'
import type { Item, Request as Ask } from '@yaks/model'
import { attachSkills } from '@yaks/mcp/skills'
import { preparedPlatform as platform } from './testing.ts'
import { owned } from '../../packages/directory/testing.ts'
import { directoryOf } from './directory.ts'
import { asking } from '@yaks/operator/testing-conversations'
import { hostedOperatorMemory } from './testing.ts'
import { operatorModel } from '@yaks/operator/operator-in-memory'
import { drain } from '@yaks/operator/operator-drain'
import { operating } from './operator-lent.ts'
import { spaceSkills } from '@yaks/operator/operator-skills'
import { SPACE, storeSkills } from './build-door.ts'
import { handleChannels } from './channels-host.ts'
import type { Ctx } from './tools.ts'

let operatorMemory = await hostedOperatorMemory()

let store = operatorMemory()
await store.g.apply([{
  entity: { eid: crypto.randomUUID() },
  skill: {},
  doc: { title: 'pitch-copy', body: 'Write a pitch for a product page' },
  content: { body: 'Lead with what the reader gets.\n' },
}, {
  // Not an Agent Skills name: kept, offered here, and left out of the
  // connector's listing rather than refusing the rest.
  entity: { eid: crypto.randomUUID() },
  skill: {},
  doc: { title: 'Pitch_Copy', body: 'The same, misnamed' },
  content: { body: 'Misnamed.\n' },
}])

let requests: Request[] = []
// The Builder fails its next call as a deploy resets it under one.
let resets = 0
let { env } = platform('operator-skills', {
  BUILDER: {
    idFromName: (name) => name,
    get: () => ({
      fetch: async (request: Request) => {
        requests.push(request)
        if (resets && resets--) {
          throw Object.assign(
            new Error('Durable Object reset because its code was updated.'),
            { retryable: true, remote: true },
          )
        }
        let { q } = await request.json()
        return Response.json(
          await asking(store, {
            person: request.headers.get('x-yak-person')!,
            space: request.headers.get(SPACE)!,
          })(q),
        )
      },
    }),
  },
})
let person = crypto.randomUUID()
let ctx: Ctx = { env, dir: directoryOf(env.STORE), person }
let space = await owned(ctx, 'skills-home')

let asked: Ask[] = []
let call = (name: string, args: object): Item[] => [
  { kind: 'call', id: crypto.randomUUID(), name, args: JSON.stringify(args) },
]
let operator = operating(
  store,
  env,
  operatorModel((req) => {
    asked.push(req)
    let last = req.items.at(-1)!
    return Promise.resolve({
      id: crypto.randomUUID(),
      model: req.model,
      items: last.kind == 'result'
        ? [{ kind: 'assistant', text: 'Loaded it.' }]
        : call('skill_read', { skill: 'pitch-copy' }),
      cost: 0.001,
    })
  }),
)
handleChannels(operator, env, { text: () => Promise.resolve({}) })
await receive(store, {
  space,
  person,
  channel: 'text',
  address: '+12695550143',
}, 'Write the pitch.')
await drain(store)
let said = (req: Ask) =>
  JSON.stringify([...req.items, ...req.turnContext ?? []])

test('the Operator is offered the skills its space keeps, by description', () => {
  let [first] = asked
  assert(first.tools.some((t) => t.name == 'skill_read'))
  assert(said(first).includes('Write a pitch for a product page'))
  assert(!said(first).includes('Lead with what the reader gets'))
})

test("the Operator's skill_read loads a skill's instructions", () => {
  assert(said(asked.at(-1)!).includes('Lead with what the reader gets'))
})

let offered = async (ctx: Ctx) =>
  spaceSkills(
    await ctx.dir.seats(ctx.person),
    (space, role) => storeSkills(ctx, space, role),
  )

// What @yaks/mcp registers for a snapshot, kept to be asked.
let served = async () => {
  let handlers = new Map<string, (params: object) => unknown>()
  let prompts: string[] = []
  let server = {
    capable: () => {},
    handle: (method: string, h: (params: object) => unknown) =>
      handlers.set(method, h),
    resource: () => {},
    template: () => {},
    prompt: (name: string) => prompts.push(name),
  } as unknown as Parameters<typeof attachSkills>[0]
  await attachSkills(server, () => offered(ctx), { method: 'skills/list' })
  let { skills } = await handlers.get('skills/list')!({}) as {
    skills: { uri: string }[]
  }
  return { uris: skills.map((s) => s.uri), prompts }
}

test("a writer's connected Claude is offered each space's skills, by space", async () => {
  let { uris, prompts } = await served()
  equal(uris, ['skill://skills/spaces/skills-home/pitch-copy/SKILL.md'])
  equal(prompts, ['skill:skills-home/pitch-copy'])
  let request = requests.at(-1)!
  equal(new URL(request.url).pathname, '/api/query')
  equal(request.headers.get('x-yak-person'), person)
})

test('someone who writes in no space is asked of no Operator', async () => {
  let before = requests.length
  let none = await offered({ ...ctx, person: crypto.randomUUID() })
  equal(none.files.size, 0)
  equal(requests.length, before)
})

test("a reset under the Operator's listing is sent again, not left out", async () => {
  resets = 1
  let { uris } = await served()
  equal(uris, ['skill://skills/spaces/skills-home/pitch-copy/SKILL.md'])
  equal(resets, 0)
})
