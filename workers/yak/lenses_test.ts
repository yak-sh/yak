import { test, until } from '@yaks/testing'
import { assert, assertEquals, assertRejects } from '@std/assert'
import type { Frame } from '@yaks/api'
import type { Bundle, Comp } from '@yaks/graph'
import { versions } from '@yaks/lens'
import type { Objects } from '@yaks/blob'
import { driver } from '@yaks/durable-object'
import type { Directory } from './directory.ts'
import type { App, Space } from '@yaks/platform/directory-types'
import { Store } from './graph.ts'
import { doorOf } from '@yaks/platform/door'
import { IDEMPOTENCY } from '@yaks/durable-object/door'
import { KERNEL, metaOf } from '@yaks/platform/meta'
import { rehearsal } from '@yaks/platform/mover'
import { state } from './testing.ts'
import { socketDirectory } from './socket-fixture.ts'
import {
  latestSpeaks,
  lensDocAt,
  ownSpeaks,
  retainedLenses,
  sessionPackage,
} from '@yaks/platform/lenses'
import { lensRule, pageSpeaks } from './lenses.ts'

let name = 'throwaway/lens-recipes'
let old = {
  $defs: { recipe: { properties: { title: { type: 'string' } } } },
}
let next = {
  $defs: {
    recipe: { properties: {} },
    titles: {
      lens: true,
      step: 0,
      ops: [{ rename: { from: 'recipe.title', to: 'doc.title' } }],
    },
  },
}
let speaks = versions([lensDocAt(name, old)])
let headers = { ...KERNEL, 'x-yak-speaks': JSON.stringify(speaks) }
let wire = (person: string) => {
  let sent: Frame[] = []
  let held: unknown = {
    read: { speaks, person },
    writer: { actor: { by: person } },
  }
  return {
    readyState: 1,
    sent,
    send: (data: string) => void sent.push(JSON.parse(data)),
    serializeAttachment: (v: unknown) => held = v,
    deserializeAttachment: () => held,
  }
}

test('an app lens keeps old writes, reads and subscriptions through reload', async () => {
  let ctx = state()
  using _db = ctx.storage
  let app = crypto.randomUUID(), person = crypto.randomUUID()
  let vouch = {
    ...KERNEL,
    'x-yak-app': app,
    'x-yak-person': person,
    'x-yak-role': 'owner',
    'x-yak-policy': '1',
  }
  let spoken = { ...headers, ...vouch }
  let env = { STORE: socketDirectory(app, { [person]: 'owner' }) }
  let store = new Store(ctx, env)
  let door = doorOf((r) => store.fetch(r), name)
  let meta = metaOf(door, vouch)
  let declare = (doc: unknown) =>
    door('/vocab', {
      method: 'POST',
      body: JSON.stringify(doc),
    }, vouch)
  assert((await declare(old)).ok)
  let deployed = await declare(next)
  assert(deployed.ok, await deployed.text())
  let row = { entity: { eid: 'cake' }, recipe: { title: 'Cake' } }
  await meta.apply([row], spoken)
  let current = await meta.query('.recipe ?doc') as Bundle[]
  assertEquals(
    current.map((r) => [(r.recipe as Comp).title, (r.doc as Comp).title]),
    [[undefined, 'Cake']],
  )
  let held = await metaOf(door, spoken).query(
    '.recipe.title~=Cake',
  ) as Bundle[]
  assertEquals((held[0].recipe as Comp).title, 'Cake')
  assertEquals((held[0].doc as Comp).title, 'Cake')

  let ws = wire(person)
  ctx.live.push(ws)
  await store.webSocketMessage(
    ws,
    JSON.stringify({
      subscribe: '.recipe.title~=Cake',
      id: 'old',
    }),
  )
  await until(() => ws.sent.length == 1)
  assertEquals((ws.sent.at(-1)!.bundles![0].recipe as Comp).title, 'Cake')
  await meta.apply(
    [{ entity: row.entity, doc: { title: 'Cake again' } }],
    vouch,
  )
  await until(() => ws.sent.length == 2)
  assertEquals(
    (ws.sent.at(-1)!.bundles![0].recipe as Comp).title,
    'Cake again',
  )

  // Rollback puts the old page vocabulary back, while retaining its bridge.
  assert((await declare(old)).ok)
  store = new Store(ctx, env)
  assertEquals(
    ((await metaOf(door, spoken).query('.recipe.title~=again'))[0]
      .recipe as Comp)
      .title,
    'Cake again',
  )
  await meta.apply(
    [{ entity: row.entity, recipe: { title: 'Cake third' } }],
    spoken,
  )
  let latest = () => (ws.sent.at(-1)?.bundles?.[0].recipe as Comp)?.title
  await until(() => latest() == 'Cake third')
  assertEquals(latest(), 'Cake third')
})

