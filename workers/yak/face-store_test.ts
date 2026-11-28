import { addressOf } from '@yaks/blob'
import { type Bundle, mint } from '@yaks/graph'
import { equal, ok, test, until } from '@yaks/testing'
import { toolEid } from '@yaks/tools'
import * as apps from './apps.ts'
import { appStore, storeName } from './directory.ts'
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
