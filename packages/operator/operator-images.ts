import type { ArtifactStore } from '@yaks/blob'
import { type Model, ModelError } from '@yaks/model'
import { imageMade, imageTool } from '@yaks/model/image'
import type { Told, Tool, ToolContext } from '@yaks/session'
import { refuse } from '@yaks/tools/arguments'
import { CallError } from '@yaks/tools/errors'
import { type File } from './operator-files.ts'
import { attachmentId } from '@yaks/platform/space-file'

type Pictures = {
  choices: { provider: string; models: string[] }[]
  model: (provider: string, store: ArtifactStore) => Model
  room: ArtifactStore['room']
  keep: (name: string, mime: string, bytes: Uint8Array) => Promise<File>
  show: (
    ctx: ToolContext | undefined,
    text: string,
    files: File[],
  ) => Promise<Told>
}

let THEIRS = ['bad_request', 'input', 'limit', 'space_full', 'unbound']
let EXT: Record<string, string> = { jpeg: 'jpg' }

/** The Operator's image tool. All models use the same file and billing doors
 * lent by the host. The first available model is the default. */
export let imageNew = (
  { choices, model, room, keep, show }: Pictures,
): Tool => {
  let models = choices.flatMap((choice) => choice.models)
  return {
    ...imageTool(models, {
      about:
        "It is kept in the space's files, shown to the person in the conversation and to you beside the result, and paid from the space's budget. Use this when someone asks for a picture. Make an app when they ask for one. library_add with the attachment id it gives puts the image in an app.",
      choosing:
        'A sunburst model is for detailed work, a flare model for fast iteration.',
    }),
    title: 'Make an image',
    makes: ['image'],
    step: { doing: 'Making an image…', done: 'Made an image', icon: 'image' },
    run: async (args, ctx) => {
      let choice = choices.find((c) =>
        c.models.includes(String(args.model ?? models[0]))
      )
      if (!choice) {
        throw refuse('input', `Make it with one of ${models.join(', ')}`)
      }
      let kept = new Map<string, File>()
      let store: ArtifactStore = Object.assign(
        async (bytes: Uint8Array, mime: string) => {
          let ext = mime.split('/')[1]
          let file = await keep(`image.${EXT[ext] ?? ext}`, mime, bytes).catch(
            (e) => {
              if (e instanceof CallError) {
                throw new ModelError(e.code, e.message)
              }
              throw e
            },
          )
          let address = attachmentId(file)
          kept.set(address, file)
          return { address, media_type: mime, size: bytes.byteLength }
        },
        { room },
      )
      let reply = await imageMade(model(choice.provider, store), models, args)
        .catch((e) => {
          if (e instanceof ModelError && THEIRS.includes(e.code)) {
            throw refuse(e.code, e.message)
          }
          throw e
        })
      let files = (reply.artifacts ?? []).map((a) => kept.get(a.address)!)
      let cost = reply.cost == null ? '' : ` for $${reply.cost.toFixed(4)}`
      return show(
        ctx,
        `Made the image${cost} with ${reply.model}, attachment ${
          files.map(attachmentId).join(', ')
        }. It is shown to the person in the conversation, and to you beside this.`,
        files,
      )
    },
  }
}
