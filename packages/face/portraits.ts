import { addressOf } from '@yaks/blob'
import { CROP_LIMIT } from './protocol.ts'

type Crop = { eid: string; jpeg: Uint8Array }
type Place = { artifact: string; batch: string; offset: number; bytes: number }
type Keep = (address: string, jpeg: Uint8Array) => Promise<void>

let pack = async (group: Crop[], size: number, keep: Keep) => {
  let body = new Uint8Array(size), offset = 0
  let places = group.map(({ eid, jpeg }) => {
    let at = offset
    body.set(jpeg, offset)
    offset += jpeg.length
    return { eid, jpeg, offset: at }
  })
  let batch = await addressOf(body)
  await keep(batch, body)
  return await Promise.all(places.map(async ({ eid, jpeg, offset }) =>
    [
      eid,
      { artifact: await addressOf(jpeg), batch, offset, bytes: jpeg.length },
    ] as const
  ))
}

/** Store each JPEG as a separately addressed range of a bounded object. */
export let portraits = async (
  crops: AsyncIterable<Crop>,
  keep: Keep,
): Promise<Map<string, Place>> => {
  let places = new Map<string, Place>()
  let group: Crop[] = [], size = 0
  let flush = async () => {
    for (let [eid, place] of await pack(group, size, keep)) {
      places.set(eid, place)
    }
    group = []
    size = 0
  }
  for await (let crop of crops) {
    if (group.length && size + crop.jpeg.length > CROP_LIMIT) await flush()
    group.push(crop)
    size += crop.jpeg.length
  }
  if (group.length) await flush()
  return places
}
