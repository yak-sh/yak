import { INDEX_RECORD, VECTOR_BYTES } from '@yaks/face/protocol'
import { system } from '@yaks/fp'
import { type Bundle, type Comp, mint } from '@yaks/graph'
import { line } from '@yaks/query'
import { clock, equal, ok, test } from '@yaks/testing'
import * as apps from './apps.ts'
import { appStore, storeName } from './directory.ts'
import type { Env } from './env.ts'
import { KERNEL } from '@yaks/store/meta'
import { seeded, signedPlatform as platform } from './testing.ts'
import { ADA, ADA_OWNS, as } from '../../packages/identity/testing.ts'
import { stepped } from './steps/testing.ts'
import { visit } from '../../packages/serving/testing.ts'
import { spaceApply } from './space-pages.ts'
import { settingsRow } from '@yaks/dashboard/space-pages'

for (let relayed of [false, true]) {
  test(`photo indexing and a busy face embed use durable jobs${relayed ? ', through yak-steps' : ''}`, async () => {
    let ran = new Set<string>()
    let heard = (effect: string) => void ran.add(effect)
    let open = relayed ? stepped : platform
    let time = clock(Date.now())
    // How often the model is busy: once is enough to wait through yak-steps.
    let rounds = relayed ? 1 : 5
    let attempts = 0
    let embeds = 0
    let busy = () =>
      new Response(null, {
        status: 503,
        headers: { 'retry-after': '2' },
      })
    let vector = new Uint8Array(INDEX_RECORD)
    vector[0] = 1
    vector.set(new Uint8Array(Float32Array.of(1).buffer), 1)
    await using p = open({
      CLOCK: {
        ...time,
        // Event-loop yields and local turns can proceed at a fixed test time.
        after: (ms, run) => (ms > 10 ? time : system).after(ms, run),
      },
      ONNX: {
        fetch: (request: Request) => {
          let { pathname } = new URL(request.url)
          if (pathname == '/embed') {
            return Promise.resolve(
              ++embeds <= 2 || embeds == 5
                ? busy()
                : embeds == 3
                ? new Response(
                  vector.slice(1, VECTOR_BYTES + 1),
                )
                : new Response(
                  'Could not align the selected face. Try a clearer photo of the face.',
                  { status: 422 },
                ),
            )
          }
          equal(pathname, '/index')
          return Promise.resolve(
            ++attempts <= rounds ? busy() : new Response(vector),
          )
        },
      } as Env['ONNX'],
    }, heard)
    let { app, space, dir } = await seeded(p.env, 'private')
    let store = appStore(p.env.STORE, space, app)
    let ask = (name: string, args = {}) =>
      store('/call', {
        method: 'POST',
        body: JSON.stringify({ name, args }),
      }, { ...ADA_OWNS, ...KERNEL })
    let apply = async (rows: Bundle[]) => {
      let reply = await store('/apply', {
        method: 'POST',
        body: JSON.stringify(rows),
      }, ADA_OWNS)
      equal(reply.status, 200, await reply.text())
    }
    let query = async (q: string): Promise<Bundle[]> => {
      let reply = await store(
        '/query?' + new URLSearchParams({ q }),
        {},
        ADA_OWNS,
      )
      equal(reply.status, 200, await reply.clone().text())
      return await reply.json()
    }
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
    let upload = await apps.fetch(
      visit('/cookbook/api/blob', {
        method: 'POST',
        headers: { cookie: await as(ADA), 'content-type': 'image/jpeg' },
        body: Uint8Array.of(0xff, 0xd8, 0xff, 0xe0, 1),
      }),
      p.env,
    )
    equal(upload.status, 200, await upload.clone().text())
    let { eid: photo } = await upload.json()
    let face = mint()
    // More than one expansion page in the store; the paging is the same code
    // through yak-steps, where each photo costs several calls. The imported
    // photos with no detections still get a completed recognition pass, without
    // calling the model.
    let many = relayed ? 2 : 33
    let empty = Array.from(
      { length: many },
      (_, i) => (i + 1).toString(16).padStart(64, '0'),
    )
    await apply([
      {
        entity: { eid: photo },
        face_import: { authorized: true },
        photo_scanned: { count: 1 },
      },
      ...empty.map((eid) => ({
        entity: { eid },
        face_import: {},
        photo_scanned: { count: 0 },
      })),
      { entity: { eid: mint() }, face_import: {} },
      {
        entity: { eid: face },
        face: { photo, box: { x: 0.1, y: 0.1, w: 0.2, h: 0.3 }, score: 1 },
        portrait: { artifact: photo },
      },
    ])
    equal(
      (await ask('face_index_photo', { photo, authorized: true })).status,
      400,
    )
    await set(true)
    equal(
      (await ask('face_index_photo', { photo, authorized: false })).status,
      400,
    )

    let direct = await ask('face_index_photo', { photo, authorized: true })
    equal(direct.status, 200, await direct.clone().text())
    let [single] = await query('.face_index_request.photo=' + photo)
    ok(single)
    await p.settled()
    for (let n = 1; n <= rounds; n++) {
      equal(attempts, n)
      let [waiting] = await query(line`.effect.target=${single.entity.eid}`)
      equal((waiting.effect as Comp).attempts, 0)
      equal(await query('.photo_indexed'), [])
      if (n == 1) p.evict(storeName(space, app))
      await time.advance(1999)
      equal(attempts, n)
      await time.advance(1)
      await p.settled()
    }
    equal(attempts, rounds + 1)
    equal(
      (await query(line`.face_index_request.photo=${photo} .completed`)).length,
      1,
    )
    equal((await query('.face_embedded'))[0].entity.eid, face)

    let bulk = await ask('face_index_photos')
    equal(bulk.status, 200, await bulk.clone().text())
    ok((await bulk.text()).includes(`${many} remaining at submission`))
    let [batch] = await query('.face_index_batch')
    ok(batch)
    await p.settled()
    await time.advance(1)
    await p.settled()
    equal(
      (await query(
        line`.face_index_request.batch=${batch.entity.eid} .completed`,
      )).length,
      many,
    )
    equal((await query('.face_index_batch .completed')).length, 1)
    equal((await query('.photo_indexed')).length, many + 1)
    equal(attempts, rounds + 1)

    let next = mint(), unaligned = mint()
    await apply([next, unaligned].map((eid) => ({
      entity: { eid },
      face: { photo, box: { x: 0.1, y: 0.1, w: 0.2, h: 0.3 }, score: 1 },
    })))
    let queued = await ask('face_embed', { face: next, authorized: true })
    equal(queued.status, 200, await queued.clone().text())
    let [job] = await query(line`.face_embed_request.face=${next}`)
    ok(job)
    ok((await queued.text()).includes(job.entity.eid))
    equal(embeds, 1)
    await p.settled()
    equal(embeds, 2)
    let [waiting] = await query(line`.effect.target=${job.entity.eid}`)
    equal((waiting.effect as Comp).attempts, 0)
    p.evict(storeName(space, app))
    await time.advance(1999)
    equal(embeds, 2)
    await time.advance(1)
    await p.settled()
    equal(embeds, 3)
    equal(
      (await query(line`.entity.eid=${job.entity.eid} .completed`)).length,
      1,
    )
    equal((await query(line`.entity.eid=${next} .face_embedded`)).length, 1)
    equal(
      (await query(line`.entity.eid=${unaligned} .face_embedded`)).length,
      0,
    )

    let unusable = await ask('face_embed', {
      face: unaligned,
      authorized: true,
    })
    equal(unusable.status, 200, await unusable.clone().text())
    let [answer] = await unusable.json()
    equal(answer.output.value, {
      face: unaligned,
      usable: false,
      reason: 'alignment',
    })
    let why = String(answer.content.body)
    ok(why.includes('usable facial landmarks'), why)
    ok(why.includes('Skip this face'), why)
    ok(why.includes('faces_set_aside'), why)

    let skip = await ask('face_embed', { face: unaligned, authorized: true })
    equal(skip.status, 200, await skip.clone().text())
    await p.settled()
    let [skipped] = await query(
      line`.face_embed_request.face=${unaligned} .completed ?content ?failed`,
    )
    equal(skipped.content, { body: why })
    equal(skipped.failed, undefined)
    equal(
      (await query(line`.entity.eid=${unaligned} .face_embedded`)).length,
      0,
    )
    equal(
      ['face_embed_work', 'face_index_work', 'face_index_expand'].filter((e) =>
        ran.has(e) != relayed
      ),
      [],
    )
  })
}
