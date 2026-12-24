import { assertEquals, assertRejects, assertStringIncludes } from '@std/assert'
import { line } from '@yaks/query'
import { test } from '@yaks/testing'
import { comp } from '@yaks/platform/attached'
import { connector, kernel, signIn, txt, unique, vocabFile } from './probe.ts'

let k = await kernel()
let giver = await signIn(k)
let recipient = await signIn(k)
let bystander = await signIn(k)
let source = await k.dir.own(giver.person)
let target = await k.dir.own(recipient.person)
let unrelated = await k.dir.own(bystander.person)
let his = connector(k, giver.cookie)
let hers = connector(k, recipient.cookie)
let slug = unique('transfer')
let original = { space: source.slug, app: slug }
let moved = { space: target.slug, app: slug }
let updates = `/${target.slug}/updates`
let html =
  '<!doctype html><h1>Transfer fixture</h1><script src="./app.js"></script>'
let code = 'console.log("kept release")'
let row = crypto.randomUUID()
await his.tool('app_new', {
  ...original,
  slug,
  title: 'Transfer fixture',
  access: 'private',
})
for (
  let [path, content] of Object.entries({
    'index.html': html,
    'app.js': code,
    'vocab.json': vocabFile({ note: { text: txt } }),
  })
) {
  await his.tool('app_files', { ...original, op: 'write', path, content })
}
await his.tool('app_deploy', original)
await his.tool('app_publish', { ...original, name: slug, demo: false })
await his.tool('graph_apply', {
  ...original,
  entities: [{ entity: { eid: row }, note: { text: 'kept row' } }],
})
await hers.tool('app_new', {
  space: target.slug,
  slug: 'unrelated',
  title: 'Unrelated',
  access: 'private',
})
await his.tool('app_set', { ...original, chat: 'anyone' })
let app = (await k.dir.app(source, slug))!
let caller = { space: source.slug, app: 'caller' }
for (let name of [caller.app, 'sibling']) {
  await his.tool('app_new', { space: source.slug, slug: name, title: name })
}
await his.tool('store_attach', { ...caller, store: slug })
await his.tool('store_attach', { ...caller, store: 'sibling' })
let callerApp = (await k.dir.app(source, caller.app))!
let sibling = (await k.dir.app(source, 'sibling'))!
let attachments = async () =>
  (await k.dir.read(line`.edge.from=${callerApp.eid}&.uses`))
    .map((row) => comp(row, 'edge').to)
