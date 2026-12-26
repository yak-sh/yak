/** File snapshots and explicit image context: @yaks/blob artifacts, each an
 * entity named by its bytes' address, the bytes in the graph's byte store. */
import type { Bundle, Comp, Graph } from '@yaks/graph'
import { line } from '@yaks/query'
import { type Item, type Model, modelReads } from '@yaks/model'
import { type Tool, ToolError } from '@yaks/session'
import { CallError } from '@yaks/tools/errors'
import {
  artifactBytes,
  type Blobs,
  mediaTypeOf,
  mimeOf,
  sizeOf,
  useOf,
} from '@yaks/blob'
import { artifactStore } from '@yaks/blob/identify'
import { attachedTo } from '@yaks/blob/attachment'
import type { WorkspaceFile } from './session_machines.ts'

const MAX = 20 * 1024 * 1024
const VISION = ['image/png', 'image/jpeg', 'image/webp']

/** Supported vision formats with a stated size; SVG, GIF and malformed headers
 * are never image inputs. */
export let imageType = (b: Uint8Array): string | undefined => {
  let type = mediaTypeOf(b)
  return type && VISION.includes(type) && sizeOf(b) ? type : undefined
}

// The artifact this reader may see, absent once its entity is deleted.
let artifactOf = async (g: Graph, eid: string) => {
  let [row] = await g.read(line`.entity.eid=${eid}`)
  return row?.artifact as Comp | undefined
}

/** A registered artifact's bytes. Graph authorization is applied before
 * resolving an external address. */
export let registered = async (g: Graph, eid: string, blobs?: Blobs) =>
  bytesOf(await artifactOf(g, eid), blobs)

let bytesOf = async (a: Comp | undefined, blobs?: Blobs) => {
  if (
    !a || typeof a.address != 'string' || !/^[a-f0-9]{64}$/.test(a.address) ||
    typeof a.size != 'number' || a.size < 0 || a.size > MAX
  ) {
    throw new ToolError(
      'artifact',
      'Missing, unauthorized, or oversized artifact',
    )
  }
  if (!blobs) throw new ToolError('artifact', 'No artifact store here')
  let bytes: Uint8Array | undefined
  try {
    bytes = await artifactBytes(blobs, {
      address: a.address,
      media_type: String(a.media_type),
      size: a.size,
    })
  } catch {
    throw new ToolError('artifact', 'Artifact integrity check failed')
  }
  if (!bytes) throw new ToolError('artifact', 'Artifact bytes unavailable')
  return { bytes, mediaType: String(a.media_type), revision: a.address }
}

