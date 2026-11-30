import { inflateSync } from 'node:zlib'
import { hex, type Kind, oid } from './oid.ts'
import type { Obj } from './pack.ts'
import { sha1 } from './sha1.ts'

export let PACK_LIMIT = 24 * 1024 * 1024
let EXPANDED = 48 * 1024 * 1024
let COUNT = 20_000

export class BadPush extends Error {}

let bad = (reason: string): never => {
  throw new BadPush(reason)
}

let reader = (input: Uint8Array, start = 0) => {
  let at = start
  let take = (n: number) => {
    if (n > input.length - at) bad('truncated pack data')
    let bytes = input.subarray(at, at += n)
    return bytes
  }
  let byte = () => take(1)[0]
  let size = (first = byte(), low = 7) => {
    let number = first & (2 ** low - 1)
    let shift = low
    while (first & 128) {
      first = byte()
      number += (first & 127) * 2 ** shift
      shift += 7
      if (shift > 32 || number > EXPANDED) bad('object exceeds pack limit')
    }
    return number
  }
  let offset = () => {
    let next = byte()
    let distance = next & 127
    while (next & 128) {
      next = byte()
      distance = (distance + 1) * 128 + (next & 127)
      if (distance > input.length) bad('invalid delta offset')
    }
    return distance
  }
  return { at: () => at, take, byte, size, offset }
}

let copied = (byte: () => number, command: number) => {
  let offset = 0
  let length = 0
  for (let i = 0; i < 4; i++) {
    if (command & (1 << i)) offset += byte() * 2 ** (8 * i)
  }
  for (let i = 0; i < 3; i++) {
    if (command & (16 << i)) length += byte() * 2 ** (8 * i)
  }
  return { offset, length: length || 0x10000 }
}

let delta = (base: Uint8Array, steps: Uint8Array, budget: number) => {
  let r = reader(steps)
  if (r.size() != base.length) bad('delta base size differs')
  let size = r.size()
  if (size > budget) bad('expanded pack exceeds size limit')
  let out = new Uint8Array(size)
  let at = 0
  while (r.at() < steps.length) {
    let command = r.byte()
    if (!command) bad('invalid delta instruction')
    let span
    if (command & 128) {
      let { offset, length } = copied(r.byte, command)
      if (offset + length > base.length) bad('delta copy exceeds base')
      span = base.subarray(offset, offset + length)
    } else span = r.take(command)
    if (at + span.length > size) bad('delta exceeds object size')
    out.set(span, at)
    at += span.length
  }
  if (at != size) bad('delta did not fill object')
  return out
}

type Entry = {
  offset: number
  bytes: Uint8Array
  base?: number | string
  type?: Kind
}

let KINDS: (Kind | undefined)[] = [
  undefined,
  'commit',
  'tree',
  'blob',
  'tag',
]

let inflated = (input: Uint8Array, size: number) => {
  try {
    return inflateSync(input, {
      info: true,
      maxOutputLength: size || 1,
    }) as unknown as {
      buffer: Uint8Array
      engine: { bytesWritten: number }
    }
  } catch {
    return bad('invalid compressed pack object')
  }
}

let entries = (input: Uint8Array): Entry[] => {
  if (input.length > PACK_LIMIT) bad('pack exceeds size limit')
  if (input.length < 32 || hex(input.subarray(0, 4)) != '5041434b') {
    bad('missing pack header')
  }
  let data = input.subarray(0, -20)
  let sum = sha1()
  sum.update(data)
  if (hex(sum.digest()) != hex(input.subarray(-20))) {
    bad('pack checksum differs')
  }
  let view = new DataView(data.buffer, data.byteOffset, data.length)
  if (![2, 3].includes(view.getUint32(4))) bad('unsupported pack version')
  let count = view.getUint32(8)
  if (count > COUNT) bad('pack has too many objects')
  let r = reader(data, 12)
  let expanded = 0
  let all: Entry[] = []
  for (let i = 0; i < count; i++) {
    let offset = r.at()
    let first = r.byte()
    let size = r.size(first, 4)
    let code = (first >> 4) & 7
    let type = KINDS[code]
    let base = code == 6
      ? offset - r.offset()
      : code == 7
      ? hex(r.take(20))
      : undefined
    if (!type && base == null) bad('unknown pack object type')
    expanded += size
    if (expanded > EXPANDED) bad('expanded pack exceeds size limit')
    let { buffer, engine } = inflated(data.subarray(r.at()), size)
    if (buffer.length != size || !engine.bytesWritten) {
      bad('pack object size differs')
    }
    r.take(engine.bytesWritten)
    all.push({ offset, bytes: buffer, type, base })
  }
  if (r.at() != data.length) bad('trailing pack data')
  return all
}

export type ReadObject = (id: string) => Promise<Obj | undefined>

/** Decode Git's whole objects and deltas, using the repository for thin-pack bases. */
export let unpack = async (input: Uint8Array, read: ReadObject) => {
  let all = entries(input)
  let known = new Map<string, Obj>()
  let pending = new Map<string | number, Entry[]>()
  let looked = new Set<string>()
  let queue: { entry: Entry; base?: Obj }[] = []
  let expanded = all.reduce((n, e) => n + e.bytes.length, 0)
  for (let entry of all) {
    if (entry.base == null) queue.push({ entry })
    else {
      let waiting = pending.get(entry.base) ?? []
      waiting.push(entry)
      pending.set(entry.base, waiting)
    }
  }
  let resolved = (base: Obj, key: string | number) => {
    for (let entry of pending.get(key) ?? []) queue.push({ entry, base })
    pending.delete(key)
  }
  while (queue.length || pending.size) {
    if (!queue.length) {
      let bases = [...pending.keys()].filter((key): key is string =>
        typeof key == 'string'
      )
      let base
      for (let key of bases) {
        if (looked.has(key)) continue
        looked.add(key)
        base = await read(key)
        if (base) {
          resolved(base, key)
          break
        }
      }
      if (!base) bad('missing delta base')
    }
    for (let i = 0; i < queue.length; i++) {
      let { entry, base } = queue[i]
      let bytes = base
        ? delta(base.bytes, entry.bytes, EXPANDED - expanded)
        : entry.bytes
      if (base) expanded += bytes.length
      let obj = { type: base?.type ?? entry.type!, bytes }
      let id = await oid(obj.type, bytes)
      known.set(id, obj)
      resolved(obj, entry.offset)
      resolved(obj, id)
    }
    queue.length = 0
  }
  return known
}
