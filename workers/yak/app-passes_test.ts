// A pass, through the whole kernel (@yaks/member/pass-links): a guest with no
// account opens a link to one album of a private app, sees only that album,
// adds as many photos as the pass allows, and is shut out when it ends.
import { type Bundle, mint } from '@yaks/graph'
import { equal, test } from '@yaks/testing'
import { connector, kernel, txt, vocabFile } from './probe.ts'

let k = await kernel()
let owner = await k.account()
let op = connector(k, owner.cookie)
let of = (target: string) => ({ type: 'string', ref: target, death: 'keep' })
let app = 'album'
let made = await op.answer('app_new', {
  slug: app,
  title: 'Album',
  access: 'private',
})
let host = new URL(String(made.value?.url)).host
await op.tool('app_files', {
  app,
  files: [
    { path: 'index.html', content: '<h1>Album</h1>' },
    {
      path: 'vocab.json',
      content: vocabFile({
        gathering: { name: txt },
        photo: { gathering: of('gathering') },
        capture: { gathering: of('gathering') },
      }),
    },
  ],
})
await op.tool('app_deploy', { app })

// A browser that keeps the cookies it is given, as one does.
let jar = (start = '') => {
  let kept = new Map<string, string>(
    start
      ? start.split('; ').map((c) => c.split('=', 2) as [string, string])
      : [],
  )
  let at = async (path: string, init?: RequestInit) => {
    let res = await k.at(host, path, {
      ...init,
      headers: {
        cookie: [...kept].map(([n, v]) => `${n}=${v}`).join('; '),
        ...init?.headers,
      },
    })
    for (let line of res.headers.getSetCookie()) {
      let [pair] = line.split(';')
      let i = pair.indexOf('=')
      kept.set(pair.slice(0, i), pair.slice(i + 1))
    }
    return res
  }
  return { at, kept }
}

let [here, there, ours, theirs, pass, over, door, look] = Array.from(
  { length: 8 },
  mint,
)
let soon = (days: number) => new Date(Date.now() + days * 864e5).toISOString()
let as = (cookie: string) => (path: string, init?: RequestInit) =>
  k.at(host, `/${app}/api/${path}`, {
    ...init,
    headers: { cookie, ...init?.headers },
  })
let mine = as(owner.cookie)
let apply = async (...rows: Bundle[]) => {
  let res = await mine('apply', { method: 'POST', body: JSON.stringify(rows) })
  equal(res.status, 200, await res.clone().text())
}
await apply(
  { entity: { eid: here }, gathering: { name: 'Here' } },
  { entity: { eid: there }, gathering: { name: 'There' } },
  { entity: { eid: ours }, photo: { gathering: here } },
  { entity: { eid: theirs }, photo: { gathering: there } },
  {
    entity: { eid: pass },
    pass: {
      read: `.photo.gathering=${here}|.attachment.pass=${pass}`,
      uploads: 2,
      until: soon(1),
    },
  },
  { entity: { eid: over }, pass: { read: '.photo', until: soon(-1) } },
  // At the door, a link that only takes photos; afterwards, one that only
  // shows what came in at the door.
  {
    entity: { eid: door },
    pass: { uploads: 1 },
    capture: { gathering: there },
  },
  {
    entity: { eid: look },
    pass: { read: `.attachment.pass.capture.gathering=${there}` },
  },
)
let linkOf = async (eid: string, page = '') => {
  let res = await mine(`pass/${eid}?page=${page}`)
  equal(res.status, 200, await res.clone().text())
  return new URL((await res.json() as { link: string }).link).pathname
}
let eids = async (guest: ReturnType<typeof jar>, q: string) => {
  let res = await guest.at(`/${app}/api/query?q=${encodeURIComponent(q)}`)
  return res.ok
    ? (await res.json() as Bundle[]).map((b) => b.entity.eid).sort()
    : res.status
}
let upload = (guest: ReturnType<typeof jar>, bytes: number[]) =>
  guest.at(`/${app}/api/blob`, {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: new Uint8Array(bytes),
  })

test('a pass opens one album and uploads its count, for its window', async () => {
  let guest = jar()
  // Without a pass, a private app is closed to a stranger.
  equal(await eids(guest, '.photo'), 401)
  let link = await linkOf(pass, 'camera')
  let opened = await guest.at(link)
  equal([opened.status, opened.headers.get('location')], [
    303,
    `/${app}/camera`,
  ])
  equal(await eids(guest, '.photo'), [ours])
  equal(await eids(guest, '.pass'), [])

  let me = await (await guest.at(`/${app}/api/me`)).json()
  equal(me.passes.map((s: { left: number }) => s.left), [2])
  let sent = [await upload(guest, [1]), await upload(guest, [2])]
  equal(sent.map((r) => r.status), [200, 200], await sent[1].clone().text())
  let third = await upload(guest, [3])
  equal([third.status, (await third.json()).error.code], [403, 'pass_used'])
  // A pass reads and uploads; it writes no rows, and hands out no links.
  let wrote = await guest.at(`/${app}/api/apply`, {
    method: 'POST',
    body: JSON.stringify([{
      entity: { eid: mint() },
      photo: { gathering: here },
    }]),
  })
  equal(wrote.status, 401)
  equal((await guest.at(`/${app}/api/pass/${pass}`)).status, 401)
  // The bytes it uploaded it may read back; the owner's own file it may not.
  let url = (await sent[0].clone().json()).url as string
  equal((await guest.at(url)).status, 200)
  let owned = (await (await mine('blob', {
    method: 'POST',
    headers: { 'content-type': 'application/octet-stream' },
    body: new Uint8Array([9]),
  })).json()).url as string
  equal((await guest.at(owned)).status, 404)
  let files = await (await mine(
    `query?q=${encodeURIComponent(`.attachment.pass=${pass}`)}`,
  )).json() as Bundle[]
  // What came in through the pass is the album's, so the pass reads it.
  equal(await eids(guest, '.attachment'), files.map((b) => b.entity.eid).sort())
  equal(files.length, 2)

  // Another browser with the same link has its own count.
  let other = jar()
  await other.at(link)
  equal((await upload(other, [4])).status, 200)

  // An ended pass opens nothing, and its link says so.
  equal((await jar().at(await linkOf(over))).status, 410)
  await apply({ entity: { eid: pass }, pass: { until: soon(-1) } })
  equal(await eids(guest, '.photo'), 401)
  equal((await jar().at(link)).status, 410)
})

test('a capture link shows nothing, and a viewing link shows what it took', async () => {
  let guest = jar()
  await guest.at(await linkOf(door))
  equal(await eids(guest, '.attachment'), [])
  let sent = await upload(guest, [5])
  equal(sent.status, 200)
  let file = ((await (await mine(
    `query?q=${encodeURIComponent(`.attachment.pass=${door}`)}`,
  )).json()) as Bundle[]).map((b) => b.entity.eid)
  equal(await eids(guest, '.attachment'), [])

  let viewer = jar()
  await viewer.at(await linkOf(look))
  equal(file.length, 1)
  equal(await eids(viewer, '.attachment'), file)
  equal(await eids(viewer, '.photo'), [])
  let more = await upload(viewer, [6])
  equal([more.status, (await more.json()).error.code], [403, 'pass_used'])
})