export let artifactTools = (
  g: Graph,
  opts: {
    artifacts?: Blobs
    machines?: {
      files(
        session: string,
        paths: string[],
        max: number,
      ): AsyncIterable<WorkspaceFile>
    }
  } = {},
): Tool[] => [
  {
    name: 'artifact_import',
    description:
      'Snapshot a file from the session machine into external artifact storage (maximum 20 MiB). Relative paths use this session’s cwd. Does not attach or send it to the model.',
    parameters: {
      type: 'object',
      properties: { path: { type: 'string' } },
      required: ['path'],
    },
    run: async (args, ctx) => {
      if (!ctx) throw new ToolError('artifact', 'Session context required')
      let path = String(args.path ?? '')
      if (!path) throw new ToolError('artifact', 'A file path is required')
      if (!opts.artifacts) {
        throw new ToolError('artifact', 'No artifact store here')
      }
      if (!opts.machines) {
        throw new ToolError('artifact', 'No workspace export binding here')
      }
      let bytes: Uint8Array | undefined
      try {
        for await (let file of opts.machines.files(ctx.session, [path], MAX)) {
          if (bytes) throw new ToolError('artifact', 'Expected one file')
          bytes = file.bytes
        }
      } catch (error) {
        if (error instanceof CallError) throw error
        throw new ToolError(
          'artifact',
          `Cannot export ${path} from session machine: ${
            error instanceof Error ? error.message : error
          }`,
        )
      }
      if (!bytes) {
        throw new ToolError('artifact', `No file exported for ${path}`)
      }
      let artifact = await artifactStore(opts.artifacts)(
        bytes,
        imageType(bytes) ?? mimeOf(path),
      )
      let eid = artifact.address
      // Its name rides on its use, as an upload's does, so what attaches the
      // file later (a letter) calls it what it was called here.
      await g.apply([{ entity: { eid }, artifact }, {
        entity: { eid: await useOf(eid) },
        attachment: {
          artifact: eid,
          media_type: artifact.media_type,
          name: path.split('/').pop()!,
        },
      }])
      return JSON.stringify({ artifact: eid, ...artifact })
    },
  },
  ...(['user', 'model'] as const).map((audience): Tool => ({
    name: audience == 'user' ? 'artifact_attach' : 'image_view',
    description: audience == 'user'
      ? 'Attach a registered artifact to this conversation for the user. Images may render inline; this does not send image pixels to the model.'
      : 'Inspect a registered PNG, JPEG or WebP artifact as vision input on the next model turn. Stores only the reference; never returns base64 text.',
    parameters: {
      type: 'object',
      properties: { artifact: { type: 'string' } },
      required: ['artifact'],
    },
    run: async (args, ctx) => {
      if (!ctx) throw new ToolError('artifact', 'Session context required')
      let eid = String(args.artifact ?? '')
      let { bytes, mediaType, revision } = await registered(
        g,
        eid,
        opts.artifacts,
      )
      if (audience == 'model' && imageType(bytes) != mediaType) {
        throw new ToolError('image', 'Unsupported or invalid image type')
      }
      // The existing call entry provides stable identity and ordering. Replays patch the same attachment.
      await g.apply([{
        entity: { eid: ctx.call.entity.eid },
        attachment: { artifact: eid, audience, revision },
        content: {
          body:
            (audience == 'model' ? 'Inspect image: ' : 'Attached artifact: ') +
            eid,
        },
      }])
      return JSON.stringify({
        artifact: eid,
        media_type: mediaType,
        size: bytes.length,
        audience,
      })
    },
  })),
]

/** Which of a conversation's files, by their sizes oldest first, a request
 * still shows within `max` bytes. One that would pass it sends the oldest away
 * until half is free, so the many after it move nothing: a file leaving changes
 * what earlier requests sent, and the provider's cache is written again from
 * there. The answer for a longer list differs only where a newer file passed
 * the limit.
 *
 * ```ts
 * import { showing } from './artifact_tools.ts'
 * showing([4, 4, 2], 10) // -> [true, true, true]
 * showing([4, 4, 2, 1], 10) // -> [false, false, true, true]
 * showing([4, 4, 2, 1, 6], 10) // -> [false, false, true, true, true]
 * showing([4, 11, 9], 10) // -> [false, false, true]
 * ```
 */
export let showing = (sizes: number[], max = MAX): boolean[] => {
  let from = 0, held = 0
  sizes.forEach((size, i) => {
    if (size > max) return
    held += size
    if (held <= max) return
    for (; from < i && held > max / 2; from++) {
      if (sizes[from] <= max) held -= sizes[from]
    }
  })
  return sizes.map((size, i) => i >= from && size <= max)
}

/** Add pixels only for successful inspection results in the request window.
 * Images are kept within 20 MiB, the oldest leaving first ({@link showing});
 * one that left is named without being loaded, so image history cannot stop a
 * session. A model that reads no image of its type (`current`, @yaks/model
 * `reads`) is also told the image is not shown, as is one whose image was
 * deleted after it was viewed. The transcript still names each image, and the
 * session goes on. */
