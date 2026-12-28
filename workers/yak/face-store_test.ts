import { automaticPhotoRecipe, photoWorkflow } from '@yaks/face/recipe'
import { FACE_MODEL, INDEX_RECORD, withPhoto } from '@yaks/face/protocol'
import { addressOf } from '@yaks/blob'
import { system } from '@yaks/fp'
import { type Bundle, type Comp, mint } from '@yaks/graph'
import { line } from '@yaks/query'
import { clock, equal, ok, test, throws, until } from '@yaks/testing'
import { toolEid } from '@yaks/tools'
import * as apps from './apps.ts'
import { appStore, META, storeName } from './directory.ts'
import { settingsRow } from '@yaks/dashboard/space-pages'
import { RECOGNITION_TERMS } from '@yaks/face/host'
import { KERNEL } from '@yaks/store/meta'
import { spaceApply } from './space-pages.ts'
import type { Env } from './env.ts'
import { seeded, signedPlatform as platform } from './testing.ts'
import { ADA, ADA_OWNS, as } from '../../packages/identity/testing.ts'
import { stepped } from './steps/testing.ts'
import { visit } from '../../packages/serving/testing.ts'

let original = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 1)
let portrait = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 2)
let detection = {
  box: { x: 0.1, y: 0.1, w: 0.2, h: 0.3 },
  score: 0.95,
}

for (let relayed of [false, true]) {
  test(`a busy photo scan returns a durable job and resumes after the retry delay${relayed ? ', through yak-steps' : ''}`, async () => {
    let ran = new Set<string>()
    let heard = (effect: string) => void ran.add(effect)
    let open = relayed ? stepped : platform
    let time = clock(Date.now())
    let scans = 0
    await using p = open({
      CLOCK: {
        ...time,
        after: (ms, run) => (ms > 10 ? time : system).after(ms, run),
      },
      ONNX: {
        fetch: (request: Request) => {
          equal(new URL(request.url).pathname, '/scan')
          return Promise.resolve(
            ++scans <= 2
              ? new Response(null, {
                status: 503,
                headers: { 'retry-after': '2' },
              })
              : new Response(
                JSON.stringify({ detection, jpeg: portrait.toBase64() }) + '\n',
              ),
          )
        },
      } as Env['ONNX'],
    }, heard)
    let { app, space } = await seeded(p.env, 'private')
    let upload = await apps.fetch(
      visit('/cookbook/api/blob', {
        method: 'POST',
        headers: { cookie: await as(ADA), 'content-type': 'image/jpeg' },
        body: original,
      }),
      p.env,
    )
    equal(upload.status, 200, await upload.clone().text())
    let { eid: photo } = await upload.json()
    let store = appStore(p.env.STORE, space, app)
    let ask = () =>
      store('/call', {
        method: 'POST',
        body: JSON.stringify({ name: 'face_scan_photo', args: { photo } }),
      }, { ...ADA_OWNS, ...KERNEL })
    let query = async (q: string): Promise<Bundle[]> => {
      let res = await store(
        '/query?' + new URLSearchParams({ q }),
        {},
        ADA_OWNS,
      )
      equal(res.status, 200, await res.clone().text())
      return await res.json()
    }

    let reply = await ask()
    equal(reply.status, 200, await reply.clone().text())
    let [job] = await query(line`.face_scan_request.photo=${photo}`)
    ok((await reply.text()).includes(job.entity.eid))
    await p.settled()
    equal(scans, 2)
    let [waiting] = await query(line`.effect.target=${job.entity.eid}`)
    equal((waiting.effect as Comp).attempts, 0)
    equal(await query('.photo_scanned'), [])
    p.evict(storeName(space, app))
    await time.advance(1999)
    equal(scans, 2)
    await time.advance(1)
    await p.settled()

    equal(scans, 3)
    equal(
      (await query(line`.entity.eid=${job.entity.eid} .completed`)).length,
      1,
    )
    equal((await query('.photo_scanned'))[0].photo_scanned, { count: 1 })
    let [face] = await query('.face .portrait')
    equal(face.face, { photo, ...detection })
    let sha = await addressOf(portrait)
    equal(face.portrait, {
      artifact: sha,
      batch: sha,
      offset: 0,
      bytes: portrait.length,
    })
    equal((await ask()).status, 200)
    equal(scans, 3)
    equal(['face_scan_work'].filter((e) => ran.has(e) != relayed), [])
  })
}

