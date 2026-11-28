import { addressOf } from '@yaks/blob'
import { type Bundle, mint } from '@yaks/graph'
import { equal, ok, test, until } from '@yaks/testing'
import { toolEid } from '@yaks/tools'
import * as apps from './apps.ts'
import { appStore, storeName } from './directory.ts'
import { settingsRow } from '@yaks/platform/space-pages'
import { KERNEL } from './meta.ts'
import { spaceApply } from './space-pages.ts'
import type { Env } from './env.ts'
import { ADA, ADA_OWNS, as, platform, seeded } from './serving-probe.ts'
import { visit } from './serving-data-probe.ts'

let original = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 1)
let portrait = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 2)
let detection = {
  box: { x: 0.1, y: 0.1, w: 0.2, h: 0.3 },
  score: 0.95,
}

test('a photo workflow finds a face and its portrait is served by the app', async () => {
  let paths: string[] = []
  await using p = platform({
    ONNX: {
      fetch: async (req: Request) => {
        paths.push(new URL(req.url).pathname)
        equal(new Uint8Array(await req.arrayBuffer()), original)
        return paths.at(-1) == '/scan'
          ? new Response(JSON.stringify({ detection }) + '\n')
          : new Response(portrait)
      },
    } as Env['ONNX'],
  })
  let { space, app } = await seeded(p.env, 'private')
  let cookie = await as(ADA)
  let store = appStore(p.env.STORE, space, app)
  let apply = async (rows: Bundle[]) => {
    let res = await store('/apply', {
      method: 'POST',
      body: JSON.stringify(rows),
    }, ADA_OWNS)
    equal(res.status, 200, await res.text())
  }
  let photo = await addressOf(original)
  let ask = (name: string, args: Record<string, unknown>) => ({
    entity: { eid: '$call' },
    call: { to: toolEid(name), args },
  })
  await apply([
    {
      entity: { eid: mint() },
      step: {
        match: `$photo .blob .entity.eid=${photo}`,
        write: [ask('face_detect', { photo: '$photo', crop: false })],
      },
    },
    {
      entity: { eid: mint() },
      step: {
        match: '$face .face, !portrait',
        write: [ask('face_crop', { face: '$face' })],
      },
    },
  ])
  let upload = await apps.fetch(
    visit('/cookbook/api/blob', {
      method: 'POST',
      headers: { cookie, 'content-type': 'image/jpeg' },
      body: original,
    }),
    p.env,
  )
  equal(upload.status, 200)
  equal((await upload.json()).eid, photo)
  let query = async (q: string): Promise<Bundle[]> => {
    let res = await store('/query?' + new URLSearchParams({ q }), {}, ADA_OWNS)
    equal(res.status, 200)
    return await res.json()
  }
  let [face] = await until(async () => {
    await p.object(storeName(space, app)).alarm()
    await p.settled()
    let rows = await query('.face .portrait')
    return rows.length ? rows : undefined
  }, { label: 'a cropped face' })
  equal(face.face, { photo, ...detection })
  let sha = await addressOf(portrait)
  equal(face.portrait, { artifact: sha })
  let saved = await apps.fetch(
    visit('/cookbook/api/blob/' + sha, {
      headers: { cookie },
    }),
    p.env,
  )
  ok(saved.status == 302 || saved.status == 200)
  let bytes = saved.status == 200 ? saved : await apps.fetch(
    new Request(saved.headers.get('location')!, { headers: { cookie } }),
    p.env,
  )
  equal(new Uint8Array(await bytes.arrayBuffer()), portrait)
  equal(paths, ['/scan', '/crop'])
})

test('recognition checks consent, uses the private index and clears it when disabled', async () => {
  let requests: string[] = []
  let vector = new Float32Array(512)
  vector[0] = 1
  await using p = platform({
    ONNX: {
      fetch: (req: Request) => {
        requests.push(new URL(req.url).pathname)
        return Promise.resolve(new Response(vector.buffer))
      },
    } as Env['ONNX'],
  })
  let { app, space, dir } = await seeded(p.env, 'private')
  let cookie = await as(ADA)
  let store = appStore(p.env.STORE, space, app)
  let upload = await apps.fetch(
    visit('/cookbook/api/blob', {
      method: 'POST',
      headers: { cookie, 'content-type': 'image/jpeg' },
      body: original,
    }),
    p.env,
  )
  equal(upload.status, 200)
  let photo = (await upload.json()).eid
  let a = mint(), b = mint(), person = mint()
  let seededFaces = await store('/apply', {
    method: 'POST',
    body: JSON.stringify([
      { entity: { eid: person }, doc: { title: 'A person' } },
      ...[a, b].map((eid) => ({
        entity: { eid },
        face: { photo, ...detection },
      })),
    ]),
  }, ADA_OWNS)
  equal(seededFaces.status, 200, await seededFaces.text())
  let ask = async (name: string, args: Record<string, unknown>) =>
    await store('/call', {
      method: 'POST',
      body: JSON.stringify({ name, args }),
    }, { ...ADA_OWNS, ...KERNEL })
  let set = async (faceRecognition: boolean) => {
    await spaceApply(
      [settingsRow(space.eid, {
        slug: space.slug,
        title: space.title,
        home: '',
        byline: false,
        paying: false,
        included: false,
        faceRecognition,
      })],
      p.env,
      dir,
      { person: ADA, role: 'owner' },
      ADA,
      space.eid,
    )
  }
  let lookup = async (face = '') => {
    let r = await apps.fetch(
      visit('/cookbook/api/face/matches' + face, {
        headers: { cookie },
      }),
      p.env,
    )
    equal(r.status, 200, await r.clone().text())
    return await r.json()
  }
  let before = await ask('face_embed', { face: a, authorized: true })
  equal(before.status, 400, await before.text())
  equal(requests, [])
  await set(true)
  equal((await dir.at(space.eid))?.faceRecognition?.by, ADA)
  equal((await ask('face_embed', { face: a, authorized: false })).status, 400)
  equal(requests, [])
  for (let face of [a, b]) {
    let r = await ask('face_embed', { face, authorized: true })
    equal(r.status, 200, await r.text())
  }
  equal((await lookup()).clusters[0].sort(), [a, b].sort())
  let tagged = await ask('face_identify', { face: b, person })
  equal(tagged.status, 200, await tagged.text())
  equal(await lookup('?face=' + a), {
    enabled: true,
    matches: [{ face: b, person, score: 1 }],
  })
  await set(false)
  equal(await lookup('?face=' + a), {
    enabled: false,
    matches: [],
    clusters: [],
  })
})
