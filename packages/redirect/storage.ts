// A Cloud Storage object, replaced atomically without a shared temporary file.
import { identified } from './google.ts'
import type { Ports } from './mod.ts'

type Copy = Pick<Ports, 'read' | 'keep'>

/** A private Cloud Storage copy, using the runtime's service identity. */
export let objectCopy = (
  bucket: string,
  object: string,
  send = fetch,
): Copy => {
  let base = `https://storage.googleapis.com`
  let path = `/storage/v1/b/${encodeURIComponent(bucket)}/o`
  let name = encodeURIComponent(object)
  let request = identified(send)
  return {
    read: async () => {
      let r = await request(`${base}${path}/${name}?alt=media`)
      if (r.ok) return await r.json()
      await r.body?.cancel()
      if (r.status != 404) {
        throw new Error(`redirect: reading the copy answered ${r.status}`)
      }
    },
    keep: async (names) => {
      let r = await request(
        `${base}/upload${path}?uploadType=media&name=${name}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(names),
        },
      )
      await r.body?.cancel()
      if (!r.ok) {
        throw new Error(`redirect: saving the copy answered ${r.status}`)
      }
    },
  }
}
