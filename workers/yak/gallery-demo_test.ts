import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import { test } from '@yaks/testing'
import { connector, fresh, owned, signIn, vocabFile } from './probe.ts'
import { letter } from '../../packages/cloudflare-mail/testing.ts'
import { ServingCopy } from '@yaks/durable-object/serving-copy'
import type { ServingCopyDoor } from '@yaks/directory/directory-copy'
import { directoryOf } from './directory.ts'

let copy = new ServingCopy({
  persistence: { read: () => undefined, write: () => {} },
})
let rpc: ServingCopyDoor = {
  begin: (floor, standing) => Promise.resolve(copy.begin(floor, standing)),
  finish: (revision) => Promise.resolve(copy.finish(revision)),
  revision: () => Promise.resolve(copy.revision),
  settle: (revision, committed) =>
    Promise.resolve(copy.settle(revision, committed)),
  put: (...args) => Promise.resolve(copy.put(...args)),
  get: (key) => Promise.resolve().then(() => copy.get(key)),
  valid: (revision) => Promise.resolve(copy.valid(revision)),
  publish: (...args) => Promise.resolve(copy.publish(...args)),
}
let dir!: ReturnType<typeof directoryOf>
let k = await fresh({
  SERVING_COPY: { idFromName: (name) => name, get: () => rpc },
}, (env) => {
  dir = directoryOf(env.STORE)
})
let agent = connector(k, k.owner.cookie)
await owned(k, k.owner.person, 'yourname', 'Demos', 'yourname')
await owned(k, k.owner.person, 'home', 'Private home')
let cases = ['skip', 'tool', 'web', 'resume']
let releaseNote = (app: string) =>
  `Publish the ${app} demo's home and sample notes.`
for (let app of cases) {
  await agent.tool('app_new', {
    space: 'home',
    slug: app,
    title: app == 'resume' ? 'web resume' : app,
    access: 'private',
  })
  await agent.tool('app_files', {
    space: 'home',
    app,
    files: [
      {
        path: 'index.html',
        content: `<meta property="og:image" content="card.png"><h1>${app}</h1>`,
      },
      {
        path: 'vocab.json',
        content: vocabFile({ note: { body: { type: 'string' } } }),
      },
    ],
  })
  await agent.tool('app_deploy', {
    space: 'home',
    app,
    message: releaseNote(app),
  })
  await agent.tool('graph_apply', {
    app: `home/${app}`,
    entities: [{
      entity: { eid: crypto.randomUUID() },
      note: { body: 'Private records stay home' },
    }],
  })
  await agent.tool('app_publish', {
    space: 'home',
    app,
    name: `private-${app}`,
    gallery: app != 'skip',
  })
}

let home = (await dir.space('home'))!
let demosSpace = (await dir.space('yourname'))!
let source = (await dir.app(home, 'resume'))!
await agent.tool('app_new', {
  space: 'yourname',
  slug: 'resume',
  title: 'Interrupted copy',
  access: 'open',
})
let partial = (await dir.app(demosSpace, 'resume'))!
await dir.stamp({
  entities: [{
    entity: { eid: partial.eid },
    installed: { of: source.eid, version: source.published!.version },
  }],
})