export let imageContext = async (
  g: Graph,
  window: Bundle[],
  entries: Bundle[],
  blobs?: Blobs,
  current?: { model: Model; name: string },
): Promise<Map<string, Item[]>> => {
  let items = new Map<string, Item[]>()
  let byId = new Map(entries.map((b) => [b.entity.eid, b]))
  // Asked of the model's provider once, and only when an image is here.
  let reading: Promise<Record<string, number>> | undefined
  let reads = () =>
    current && (reading ??= modelReads(current.model, current.name))
  let fits: { entry: string; artifact: Comp; size: number; label: string }[] =
    []
  let tell = (entry: string, text: string) =>
    items.set(entry, [{ kind: 'user', from: 'the system', text }])
  for (let { entity: { eid: entry }, ...row } of window) {
    let result = row.result as Comp | undefined
    if (!result) continue
    let call = byId.get(String(result.call))
    let attachment = call?.attachment as Comp | undefined
    if (attachment?.audience != 'model') continue
    let eid = String(attachment.artifact)
    let label = 'Image requested by tool call ' +
      String((call?.call as Comp)?.id) + ': ' + eid
    let artifact = await artifactOf(g, eid)
    if (!artifact) {
      tell(
        entry,
        `${label}. It was there when you viewed it and has been ` +
          `deleted since, so it is not shown again here.`,
      )
      continue
    }
    if (attachment.revision != artifact.address) {
      throw new ToolError('image', 'Image reference changed since admission')
    }
    let size = Number(artifact.size)
    let type = String(artifact.media_type)
    let read = await reads()
    if (read && size > (read[type] ?? -1)) {
      tell(
        entry,
        `${label}, which is not shown here: this model reads no ` +
          `${type} of ${size} bytes.`,
      )
      continue
    }
    items.set(entry, [])
    fits.push({ entry, artifact, size, label })
  }
  let shown = showing(fits.map((f) => f.size))
  for (let [i, { entry, artifact, label }] of fits.entries()) {
    if (!shown[i]) {
      tell(
        entry,
        `${label}, which is not shown again here: newer images fill the ` +
          '20 MiB a request carries. View it again to see it.',
      )
      continue
    }
    let { bytes, mediaType } = await bytesOf(artifact, blobs)
    if (imageType(bytes) != mediaType) {
      throw new ToolError('image', 'Unsupported or invalid image type')
    }
    items.set(entry, [{ kind: 'image', bytes, mediaType, label }])
  }
  return items
}

// What an input's files are attached to: the item its words came in
// (@yaks/session/intake), else the input. A notice about an item brought none.
let carriers = (b: Bundle): string[] => {
  let item = !b.notice && (b.intake as Comp | undefined)?.item
  return [...typeof item == 'string' ? [item] : [], b.entity.eid]
}

/** The files a person sent with their words (@yaks/blob/attachment), shown
 * beside the input they came with: each as it is where the model reads its
 * type at its size (@yaks/model `reads`) and it is among those a request still
 * shows ({@link showing}), and otherwise named by its artifact, so the agent
 * knows it was sent. */
export let sentContext = async (
  g: Graph,
  window: Bundle[],
  current: { model: Model; name: string },
  blobs?: Blobs,
): Promise<Map<string, Item[]>> => {
  let items = new Map<string, Item[]>()
  let inputs = window.map((b) => b.entity.eid)
  let held = await attachedTo(g, window.flatMap(carriers))
  let sent = new Map(window.flatMap((b) => {
    let files = carriers(b).map((id) => held.get(id)).find(Boolean)
    return files ? [[b.entity.eid, files] as const] : []
  }))
  if (!sent.size) return items
  let reads = await modelReads(current.model, current.name)
  let readable = inputs.flatMap((input) => sent.get(input) ?? []).filter((f) =>
    (f.size ?? Infinity) <= (reads[f.media_type] ?? -1)
  )
  let shown = showing(readable.map((f) => f.size!))
  let shows = new Set(readable.filter((_, i) => shown[i]))
  for (let input of inputs) {
    let files = sent.get(input)
    if (!files) continue
    items.set(
      input,
      await Promise.all(files.map(async (file): Promise<Item> => {
        let named =
          `${file.name} (${file.media_type}, artifact ${file.address})`
        let bytes = blobs && shows.has(file)
          ? await artifactBytes(blobs, file).catch(() => undefined)
          : undefined
        if (!bytes) {
          return {
            kind: 'user',
            from: 'the system',
            text: `Attached: ${named}, which is not shown here.`,
          }
        }
        let label = 'Attached: ' + named
        return file.media_type.startsWith('image/')
          ? { kind: 'image', bytes, mediaType: file.media_type, label }
          : {
            kind: 'document',
            bytes,
            mediaType: file.media_type,
            label,
            filename: file.name,
          }
      })),
    )
  }
  return items
}
