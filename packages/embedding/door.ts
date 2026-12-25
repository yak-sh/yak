// A store's queue (./queue.ts) over its door, for a host that asks the model
// where its key and its budget are.
import { type Go, posting } from '@yaks/tools/over'
import type { Batch, Queue } from './queue.ts'
import type { Made } from './sweep.ts'

let OWED = '/embeddings/owed'
let KEEP = '/embeddings/keep'
let RIDE = '/embeddings/ride'

type Sent = Omit<Made, 'vec'> & { vec: string | null }

let packed = (v: Float32Array) =>
  new Uint8Array(v.buffer, v.byteOffset, v.byteLength).toBase64()
let unpacked = (said: string) =>
  new Float32Array(Uint8Array.fromBase64(said).buffer)

/** Those paths, for a store to serve to requests it trusts and to nobody else
 * (@yaks/api `Options.trusted`). */
export let queueDoor = (
  queue: () => Queue,
): Record<string, (request: Request) => Promise<Response>> => ({
  [OWED]: async (request) => {
    let { model } = await request.json() as { model: string }
    return Response.json(await queue().owed(model))
  },
  [KEEP]: async (request) => {
    let { model, made } = await request.json() as {
      model: string
      made: Sent[]
    }
    return Response.json(
      await queue().keep(
        model,
        made.map((m) => ({
          ...m,
          vec: m.vec == null ? null : unpacked(m.vec),
        })),
      ),
    )
  },
  [RIDE]: async (request) => {
    let { outage } = await request.json() as Pick<Batch, 'outage'>
    await queue().ride(outage)
    return Response.json(null)
  },
})

/** The host's half: a store's queue over its door, which `go` reaches with
 * whatever makes the store trust this host. */
export let queueOver = (go: Go): Queue => {
  let post = posting(go)
  return {
    owed: (model) => post(OWED, { model }),
    keep: (model, made) =>
      post(KEEP, {
        model,
        made: made.map((m) => ({ ...m, vec: m.vec && packed(m.vec) })),
      }),
    ride: async (outage) => {
      await post(RIDE, { outage })
    },
  }
}
