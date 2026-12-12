import type { Bucket } from './object.ts'

// These doors pass bytes, not HTTP metadata.
let stream = (bytes: Uint8Array) =>
  new ReadableStream<Uint8Array>({
    start(controller) {
      controller.enqueue(bytes)
      controller.close()
    },
  })

/** A bucket in this process's memory, its objects in `held`, each landing a
 * tick after the one before. */
export let memoryBucket = (): {
  bucket: Bucket
  held: Map<string, Uint8Array>
} => {
  let held = new Map<string, Uint8Array>()
  let at = new Map<string, number>()
  let clock = 0
  let now = <T>(v: T) => Promise.resolve(v)
  let bucket: Bucket = {
    head: (key) =>
      now(held.has(key) ? { size: held.get(key)!.length, etag: 'v' } : null),
    get: (key, options) => {
      let bytes = held.get(key)
      if (!bytes) return now(null)
      let from = options?.range.offset ?? 0
      let part = bytes.slice(
        from,
        options ? from + options.range.length : undefined,
      )
      return now({
        size: bytes.length,
        etag: 'v',
        body: stream(part),
        arrayBuffer: () => now(part.buffer),
      })
    },
    put: async (key, value, opts) => {
      if (opts?.onlyIf.get('if-none-match') == '*' && held.has(key)) return null
      held.set(
        key,
        value instanceof ReadableStream
          ? new Uint8Array(await new Response(value).arrayBuffer())
          : new Uint8Array(value as Uint8Array),
      )
      return at.set(key, ++clock)
    },
    delete: (keys) => now([keys].flat().forEach((key) => held.delete(key))),
    list: ({ prefix }) =>
      now({
        truncated: false,
        objects: [...held].filter(([key]) => key.startsWith(prefix))
          .map(([key, bytes]) => ({
            key,
            size: bytes.length,
            uploaded: new Date(at.get(key)!),
          })),
      }),
  }
  return { bucket, held }
}
