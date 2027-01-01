import { equal, test } from '@yaks/testing'
import type { Bundle } from '@yaks/graph'
import { log } from '@yaks/mcp/stream'
import type { Space } from '@yaks/platform/directory-types'
import { within } from '@yaks/workerd/defects'
import { clock } from '@yaks/workerd/timing'
import { saidSession, toldRows } from './person-said.ts'
import { protocol } from '@yaks/mcp'
import {
  type Served,
  type ServingHost,
  servingOf,
} from './connector-serving.ts'

type E = { space: { slug: string }; app: { slug: string; title?: string } }

let chores: E = {
  space: { slug: 'ada' },
  app: { slug: 'chores', title: 'Chores' },
}

let prompt = {
  name: 'fix',
  title: 'Fix',
  description: 'Fix an app',
  arguments: [{ name: 'app', description: 'which' }],
}

let { extend } = servingOf<Served, E>({
  docs: () => [{
    uri: 'https://yaks.app/docs.md',
    name: 'guide',
    title: 'Guide',
    description: 'The map',
    mimeType: 'text/markdown',
  }],
  guideText: (_, uri) => Promise.resolve(`text of ${uri}`),
  listViews: () => Promise.resolve([]),
  readView: () => Promise.resolve(null),
  PROMPTS: [{
    ...prompt,
    say: (args, made) =>
      `fix ${Object.values(args).join() || 'my apps'}; made ${
        made?.map((m) => m.url)
      }`,
  }],
  WORK: {
    ...prompt,
    name: 'work-on',
    say: (args, _made, _env, more) => `work on ${args.app}: ${more?.about}`,
  },
  names: (apps) => apps.map((e) => e.app.slug),
  picked: (apps, name) => apps.filter((e) => e.app.slug == name),
  section: (e) => `about ${e.app.title}`,
} as Partial<ServingHost<Served, E>> as ServingHost<Served, E>)

let server = protocol({ info: { name: 'test', version: '1' } })
await extend({ env: {} } as Served, {
  apps: () => Promise.resolve([chores]),
  listed: () => Promise.resolve([chores] as never),
})(server)

let ask = async (method: string, params: Record<string, unknown> = {}) =>
  (await server.answer(
    { jsonrpc: '2.0', id: 1, method, params },
    'legacy',
  )).reply as {
    // deno-lint-ignore no-explicit-any
    result: any
    error?: { code: number; message: string }
  }

let said = async (name: string, args?: Record<string, string>) =>
  (await ask('prompts/get', { name, arguments: args })).result.messages[0]
    .content.text

// The protocol's first answer of each kind compiles its checks.
await said('work-on', { app: 'chores' })
await ask('resources/list')

test('a signed-in connector lists the guide and reads it from the host', async () => {
  let uri = 'https://yaks.app/docs.md'
  equal(
    (await ask('resources/list')).result.resources.map(
      (r: { uri: string; title: string }) => [r.uri, r.title],
    ),
    [[uri, 'Guide']],
  )
  equal((await ask('resources/read', { uri })).result.contents, [{
    uri,
    mimeType: 'text/markdown',
    text: `text of ${uri}`,
  }])
})

test('a prompt is told what the person made, and hears only its own arguments', async () => {
  let url = 'https://ada.yaks.app/chores/'
  equal(
    await said('fix', { app: 'chores', extra: 'ignored' }),
    `fix chores; made ${url}`,
  )
  equal(await said('fix', {}), `fix my apps; made ${url}`)
})

test('the work prompt offers the apps in reach and reads back the one picked', async () => {
  equal(
    await said('work-on', { app: 'chores' }),
    'work on chores: about Chores',
  )
  let done = await ask('completion/complete', {
    ref: { type: 'ref/prompt', name: 'work-on' },
    argument: { name: 'app', value: 'cho' },
  })
  equal(done.result.completion.values, ['chores'])
  let missed = await ask('prompts/get', {
    name: 'work-on',
    arguments: { app: 'nope' },
  })
  equal(missed.error?.message.includes('Your apps: chores'), true)
})

test('the logging door a connector declares is answered', async () => {
  equal((await ask('logging/setLevel', { level: 'error' })).result, {})
})

