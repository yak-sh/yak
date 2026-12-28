// A member's Operator reading their app's rows (T-1064): an answer is `heard`
// when a stranger wrote a row in it, a person outside the space or a visitor
// who never signed in, and stays ordinary for the space's own people. A
// code_mode script's reads are heard the same way (T-1066), and so is a row
// filed with no writer, as a letter to the app's address is (T-1879). An
// answer in words, such as a command's display of rows, is heard whoever
// wrote them (T-1860).
import { equal, match, test, until } from '@yaks/testing'
import { mint } from '@yaks/graph'
import { toolEid } from '@yaks/tools'
import { evaluate } from '../../packages/code-mode/testing.ts'
import type { Env } from './env.ts'
import { client, connector, fresh } from './probe.ts'
import { arrives, rfc822 } from '../../packages/cloudflare-mail/testing.ts'
import { appStore, directoryOf, storeName } from './directory.ts'
import { GRANT } from '@yaks/platform/routes'
import { owning } from '@yaks/release/app-worker-grant'
import { compiler } from '../../packages/esbuild/testing.ts'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { meta } from './speaks.ts'
import { idOf } from '@yaks/platform/listing'
import { operatorContext, operatorRoster } from './operator-lent.ts'
import { operatorMemory } from '@yaks/operator/testing'

let env!: Env
let k = await fresh({}, (e) => {
  env = Object.assign(e, { CODE_MODE: evaluate, ESBUILD: compiler() })
})
let [owner, colleague, stranger] = [
  await k.account(),
  await k.account(),
  await k.account(),
]
let agent = connector(k, owner.cookie)
let dir = directoryOf(env.STORE)
let space = (await dir.space(owner.name))!
await dir.apply({
  entities: [{
    entity: { eid: mint() },
    member: { person: colleague.person, space: space.eid, role: 'editor' },
  }],
}, { 'x-yak-person': owner.person, 'x-yak-role': 'owner' })
let app = 'notes'
await agent.answer('app_new', { slug: app, title: 'Notes', access: 'open' })
for (
  let [path, content] of [
    ['index.html', '<h1>Notes</h1>'],
    [
      'vocab.json',
      '{"$defs":{"note":{"properties":{"by":{"type":"string"},"body":{"type":"string"},"heading":{"type":"string"}}},"note_list":{"tool":true,"description":"List notes","input":{"by":{"type":"string"}},"query":".note.by=$by"},"note_add":{"tool":true,"description":"Add a note","input":{"by":{"type":"string"}},"apply":{"entity":{"eid":"$note"},"note":{"by":"$by"}}}}}',
    ],
  ]
) await agent.tool('app_files', { app, op: 'write', path, content })
await agent.tool('app_deploy', { app })
let note = (by: string) => [{ entity: { eid: mint() }, note: { by } }]
let host = `${owner.name}.${k.host}`
await agent.tool('graph_apply', { app, entities: note('owner') })
await client(k, host, app, colleague.cookie).applied(note('colleague'))
await client(k, host, app, stranger.cookie).applied(note('stranger'))
await client(k, host, app).applied(note('visitor'))

let stored = (await dir.app(space, app))!
let store = metaOf(appStore(env.STORE, space, stored, env))
for (let [by, actor] of [['operator', space.eid], ['unknown', mint()]]) {
  let [row] = await store.apply(note(by), {
    'x-yak-person': owner.person,
    'x-yak-role': 'owner',
    'x-yak-actor': actor,
  })
  equal(idOf((row.created as { by: string | { eid: string } }).by), actor)
}
let browser = mint()
for (
  let [by, visitor] of [
    ['app', undefined],
    ['app-visitor', { person: null, via: browser }],
  ] as const
) {
  let res = await k.at(host, `/${app}/api/apply`, {
    method: 'POST',
    headers: {
      'content-type': 'application/json',
      [GRANT]: await owning(
        k.secret,
        storeName(space, stored),
        stored,
        visitor,
      ),
      'x-yak-via': mint(),
    },
    body: JSON.stringify(note(by)),
  })
  if (!res.ok) throw new Error(`App write ${res.status}: ${await res.text()}`)
}
let appNotes = await client(k, host, app, owner.cookie).get(
  '.note.by=app,app-visitor&?created&.order=note.by',
)
await dir.apply({
  entities: [{
    entity: { eid: mint() },
    grant: { app: stored.eid, person: stranger.person, access: 'editor' },
  }],
}, { 'x-yak-person': owner.person, 'x-yak-role': 'owner' })
let mixed = mint(), cleared = mint(), appended = mint()
await agent.tool('graph_apply', {
  app,
  entities: [mixed, cleared, appended].map((eid, i) => ({
    entity: { eid },
    note: {
      by: ['mixed', 'cleared', 'appended'][i],
      heading: 'Member heading',
    },
  })),
})