test('the app lens mover rehearses, consumes its source, and is idempotent', async () => {
  let ctx = state()
  using _db = ctx.storage
  let store = new Store(ctx)
  let door = doorOf((r) => store.fetch(r), name)
  let meta = metaOf(door)
  let declare = (doc: unknown) =>
    door('/vocab', {
      method: 'POST',
      body: JSON.stringify(doc),
    }, KERNEL)
  assert((await declare(old)).ok)
  await meta.apply([{
    entity: { eid: 'seed' },
    recipe: { title: 'Seed cake' },
  }], KERNEL)
  let deployed = await declare(next)
  assert(deployed.ok, await deployed.text())
  let rehearsed =
    await (await rehearsal((path) => door(path, { method: 'POST' }, KERNEL)))
      .json()
  let rule = lensRule(name, next)!
  let lens = rehearsed.rules.find((r: { mark: string }) => r.mark == rule.mark)
  assertEquals([lens.rows, lens.moved], [1, 1])
  for (
    let other of rehearsed.rules.filter((r: { mark: string }) =>
      r.mark != rule.mark
    )
  ) {
    assertEquals([other.rows, other.moved], [0, 0])
  }
  assertEquals(
    ((await meta.query('.recipe.title'))[0].recipe as Comp).title,
    'Seed cake',
  )
  let columns = () =>
    driver(ctx.storage).query({
      t: 'pragma',
      name: 'table_info',
      arg: 'recipe',
    }).map((c) => c.name)
  assert(columns().includes('title'))
  store = new Store(ctx)
  await store.alarm()
  await assertRejects(() => meta.query('.recipe.title'))
  let [moved] = await meta.query('.recipe ?doc')
  assertEquals([(moved.recipe as Comp).title, (moved.doc as Comp).title], [
    undefined,
    'Seed cake',
  ])
  assertEquals(rule.move(moved), [])
  assert(!columns().includes('title'))
  assertEquals(
    ((await metaOf(door, headers).query('.recipe.title~=Seed'))[0]
      .recipe as Comp).title,
    'Seed cake',
  )
  assert((await declare(old)).ok)
  assert(!columns().includes('title'))
  store = new Store(ctx)
  assert(!columns().includes('title'))
  await meta.apply(
    [{ entity: moved.entity, recipe: { title: 'Seed again' } }],
    headers,
  )
  assertEquals(
    ((await meta.query('.recipe ?doc'))[0].doc as Comp).title,
    'Seed again',
  )
  assertEquals(
    (await (await rehearsal((path) => door(path, { method: 'POST' }, KERNEL)))
      .json())
      .rules.find((r: { mark: string }) => r.mark == rule.mark).moved,
    0,
  )
})

test('a later rename can restore a name without moving or clearing current rows', async () => {
  let ctx = state()
  using _db = ctx.storage
  let store = new Store(ctx)
  let door = doorOf((r) => store.fetch(r), name)
  let meta = metaOf(door)
  let declare = async (doc: unknown) => {
    let res = await door('/vocab', {
      method: 'POST',
      body: JSON.stringify(doc),
    }, KERNEL)
    assert(res.ok, await res.text())
  }
  await declare(old)
  await meta.apply([{
    entity: { eid: 'seed' },
    recipe: { title: 'Seed cake' },
  }], KERNEL)
  let first = {
    $defs: {
      recipe: { properties: { heading: { type: 'string' } } },
      titles: {
        lens: true,
        step: 20261003130000,
        ops: [{ rename: { from: 'recipe.title', to: 'recipe.heading' } }],
      },
    },
  }
  await declare(first)
  await store.alarm()
  await declare({
    $defs: {
      recipe: old.$defs.recipe,
      titles: first.$defs.titles,
      title_again: {
        lens: true,
        step: 20261003140000,
        ops: [{ rename: { from: 'recipe.heading', to: 'recipe.title' } }],
      },
    },
  })
  await meta.apply([
    { entity: { eid: 'new' }, recipe: { title: 'New cake' } },
    { entity: { eid: 'seed' }, recipe: { title: 'Seed cake' } },
  ], KERNEL)
  await store.alarm()
  assertEquals(
    (await meta.query('.recipe&.order=recipe.title')).map((r) => r.recipe),
    [{ title: 'New cake' }, { title: 'Seed cake' }],
  )
  await assertRejects(() => meta.query('.recipe.heading'))
  store = new Store(ctx)
  await meta.apply([{
    entity: { eid: 'seed' },
    recipe: { heading: 'Middle cake' },
  }], {
    ...KERNEL,
    'x-yak-speaks': JSON.stringify(versions([lensDocAt(name, first)])),
  })
  assertEquals(
    ((await meta.query('.recipe.title~=Middle'))[0].recipe as Comp).title,
    'Middle cake',
  )
})