for (let app of cases) {
  test(`a private internal gallery listing gets an installable demo through ${app}`, async () => {
    if (app == 'skip') {
      await agent.tool('app_set', {
        space: 'home',
        app,
        gallery: true,
        review: false,
      })
    } else if (app == 'tool' || app == 'resume') {
      await agent.tool('gallery_review', {
        app: `home/${app}`,
        decision: 'approve',
      })
    } else {
      let mail = await letter(
        k,
        'hello@yaks.app',
        `https://home.yaks.app/${app}/`,
      )
      let yes =
        mail.body.match(/https:\/\/yaks\.app\/gallery\/review\?t=([^\s]+)/)![1]
      let response = await k.at('yaks.app', '/gallery/review', {
        method: 'POST',
        headers: { cookie: k.owner.cookie },
        body: new URLSearchParams({ t: decodeURIComponent(yes) }),
      })
      assertEquals(response.status, 200)
      await response.body?.cancel()
    }
    // The copy's sample is staged after app_publish answers, as held work
    // (defects.ts `background`); the listing opens to strangers once it is in.
    await k.settled()
    let page = await k.at('yaks.app', '/gallery').then((r) => r.text())
    assertStringIncludes(page, `https://yourname.yaks.app/${app}/`)
    assertStringIncludes(page, `/install?name=private-${app}`)
    let shown = await connector(k, undefined, undefined, '/mcp?auth=mixed')
      .tool('gallery_search', { words: app })
    assertStringIncludes(shown, `app_install(name: 'private-${app}')`)
    // A stranger at the private original, or at its copy, is served its
    // sample, never its records (@yaks/visits/visits).
    let original = await k.at('home.yaks.app', `/${app}/api/query?q=.note`)
    assertEquals(original.status, 200)
    assertEquals(await original.json(), [])
    let demo = await k.at('yourname.yaks.app', `/${app}/`)
    assertEquals(demo.status, 200)
    await demo.body?.cancel()
    let rows = await k.at('yourname.yaks.app', `/${app}/api/query?q=.note`)
    assertEquals(rows.status, 200)
    assertEquals(await rows.json(), [])
    assertStringIncludes(
      await agent.tool('app_versions', { space: 'yourname', app }),
      releaseNote(app),
    )
    await agent.tool('app_set', {
      space: 'home',
      app,
      gallery: true,
      review: false,
    })
    let apps = await agent.tool('app_list', { space: 'yourname' })
    assert(!apps.includes(`/${app}-2/`), 'listing again reuses the copy')
  })
}

test('relisting updates the demo copy and keeps its records', async () => {
  await agent.tool('graph_apply', {
    app: 'yourname/skip',
    entities: [{
      entity: { eid: crypto.randomUUID() },
      note: { body: 'Copy record' },
    }],
  })
  await agent.tool('app_files', {
    space: 'home',
    app: 'skip',
    path: 'index.html',
    content: '<h1>Updated manual</h1>',
  })
  await agent.tool('app_deploy', { space: 'home', app: 'skip' })
  await agent.tool('app_publish', { space: 'home', app: 'skip', gallery: true })
  // Strangers are served the sample's version, and the new sample is staged
  // after app_publish answers.
  await k.settled()
  let demo = await k.at('yourname.yaks.app', '/skip/')
  assertStringIncludes(await demo.text(), 'Updated manual')
  let copied = await agent.tool('app_files', {
    space: 'yourname',
    app: 'skip',
    path: 'index.html',
    op: 'read',
  })
  assertStringIncludes(copied, 'Updated manual')
  assertStringIncludes(
    await agent.tool('graph_query', { app: 'yourname/skip', filter: '.note' }),
    'Copy record',
  )
  let rows = await k.at('yourname.yaks.app', '/skip/api/query?q=.note')
  assertEquals(await rows.json(), [])
  let who = await k.at('yourname.yaks.app', '/skip/api/who').then((r) =>
    r.json()
  )
  assertEquals([who.role, who.writes], ['viewer', true])
  let offer = await agent.tool('app_published', { words: 'private-skip-demo' })
  assertStringIncludes(offer, 'v2')
})

