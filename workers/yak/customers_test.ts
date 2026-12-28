// A private app's customer, holding no seat in it, reaches what it opens to
// them from yaks.app's connector as themselves, and nothing else of the app.
import { equal, ok, test } from '@yaks/testing'
import { parseTools } from '@yaks/tools/declared'
import type { Dispatch } from '@yaks/store/door'
import * as apps from './apps.ts'
import { releaseOf } from './directory.ts'
import { keepDeclaration } from './declaration.ts'
import { inReach } from './declared.ts'
import { call, type Ctx } from './tools.ts'
import { seeded } from './testing.ts'
import { visit } from '../../packages/serving/testing.ts'
import { as, SECRET } from '../../packages/identity/testing.ts'
import { preparedPlatform as platform } from './testing.ts'

let ELI = 'e0000000-0000-4000-8000-000000000002'
let words = {
  $defs: {
    order: {
      tool: true,
      description: 'Order a print',
      floor: 'person',
      input: { title: { type: 'string' } },
      worker: '/order',
    },
    notes: { tool: true, description: 'Read the notes', query: '.doc' },
  },
}

let setup = async () => {
  let p = platform(SECRET)
  let { dir, space, app } = await seeded(p.env, 'private', p.dir)
  await dir.apply(
    { entities: [{ entity: { eid: ELI }, person: {} }] },
    { 'x-yak-person': ELI, 'x-yak-role': 'owner' },
  )
  await dir.stamp({
    entities: [{ entity: { eid: app.eid }, app: { worker: 'bundle' } }],
  })
  app = (await dir.app(space, 'cookbook'))!
  await keepDeclaration(p.env, space, app, releaseOf(app), {
    vocab: {},
    tools: parseTools(words, ['doc']),
  })
  p.env.DISPATCH = {
    get: () => ({
      fetch: async (req: Request) =>
        Response.json({
          for: req.headers.get('x-yak-person'),
          ...await req.json(),
        }),
    }),
  } as Dispatch
  let ctx: Ctx = { env: p.env, dir, person: ELI }
  let names = async (app?: string) => {
    let { value } = await call(ctx, 'commands', app ? { app } : {})
    let { commands, uses = [] } = value as {
      commands: { at: string; name: string }[]
      uses?: { at: string; names: string[] }[]
    }
    return [
      ...commands.map((c) => `${c.at} ${c.name}`),
      ...uses.flatMap((u) => u.names.map((n) => `${u.at} used ${n}`)),
    ]
  }
  return { p, ctx, names }
}

let order = ['ada/cookbook order']
let used = ['ada/cookbook used order']

test('a customer who names an app runs what it opens to them, and then finds it listed', async () => {
  let { p, ctx, names } = await setup()
  await using _ = p
  equal(await names(), [])
  equal(await names('ada/cookbook'), order)

  let ran = await call(ctx, 'command', {
    app: 'ada/cookbook',
    name: 'order',
    args: { title: 'Pip' },
  })
  ok(ran.text.includes(ELI))
  // The app's words, and none of its owner's news.
  equal([ran.heard, ran.space], [true, undefined])
  // Found again by name alone, none of the app's own words until it is named.
  equal(await names(), used)
  ok(!(await call(ctx, 'commands', {})).text.includes('Order a print'))

  let refused = (name: string) =>
    call(ctx, 'command', { name, args: { title: 'Pip' } })
      .then(() => '', (e) => String(e.message))
  // Their words go to it where they name it, and what it keeps to its members
  // stays theirs.
  ok((await refused('order')).includes('ada/cookbook: order'))
  ok((await refused('notes')).includes('no command notes'))
  equal(await inReach(ctx), [])
})

test('signing in and using a private app’s page lists it in the customer’s assistant', async () => {
  let { p, names } = await setup()
  await using _ = p
  let sent = await apps.fetch(
    visit('/cookbook/studio/order', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        cookie: await as(ELI),
        origin: 'https://ada.yaks.app',
      },
      body: JSON.stringify({ title: 'Pip' }),
    }),
    p.env,
  )
  equal(sent.status, 200)
  await sent.body?.cancel()
  equal(await names(), used)
})
