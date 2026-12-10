// The Operator's own pictures: @yaks/model/image's `image_new`, made on a
// model config.ts `images` names, through the same door an app's store asks
// for generated media (@yaks/openai generations.ts, lent here as providers.ts
// lends the platform's), charged to the space's budget like any model call
// (meter.ts `accounted`). The image is kept as an Operator file in the
// space's files (operator-channels.ts `keepFile`) and attached beside the
// call that made it (`madeFiles`), so it is shown to the person and to the
// model beside the step that made it, listed among the person's files, and
// library_add puts it in an app. No app is made to hold it.
import { ModelError } from '@yaks/model'
import { imageMade, imageTool } from '@yaks/model/image'
import type { Tool } from '@yaks/session'
import { CallError } from '@yaks/tools/errors'
import { images, providing } from './config.ts'
import type { Space } from '@yaks/platform/directory-types'
import type { Env } from './env.ts'
import { accounted } from './meter.ts'
import { keepFile, madeFiles } from './operator-channels.ts'
import { attachmentId, type File } from '@yaks/platform/operator-files'
import type { OperatorStore } from '@yaks/platform/operator-store'
import { platform, served } from './providers.ts'
import { refuse } from '@yaks/tools/arguments'
import { mediaRoom } from './usage.ts'

// What a model refuses that the Operator can correct, or the space's budget
// or files can't hold: said back to it as a refusal. Anything else is a fault.
let THEIRS = ['bad_request', 'input', 'limit', 'space_full']

let EXT: Record<string, string> = { jpeg: 'jpg' }

/** The tool a space's Operator makes an image with, for `person`, whose work
 * its dollars are kept under. */
export let imageNew = (
  env: Env,
  space: Space,
  store: Pick<OperatorStore, 'g'>,
  person?: string,
): Tool => ({
  ...imageTool(images.models, {
    about:
      "It is kept in the space's files, shown to the person in the conversation and to you beside the result, and paid from the space's budget. Use this when someone asks for a picture; make an app only when they want one. library_add with the attachment id it gives puts the image in an app.",
    choosing:
      'A sunburst model is for detailed work, a flare model for fast iteration.',
  }),
  title: 'Make an image',
  step: { doing: 'Making an image…', done: 'Made an image', icon: 'image' },
  run: async (args, ctx) => {
    let kept = new Map<string, File>()
    let make = accounted(
      env,
      (dir) => dir.at(space.eid),
      served(env, () => ({
        ...platform(env),
        store: Object.assign(async (bytes: Uint8Array, mime: string) => {
          let ext = mime.split('/')[1]
          let file = await keepFile(
            env,
            space,
            `image.${EXT[ext] ?? ext}`,
            mime,
            new Uint8Array(bytes),
          ).catch((e) => {
            // Filled since room was asked: said to the model as it was.
            if (e instanceof CallError) throw new ModelError(e.code, e.message)
            throw e
          })
          kept.set(attachmentId(file), file)
          return {
            address: attachmentId(file),
            media_type: mime,
            size: bytes.byteLength,
          }
        }, { room: mediaRoom(env, space) }),
      }), providing)[images.provider],
      undefined,
      () => Promise.resolve({ person }),
      images.provider,
    )
    let reply = await imageMade(make, images.models, args).catch((e) => {
      if (e instanceof ModelError && THEIRS.includes(e.code)) {
        throw refuse(e.code, e.message)
      }
      throw e
    })
    let files = (reply.artifacts ?? []).map((a) => kept.get(a.address)!)
    let cost = reply.cost == null ? '' : ` for $${reply.cost.toFixed(4)}`
    return madeFiles(
      store,
      ctx,
      `Made the image${cost} with ${reply.model}, attachment ${
        files.map(attachmentId).join(', ')
      }. It is shown to the person in the conversation, and to you beside this.`,
      files,
    )
  },
})
