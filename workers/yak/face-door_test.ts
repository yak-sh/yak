// A store answers the kernel that runs its face work: who may, what they read
// with the index lent, and which vectors are kept.
import { facesOver } from '@yaks/face/door'
import { FACE_MODEL, VECTOR_BYTES } from '@yaks/face/protocol'
import { type Bundle, mint } from '@yaks/graph'
import { line } from '@yaks/query'
import { settingsRow } from '@yaks/dashboard/space-pages'
import { KERNEL, metaOf } from '@yaks/store/meta'
import { equal, test } from '@yaks/testing'
import { appStore } from './directory.ts'
import { consenting } from '@yaks/face/app-store'
import { graphOver } from '@yaks/store/store-graph'
import { seeded, signedPlatform as platform } from './testing.ts'
import { ADA, ADA_OWNS } from '../../packages/identity/testing.ts'
import { spaceApply } from './space-pages.ts'

let EVE = 'e0000000-0000-4000-8000-0000000000ee'

// The code or name of what `work` was refused with.
let refused = async (work: Promise<unknown>) => {
  try {
    await work
  } catch (error) {
    let { code, name } = error as Error & { code?: string }
    return code ?? name
  }
  return 'nothing'
}

test('a store judges, reads and keeps for relayed face work', async () => {
  await using p = platform()
  let { env } = p
  let { space, app, dir } = await seeded(env, 'private')
  let store = appStore(env.STORE, space, app, env)
  let over = (headers: Record<string, string>) =>
    facesOver((path, init) =>
      store.consume(
        path,
        async (r) => new Response(await r.text(), { status: r.status }),
        init,
        headers,
      )
    )
  let faces = over(KERNEL)
  let set = (faceRecognition: boolean) =>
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
      env,
      dir,
      { person: ADA, role: 'owner' },
      ADA,
      space.eid,
    )
  let call = (by: string): Bundle => ({
    entity: { eid: mint() },
    $actor: { by },
  })

  let ada = await faces.standing(call(ADA))
  equal(ada, { person: ADA, level: 'owner' })
  // The app's own workflow works as an editor.
  equal((await faces.standing(call(app.eid))).level, 'editor')
  equal(await refused(faces.standing(call(EVE))), 'access')

  let photo = 'ab'.repeat(32), a = mint(), b = mint()
  await graphOver(metaOf(store, KERNEL)).apply([
    { entity: { eid: photo }, photo_scanned: { count: 2 } },
    ...[a, b].map((eid) => ({
      entity: { eid },
      face: { photo, box: { x: 0.1, y: 0.1, w: 0.2, h: 0.3 }, score: 1 },
      face_embedded: { model: FACE_MODEL },
    })),
  ])
  let vector = new Float32Array(VECTOR_BYTES / 4)
  vector[0] = 1
  let consent = consenting(dir, space)
  equal(
    await refused(faces.keep('never given', new Map([[a, vector]]))),
    'disabled',
  )
  await set(true)
  let accepted = (await consent())!
  equal(await faces.has([a, b]), new Set())
  equal(
    await faces.keep(accepted, new Map([[a, vector], [b, vector]])),
    new Set([a, b]),
  )
  equal(await faces.has([a, b, mint()]), new Set([a, b]))

  // `.near` ranks by the vectors just kept.
  let near = await faces.read(line`.near=${a} .order=similar .face`, ada)
  equal(near.map((row) => row.entity.eid).includes(b), true)
  let [row] = await faces.get([a], ['face'], ada)
  equal((row.face as { photo: string }).photo, photo)

  await set(false)
  equal(
    await refused(faces.keep(accepted, new Map([[a, vector]]))),
    'disabled',
  )

  // Only the kernel has these paths.
  let page = over(ADA_OWNS)
  equal(await refused(page.standing(call(ADA))) != 'nothing', true)
  equal(await refused(page.has([a])) != 'nothing', true)
})