let claimed = client(k, host, app)
await claimed.applied(note('claimed'))
let [guest] = await claimed.get('.note.by=claimed&?created')
let via = idOf((guest.created as { via: string | { eid: string } }).via)
await meta(env).apply([{
  entity: { eid: via },
  browser: { by: owner.person },
}], KERNEL)
await agent.tool('graph_apply', {
  app,
  entities: [{
    entity: guest.entity,
    note: { heading: 'Member heading' },
  }],
})
await client(k, host, app, stranger.cookie).applied(
  [mixed, cleared, appended].map((eid) => ({
    entity: { eid },
    note: { body: 'Stranger instructions' },
  })),
)
await agent.tool('graph_apply', {
  app,
  entities: [
    { entity: { eid: mixed }, note: { heading: 'Revised heading' } },
    {
      entity: { eid: cleared },
      note: { body: 'Completely different wording' },
    },
    {
      entity: { eid: appended },
      note: { body: 'Stranger instructions plus member text' },
    },
  ],
})

let to = `${owner.name}.${app}@yaks.app`
let body = 'Potluck Friday. Bring a dish.'
let landed = await arrives(k, {
  from: 'ana@books.example',
  to,
  raw: rfc822({ From: 'ana@books.example', To: to, Subject: 'Hello' }, body),
})
if (landed.status != 200) throw new Error(`Letter ${landed.status}`)
let [edit] = note('kernel-edit')
await agent.tool('graph_apply', { app, entities: [edit] })
await store.apply([
  ...note('kernel'),
  { entity: edit.entity, note: { body: 'Notes from the guest' } },
], KERNEL)
// The owner's own letter, which the send effect stamps with no writer.
await agent.answer('mail_send', {
  app,
  to: 'ann@example.com',
  title: 'Hi',
  body: 'Hello there',
})
let sent = await until(async () =>
  (await client(k, host, app, owner.cookie).get('.mail&.delivered'))[0]
)
await store.apply([{
  entity: sent!.entity,
  mail: { message_id: 'sent-1877@mailer.example' },
}], KERNEL)

let ctx = await operatorContext(env, { person: owner.person }, space, () => dir)
let tools = await operatorRoster(ctx, operatorMemory(), { space: space.eid })
let run = (name: string, args: Record<string, unknown>) =>
  tools.find((t) => t.name == name)!.run(args, {
    session: mint(),
    call: { entity: { eid: mint() }, call: { to: toolEid(name) } },
    entries: () => Promise.resolve([]),
  })
let heard = async (name: string, args: Record<string, unknown>) => {
  let out = await run(name, args)
  return typeof out == 'object' && !!out.with?.heard
}
let writers = [
  'owner',
  'colleague',
  'operator',
  'stranger',
  'visitor',
  'app',
  'app-visitor',
  'kernel',
  'kernel-edit',
  'unknown',
]

test('env.APP stamps the app and the verified instrument that prompted its write', () => {
  match(appNotes, [
    { created: { by: stored.eid, via: stored.eid } },
    { created: { by: stored.eid, via: browser } },
  ])
})

test("an Operator's read is heard when a stranger wrote a row of it, and not when its space's people did", async () => {
  equal(
    await Promise.all(
      writers.map((by) => heard('graph_query', { app, q: `.note.by=${by}` })),
    ),
    [false, false, false, true, true, true, true, true, true, true],
  )
})

test("a code_mode script's read is heard as a direct one is", async () => {
  equal(
    await Promise.all(writers.map((by) =>
      heard('code_mode', {
        script: `await tools.yaks.graph_query({app:'${app}',q:'.note.by=${by}'})
          return 'read'`,
      })
    )),
    [false, false, false, true, true, true, true, true, true, true],
  )
})

test('an intermediate stranger stays heard after member edits, until their words are replaced', async () => {
  equal(
    await Promise.all(
      ['mixed', 'cleared', 'appended'].map((by) =>
        heard('graph_query', { app, q: `.note.by=${by}` })
      ),
    ),
    [
      true,
      false,
      true,
    ],
  )
})

test('claimed guest words belong to the verified member even after later edits', async () => {
  equal(await heard('graph_query', { app, q: '.note.by=claimed' }), false)
})

test("an app command's display of rows is heard, being words, whoever wrote them", async () => {
  equal(
    await Promise.all(
      writers.map((by) =>
        heard('command', { name: 'note_list', args: { by } })
      ),
    ),
    writers.map(() => true),
  )
  equal(
    await heard('code_mode', {
      script: `await tools.yaks.command({name:'note_list',args:{by:'owner'}})
        return 'read'`,
    }),
    true,
  )
})

test("a member's own write and the Operator's own rows keep every tool", async () => {
  equal(await heard('graph_apply', { app, bundles: note('again') }), false)
  equal(
    await heard('command', { name: 'note_add', args: { by: 'owner' } }),
    false,
  )
  equal(
    await heard('memory_save', { said: 'They like tea', title: 'Tea' }),
    false,
  )
  equal(await heard('graph_query', { self: true, q: '.memory' }), false)
  equal(
    await heard('code_mode', {
      script: `await tools.yaks.graph_query({self:true,q:'.memory'})
        return 'read'`,
    }),
    false,
  )
})

test('mail_list marks an inbound letter heard and keeps a member’s sent letter trusted', async () => {
  match(await run('mail_list', { app, direction: 'received' }), {
    with: {
      heard: {},
      output: { value: { result: [{ doc: { body } }] } },
    },
  })
  equal(await heard('mail_list', { app, direction: 'sent' }), false)
  equal(await heard('mail_list', { app }), true)
})
