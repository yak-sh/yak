import { mint } from '@yaks/graph'
import {
  type Activity,
  ACTIVITY_LINK,
  CLIENT_META,
  CONVERSATION_META,
  MACHINE_META,
} from '@yaks/connector/connected-activity'
import { ACTIVITY_PATH, type Observation } from '@yaks/session/connected-work'
import { equal, test } from '@yaks/testing'
import { BY, CALLER } from '@yaks/tunnel'
import type { Env } from './env.ts'
import { deliverActivity } from './tunnel.ts'
import { bearerFor, connector, fresh, reach, signIn } from './probe.ts'

test('connected activity opens only the caller’s currently accessible app', async () => {
  let calls: Activity[] = []
  let k = await fresh({}, (env) => {
    let wire = env.WIRE
    env.WIRE = {
      idFromName: (name) => wire.idFromName(name),
      get: (id) => ({
        fetch: async (req) => {
          let path = new URL(req.url).pathname
          if (path == '/activity/finish') calls.push(await req.clone().json())
          if (path == '/activity/deliver') {
            calls.push((await req.clone().json()).step)
          }
          return await wire.get(id).fetch(req)
        },
      }),
    }
  })
  let owner = await signIn(k)
  let browser = connector(k, owner.cookie)
  let { slug: space } = (await k.dir.own(owner.person))!
  let app = 'recipes'
  await browser.tool('app_new', { space, slug: app, title: 'Recipes' })
  let token = /yak login (\S+)/.exec(await browser.tool('grant'))![1]
  let agent = connector(k, undefined, token)
  let eid = mint()
  let written = await agent.call('tools/call', {
    name: 'graph_apply',
    arguments: {
      space,
      app,
      entities: [{ entity: { eid }, doc: { title: 'Private recipe' } }],
    },
    _meta: { [MACHINE_META]: 'laptop' },
  })
  equal(Boolean(written.isError), false)
  let oauth = connector(k, undefined, await bearerFor(k, owner.cookie))
  let shown = await oauth.call('tools/call', {
    name: 'graph_show',
    arguments: { ids: [eid] },
    _meta: { [CLIENT_META]: 'yak' },
  })
  equal(Boolean(shown.isError), false)
  await k.settled()
  let write = calls.find((call) => call.tool == 'graph_apply')!
  let read = calls.find((call) => call.tool == 'graph_show')!
  equal(write.agent, 'yak')
  equal(write.machine, 'laptop')
  equal(write.outcome, undefined)
  equal(write.app?.name, app)
  equal(read.agent, 'yak')
  equal(read.app, write.app)
  equal(read.outcome, '1 row returned')
  equal(JSON.stringify(calls).includes('Private recipe'), false)
  let path = `${ACTIVITY_LINK}?call=${read.id}`
  let link = await reach(k, owner, path)
  equal(link.status, 303)
  equal(link.headers.get('location')?.endsWith(`/operator?app=${app}`), true)
  let other = await signIn(k)
  equal((await reach(k, other, path)).status, 404)
  await browser.tool('app_delete', { space, app })
  equal((await reach(k, owner, path)).status, 404)
})

test('the owner’s connector activity reaches their machine with its app and progress', async () => {
  let seen: { by: string | null; caller: string | null; work: Observation }[] =
    []
  let host: Env | undefined
  let k = await fresh({}, (env) => {
    host = env
    env.DISPATCH = {
      get: () => ({
        fetch: async (request: Request) => {
          equal(new URL(request.url).pathname, ACTIVITY_PATH)
          seen.push({
            by: request.headers.get(BY),
            caller: request.headers.get(CALLER),
            work: await request.json(),
          })
          return new Response(null, { status: 204 })
        },
      }),
    } as unknown as Env['DISPATCH']
  })
  let owner = await signIn(k)
  let space = (await k.dir.own(owner.person))!
  let app = 'recipes'
  let browser = connector(k, owner.cookie)
  await browser.tool('app_new', {
    space: space.slug,
    slug: app,
    title: 'Recipes',
  })
  let hosted = (await k.dir.app(space, app))!
  let tunnel = { id: mint(), service: mint(), adopted: true }
  await k.dir.stamp({
    entities: [{ entity: { eid: space.eid }, tunnel }],
  })
  let run = async (cookie: string, ref?: string) => {
    let client = connector(k, undefined, await bearerFor(k, cookie))
    let reply = await client.call('tools/call', {
      name: 'graph_apply',
      arguments: {
        app: `${space.slug}/${app}`,
        entities: [{
          entity: { eid: mint() },
          doc: { title: 'My private recipe' },
        }],
      },
      ...ref ? { _meta: { [CONVERSATION_META]: ref } } : {},
    })
    equal(Boolean(reply.isError), false)
    await k.settled()
  }
  await run(owner.cookie, 'opaque-conversation')
  let completed = seen.find(({ work }) => work.finished)?.work
  let started = seen.find(({ work }) => !work.finished)?.work
  equal(seen.length, 2)
  for (let { by, caller } of seen) {
    equal([by, caller], [owner.person, 'connector'])
  }
  equal(started?.id, completed?.id)
  equal(started?.conversation, completed?.conversation)
  equal(completed?.app, `${space.slug}/${app}`)
  equal(completed?.target, hosted.eid)
  equal(completed?.scope, undefined)
  equal(Boolean(completed?.summary), true)
  equal(JSON.stringify(seen).includes('My private recipe'), false)
  equal(JSON.stringify(seen).includes('opaque-conversation'), false)

  seen.length = 0
  await run(owner.cookie)
  equal(seen.map(({ work }) => work.scope), ['connection', 'connection'])
  equal(seen[0].work.conversation == completed?.conversation, false)

  let editor = await signIn(k)
  await k.dir.stamp({
    entities: [{
      entity: { eid: mint() },
      member: { space: space.eid, person: editor.person, role: 'editor' },
    }],
  })
  seen.length = 0
  await run(editor.cookie, 'editor-conversation')
  equal(seen, [])

  let delivery = {
    space: space.eid,
    tunnel: tunnel.id,
    service: tunnel.service,
    work: completed!,
  }
  let send = (person: string, work = delivery) =>
    deliverActivity(host!, person, work, new AbortController().signal)
  equal(await send(editor.person), 'blocked')
  equal(await send(owner.person, { ...delivery, service: mint() }), 'blocked')
  equal(
    await send(owner.person, {
      ...delivery,
      work: { ...delivery.work, target: mint() },
    }),
    'blocked',
  )
  equal(seen, [])
  equal(await send(owner.person), 'taken')
  equal(seen.map(({ work }) => work), [completed])
})
