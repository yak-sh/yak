// Trash retains an app's resources while its address belongs to the next app.
// Address and dormancy decisions use independent rows and marks in memory.
// Each case is a space of its own.
import { mailedTo } from '@yaks/mail/mailboxes'
import { test } from '@yaks/testing'
import {
  assert,
  assertEquals,
  assertRejects,
  assertStringIncludes,
} from '@std/assert'
import { call, type Ctx } from './tools.ts'
import { appStore, storeName } from './directory.ts'
import type { App } from '@yaks/platform/directory-types'
import { declared } from './directory-fixture.ts'
import { platform } from './directory-probe.ts'
import { operators } from './operator-service-probe.ts'
import { platform as isolated } from './deploy-probe.ts'
import { r2Objects } from '@yaks/platform/bucket'
import { blobPrefix } from '@yaks/blob/blob-prefix'
import { publicPrefix } from '@yaks/serving/public-files'
import { holding } from '@yaks/billing/space-held'
import { effects } from '@yaks/directory/effects'
import { bare } from '@yaks/store/lent'
import { directoryDelivery } from './directory-delivery.ts'

let backed = platform('trash-address-backed', { BUILDER: operators }, {
  handlers: (env) =>
    effects(undefined, {
      store: {
        ...bare('yak/platform', {}),
        directory: directoryDelivery(env),
      },
    }),
})
let addresses = isolated('trash-address')
let NOTE = {
  $defs: {
    note: {
      component: true,
      type: 'object',
      properties: { text: { type: 'string' } },
    },
  },
}

// A space of its own holding `notes`, a released app, in the shape a legacy
// directory holds: its mutable files, uploads and published bytes all under
// its address prefix. Then trashed, and its address taken again on `reuse`.
// Only a case that reads the app's rows back has its store woken to save one.
let fixture = async (
  slug: string,
  { reuse = false, saving = false, store = false } = {},
) => {
  let { env, dir } = saving || store ? backed : addresses
  let blobs = r2Objects(env.BLOBS)
  let person = crypto.randomUUID()
  let by = { 'x-yak-person': person, 'x-yak-role': 'owner' }
  let ctx: Ctx = { env, dir, person }
  await dir.apply({
    entities: [
      { entity: { eid: person }, person: {} },
      {
        entity: { eid: '$space' },
        doc: { title: slug },
        space: { slug, store: slug },
      },
      {
        entity: { eid: '$seat' },
        member: { space: '$space', person, role: 'owner' },
      },
      {
        entity: { eid: '$app' },
        doc: { title: 'Notes' },
        app: {
          slug: 'notes',
          space: '$space',
          version: 1,
          access: 'private',
          store: `${slug}/notes.aaa111`,
        },
        former: { slug: 'notes' },
      },
      {
        entity: { eid: '$deploy' },
        deploy: { app: '$app', version: 1, files: '{}', worker: '' },
      },
    ],
  }, by)
  let space = (await dir.space(slug))!
  let app = (await dir.app(space, 'notes'))!
  await declared(env, space, app, { vocab: NOTE, tools: {} })
  let row = crypto.randomUUID()
  if (saving) {
    let store = appStore(env.STORE, space, app)
    let saved = await store('/apply', {
      method: 'POST',
      body: JSON.stringify([{ entity: { eid: row }, doc: { title: 'kept' } }]),
    }, by)
    assertEquals(saved.status, 200, await saved.text())
  }
  let deploys = await dir.deploys(app)
  await dir.apply({
    entities: [{ entity: { eid: app.eid }, app: { files: null, blobs: null } }],
  })
  app = (await dir.app(space, 'notes'))!
  for (let path of ['draft.txt', 'blobs/image', 'public/page.html']) {
    await blobs.put(`${slug}/notes/${path}`, new TextEncoder().encode('kept'))
  }
  let deleted = await call(ctx, 'app_delete', { space: slug, app: 'notes' })
  let reused = reuse
    ? (await call(ctx, 'app_new', { space: slug, slug: 'notes', title: 'New' }))
      .text
    : ''
  return {
    env,
    dir,
    blobs,
    ctx,
    slug,
    space,
    app,
    deleted,
    row,
    deploys,
    by,
    reused,
  }
}
let free = await fixture('free', { store: true })
let restoring = await fixture('restoring', { saving: true })
let reuse = await fixture('reuse', { reuse: true })
let chosen = await fixture('chosen')
let renamed = await fixture('renamed')
let held = await fixture('held', { reuse: true })

let fronted = await fixture('fronted')
let binned = await fixture('binned')
let mailed = await fixture('mailed', { reuse: true })

let text = async (blobs: ReturnType<typeof r2Objects>, key: string) =>
  new TextDecoder().decode((await blobs.get(key))!)

