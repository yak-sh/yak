// store_merge (@yaks/store/store-merge-tool, D-515): an owner folds a trashed app's rows and
// uploads into another app of the space, first as a plan and then for real.
import { cleanup, equal, ok, test, throws, until } from '@yaks/testing'
import { shaOf } from '@yaks/blob/upload-address'
import { accepted, connector, fresh, seed, signIn, unique } from './probe.ts'
import { letters } from '../../packages/cloudflare-mail/testing.ts'

let k = await fresh()
cleanup(() => k.stop())
let space = unique('merge')
let them = await seed(k, [{ slug: space, apps: ['give', 'website'] }])
let owner = connector(k, them.cookie)
let host = `${space}.yaks.app`
let bytes = new TextEncoder().encode('a receipt')
let upload = await k.at(host, '/give/api/blob', {
  method: 'POST',
  headers: { cookie: them.cookie, 'content-type': 'text/plain' },
  body: bytes,
})
equal(upload.status, 200)
let sha = shaOf((await upload.json()).url)!
let wrote = await owner.answer('graph_apply', {
  space,
  app: 'give',
  bundles: [
    { entity: { eid: '$fund' }, doc: { title: 'Building fund' } },
    {
      entity: { eid: '$note' },
      doc: { title: 'Thank you' },
      comment: { target: '$fund' },
    },
  ],
})
let ids = wrote.rows.filter((r) => r.doc).map((r) => r.entity.eid)
// Naming the stamp asks for it back, so the rows carry who made them and when.
let saved = async (app: string) =>
  (await owner.answer('graph_query', { space, app, q: '.doc&.created&*' }))
    .rows.filter((r) => ids.includes(r.entity.eid))
// A listing names the person where the store knows their name.
let stamp = (row: Record<string, unknown>) => {
  let { at, by, via } = row.created as {
    at: string
    by: string | { eid: string }
    via: string
  }
  return { at, by: typeof by == 'string' ? by : by.eid, via }
}
// A letter the source sent, settled before the source is retired.
let reader = `${unique('reader')}@books.example`
await owner.send('store_mail_send', {
  space,
  app: 'give',
  to: reader,
  subject: 'Your gift',
  body: 'Thank you.',
})
let mailed = async (app: string) =>
  JSON.parse(
    await owner.tool('mail_list', { space, app, direction: 'sent' }),
  ) as { delivered?: unknown; mail: Record<string, unknown> }[]
let [sent] = await until(async () => {
  let all = await mailed('give')
  return all[0]?.delivered ? all : null
}, { timeout: 30_000, poll: 100, label: 'the letter to leave' })
let made = await saved('give')
await owner.tool('app_delete', { space, app: 'give' })
let trash = them.eids[`${space}/give`]
let titles = () => saved('website')

test('check answers the plan for a trashed source and writes nothing', async () => {
  let plan = await owner.answer('store_merge', {
    space,
    from: trash,
    into: 'website',
    check: true,
  })
  ok(plan.text.includes('Nothing was written'), plan.text)
  equal(
    await owner.narrow(
      'store_merge',
      { space, from: trash, into: 'website', check: true },
      '.result[0].output.value | [.moves.doc, .moves.comment, .uploads.absent, .refused]',
    ),
    [3, 1, [sha], []],
  )
  equal(await titles(), [])
  equal((await k.at(host, `/website/api/blob/${sha}`)).status, 404)
})

test('a merge carries rows and uploads under their own ids and verifies them', async () => {
  let at = { space, from: trash, into: 'website' }
  let said = await owner.tool('store_merge', at)
  ok(said.includes('Verified: website holds every row and upload'), said)
  ok(said.includes("store_restore(app: 'website'"), said)
  let rows = await titles()
  equal(rows.length, 2)
  for (let row of rows) {
    let was = made.find((m) => m.entity.eid == row.entity.eid)!
    equal(row.doc, was.doc)
    equal(stamp(row), stamp(was))
  }
  // The sent letter keeps the address it left from, and does not leave again.
  let [letter] = await mailed('website')
  equal(letter.mail, sent.mail)
  equal(letters(k, reader).length, 1)
  // The bare address forwards to the target's own representation of it.
  let headers = { cookie: them.cookie }
  let bare = await k.at(host, `/website/api/blob/${sha}`, { headers })
  equal(bare.status, 302)
  await bare.body?.cancel()
  let got = await k.at(host, new URL(bare.headers.get('location')!).pathname, {
    headers,
  })
  equal(got.status, 200)
  equal(new Uint8Array(await got.arrayBuffer()), bytes)
  // The source is still in the trash, and a second call moves nothing.
  equal(
    await owner.narrow(
      'store_merge',
      at,
      '.result[0].output.value | [.carried.moves, .verify.missing, .verify.uploads.absent]',
    ),
    [{}, [], []],
  )
  equal(
    await owner.narrow(
      'app_list',
      { space },
      '.result[0].output.value.spaces[0].trash[0].eid',
    ),
    trash,
  )
})

test('an editor cannot merge', async () => {
  let guest = await signIn(k)
  await owner.tool('member_add', { space, email: guest.email, role: 'editor' })
  await accepted(k, guest.email, guest.cookie)
  await throws(
    () =>
      connector(k, guest.cookie).tool('store_merge', {
        space,
        from: trash,
        into: 'website',
      }),
    `not an owner of ${space}`,
  )
})