test('a photo workflow finds a face and its portrait is served by the app', async () => {
  let paths: string[] = []
  await using p = platform({
    ONNX: {
      fetch: async (req: Request) => {
        equal(req.body, null)
        return await withPhoto((key) => p.env.BLOBS.get(key), async (req) => {
          paths.push(new URL(req.url).pathname)
          equal(new Uint8Array(await req.arrayBuffer()), original)
          return paths.at(-1) == '/scan'
            ? new Response(JSON.stringify({ detection }) + '\n')
            : new Response(portrait)
        })(req)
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

// Keep yak-upkeep's rings waiting, so what the directory owes it is still owed.
let holding = (env: Env) => {
  let bell = env.UPKEEP!,
    ring = bell.fetch,
    held = Promise.withResolvers<void>()
  bell.fetch = async (...said: Parameters<typeof ring>) => {
    await held.promise
    return await ring(...said)
  }
  return () => {
    bell.fetch = ring
    held.resolve()
  }
}

test('recognition checks consent, uses the private index and clears it when disabled', async () => {
  let requests: string[] = []
  let vector = new Float32Array(512)
  vector[0] = 1
  let time = clock(Date.now())
  await using p = platform({
    CLOCK: time,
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
  let firstPage = await lookup('?limit=1')
  equal(firstPage.clusters, [])
  ok(firstPage.next == a || firstPage.next == b)
  equal((await lookup('?limit=2')).clusters[0].sort(), [a, b].sort())
  let tagged = await ask('face_identify', { face: b, person })
  equal(tagged.status, 200, await tagged.text())
  equal(await lookup('?face=' + a), {
    enabled: true,
    matches: [{ face: b, person, score: 1 }],
  })
  let another = await apps.fetch(
    visit('/cookbook/api/blob', {
      method: 'POST',
      headers: { cookie, 'content-type': 'image/jpeg' },
      body: Uint8Array.of(...original, 3),
    }),
    p.env,
  )
  equal(another.status, 200)
  let otherPhoto = (await another.json()).eid
  let other = mint(), later = mint(), request = mint()
  let apply = async (rows: Bundle[]) => {
    let r = await store('/apply', {
      method: 'POST',
      body: JSON.stringify(rows),
    }, ADA_OWNS)
    equal(r.status, 200, await r.text())
  }
  await apply([
    { entity: { eid: photo }, faces_set_aside: {} },
    { entity: { eid: other }, face: { photo: otherPhoto, ...detection } },
    { entity: { eid: later }, face: { photo, ...detection } },
    {
      entity: { eid: request },
      face_name_request: { face: later, photo },
    },
  ])
  for (let face of [other, later]) {
    let r = await ask('face_embed', { face, authorized: true })
    equal(r.status, 200, await r.text())
  }
  equal((await lookup()).clusters, [])
  equal((await lookup('?face=' + a + '&suggest=1')).matches, [])
  equal((await lookup('?face=' + other + '&untagged=1')).matches, [])
  let unnamed = await lookup('?photo=' + photo)
  equal(unnamed.finds.length, 1)
  equal(unnamed.finds[0].face, other)
  equal(unnamed.finds[0].person, undefined)
  let named = await ask('face_identify', { face: other, person })
  equal(named.status, 200, await named.text())
  equal((await lookup('?person=' + person)).matches, [])
  let { finds } = await lookup('?photo=' + photo)
  equal(finds.length, 1)
  equal(finds[0].person, person)
  equal(finds[0].face, other)
  equal(finds[0].photo, otherPhoto)
  let match = await ask('face_match', { face: later })
  equal(match.status, 200, await match.text())
  let propose = await ask('face_propose_name', { request })
  equal(propose.status, 200, await propose.text())
  let review = await store(
    '/query?q=' + encodeURIComponent('.face !face.photo.faces_set_aside.at'),
    {},
    ADA_OWNS,
  )
  equal((await review.json()).map((row: Bundle) => row.entity.eid), [other])
  let noName = await store('/query?q=.session.source=' + request, {}, ADA_OWNS)
  equal(await noName.json(), [])
  await apply([{ entity: { eid: photo }, faces_set_aside: null }])
  equal((await lookup('?photo=' + photo)).finds, [])
  ok((await lookup('?person=' + person)).matches.some(
    (match: { face: string }) => match.face === later,
  ))
  let dormant = await store('/dormant', { method: 'POST' }, KERNEL)
  equal(dormant.status, 200, await dormant.text())
  let release = holding(p.env)
  await set(false)
  let revived = await store('/revive', { method: 'POST' }, KERNEL)
  equal(revived.status, 200, await revived.text())
  equal(await lookup('?face=' + a), {
    enabled: false,
    matches: [],
    clusters: [],
  })
  await set(true)
  equal(await lookup('?face=' + a), {
    enabled: false,
    matches: [],
    clusters: [],
  })
  release()
  await time.advance(0)
  await p.settled()
  equal(await lookup('?face=' + a), { enabled: true, matches: [] })
  // The cleared index still exists on disk. An empty index needs no cleanup.
  let cleared = await store('/face/clear', { method: 'POST' }, KERNEL)
  equal(cleared.status, 204, await cleared.text())

  // A previous clearing may have removed the vectors before failing to
  // remove their markers. Retrying must still remove those markers.
  let marker = await store('/apply', {
    method: 'POST',
    body: JSON.stringify([{
      entity: { eid: a },
      face_embedded: { model: FACE_MODEL },
    }]),
  }, { ...ADA_OWNS, ...KERNEL })
  equal(marker.status, 200, await marker.text())
  let retried = await store('/face/clear', { method: 'POST' }, KERNEL)
  equal(retried.status, 200, await retried.text())
  let rows = await store('/query?q=.face_embedded', {}, ADA_OWNS)
  equal(await rows.json(), [])
})

test('a confirmed tag matches earlier indexed faces and leaves uncertain suggestions for review', async () => {
  let paths: string[] = []
  let vec = new Float32Array(512)
  let other = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 3)
  let third = Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 4)
  let second = { ...detection, box: { ...detection.box, x: 0.5 } }
  let weak = { ...detection, box: { ...detection.box, y: 0.6 } }
  vec[0] = 1
  let indexed = new Uint8Array(INDEX_RECORD * 3)
  for (let offset of [0, INDEX_RECORD]) {
    indexed[offset] = 1
    indexed.set(new Uint8Array(vec.buffer), offset + 1)
  }
  vec[0] = 0.5
  vec[1] = Math.sqrt(0.75)
  indexed[2 * INDEX_RECORD] = 1
  indexed.set(new Uint8Array(vec.buffer), 2 * INDEX_RECORD + 1)
  await using p = platform({
    ONNX: {
      fetch: (req: Request) => {
        let path = new URL(req.url).pathname
        paths.push(path)
        return Promise.resolve(
          path == '/scan'
            ? new Response(
              [
                { detection, jpeg: portrait.toBase64() },
                { detection: second, jpeg: other.toBase64() },
                { detection: weak, jpeg: third.toBase64() },
              ].map((row) => JSON.stringify(row) + '\n').join(''),
            )
            : new Response(indexed),
        )
      },
    } as Env['ONNX'],
  })
  let { app, space, dir } = await seeded(p.env, 'private')
  await spaceApply(
    [settingsRow(space.eid, {
      slug: space.slug,
      title: space.title,
      home: '',
      byline: false,
      paying: false,
      included: false,
      faceRecognition: true,
    })],
    p.env,
    dir,
    { person: ADA, role: 'owner' },
    ADA,
    space.eid,
  )
  let store = appStore(p.env.STORE, space, app)
  let recipe = await store('/apply', {
    method: 'POST',
    body: JSON.stringify(automaticPhotoRecipe()),
  }, ADA_OWNS)
  equal(recipe.status, 200, await recipe.text())
  let cookie = await as(ADA)
  let pending = mint()
  let queued = await store('/apply', {
    method: 'POST',
    body: JSON.stringify([{
      entity: { eid: pending },
      pending_upload: {
        by: ADA,
        at: new Date().toISOString(),
        name: 'photo.jpg',
        path: 'album/photo.jpg',
        bytes: original.byteLength,
        mime: 'image/jpeg',
        group: 'album',
      },
    }]),
  }, ADA_OWNS)
  equal(queued.status, 200, await queued.text())
  let upload = await apps.fetch(
    visit('/cookbook/api/blob', {
      method: 'POST',
      headers: {
        cookie,
        'content-type': 'image/jpeg',
        'x-yak-upload-row': pending,
      },
      body: original,
    }),
    p.env,
  )
  equal(upload.status, 200)
  let { eid: photo } = await upload.json()
  let person = mint()
  let installed = await store('/apply', {
    method: 'POST',
    body: JSON.stringify([
      { entity: { eid: person }, doc: { title: 'A person' } },
    ]),
  }, ADA_OWNS)
  equal(installed.status, 200, await installed.text())
  let query = async (q: string): Promise<Bundle[]> => {
    let res = await store('/query?' + new URLSearchParams({ q }), {}, ADA_OWNS)
    equal(res.status, 200)
    return await res.json()
  }
  let ready = async (q: string) =>
    await until(async () => {
      await p.object(storeName(space, app)).alarm()
      await p.settled()
      return (await query(q))[0]
    }, { label: q })
  await ready('.face_embedded').catch(async (error) => {
    throw new Error(
      JSON.stringify({
        paths,
        results: await query('.result *'),
        cases: await query('.workflow_case *'),
      }),
      { cause: error },
    )
  })
  let scanned = await ready('.photo_indexed')
  equal(scanned.entity.eid, photo)
  equal(paths, ['/scan', '/index'])
  let [attachment] = await query('.attachment.group=album')
  equal(attachment.entity.eid, pending)
  let [imported] = await query('.face_import')
  equal(imported.face_import, {})

  let found = await query('.face .portrait !identified')
  equal(found.length, 3)
  let face = found.find((row) =>
    (row.face as { box: { x: number; y: number } }).box.x == detection.box.x &&
    (row.face as { box: { x: number; y: number } }).box.y == detection.box.y
  )!
  equal((await query('.artifact')).length, 0)
  equal((await query('.face_review')).length, 0)
  let batch = await addressOf(Uint8Array.of(...portrait, ...other, ...third))
  let crops = [portrait, other, third]
  for (let [index, jpeg] of crops.entries()) {
    let artifact = await addressOf(jpeg)
    let expected = {
      artifact,
      batch,
      offset: index * jpeg.length,
      bytes: jpeg.length,
    }
    equal(
      found.find((row) =>
        (row.portrait as { artifact: string }).artifact == artifact
      )
        ?.portrait,
      expected,
    )
    let get = (headers: Record<string, string> = {}) =>
      apps.fetch(
        visit('/cookbook/api/blob/' + artifact, {
          headers: { cookie, ...headers },
        }),
        p.env,
      )
    let full = await get()
    equal(full.status, 200)
    equal(full.headers.get('content-type'), 'image/jpeg')
    equal(new Uint8Array(await full.arrayBuffer()), jpeg)
    let part = await get({ range: 'bytes=3-4' })
    equal(part.status, 206)
    equal(part.headers.get('content-range'), 'bytes 3-4/5')
    equal(new Uint8Array(await part.arrayBuffer()), jpeg.slice(3, 5))
  }
  equal((await query('.workflow_case'))[0].workflow_case, {
    workflow: photoWorkflow,
    for: photo,
  })
  equal((await query('.call .made')).length, 5)
  let tag = async (name: string) => {
    let r = await store('/call', {
      method: 'POST',
      body: JSON.stringify({
        name,
        args: { face: face.entity.eid },
      }),
    }, { ...ADA_OWNS, ...KERNEL })
    equal(r.status, 200, await r.text())
  }
  let tagged = await store('/apply', {
    method: 'POST',
    body: JSON.stringify([{
      entity: { eid: face.entity.eid },
      identified: { person },
    }]),
  }, ADA_OWNS)
  equal(tagged.status, 200, await tagged.text())
  let automatic = await ready('.face .identified.score')
  equal((await query('.face .portrait !identified')).length, 1)
  let [otherFace] = await query('.face !identified')
  let suggestions = async (q: string) => {
    let response = await apps.fetch(
      visit('/cookbook/api/face/matches?' + q, { headers: { cookie } }),
      p.env,
    )
    equal(response.status, 200)
    return (await response.json()).matches
  }
  let withoutScore = (rows: { face: string; person: string }[]) =>
    rows.map(({ face, person }) => ({ face, person }))
  equal(withoutScore(await suggestions('person=' + person)), [{
    face: otherFace.entity.eid,
    person,
  }])
  equal(
    withoutScore(await suggestions('suggest=1&face=' + otherFace.entity.eid)),
    [{
      face: face.entity.eid,
      person,
    }],
  )
  let draft = await store('/branches', { method: 'POST' }, KERNEL)
  equal(draft.status, 201)
  let branch = Number((await draft.json()).branch.id)
  let draftStore = appStore(p.env.STORE, space, { ...app, branch })
  let preview = await draftStore('/face/matches?person=' + person, {}, {
    ...ADA_OWNS,
    ...KERNEL,
  })
  equal(preview.status, 200)
  equal(withoutScore((await preview.json()).matches), [{
    face: otherFace.entity.eid,
    person,
  }])
  let dismissal = {
    entity: { eid: mint() },
    face_rejection: { face: otherFace.entity.eid, person },
  }
  let previewReject = await draftStore('/apply', {
    method: 'POST',
    body: JSON.stringify([dismissal]),
  }, ADA_OWNS)
  equal(previewReject.status, 200, await previewReject.text())
  let previewAfter = await draftStore('/face/matches?person=' + person, {}, {
    ...ADA_OWNS,
    ...KERNEL,
  })
  equal(previewAfter.status, 200)
  equal((await previewAfter.json()).matches, [])
  equal((await suggestions('person=' + person)).length, 1)
  let match = async (name: string) => {
    let r = await store('/call', {
      method: 'POST',
      body: JSON.stringify({ name, args: { face: automatic.entity.eid } }),
    }, { ...ADA_OWNS, ...KERNEL })
    equal(r.status, 200, await r.text())
  }
  ok(automatic.entity.eid != face.entity.eid)
  let { at, ...identification } = automatic.identified as Record<
    string,
    unknown
  >
  ok(typeof at == 'string')
  equal(identification, { person, by: app.eid, score: 1 })
  let correction = await store('/apply', {
    method: 'POST',
    body: JSON.stringify([{ entity: automatic.entity, identified: null }]),
  }, ADA_OWNS)
  equal(correction.status, 200, await correction.text())
  await match('face_match')
  equal(await query('.face .identified.score'), [])
  equal(withoutScore(await suggestions('person=' + person)), [{
    face: otherFace.entity.eid,
    person,
  }])
  equal(await suggestions('suggest=1&face=' + automatic.entity.eid), [])
  await tag('face_unidentify')
  equal((await query('.face .portrait !identified')).length, 3)
  await tag('face_forget')
  equal((await ready('.face !face_embedded')).entity.eid, face.entity.eid)
  equal(paths, ['/scan', '/index'])
  await tag('face_crop')
  let [kept] = await query('.artifact')
  let removed = await store('/apply', {
    method: 'POST',
    body: JSON.stringify([{ entity: { eid: photo }, $delete: true }]),
  }, ADA_OWNS)
  equal(removed.status, 200, await removed.text())
  equal(await query('.face'), [])
  let saved = await apps.fetch(
    visit('/cookbook/api/blob/' + kept.entity.eid, { headers: { cookie } }),
    p.env,
  )
  equal(saved.status, 302)
  let jpeg = await apps.fetch(
    new Request(saved.headers.get('location')!, { headers: { cookie } }),
    p.env,
  )
  let bytes = new Uint8Array(await jpeg.arrayBuffer())
  equal(await addressOf(bytes), kept.entity.eid)
  equal(paths, ['/scan', '/index'])
})

test('automatic matching groups indexed faces across different photos', async () => {
  let vector = new Float32Array(512)
  vector[0] = 1
  await using p = platform({
    ONNX: {
      fetch: () => Promise.resolve(new Response(vector.buffer)),
    } as Env['ONNX'],
  })
  let { app, space, dir } = await seeded(p.env, 'private')
  await spaceApply(
    [settingsRow(space.eid, {
      slug: space.slug,
      title: space.title,
      home: '',
      byline: false,
      paying: false,
      included: false,
      faceRecognition: true,
    })],
    p.env,
    dir,
    { person: ADA, role: 'owner' },
    ADA,
    space.eid,
  )
  let cookie = await as(ADA)
  let store = appStore(p.env.STORE, space, app)
  let call = async (name: string, args: Comp) => {
    let res = await store('/call', {
      method: 'POST',
      body: JSON.stringify({ name, args }),
    }, { ...ADA_OWNS, ...KERNEL })
    equal(res.status, 200, await res.text())
  }
  let faces = [mint(), mint()]
  for (let [i, face] of faces.entries()) {
    let res = await apps.fetch(
      visit('/cookbook/api/blob', {
        method: 'POST',
        headers: { cookie, 'content-type': 'image/jpeg' },
        body: i ? portrait : original,
      }),
      p.env,
    )
    equal(res.status, 200)
    let { eid: photo } = await res.json()
    let seeded = await store('/apply', {
      method: 'POST',
      body: JSON.stringify([
        { entity: { eid: photo }, photo_signature: { aspect: 1 } },
        { entity: { eid: face }, face: { photo, ...detection } },
      ]),
    }, { ...ADA_OWNS, ...KERNEL })
    equal(seeded.status, 200, await seeded.text())
    await call('face_embed', { face, authorized: true })
  }
  await call('face_match', { face: faces[0], group: true })
  let tagged = await store(
    '/query?' + new URLSearchParams({
      q: '.face .identified .identified.person.face_group.sample',
    }),
    {},
    ADA_OWNS,
  )
  equal(tagged.status, 200)
  let rows = await tagged.json() as Bundle[]
  equal(rows.map(({ entity }) => entity.eid).sort(), faces.sort())
  equal(new Set(rows.map((row) => (row.identified as Comp).person)).size, 1)
})

test('only a current owner of the space turns recognition on, and only their acceptance indexes', async () => {
  let embedded = 0
  let vector = new Float32Array(512)
  vector[0] = 1
  let time = clock(Date.now())
  await using p = platform({
    CLOCK: time,
    ONNX: {
      fetch: () => (embedded++, Promise.resolve(new Response(vector.buffer))),
    } as Env['ONNX'],
  })
  let { app, space, dir } = await seeded(p.env, 'private')
  let root = mint(), bea = mint()
  let meta = await dir.space(META.space) ??
    (await dir.apply({
      entities: [{ entity: { eid: '$meta' }, space: { slug: META.space } }],
    }, ADA_OWNS),
      (await dir.space(META.space))!)
  await dir.apply({
    entities: [
      { entity: { eid: root }, person: {} },
      { entity: { eid: bea }, person: {} },
      {
        entity: { eid: mint() },
        member: { space: meta.eid, person: root, role: 'owner' },
      },
    ],
  }, ADA_OWNS)
  let store = appStore(p.env.STORE, space, app)
  let upload = await apps.fetch(
    visit('/cookbook/api/blob', {
      method: 'POST',
      headers: { cookie: await as(ADA), 'content-type': 'image/jpeg' },
      body: original,
    }),
    p.env,
  )
  let photo = (await upload.json()).eid
  let faces = [mint(), mint(), mint()]
  equal(
    (await store('/apply', {
      method: 'POST',
      body: JSON.stringify(
        faces.map((eid) => ({
          entity: { eid },
          face: { photo, ...detection },
        })),
      ),
    }, ADA_OWNS)).status,
    200,
  )
  let set = (person: string, faceRecognition: boolean) =>
    spaceApply(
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
      { person, role: 'owner' },
      person,
      space.eid,
    )
  let embeds = async (face: string) =>
    (await store('/call', {
      method: 'POST',
      body: JSON.stringify({
        name: 'face_embed',
        args: { face, authorized: true },
      }),
    }, { ...ADA_OWNS, ...KERNEL })).status == 200
  let lookup = async () => {
    let response = await store('/face/matches', {}, { ...ADA_OWNS, ...KERNEL })
    equal(response.status, 200, await response.clone().text())
    let answer = await response.json()
    for (let cluster of answer.clusters) cluster.sort()
    return answer
  }
  let consent = (by: string) =>
    dir.apply({
      entities: [{
        entity: { eid: space.eid },
        face_recognition: {
          by,
          at: new Date().toISOString(),
          terms: RECOGNITION_TERMS,
        },
      }],
    }, ADA_OWNS)
  let seat = (person: string, role: string) =>
    dir.apply({
      entities: [{
        entity: { eid: mint() },
        member: { space: space.eid, person, role },
      }],
    }, ADA_OWNS)

  // The platform's admin holds no seat here: their press is refused.
  await throws(
    () => set(root, true),
    'Only a space owner can turn on face recognition.',
  )
  equal((await dir.at(space.eid))?.faceRecognition, undefined)
  // A row an admin already wrote starts no indexing.
  await consent(root)
  equal(await embeds(faces[0]), false)
  equal(embedded, 0)
  // The owner's own press accepts, and indexing starts.
  await set(ADA, true)
  equal((await dir.at(space.eid))?.faceRecognition?.by, ADA)
  await time.advance(0)
  await p.settled()
  equal(await embeds(faces[0]), true)
  equal(await embeds(faces[1]), true)
  let indexed = { enabled: true, clusters: [faces.slice(0, 2).sort()] }
  equal(await lookup(), indexed)
  await set(ADA, true)
  equal(await lookup(), indexed)
  // An accepter who no longer owns the space is asked again by its owner.
  let held = (await dir.seated(ADA)).find((s) => s.space.eid == space.eid)!
  await seat(bea, 'owner')
  await dir.apply({
    entities: [{ entity: { eid: held.seat }, member: { role: 'editor' } }],
  }, ADA_OWNS)
  equal(await embeds(faces[2]), false)
  equal(await lookup(), { enabled: false, matches: [], clusters: [] })
  let release = holding(p.env)
  await set(bea, true)
  equal((await dir.at(space.eid))?.faceRecognition?.by, bea)
  equal(await lookup(), { enabled: false, matches: [], clusters: [] })
  equal(await embeds(faces[2]), false)
  release()
  await time.advance(0)
  await p.settled()
  equal(await lookup(), { enabled: true, clusters: [] })
  equal(await (await store('/query?q=.face_embedded', {}, ADA_OWNS)).json(), [])
  equal(await embeds(faces[0]), true)
  equal(await embeds(faces[1]), true)
  equal(await lookup(), indexed)

  // Turning off stale consent still clears templates.
  let next = (await dir.seated(bea)).find((s) => s.space.eid == space.eid)!
  await dir.apply({
    entities: [
      { entity: { eid: held.seat }, member: { role: 'owner' } },
      { entity: { eid: next.seat }, member: { role: 'editor' } },
    ],
  }, ADA_OWNS)
  await set(root, false)
  equal((await dir.at(space.eid))?.faceRecognition, undefined)
  await time.advance(0)
  await p.settled()
  equal(await (await store('/query?q=.face_embedded', {}, ADA_OWNS)).json(), [])
  await set(ADA, true)
  equal(await embeds(faces[1]), true)
  // The admin still turns it off.
  await set(root, false)
  equal((await dir.at(space.eid))?.faceRecognition, undefined)
  equal(await embeds(faces[2]), false)
  equal(embedded, 5)
})