test('trash releases the slug while retaining every owned byte and store', async () => {
  let { env, dir, blobs, space, app, deleted, slug, by } = free
  assertEquals(await dir.app(space, 'notes'), null)
  let kept = (await dir.appAt(app.eid))!.app
  assertEquals(kept.slug, 'notes')
  assertEquals(storeName(space, kept), storeName(space, app))
  assertStringIncludes(deleted.text, app.eid)
  assertEquals(await text(blobs, `${slug}/notes/draft.txt`), 'kept')
  assertEquals(await text(blobs, blobPrefix(space, kept) + 'image'), 'kept')
  assertEquals(
    await text(blobs, publicPrefix(space, kept) + 'page.html'),
    'kept',
  )
  assertEquals(await text(blobs, `${slug}/notes/blobs/image`), 'kept')
  // Its store is kept, answering nothing but the call that brings it back.
  let words = await appStore(env.STORE, space, kept)('/vocab', {}, by)
  assertEquals(words.status, 404)
  assertStringIncludes(
    (await words.json()).message,
    `app_restore(space: "${slug}", app: "notes")`,
  )
})

test('restore returns to the old address when it is free', async () => {
  let { env, dir, ctx, slug, space, app, deploys, row, by } = restoring
  await call(ctx, 'app_restore', { space: slug, app: app.eid })
  let restored = (await dir.app(space, 'notes'))!
  assertEquals(restored.eid, app.eid)
  assertEquals(deploys.map((d) => d.version), [1])
  assertEquals(await dir.deploys(restored), deploys)
  let saved = await appStore(env.STORE, space, restored)(
    '/query?q=' + encodeURIComponent('.entity.eid=' + row),
    {},
    by,
  )
  assertStringIncludes(await saved.text(), 'kept')
})

test('restore chooses a numbered address and leaves the replacement independent', async () => {
  let { dir, blobs, ctx, slug, space, app } = reuse
  let replacement = (await dir.app(space, 'notes'))!
  assertEquals(await blobs.read(blobPrefix(space, replacement) + 'image'), null)
  let kept = (await dir.appAt(app.eid))!.app
  let sizes = new Map([[blobPrefix(space, kept) + 'image', 4], [
    blobPrefix(space, replacement) + 'image',
    7,
  ]])
  let totals = holding(space, [kept, replacement], sizes)
  assertEquals(totals.apps.get(kept.eid)?.files, 4)
  assertEquals(totals.apps.get(replacement.eid)?.files, 7)
  assert(storeName(space, replacement) != storeName(space, kept))
  let restored = await call(ctx, 'app_restore', { space: slug, app: app.eid })
  assertStringIncludes(restored.text, '/notes-2/')
  assertStringIncludes(
    restored.text,
    'Its previous address was /notes/; it is now /notes-2/.',
  )
  assertEquals((await dir.app(space, 'notes-2'))!.eid, app.eid)
  assertEquals((await dir.app(space, 'notes'))!.eid, replacement.eid)
  assertEquals(await dir.former(space, 'notes'), null)
  await call(ctx, 'app_delete', { space: slug, app: app.eid })
  assertEquals((await dir.app(space, 'notes'))!.eid, replacement.eid)
})

test('restore accepts a chosen address', async () => {
  let { dir, ctx, slug, space, app } = chosen
  await call(ctx, 'app_restore', { space: slug, app: app.eid, slug: 'archive' })
  assertEquals((await dir.app(space, 'archive'))!.eid, app.eid)
})

test('a rename and a new app can take released and former addresses', async () => {
  let { dir, ctx, slug, space } = renamed
  await call(ctx, 'app_new', { space: slug, slug: 'draft', title: 'Draft' })
  // What an app serves from: its store and the prefixes its bytes are under.
  let at = (of: typeof space, app: App) => [
    storeName(of, app),
    app.files,
    app.blobs,
  ]
  let held = at(space, (await dir.app(space, 'draft'))!)
  await call(ctx, 'app_set', { space: slug, app: 'draft', slug: 'notes' })
  let moved = (await dir.app(space, 'notes'))!
  assertEquals((await dir.former(space, 'draft'))!.eid, moved.eid)
  await call(ctx, 'app_new', { space: slug, slug: 'draft', title: 'Again' })
  assertEquals(await dir.former(space, 'draft'), null)
  // The name a rename freed is claimed by an app with storage of its own.
  let claimed = (await dir.app(space, 'draft'))!
  assert(storeName(space, claimed) != storeName(space, moved))
  assertEquals((await dir.app(space, 'notes'))!.eid, moved.eid)
  await call(ctx, 'space_set', { space: slug, slug: 'renamed-space' })
  let after = (await dir.space('renamed-space'))!
  let kept = (await dir.app(after, 'notes'))!
  assertEquals([at(space, moved), at(after, kept)], [held, held])
})