test('a server built for a tool call reads none of the apps', async () => {
  let read: string[] = []
  let { extend } = servingOf<Served, E>({
    docs: () => [],
    listViews: () => (read.push('views'), Promise.resolve([])),
    PROMPTS: [],
    WORK: { ...prompt, say: () => '' },
  } as Partial<ServingHost<Served, E>> as ServingHost<Served, E>)
  let built = async (method: string) => {
    read.length = 0
    await extend({ env: {} } as Served, {
      apps: () => (read.push('apps'), Promise.resolve([])),
      listed: () => (read.push('listed'), Promise.resolve([])),
    })(protocol({ info: { name: 'test', version: '1' } }), { method })
    return [...read]
  }
  equal(await built('tools/call'), [])
  equal(await built('tools/list'), [])
  equal(await built('resources/list'), ['views'])
})

test('an address whose listing is viewless neither lists nor reads an app view', async () => {
  let uri = 'ui://ada/chores/walk.html'
  let { extend } = servingOf<Served, E>({
    docs: () => [],
    listViews: () =>
      Promise.resolve([{
        uri,
        name: 'ada/chores/walk.html',
        title: 'Chores: walk.html',
        description: 'A page',
        mimeType: 'text/html',
        _meta: {},
      }]),
    readView: () => Promise.resolve({ uri, text: 'walks', _meta: {} }),
    PROMPTS: [],
    WORK: { ...prompt, say: () => '' },
  } as unknown as ServingHost<Served, E>)
  let offered = async (limits: { viewless?: true }) => {
    let server = protocol({ info: { name: 'test', version: '1' } })
    await extend({ env: {} } as Served, {
      apps: () => Promise.resolve([]),
      listed: () => Promise.resolve([]),
    }, limits)(server)
    let ask = async (method: string, params = {}) =>
      (await server.answer({ jsonrpc: '2.0', id: 1, method, params }, 'legacy'))
        .reply as {
          result?: { resources?: { uri: string }[] }
          error?: unknown
        }
    return [
      (await ask('resources/list')).result?.resources?.map((r) => r.uri) ?? [],
      !(await ask('resources/read', { uri })).error,
    ]
  }
  equal(await offered({}), [[uri], true])
  equal(await offered({ viewless: true }), [[], false])
})

test('an owed reply is kept in the receiving conversation before it is paid', async () => {
  let keys = new Map<string, unknown>()
  let wire = log({
    mark: 'test',
    keys: {
      get: <T>(key: string) => Promise.resolve(keys.get(key) as T | undefined),
      put: (key, value) => Promise.resolve(void keys.set(key, value)),
    },
  })
  await wire.owe({ agent: 'Claude', id: 'm1', line: 'The colors changed.' })
  let space = { slug: 'ada' } as Space
  let kept: Bundle[] = []
  let retained: Promise<void>[] = []
  let { noticed } = servingOf<Served, E>({
    defaultSpace: () => Promise.resolve(space),
    apart: () => undefined,
    rostered: (_, __, asked) => wire.roster(asked),
    said: (_, __, said) => {
      equal(kept.length, 2)
      return wire.said(said)
    },
    keep: (_, at, words, told) => {
      equal(told, true)
      kept.push(...toldRows(words, at.space.slug))
      return Promise.resolve()
    },
  } as Partial<ServingHost<Served, E>> as ServingHost<Served, E>)
  let ctx = {
    env: {},
    dir: {
      role: () => Promise.resolve('owner'),
      holding: () => Promise.resolve(null),
    },
    person: 'ada',
    who: { agent: 'Claude' },
    talk: { agent: 'Claude', conversation: 'first' },
  } as Served
  let asked = { session: 'a', agent: 'Claude', version: '1', names: [] }
  let invocation = { call: { entity: { eid: 'c' } }, started: 0 }
  await within(
    {},
    {},
    async () => {
      let notice = await noticed(ctx, asked, clock(), invocation)
      equal(notice?.line, 'The colors changed.')
      equal(kept, [])
      notice?.said?.()
      await Promise.all(retained)
    },
    undefined,
    { retain: (work) => void retained.push(work) },
  )
  equal(kept[1].entry, {
    session: saidSession({ person: 'ada', ...ctx.talk! }),
  })
  equal(kept[1].content, { body: 'The colors changed.' })
  equal(await wire.roster({ ...asked, session: 'b' }), {})
})
