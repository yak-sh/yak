// What the directory's writes take out of the edge, and when a release has
// taken its pages out of every colo's (T-124694). A published app's writes
// and the listings (home and /gallery, site.ts, T-143236): a release leaves
// them kept and takes out only its card's picture, and a change to what they
// show of it takes them out. A delete takes out what its row could have been
// on, and a row no page shows takes nothing (T-148652).
import { test, until } from '@yaks/testing'
import { assertEquals } from '@std/assert'
import { connector, fresh, meta, recording, signIn } from './probe.ts'

let { purged, PURGER, held } = recording()
let k = await fresh({}, (env) => void (env.PURGER = PURGER))
// The tags a piece of work purged.
let since = async (work: () => Promise<unknown>) => {
  await k.settled()
  purged.length = 0
  await work()
  await k.settled()
  return [...new Set(purged)].sort()
}

test("a published app's release purges its card and not the listings, and a new title purges them", async () => {
  let agent = connector(k, (await signIn(k)).cookie)
  let app = 'garden'
  // The tags a call purged, but its app's and its space's own pages.
  let purges = async (tool: string, args: Record<string, unknown> = {}) =>
    (await since(() => agent.tool(tool, { app, ...args })))
      .filter((tag) => !/^(app|space):/.test(tag))
  let release = async () => {
    await agent.tool('app_files', {
      app,
      op: 'write',
      path: 'index.html',
      content: `<h1>${crypto.randomUUID()}</h1>`,
    })
    return await purges('app_deploy')
  }
  await agent.tool('app_new', { slug: app, title: 'Garden', access: 'public' })
  await release()
  assertEquals(await purges('app_publish', { about: 'a garden' }), ['site'])
  let eid = (await k.dir.offers()).find((o) => o.app.slug == app)!.app.eid
  assertEquals(await release(), [`card:${eid}`])
  assertEquals(await purges('app_set', { title: 'Garden two' }), ['site'])
})

test('a release over an earlier one answers once its purge has reached every colo, and a first release sooner', async () => {
  let agent = connector(k, (await signIn(k)).cookie)
  let made = await agent.tool('app_new', {
    slug: 'trip',
    title: 'Trip',
    access: 'public',
  })
  let space = (await k.dir.space(/^app ([^/]+)\//.exec(made)![1]))!
  let deploy = async () => {
    await agent.tool('app_files', {
      app: 'trip',
      op: 'write',
      path: 'index.html',
      content: `<h1>${crypto.randomUUID()}</h1>`,
    })
    return agent.tool('app_deploy', { app: 'trip' })
  }
  let spread = Promise.withResolvers<void>()
  held.spreading = spread.promise
  let answered = false
  let deploying: Promise<boolean> | undefined
  try {
    // No page came before the first release, so it waits for no spread.
    await deploy()
    deploying = deploy().then(() => answered = true)
    // The release is live while its purge is still spreading.
    await until(async () => (await k.dir.app(space, 'trip'))?.version == 2, {
      label: 'the second release live',
    })
    await k.settled()
    assertEquals(answered, false)
  } finally {
    spread.resolve()
    delete held.spreading
  }
  assertEquals(await deploying, true)
})

test('a release whose purge waits for the bucket answers at once, and says caches are clearing', async () => {
  let agent = connector(k, (await signIn(k)).cookie)
  await agent.tool('app_new', { slug: 'dock', title: 'Dock', access: 'public' })
  let spread = Promise.withResolvers<void>()
  held.spreading = spread.promise
  held.empty = true
  try {
    await agent.tool('app_files', {
      app: 'dock',
      op: 'write',
      path: 'index.html',
      content: '<h1>Dock</h1>',
    })
    let said = await agent.tool('app_deploy', { app: 'dock' })
    assertEquals(/may still be served/.test(said), true)
  } finally {
    spread.resolve()
    delete held.spreading
    delete held.empty
  }
})

test('signing in purges no page, and deleting a shown row still does', async () => {
  try {
    // Once in, as a newcomer whose space is made; again, as someone back.
    let { email } = await signIn(k)
    let signing = await since(() => signIn(k, email))
    let dir = meta(k)
    await dir.apply([{ entity: { eid: '$t' }, doc: { title: 'Shown' } }])
    let [row] = await dir.query('.doc.title=Shown')
    let deleting = await since(() =>
      dir.apply([{ entity: { eid: row.entity.eid }, tombstone: {} }])
    )
    assertEquals({ signing, deleting: deleting.includes('site') }, {
      signing: [],
      deleting: true,
    })
  } finally {
    await k.stop()
  }
})