test('a trashed app leaves the front page', async () => {
  let { dir, ctx, slug, space, app } = fronted
  await call(ctx, 'app_restore', { space: slug, app: app.eid })
  await call(ctx, 'app_set', { space: slug, app: 'notes', home: true })
  assertEquals((await dir.routing(space)).home?.eid, app.eid)
  await call(ctx, 'app_delete', { space: slug, app: 'notes' })
  assertEquals((await dir.routing(space)).home, null)
})

test('seats survive a space going to the trash and back', async () => {
  let { dir, ctx, slug, space, by } = binned
  let owner = by['x-yak-person'], editor = crypto.randomUUID()
  await dir.apply({
    entities: [{ entity: { eid: editor }, person: {} }, {
      entity: { eid: '$seat' },
      member: { space: space.eid, person: editor, role: 'editor' },
    }],
  }, by)
  await dir.apply({
    entities: [{ entity: { eid: space.eid }, trashed: {} }],
  }, by)
  await call(ctx, 'space_restore', { space: slug })
  let back = (await dir.space(slug))!
  assertEquals(back.trashed, null)
  assertEquals(
    [await dir.role(back, owner), await dir.role(back, editor)],
    ['owner', 'editor'],
  )
})

test('the platform space is still the platform’s after a rename', async () => {
  let { dir } = addresses
  let person = crypto.randomUUID()
  let by = { 'x-yak-person': person, 'x-yak-role': 'owner' }
  let was = (await dir.platform())!
  await dir.apply({
    entities: [{ entity: { eid: person }, person: {} }, {
      entity: { eid: '$seat' },
      member: { space: was.eid, person, role: 'owner' },
    }],
  }, by)
  await call({ env: addresses.env, dir, person }, 'space_set', {
    space: was.slug,
    slug: 'moved-platform',
  })
  let after = (await dir.platform())!
  assertEquals([after.eid, after.slug], [was.eid, 'moved-platform'])
  assertEquals(await dir.role(after, person), 'owner')
})

test('a new app at a trashed address names the app it last served', () => {
  let { reused, app } = held
  assertStringIncludes(reused, `notes last served Notes (${app.eid})`)
  assertStringIncludes(reused, `app_restore(app: '${app.eid}')`)
})

test('an address an app holds makes nothing and names that app and a free one', async () => {
  let { dir, ctx, slug, space } = held
  let standing = (await dir.app(space, 'notes'))!
  let refused = (tool: string, args: Record<string, unknown>) =>
    assertRejects(
      () => call(ctx, tool, { space: slug, ...args }),
      Error,
      `app notes exists in ${slug}: New (${standing.eid}), ` +
        `https://${slug}.yaks.app/notes/. Nothing was made or changed. ` +
        'Build at notes-2, which is free',
    )
  await refused('app_new', { slug: 'notes', title: 'Remake' })
  await call(ctx, 'app_new', { space: slug, slug: 'other', title: 'Other' })
  await refused('app_set', { app: 'other', slug: 'notes' })
  assertEquals((await dir.app(space, 'notes'))!.eid, standing.eid)
  assertEquals((await dir.apps(space)).filter((a) => !a.trashed).length, 2)
})

test('three renames give one app another’s email address, and trash takes it away', async () => {
  let { dir, ctx, slug, space } = mailed
  let naming = { domain: 'yaks.app', slug: /^[a-z0-9-]+$/ }
  let reached = () =>
    Promise.all(
      [`${slug}.notes@yaks.app`, `notes@${slug}.yaks.app`].map(async (at) => {
        let box = await mailedTo(at, dir, naming)
        return box && (box.app?.eid ?? 'space')
      }),
    )
  let rename = (app: string, to: string) =>
    call(ctx, 'app_set', { space: slug, app, slug: to })
  await call(ctx, 'app_new', { space: slug, slug: 'hub', title: 'Hub' })
  let old = (await dir.app(space, 'notes'))!.eid
  let hub = (await dir.app(space, 'hub'))!.eid
  await assertRejects(
    () => rename('hub', 'notes'),
    Error,
    'app_set(app: "notes", slug: "notes-2")',
  )
  assertEquals(await reached(), [old, old])
  await rename('notes', 'notes-2')
  assertEquals(await reached(), [old, old])
  await rename('hub', 'notes')
  assertEquals(await reached(), [hub, hub])
  await rename('notes', 'hub')
  assertEquals(await reached(), [hub, hub])
  await rename('notes-2', 'notes')
  assertEquals(await reached(), [old, old])
  await call(ctx, 'app_delete', { space: slug, app: 'notes' })
  // At the space's subdomain a name no app has is the space's own mailbox.
  assertEquals(await reached(), [null, 'space'])
})
