// What an app's face work reaches outside its rows: its uploads, the inference
// service and the budget that pays for it, each lent by the host. The app's
// store and the worker that runs its face effects each make one, with the
// caller judged and the index lent by the store.
import { photoThumbnail } from '@yaks/blob/blob-images'
import { faceInput } from '@yaks/blob/face-input'
import { IMAGE_INPUT_LIMIT } from '@yaks/blob/transform'
import { roomFor, Untaken, type Upload } from '@yaks/blob/upload'
import type { Bundle, Comp, Graph, ReadOpts } from '@yaks/graph'
import { ModelError } from '@yaks/model'
import type { Directory } from '@yaks/platform/directory-client'
import type { App, Space } from '@yaks/platform/directory-types'
import { appUrl, type Host } from '@yaks/platform/host'
import { line } from '@yaks/query'
import { CallError } from '@yaks/tools/errors'
import type { Standing } from './door.ts'
import { type Consent, paid, RECOGNITION_TERMS } from './host.ts'
import type { Access } from './tools.ts'

/** What an app's face tools work over. */
export type AppFaceStore = Awaited<ReturnType<Access>>

/** Whose faces, and for which call. */
export type AppFaces<E> = {
  env: E
  space: Space
  app: App
  call: Bundle
  graph: Pick<Graph, 'read'>
  person: Standing['person']
  consent: Consent
  recognition: AppFaceStore['recognition']
  read: ReadOpts
}

/** What a host lends an app's face work. */
export type FaceHost<E> = {
  /** the app's uploads */
  upload: (env: E, space: Space, app: App) => Upload
  /** where an uploaded photo is kept, and its size; null when it is not */
  photo: (
    env: E,
    space: Space,
    app: App,
    sha: string,
  ) => Promise<{ key: string; size: number } | null>
  /** the image codec */
  images: (env: E) => Parameters<typeof photoThumbnail>[1]
  /** what a call to that codec is made with */
  outside?: (env: E) => Parameters<typeof photoThumbnail>[2]
  /** what signs a photo's address for the inference service */
  signer: (env: E) => Parameters<typeof faceInput>[5]
  /** the inference service; undefined where none is bound */
  infer: (env: E) => Parameters<typeof paid>[0]
  /** `dollars` of the space's budget held for a call, refused with a
   * `ModelError` of `limit` when it has less */
  hold: (
    env: E,
    space: Space,
    dollars: number,
    call: string,
    person?: string,
  ) => ReturnType<Parameters<typeof paid>[2]>
}

/** The space's consent to face recognition, as it stands when asked. */
export let consenting =
  (dir: Pick<Directory, 'recognition'>, space: Space): Consent => async () => {
    let setting = await dir.recognition(space.eid)
    if (setting?.terms == RECOGNITION_TERMS) {
      return JSON.stringify([setting.by, setting.at])
    }
  }

/** The faces of an app, for the caller of a call, over what `host` lends. */
export let appFaces =
  <E extends Host>(host: FaceHost<E>): (of: AppFaces<E>) => AppFaceStore =>
  ({ env, space, app, call, graph, person, consent, recognition, read }) => {
    let upload = host.upload(env, space, app)
    return {
      app: app.eid,
      person: person && person != app.eid ? person : undefined,
      recognition,
      read,
      photo: async (eid) => {
        return await host.photo(env, space, app, eid)
      },
      open: (eid) => upload.store.open!(eid),
      thumbnail: async (photo) =>
        await photoThumbnail(
          await upload.store.open!(photo),
          host.images(env),
          host.outside?.(env),
        ),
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
          host.signer(env),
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
      photos: paid(host.infer(env), consent, (
        dollars,
      ) =>
        host.hold(env, space, dollars, call.entity.eid, person ?? undefined)
          .catch((error) => {
            if (error instanceof ModelError && error.code == 'limit') {
              throw new CallError('limit', error.message)
            }
            throw error
          })),
    }
  }
