// A page and an agent invoke the same declared app command with their caller's
// authority. The page door exercises the stored declaration and HTTP result.
import { PLATFORM_OBJECT } from '@yaks/platform/hosted-children'
import { test } from '@yaks/testing'
import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert'
import { parseTools } from '@yaks/tools/declared'
import * as apps from './apps.ts'
import { appStore, releaseOf } from './directory.ts'
import { running } from './agent.ts'
import { TOOLS } from './tools.ts'
import { foresee, noted } from './unseen.ts'
import { tallying } from '@yaks/workerd/hops'
import { keepDeclaration } from './declaration.ts'
import { listCommands } from './declared.ts'
import { errorsAt } from './app-errors.ts'
import type { Comp } from '@yaks/graph'
import type { Dispatch } from '@yaks/store/door'
import { seeded } from './testing.ts'
import { visit } from '../../packages/serving/testing.ts'
import { ADA, ADA_OWNS, as, SECRET } from '../../packages/identity/testing.ts'
import { preparedPlatform as platform } from './testing.ts'
import { operators } from '../../packages/operator/testing-kernel.ts'

let ELI = 'e0000000-0000-4000-8000-000000000001'
let words = {
  $defs: {
    note: {
      tool: true,
      description: 'Keep a note',
      input: { title: { type: 'string', short: 't' } },
      required: ['title'],
      positional: ['title...'],
      apply: { entity: { eid: '$note' }, doc: { title: '$title' } },
    },
    owner_word: {
      tool: true,
      description: 'Ask the app owner for a word',
      floor: 'owner',
      worker: '/owner-word',
    },
    owner_json: {
      tool: true,
      description: 'Ask the app owner for a record',
      floor: 'owner',
      worker: '/owner-json',
    },
    read_word: {
      tool: true,
      description: 'Read a word from the worker',
      readOnly: true,
      worker: '/read-word',
    },
    owner_fail: {
      tool: true,
      description: 'A worker that cannot answer',
      floor: 'owner',
      worker: '/owner-fail',
    },
    notes: {
      tool: true,
      description: 'Read the notes',
      query: '.doc',
    },
  },
}

test('a page invokes declared commands as its owner; the command door refuses an editor', async () => {
  await using p = platform(SECRET, { BUILDER: operators })
  let { env } = p
  let { dir, space, app } = await seeded(env, 'private', p.dir)
  await dir.apply({
    entities: [
      { entity: { eid: ELI }, person: {} },
      {
        entity: { eid: '$seat' },
        member: { space: space.eid, person: ELI, role: 'editor' },
      },
    ],
  }, ADA_OWNS)
  let store = appStore(env.STORE, space, app)
  let declared = await store('/tools', {
    method: 'POST',
    body: JSON.stringify(parseTools(words, ['doc'])),
  }, ADA_OWNS)
  assertEquals(declared.status, 200, await declared.text())
  await keepDeclaration(env, space, app, releaseOf(app), {
    vocab: {},
    tools: parseTools(words, ['doc']),
  })
  env.DISPATCH = {
    get: () => ({
      fetch: (req: Request) =>
        Promise.resolve(
          req.url.endsWith('/owner-json')
            ? Response.json({ name: 'Elder Wren', land: 'tombsands' })
            : req.url.endsWith('/owner-fail')
            ? new Response(null, { status: 503 })
            : new Response(
              req.headers.get('x-yak-role') == 'owner'
                ? 'welcome'
                : 'owner only',
              { status: req.headers.get('x-yak-role') == 'owner' ? 200 : 403 },
            ),
        ),
    }),
  } as Dispatch
  let post = async (cookie: string, name: string, args = {}) => {
    let res = await apps.fetch(
      visit('/cookbook/api/command', {
        method: 'POST',
        headers: { cookie, 'content-type': 'application/json' },
        body: JSON.stringify({ name, args }),
      }),
      env,
    )
    return { status: res.status, body: await res.json() }
  }
  let commands = async (cookie: string) => {
    let res = await apps.fetch(
      visit('/cookbook/api/commands', { headers: { cookie } }),
      env,
    )
    assertEquals(res.status, 200)
    return await res.json()
  }
  let ownerTools = await commands(await as(ADA))
  assertEquals(ownerTools.note, {
    description: 'Keep a note',
    input: { title: { type: 'string', short: 't' } },
    required: ['title'],
    positional: ['title...'],
    options: { positional: [], rest: 'title', short: { t: 'title' } },
  })
  let offered = await listCommands({ env, dir, person: ADA })
  assertEquals(
    offered.find((c) => c.name == 'note')?.positional,
    ownerTools.note.positional,
  )
  assertEquals(offered.find((c) => c.name == 'notes')?.positional, undefined)
  assertEquals(ownerTools.notes.positional, undefined)
  assertEquals(
    ownerTools.owner_word?.description,
    'Ask the app owner for a word',
  )
  let editorTools = await commands(await as(ELI))
  assertEquals(editorTools.note?.description, 'Keep a note')
  assertEquals(editorTools.owner_word, undefined)

  let made = await post(await as(ADA), 'note', { title: 'A page note' })
  assertEquals(made.status, 200)
  assertEquals(made.body.ok, true)
  assertEquals(typeof made.body.value.aliases.$note, 'string')
  let read = await apps.fetch(
    visit('/cookbook/api/query?.doc&?created', {
      headers: { cookie: await as(ADA) },
    }),
    env,
  )
  let [row] = await read.json()
  assertEquals(row.doc.title, 'A page note')
  assertEquals(row.created.by, ADA)
  let listed = await post(await as(ADA), 'notes')
  assertEquals(listed.status, 200)
  assertEquals(listed.body.value.rows[0].doc.title, 'A page note')

  let owner = await post(await as(ADA), 'owner_word')
  assertEquals(owner, {
    status: 200,
    body: {
      ok: true,
      text: 'owner_word: welcome in ada/cookbook',
      value: { answer: 'welcome' },
    },
  })
  let json = await post(await as(ADA), 'owner_json')
  assertEquals(json.status, 200)
  assertEquals(
    json.body.value.answer,
    '{"name":"Elder Wren","land":"tombsands"}',
  )
  assertEquals(json.body.text.includes('{"name":'), false)
  assertEquals(json.body.text.includes('**name**: `"Elder Wren"`'), true)
  let ownerCookie = await as(ADA)
  await assertRejects(
    () => post(ownerCookie, 'owner_fail'),
    Error,
    '503',
  )
  let [failure] = await errorsAt(env, space, app, {
    person: ADA,
    role: 'owner',
  }).read(true)
  assertEquals(
    ((failure.error as Comp).tags as Comp).request,
    'worker POST /cookbook/owner-fail',
  )
  assertEquals(
    (failure.exception as Comp).value,
    'app worker answered 503: ',
  )
  let editor = await post(await as(ELI), 'owner_word')
  assertEquals(editor.status, 403)
  assertEquals(editor.body.error.code, 'access')
  assertEquals(editor.body.error.message, 'owner_word requires the app owner')
})

