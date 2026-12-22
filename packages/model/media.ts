// A generated-media receipt survives delivery failure. Hosts keep these records
// in private storage: provider responses can contain temporary URL credentials.
import { fromBase64 } from '@yaks/fp'
import { ModelError, type Reply, type Request } from './mod.ts'
import {
  addressOf,
  type ArtifactStore,
  type Blobs,
  decode,
  encode,
  keep,
  matchesMediaType,
} from '@yaks/blob'

/** Private delivery metadata, attributed to the original model request. */
export type MediaReceipt = {
  call: string
  id: string
  model: string
  /** The adapter that owns delivery; absent on legacy Workers AI receipts. */
  provider?: string
  input: unknown
  response: unknown
  /** False retains partial output without authorizing delivery. */
  complete?: boolean
  cost?: number
  costReported?: boolean
  reply?: Reply
}

/** The host's durable private store; never a transcript or a public blob. */
export type MediaReceipts = {
  read: (call: string) => Promise<MediaReceipt | undefined>
  save: (receipt: MediaReceipt) => Promise<void>
}

/** A private receipt pointer, or an inline receipt written by an older host. */
export type MediaRecord = Partial<MediaReceipt> & { payload?: string }

/** Checkpoint before any download, storage, cancellation or delivery work. */
export let receivedMedia = async (
  req: Request,
  receipt: MediaReceipt,
  store?: MediaReceipts,
): Promise<void> => {
  await store?.save(receipt)
  await req.onReceipt?.(receipt)
  if (receipt.complete !== false) await req.onMedia?.(receipt)
}

/** Delivery only. There is deliberately no generation callback at this door. */
export let recoveredMedia = async (
  call: string,
  store: MediaReceipts | undefined,
  deliver: (receipt: MediaReceipt) => Promise<Reply>,
): Promise<Reply> => {
  let receipt = await store?.read(call)
  if (!receipt) {
    throw new ModelError(
      'media_missing',
      'No answer was saved for this call: it was cut off before one arrived',
    )
  }
  if (receipt.complete === false) {
    throw new ModelError(
      'media_incomplete',
      'Private media receipt is incomplete',
    )
  }
  if (receipt.reply) return receipt.reply
  let reply = await deliver(receipt)
  await store!.save({ ...receipt, reply })
  return reply
}

/** Adapt the existing private-record interface without knowing its storage. */
export let mediaReceipts = (
  records: {
    read: (call: string) => Promise<MediaRecord | undefined>
    update: <T>(
      call: string,
      fn: (record: MediaRecord) => Promise<T>,
    ) => Promise<T>
  },
  blobs?: Blobs,
): MediaReceipts => {
  let read = async (call: string): Promise<MediaReceipt | undefined> => {
    let record = await records.read(call)
    if (record?.call != call || !record.id || !record.model) return
    if (record.payload === undefined) return record as MediaReceipt
    let bytes = await blobs?.get(record.payload)
    if (!bytes || await addressOf(bytes) != record.payload) {
      throw new ModelError(
        'media_receipt',
        'Private media receipt payload is missing or corrupt',
      )
    }
    let receipt = JSON.parse(decode(bytes)) as MediaReceipt
    if (
      receipt.call != call || receipt.id != record.id ||
      receipt.model != record.model
    ) {
      throw new ModelError(
        'media_receipt',
        'Private media receipt payload does not match its record',
      )
    }
    return receipt
  }
  return {
    read,
    save: async (receipt) => {
      let value = JSON.stringify(receipt)
      let stored: MediaRecord = { ...receipt }
      if (blobs) {
        let bytes = encode(value)
        let payload = await addressOf(bytes)
        await keep(blobs, payload, bytes)
        stored = {
          call: receipt.call,
          id: receipt.id,
          model: receipt.model,
          payload,
        }
      }
      await records.update(receipt.call, (record) => {
        if (record.id && record.id != receipt.id) {
          throw new ModelError(
            'media_receipt',
            'This call already has a recording',
          )
        }
        for (let key of Object.keys(record)) {
          delete record[key as keyof MediaRecord]
        }
        Object.assign(record, stored)
        return Promise.resolve()
      })
      let saved = await read(receipt.call)
      if (JSON.stringify(saved) != value) {
        throw new ModelError(
          'media_receipt',
          'Private media receipt was not saved',
        )
      }
    },
  }
}

export type MediaStore = {
  store: ArtifactStore
  maxBytes?: number
}

/** Refuses, as the store says, when it has no room for media: asked by a
 * model that makes bytes before its paid call. */
export let mediaRoom = async (options?: MediaStore): Promise<void> => {
  await options?.store.room?.()
}

/** Store one complete base64 media value, returning only its address and type. */
export let generatedMedia = async (
  data: unknown,
  mediaType: string,
  call: string,
  options?: MediaStore,
): Promise<NonNullable<Reply['artifacts']>[number]> => {
  if (!options) {
    throw new ModelError(
      'media_storage',
      'Media output requires artifact storage',
    )
  }
  let max = options.maxBytes ?? 64 * 1024 * 1024
  if (!Number.isSafeInteger(max) || max < 1) {
    throw new ModelError('media_limit', 'Invalid media size limit')
  }
  if (
    typeof data != 'string' || !data.length ||
    data.length > Math.ceil(max / 3) * 4 ||
    data.length % 4 != 0 || /[^A-Za-z0-9+/=]/.test(data) ||
    /=/.test(data.slice(0, -2)) ||
    (data.at(-2) == '=' && data.at(-1) != '=')
  ) {
    throw new ModelError('media_payload', 'Invalid or oversized media payload')
  }
  let bytes: Uint8Array
  try {
    bytes = fromBase64(data)
  } catch {
    throw new ModelError('media_payload', 'Invalid media encoding')
  }
  return await generatedBytes(bytes, mediaType, call, options)
}

/** Store bytes from a provider that answers with a binary body. */
export let generatedBytes = async (
  bytes: Uint8Array,
  mediaType: string,
  call: string,
  options?: MediaStore,
): Promise<NonNullable<Reply['artifacts']>[number]> => {
  if (!options) {
    throw new ModelError(
      'media_storage',
      'Media output requires artifact storage',
    )
  }
  let max = options.maxBytes ?? 64 * 1024 * 1024
  if (!Number.isSafeInteger(max) || max < 1) {
    throw new ModelError('media_limit', 'Invalid media size limit')
  }
  if (bytes.length > max) {
    throw new ModelError('media_payload', 'Media exceeds configured size limit')
  }
  if (!matchesMediaType(bytes, mediaType)) {
    throw new ModelError(
      'media_format',
      'Media signature does not match format',
    )
  }
  if (!call) throw new ModelError('media_call', 'Media output has no call ID')
  try {
    return { ...await options.store(bytes, mediaType), call }
  } catch (error) {
    // A store's own refusal, such as having no room, is said as it is.
    if (error instanceof ModelError) throw error
    // Any other failure rides as the cause, so a report says what went wrong.
    throw new ModelError(
      'media_storage',
      'Could not persist generated media',
      undefined,
      undefined,
      { cause: error },
    )
  }
}
