import { equal, ok, test } from '@yaks/testing'
import { assertRejects } from '@std/assert'
import { mint } from '@yaks/graph'
import { CallError } from '@yaks/tools/errors'
import { rows } from './directory-rows-probe.ts'
import type { Env } from './env.ts'
import type { Ctx } from './tool.ts'
import { operatorMemory } from './operator-testing.ts'
import { resultRequest } from './result-host.ts'
import { resultStore } from './result-tools.ts'

let stores = new Map<string, ReturnType<typeof operatorMemory>>()
let env = {
  BUILDER: {
    idFromName: (name: string) => name,
    get: (name: string) => ({
      fetch: async (request: Request) => {
        equal(request.headers.get('x-yak-kernel'), '1')
        equal(request.headers.get('x-space-eid'), name)
        let store = stores.get(name) ?? operatorMemory()
        stores.set(name, store)
        let args = await request.json() as Record<string, unknown>
        return await resultRequest(
          store.g,
          new URL(request.url).pathname.slice('/result/'.length),
          args,
          String(args.reader),
        ) ?? new Response(null, { status: 404 })
      },
    }),
  },
} as unknown as Env
let { graph, dir } = rows()
let space = { eid: mint(), slug: 'checks' }
let app = { eid: mint(), slug: 'sample' }
let home = { eid: mint(), slug: 'home' }
let anonymous: Ctx = { env, dir, person: '' }
let viewer = { ...anonymous, person: mint() }
let unscoped = { ...anonymous, person: mint() }
let outsider = { ...anonymous, person: mint() }
let source = { entity: { eid: mint() } }
await graph.apply([
  ...[space, home].map(({ eid, slug }) => ({
    entity: { eid },
    space: { slug, store: slug },
  })),
  {
    entity: { eid: app.eid },
    app: { space: space.eid, slug: app.slug, access: 'public' },
  },
  ...[viewer, unscoped, outsider].map(({ person }) => ({
    entity: { eid: person },
    person: {},
  })),
  {
    entity: { eid: mint() },
    member: { space: space.eid, person: viewer.person, role: 'viewer' },
  },
  {
    entity: { eid: mint() },
    member: { space: space.eid, person: unscoped.person, role: 'owner' },
  },
  {
    entity: { eid: mint() },
    member: {
      space: home.eid,
      person: unscoped.person,
      role: 'owner',
      own: true,
    },
  },
], { trusted: true })
let setAccess = (access: 'public' | 'private') =>
  graph.apply([{ entity: { eid: app.eid }, app: { access } }], {
    trusted: true,
  })
let refusesPrivate = async (
  store: ReturnType<typeof resultStore>,
  id: string,
) => {
  await setAccess('private')
  try {
    await assertRejects(() => store.read(id), CallError, 'is private')
  } finally {
    await setAccess('public')
  }
}
let data = {
  result: Array.from({ length: 100 }, (_, n) => ({ n, body: 'a'.repeat(500) })),
}
let publicStore = resultStore(anonymous, { space: space.slug, app: app.slug })
let publicResult = await publicStore.keep(data, source) as {
  id: string
  space: string
  app: string
}
let viewerStore = resultStore(viewer, { space: space.slug })
let viewerResult = await viewerStore.keep(data, source) as { id: string }
let catalogueStore = resultStore(anonymous)
let catalogue = await catalogueStore.keep(data, source) as {
  id: string
  scope: string
}
let unscopedStore = resultStore(unscoped)
let unscopedResult = await unscopedStore.keep(data, source) as {
  id: string
  space: string
}
let outsiderStore = resultStore(outsider, { space: space.slug, app: app.slug })
let outsiderResult = await outsiderStore.keep(data, source) as { id: string }

test('anonymous public results retain their app scope and can be narrowed', async () => {
  equal([publicResult.space, publicResult.app], ['checks', 'sample'])
  equal(await publicStore.query(publicResult.id, '.result[-1].n', source), {
    values: [99],
  })
  equal(await publicStore.read(publicResult.id), data)
})

test('a public app becoming private denies access to its kept results', async () => {
  await refusesPrivate(publicStore, publicResult.id)
})

test('read-only space members can keep and query their own results', async () => {
  equal(await viewerStore.query(viewerResult.id, '.result | length', source), {
    values: [100],
  })
})

test('public directory snapshots have a catalogue scope independent of app results', async () => {
  equal(catalogue.scope, 'catalogue')
  equal(
    await resultStore(viewer, { scope: 'catalogue' }).query(
      catalogue.id,
      '.result | length',
      source,
    ),
    { values: [100] },
  )
  ok(stores.has('public-results'))
})

test('unscoped results use the caller home when they own multiple spaces', async () => {
  equal(unscopedResult.space, 'home')
  equal(
    await unscopedStore.query(unscopedResult.id, '.result | length', source),
    { values: [100] },
  )
})

test('signed-in nonmembers can retain and narrow public app results', async () => {
  equal(await outsiderStore.query(outsiderResult.id, '.result[-1].n', source), {
    values: [99],
  })
  await refusesPrivate(outsiderStore, outsiderResult.id)
})