let offer = { ...original, email: recipient.email, editor: true }
let offered = await his.answer('app_transfer', offer)
let transfer = String(offered.value?.transfer)
let accept = (cookie: string, answer: string, at = updates) =>
  k.at(k.host, at, {
    method: 'POST',
    headers: { cookie, 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({ transfer, answer }).toString(),
  })

test('an owner transfers the same private app on the named recipient’s acceptance', async () => {
  assertStringIncludes(offered.text, 'store will be detached')
  assertEquals(
    (await his.answer('app_transfer', offer)).value?.transfer,
    transfer,
  )
  assertEquals((await k.dir.appAt(app.eid))?.space.eid, source.eid)
  assertEquals(await k.dir.app(target, slug), null)
  let card = await k.at(k.host, updates, {
    headers: { cookie: recipient.cookie },
  })
  assertEquals(card.status, 200)
  let page = await card.text()
  assertStringIncludes(page, transfer)
  assertStringIncludes(page, 'Accept and keep editor')
  let outsider = await accept(
    bystander.cookie,
    'accept',
    `/${unrelated.slug}/updates`,
  )
  assertEquals(
    outsider.status >= 400 && outsider.status < 500,
    true,
    await outsider.text(),
  )
  await his.tool('store_attach', { ...original, store: 'sibling' })
  let blocked = await accept(recipient.cookie, 'accept-with-editor')
  assertEquals(blocked.status, 400, await blocked.text())
  assertEquals((await attachments()).sort(), [app.eid, sibling.eid].sort())
  await his.tool('store_attach', {
    ...original,
    store: 'sibling',
    detach: true,
  })
  let accepted = await accept(recipient.cookie, 'accept-with-editor')
  assertEquals(accepted.status, 303, await accepted.text())
  // Answered, the offer leaves their Updates, and a search still finds it.
  let shows = async (at: string) =>
    (await (await k.at(k.host, at, { headers: { cookie: recipient.cookie } }))
      .text()).includes(transfer)
  assertEquals(
    [await shows(updates), await shows(`${updates}?q=accepted`)],
    [false, true],
  )
  assertEquals(await attachments(), [sibling.eid])
  assertEquals(
    (await accept(recipient.cookie, 'accept-with-editor')).status,
    303,
  )
  let after = (await k.dir.app(target, slug))!
  assertEquals(after.eid, app.eid)
  assertEquals([app.chat, after.chat], ['anyone', 'off'])
  assertEquals(after.store, app.store)
  assertEquals(after.source, app.source)
  assertEquals(after.published, app.published)
  assertEquals(await k.dir.app(source, slug), null)
  assertEquals((await k.dir.departedApps(source)).map((a) => a.eid), [app.eid])
  assertStringIncludes(
    await hers.tool('graph_query', { ...moved, filter: `.entity.eid=${row}` }),
    'kept row',
  )
  assertStringIncludes(
    await hers.tool('app_files', { ...moved, op: 'read', path: 'app.js' }),
    code,
  )
  assertStringIncludes(
    await hers.tool('app_versions', moved),
    'v1 (live) (offered)',
  )
  let redirected = await k.at(`${source.slug}.${k.host}`, `/${slug}/app.js`)
  assertEquals(redirected.status, 302)
  assertStringIncludes(
    redirected.headers.get('location')!,
    `${target.slug}.${k.host}/${slug}/app.js`,
  )
  await his.tool('app_files', {
    ...moved,
    op: 'write',
    path: 'extra.txt',
    content: 'editor write',
  })
  await his.tool('app_deploy', moved)
  await assertRejects(() => his.tool('app_set', { ...moved, chat: 'anyone' }))
  assertStringIncludes(await hers.tool('app_versions', moved), 'v2 (live)')
  await assertRejects(() =>
    his.tool('app_files', { ...moved, app: 'unrelated', op: 'list' })
  )
  await assertRejects(() =>
    his.tool('app_transfer', { ...moved, email: bystander.email })
  )
})

test('an owner moves an app to another space of theirs at once, its old address forwarding', async () => {
  let second = unique('second')
  await k.dir.stamp({
    entities: [{ entity: { eid: source.eid }, plan: { tier: 'plus' } }],
  })
  await his.tool('space_new', { slug: second, title: 'Second' })
  let mover = unique('mover')
  let at = { space: source.slug, app: mover }
  await his.tool('app_new', { ...at, slug: mover, title: 'Mover' })
  await his.tool('app_files', {
    ...at,
    op: 'write',
    path: 'index.html',
    content: '<!doctype html><h1>Mover</h1>',
  })
  await his.tool('app_deploy', at)
  await his.tool('app_set', { ...at, chat: 'anyone' })
  let before = (await k.dir.app(source, mover))!
  let gmail = crypto.randomUUID()
  await k.dir.stamp({
    entities: [
      {
        entity: { eid: gmail },
        connection: { integration: 'gmail', owner: source.eid },
      },
      {
        entity: { eid: crypto.randomUUID() },
        edge: { from: before.eid, to: gmail },
        uses: { binding: 'GMAIL' },
      },
    ],
  })
  await assertRejects(() =>
    his.tool('app_transfer', { ...at, to: target.slug })
  )
  let done = await his.answer('app_transfer', { ...at, to: second })
  assertStringIncludes(done.text, 'moved to Second')
  let there = (await k.dir.app((await k.dir.space(second))!, mover))!
  assertEquals([there.eid, there.chat, there.store], [
    before.eid,
    'anyone',
    before.store,
  ])
  assertEquals(await k.dir.app(source, mover), null)
  let [held] = await k.dir.read(line`.entity.eid=${gmail}`)
  assertEquals(comp(held, 'connection').owner, there.space)
  let old = await k.at(`${source.slug}.${k.host}`, `/${mover}/`)
  assertStringIncludes(
    old.headers.get('location')!,
    `${second}.${k.host}/${mover}/`,
  )
})

test('a move counts the destination’s plan as its comp gives it, not its row’s tier alone', async () => {
  let seats = await k.dir.read(
    line`.member.person=${giver.person}&.member.role=owner`,
  )
  await k.dir.stamp({
    entities: seats.map((r) => ({
      entity: {
        eid: String(
          (comp(r, 'member').space as { eid?: string })?.eid ??
            comp(r, 'member').space,
        ),
      },
      plan: { tier: 'plus' },
    })),
  })
  let full = unique('full')
  await his.tool('space_new', { slug: full, title: 'Full' })
  let there = (await k.dir.space(full))!
  for (let n = 0; n < 5; n++) {
    await his.tool('app_new', {
      space: full,
      slug: `filler${n}`,
      title: 'Filler',
    })
  }
  let mover = unique('comped')
  let at = { space: source.slug, app: mover }
  await his.tool('app_new', { ...at, slug: mover, title: 'Comped' })
  await assertRejects(
    () => his.tool('app_transfer', { ...at, to: full }),
    Error,
    'app limit',
  )
  await k.dir.stamp({
    entities: [{
      entity: { eid: there.eid },
      plan: { tier: 'free' },
      comp: { tier: 'pro', reason: 'test', trial: true, by: giver.person },
    }],
  })
  await his.tool('app_transfer', { ...at, to: full })
  assertEquals((await k.dir.app(there, mover))?.slug, mover)
})