test('command leaves unseen errors alone on reads and starts reading them before a write', async () => {
  await using p = platform(SECRET, { BUILDER: operators })
  let { env } = p
  let { dir, space, app } = await seeded(env, 'private', p.dir)
  await keepDeclaration(env, space, app, releaseOf(app), {
    vocab: {},
    tools: parseTools(words, ['doc']),
  })
  env.DISPATCH = {
    get: () => ({ fetch: () => Promise.resolve(new Response('welcome')) }),
  } as Dispatch
  await noted({
    request: 'page /cookbook/',
    message: 'a fresh break',
    version: 1,
  }, {
    env,
    space,
    app,
  })

  let events: string[] = []
  let tracker = env.TRACKER!
  env.TRACKER = {
    fetch: (request) => {
      events.push(request.method)
      return tracker.fetch(request)
    },
  }
  let store = env.STORE
  env.STORE = {
    ...store,
    get: (...args) => {
      let stub = store.get(...args)
      return {
        ...stub,
        fetch: (request: Request) => {
          // The directory also hears a store's size, whatever the command.
          if (
            args[0] != PLATFORM_OBJECT &&
            new URL(request.url).pathname == '/apply'
          ) events.push('apply')
          return stub.fetch(request)
        },
      }
    },
  }
  let command = TOOLS.find((t) => t.name == 'command')!
  let run = (name: string, args = {}) =>
    tallying(new Map(), () =>
      running({
        env,
        dir,
        person: ADA,
        reopen: () => dir,
        ahead: (space, who) => {
          events.push('ahead')
          foresee(env, space, who)
        },
      }, command)({ app: 'ada/cookbook', name, args }))

  for (
    let [name, expected] of [['notes', '0 rows'], ['read_word', 'welcome']]
  ) {
    let [reply] = await run(name)
    assertStringIncludes(String((reply.content as Comp)?.body), expected)
    assertEquals(
      String((reply.content as Comp)?.body).includes('unseen errors'),
      false,
    )
    assertEquals(events, [])
  }
  let [reply] = await run('note', { title: 'A note' })
  assertStringIncludes(String((reply.content as Comp)?.body), 'wrote 1 entity')
  assertStringIncludes(String((reply.content as Comp)?.body), 'a fresh break')
  assertEquals(events[0], 'ahead')
  assertEquals(events.filter((event) => event != 'apply'), [
    'ahead',
    'GET',
    'POST',
  ])
  assertEquals(events.filter((event) => event == 'apply').length, 1)
})