test('a conflicting old lens write refuses the whole batch', async () => {
  let ctx = state()
  using _db = ctx.storage
  let store = new Store(ctx)
  let door = doorOf((r) => store.fetch(r), name)
  let deployed = await door('/vocab', {
    method: 'POST',
    body: JSON.stringify(next),
  }, KERNEL)
  assert(deployed.ok, await deployed.text())
  let response = await door('/apply', {
    method: 'POST',
    body: JSON.stringify([
      { entity: { eid: 'good' }, recipe: { title: 'Fine' } },
      {
        entity: { eid: 'bad' },
        recipe: { title: 'Old' },
        doc: { title: 'Different' },
      },
    ]),
  }, headers)
  assertEquals(response.status, 400)
  assertEquals(await metaOf(door).query('.recipe'), [])
})

test('a code rollback retains an empty destination schema and immutable steps', async () => {
  let ctx = state()
  using _db = ctx.storage
  let store = new Store(ctx)
  let door = doorOf((r) => store.fetch(r), name)
  let declare = (doc: unknown) =>
    door('/vocab', {
      method: 'POST',
      body: JSON.stringify(doc),
    }, KERNEL)
  let moved = {
    $defs: {
      recipe: { properties: {} },
      heading: { properties: { text: { type: 'string' } } },
      titles: {
        lens: true,
        step: 0,
        ops: [{ rename: { from: 'recipe.title', to: 'heading.text' } }],
      },
    },
  }
  assert((await declare(old)).ok)
  let deployed = await declare(moved)
  assert(deployed.ok, await deployed.text())
  assert((await declare(old)).ok)
  store = new Store(ctx)
  let meta = metaOf(door)
  await meta.apply(
    [{ entity: { eid: 'empty' }, recipe: { title: 'Cake' } }],
    headers,
  )
  assertEquals(
    ((await meta.query('.recipe ?heading'))[0].heading as Comp).text,
    'Cake',
  )
  let changed = {
    $defs: {
      ...moved.$defs,
      titles: {
        ...moved.$defs.titles,
        ops: [{ rename: { from: 'recipe.title', to: 'doc.title' } }],
      },
    },
  }
  assert((await declare(changed)).status >= 400)
  assertEquals(
    ((await metaOf(door, headers).query('.recipe'))[0].recipe as Comp).title,
    'Cake',
  )
})

// A page of release `version` asks what it speaks: from the release's row
// when the deploy recorded it, else from its vocabulary file in the bucket.
let speaking = (deploys: Record<string, unknown>[]) => {
  let lookups = 0, reads = 0
  let app = {
    eid: crypto.randomUUID(),
    slug: 'recipes',
    store: name,
    version: 2,
    lenses: latestSpeaks(name, next),
  } as App
  let dir = {
    deployAt: (_app: App, version: number) => {
      lookups++
      return Promise.resolve(deploys.find((d) => d.version == version) ?? null)
    },
  } as unknown as Directory
  let blobs = {
    read: (key: string) => {
      reads++
      let bytes = new TextEncoder().encode(JSON.stringify(
        key.endsWith('/next') ? next : old,
      ))
      return Promise.resolve(bytes)
    },
  } as Objects
  let head = (version: number) =>
    pageSpeaks(
      new Request('https://throwaway.yaks.app/recipes/api/query', {
        headers: { 'x-yak-version': String(version) },
      }),
      dir,
      blobs,
      { slug: 'throwaway' } as Space,
      app,
      (source) => JSON.parse(source),
    )
  return { app, head, counts: () => [lookups, reads] }
}

test('a current pinned page omits the bridge, while a rollback keeps its old version', async () => {
  let f = speaking([
    { version: 1, files: { 'vocab.json': 'old' } },
    {
      version: 2,
      files: { 'vocab.json': 'next' },
      lenses: latestSpeaks(name, next),
    },
  ])
  assertEquals(await f.head(2), {})
  assertEquals(await f.head(2), {})
  assertEquals(f.counts(), [1, 1])
  f.app.version = 1
  f.app.lenses = latestSpeaks(name, old, f.app.lenses)
  assertEquals(await f.head(1), {
    'x-yak-speaks': JSON.stringify({ ...speaks, [sessionPackage]: 0 }),
  })
  assertEquals(await f.head(2), {})
})