// The gallery's copy of an app of ours that is no longer published keeps
// taking its releases for whoever owns both spaces (T-76); a stranger's copy
// of it has nothing to update to.
test('a copy follows an unpublished app its owner owns', async () => {
  let ann = await signIn(k)
  let hers = connector(k, ann.cookie)
  await hers.tool('app_install', { name: 'private-skip', as: 'kept' })
  await agent.tool('app_unpublish', { space: 'home', app: 'skip' })
  await agent.tool('app_files', {
    space: 'home',
    app: 'skip',
    path: 'index.html',
    content: '<h1>Unpublished manual</h1>',
  })
  await agent.tool('app_deploy', { space: 'home', app: 'skip' })
  assertStringIncludes(
    await agent.tool('app_update', { space: 'yourname', app: 'skip' }),
    'to v3 of home/skip',
  )
  // Visitors keep seeing the previous sample until republishing stages the new one.
  await agent.tool('app_publish', { space: 'yourname', app: 'skip' })
  await k.settled()
  let demo = await k.at('yourname.yaks.app', '/skip/')
  assertStringIncludes(await demo.text(), 'Unpublished manual')
  assertStringIncludes(
    (await assertRejects(() => hers.tool('app_update', { app: 'kept' }), Error))
      .message,
    'no longer published',
  )
})

let demos = await Promise.all(['bible-study', 'housebook'].map(async (app) => {
  let k = await fresh()
  let agent = connector(k, k.owner.cookie)
  await owned(k, k.owner.person, 'yourname', 'Demos', 'yourname')
  await owned(k, k.owner.person, 'home', 'Private home')
  let at = { space: 'home', app }
  await agent.tool('app_new', {
    ...at,
    slug: app,
    title: app,
    access: 'private',
  })
  await agent.tool('app_files', {
    ...at,
    files: [
      {
        path: 'index.html',
        content:
          `<meta property="og:image" content="card.png"><h1>Private ${app}</h1>`,
      },
      {
        path: 'vocab.json',
        content: vocabFile({ note: { body: { type: 'string' } } }),
      },
      {
        path: 'seed.json',
        content: JSON.stringify([{
          entity: { eid: crypto.randomUUID() },
          note: { body: `Sample ${app}` },
        }]),
      },
      { path: 'samples/care.txt', content: 'Sample care instructions' },
    ],
  })
  await agent.tool('app_deploy', at)
  await agent.tool('app_publish', {
    ...at,
    name: `private-${app}`,
    gallery: true,
  })
  await agent.tool('gallery_review', {
    app: `home/${app}`,
    decision: 'approve',
  })
  await agent.tool('app_install', {
    space: 'home',
    name: `private-${app}`,
    as: `${app}-copy`,
  })
  return { app, k, agent }
}))

let notes = (rows: { note: { body: string } }[]) =>
  rows.map((row) => row.note.body)

for (let { app, k, agent } of demos) {
  test(`${app}'s demo copy shows strangers its seed, as every install starts`, async () => {
    let at = (path: string) => k.at('yourname.yaks.app', `/${app}/${path}`)
    assertEquals(
      notes(await at('api/query?q=.note').then((r) => r.json())),
      [`Sample ${app}`],
    )
    assertStringIncludes(await at('').then((r) => r.text()), `Private ${app}`)
    assertEquals(
      await at('samples/care.txt').then((r) => r.text()),
      'Sample care instructions',
    )
    assertStringIncludes(
      await agent.tool('graph_query', {
        app: `home/${app}-copy`,
        filter: '.note',
      }),
      `Sample ${app}`,
    )
  })
}

test('an app of the demo space is its own demo: listing it makes no copy', async () => {
  await agent.tool('app_new', {
    space: 'yourname',
    slug: 'own',
    title: 'own',
    access: 'private',
  })
  await agent.tool('app_files', {
    space: 'yourname',
    app: 'own',
    path: 'index.html',
    content: '<meta property="og:image" content="card.png"><h1>own</h1>',
  })
  await agent.tool('app_deploy', { space: 'yourname', app: 'own' })
  await agent.tool('app_publish', { space: 'yourname', app: 'own' })
  await agent.tool('app_set', {
    space: 'yourname',
    app: 'own',
    gallery: true,
    review: false,
  })
  let apps = await agent.tool('app_list', { space: 'yourname' })
  assert(!apps.includes('/own-2/'), apps)
})
