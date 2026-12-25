// What an app's face work reaches outside its rows: its uploads, the inference
// service and the budget that pays for it. The app's store and the kernel that
// runs its face effects (./app-relay.ts) each make one, with the caller judged
// and the index lent by the store.
import { photoThumbnail } from '@yaks/blob/blob-images'
import { faceInput } from '@yaks/blob/face-input'
import { IMAGE_INPUT_LIMIT } from '@yaks/blob/transform'
import { roomFor, Untaken } from '@yaks/blob/upload'
import { type Consent, paid } from '@yaks/face/host'
import type { Standing } from '@yaks/face/door'
import type { Access } from '@yaks/face/tools'
import type { Bundle, Comp, Graph, ReadOpts } from '@yaks/graph'
import { ModelError } from '@yaks/model'
import type { App, Space } from '@yaks/platform/directory-types'
import { RECOGNITION_TERMS } from '@yaks/dashboard/space-pages'
import { line } from '@yaks/query'
import { CallError } from '@yaks/tools/errors'
import { url as appUrl } from './directory.ts'
import type { Directory } from './directory.ts'
import type { Env } from './env.ts'
import { tabbed } from './model-spend.ts'
import { keptAt } from './uploads.ts'
import { blobKey, signing } from '@yaks/serving/app-uploads'

type FaceStore = Awaited<ReturnType<Access>>

/** The space's consent to face recognition, as it stands when asked. */
export let consenting =
  (dir: Pick<Directory, 'recognition'>, space: Space): Consent => async () => {
    let setting = await dir.recognition(space.eid)
    if (setting?.terms == RECOGNITION_TERMS) {
      return JSON.stringify([setting.by, setting.at])
    }
  }

/** The faces of `app`, for the caller of `call`. */
export let faceStore = (
  { env, space, app, call, graph, person, consent, recognition, read }: {
    env: Env
    space: Space
    app: App
    call: Bundle
    graph: Pick<Graph, 'read'>
    person: Standing['person']
    consent: Consent
    recognition: FaceStore['recognition']
    read: ReadOpts
  },
): FaceStore => {
  let upload = keptAt(env, space, app)
  return {
    app: app.eid,
    person: person && person != app.eid ? person : undefined,
    recognition,
    read,
    photo: async (eid) => {
      let key = blobKey(space, app, eid)
      let photo = await env.BLOBS.head(key)
      return photo && { key, size: photo.size }
    },
    open: (eid) => upload.store.open!(eid),
    thumbnail: async (photo) =>
      await photoThumbnail(await upload.store.open!(photo), env.IMAGES),
    prepare: async (sha, size, mime) => {
      if (size <= IMAGE_INPUT_LIMIT) return
      let [use] = mime
        ? []
        : await graph.read(line`.attachment.blob=${sha} .limit=1`)
      let type = mime ?? (use?.attachment as Comp | undefined)?.mime
      return await faceInput(
        new URL('api/blob/' + sha, appUrl(space, app, env)),
        app.eid,
        sha,
        size,
        typeof type == 'string' ? type : undefined,
        signing(env),
      )
    },
    keep: async (address, bytes) => {
      try {
        await roomFor(upload, address, bytes.byteLength)
      } catch (error) {
        if (error instanceof Untaken) {
          throw new CallError(error.code, error.message)
        }
        throw error
      }
      await upload.store.put(address, bytes)
    },
    photos: paid(env.ONNX && ((r) => env.ONNX!.fetch(r)), consent, (
      dollars,
    ) =>
      tabbed(
        env,
        space,
        (left) => left >= dollars ? { dollars } : null,
        call.entity.eid,
        { source: 'onnx', person: person ?? undefined },
      ).catch((error) => {
        if (error instanceof ModelError && error.code == 'limit') {
          throw new CallError('limit', error.message)
        }
        throw error
      })),
  }
}
