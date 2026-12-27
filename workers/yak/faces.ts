// What yaks.app lends an app's face work (@yaks/face/app-store).
import { storeFaces } from '@yaks/face/store-faces'
import { directoryOf } from './directory.ts'
import type { Env } from './env.ts'
import { outside } from '@yaks/workerd/defects'
import { tabbed } from './model-spend.ts'
import { keptAt } from './uploads.ts'
import { appFaces } from '@yaks/face/app-store'
import { blobKey, signing } from '@yaks/serving/app-uploads'

export let faceStore = appFaces<Env>({
  upload: keptAt,
  photo: async (env, space, app, sha) => {
    let key = blobKey(space, app, sha)
    let photo = await env.BLOBS.head(key)
    return photo && { key, size: photo.size }
  },
  images: (env) => env.IMAGES,
  outside: (env) => outside(env.CLOCK),
  signer: signing,
  infer: (env) => env.ONNX && ((r) => env.ONNX!.fetch(r)),
  hold: (env, space, dollars, call, person) =>
    tabbed(
      env,
      space,
      (left) => left >= dollars ? { dollars } : null,
      call,
      { source: 'onnx', person },
    ),
})

/** An app's face work, run here for the store that owes it. */
export let { facesAt, facing } = storeFaces<Env>({
  store: faceStore,
  directory: (env) => directoryOf(env.STORE),
})