test('a page of a release that recorded what it speaks reads no vocabulary file', async () => {
  let f = speaking([
    {
      version: 1,
      files: { 'vocab.json': 'old' },
      speaks: ownSpeaks(name, old),
    },
    {
      version: 2,
      files: { 'vocab.json': 'next' },
      speaks: ownSpeaks(name, next),
    },
  ])
  assertEquals(await f.head(2), {})
  assertEquals(await f.head(1), {
    'x-yak-speaks': JSON.stringify(ownSpeaks(name, old)),
  })
  assertEquals(f.counts(), [2, 0])
})

test('a later step gets its own mover stamp after the first step finished', async () => {
  let ctx = state()
  using _db = ctx.storage
  let store = new Store(ctx)
  let door = doorOf((r) => store.fetch(r), name)
  let meta = metaOf(door)
  let declare = (doc: unknown) =>
    door('/vocab', {
      method: 'POST',
      body: JSON.stringify(doc),
    }, KERNEL)
  await declare(old)
  await meta.apply(
    [{ entity: { eid: 'two' }, recipe: { title: 'Cake' } }],
    KERNEL,
  )
  await declare(next)
  store = new Store(ctx)
  await store.alarm()
  let twice = {
    $defs: {
      ...next.$defs,
      heading: { properties: { text: { type: 'string' } } },
      heading_step: {
        lens: true,
        step: 1,
        ops: [{ rename: { from: 'doc.title', to: 'heading.text' } }],
      },
    },
  }
  let deployed = await declare(twice)
  assert(deployed.ok, await deployed.text())
  store = new Store(ctx)
  await store.alarm()
  assertEquals(
    ((await meta.query('.recipe ?heading'))[0].heading as Comp).text,
    'Cake',
  )
  assertEquals(await meta.query('.recipe .doc.title'), [])
})

test('timestamp steps append in landing order and survive rollback', () => {
  let first = {
    $defs: {
      ...next.$defs,
      titles: { ...next.$defs.titles, step: 20261003140000 },
    },
  }
  let second = {
    $defs: {
      ...first.$defs,
      heading_step: {
        lens: true,
        step: 20261004102000,
        ops: [{ rename: { from: 'doc.title', to: 'heading.text' } }],
      },
    },
  }
  let latest = latestSpeaks(name, second)!
  assertEquals(Object.values(latest).filter((s) => s !== 20261018010000), [
    20261004102000,
  ])
  assertEquals(latestSpeaks(name, first, latest), latest)
  let rollback = retainedLenses(second, old)
  assertEquals(Object.values(versions([lensDocAt(name, rollback)])), [
    20261004102000,
  ])
  let refused = false
  try {
    retainedLenses(second, {
      $defs: {
        ...second.$defs,
        late_branch: { ...first.$defs.titles, step: 20261003150000 },
      },
    })
  } catch {
    refused = true
  }
  assert(refused)
})

test('old apply replies and keyed resends speak the caller vocabulary', async () => {
  let ctx = state()
  using _db = ctx.storage
  let store = new Store(ctx)
  let door = doorOf((r) => store.fetch(r), name)
  let renamed = {
    $defs: {
      recipe: { properties: { heading: { type: 'string' } } },
      title_step: {
        lens: true,
        step: 20261003140000,
        ops: [{ rename: { from: 'recipe.title', to: 'recipe.heading' } }],
      },
    },
  }
  assert(
    (await door(
      '/vocab',
      { method: 'POST', body: JSON.stringify(renamed) },
      KERNEL,
    )).ok,
  )
  let entity = { eid: crypto.randomUUID() }
  let body = JSON.stringify([{ entity, recipe: { title: 'Cake' } }])
  let sent = { ...headers, [IDEMPOTENCY]: crypto.randomUUID() }
  let apply = () => door('/apply', { method: 'POST', body }, sent)
  let response = await apply()
  let first = await response.json()
  assert(response.ok, JSON.stringify(first))
  let resent = await (await apply()).json()
  assertEquals(first, resent)
  assertEquals(first.find((r: Bundle) => r.entity.eid == entity.eid).recipe, {
    title: 'Cake',
  })
  assertEquals((await metaOf(door).query('.recipe'))[0].recipe as Comp, {
    heading: 'Cake',
  })
})
