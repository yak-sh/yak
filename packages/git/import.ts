import { lanes } from '@yaks/fp'
import { sha256 } from '@yaks/graph/sha256'
import { commitParts } from './commit.ts'
import { type Carried, names } from './index.ts'
import { type Kind, type Oids } from './oid.ts'
import type { Obj } from './pack.ts'
import { preparing, type Repo } from './refs.ts'
import { DIR, treeEntries } from './tree.ts'
import { BadPush } from './unpack.ts'

let links = (obj: Obj): [string, Kind][] => {
  try {
    if (obj.type == 'commit') {
      let { tree, parents } = commitParts(obj.bytes)
      return [
        [tree, 'tree'],
        ...parents.map((oid): [string, Kind] => [oid, 'commit']),
      ]
    }
    if (obj.type == 'tree') {
      let entries = treeEntries(obj.bytes)
      let named = new Set<string>()
      for (let { name, mode } of entries) {
        if (
          /[/\\]/.test(name) ||
          Array.from(name).some((char) =>
            char.charCodeAt(0) < 32 || char.charCodeAt(0) == 127
          ) ||
          ['.', '..', '.git'].includes(name.toLowerCase()) ||
          named.has(name) || ![DIR, '100644', '100755'].includes(mode)
        ) {
          throw new BadPush(`unsupported tree entry ${name} (${mode})`)
        }
        named.add(name)
      }
      return entries.map((e) => [e.oid, e.mode == DIR ? 'tree' : 'blob'])
    }
    return []
  } catch (error) {
    if (error instanceof BadPush) throw error
    throw new BadPush(`invalid ${obj.type} body`)
  }
}

/** Keep the new objects reachable from the pushed tip, bottom up. `kind`
 * checks repository-local objects the pack omitted. Returns incoming files
 * by their content address for callers that also publish the snapshot. */
export let importPush = async (
  repo: Pick<Repo, 'objects' | 'bytes'>,
  tip: string,
  pushed: Map<string, Obj>,
  kind: (id: string) => Promise<Kind | undefined>,
): Promise<Map<string, Uint8Array<ArrayBuffer>>> => {
  let done = new Map<string, Kind>()
  let seen = new Set<string>()
  let ordered: string[] = []
  let retained = new Map<string, Kind>()
  let stack: { oid: string; type: Kind; close?: true }[] = [{
    oid: tip,
    type: 'commit',
  }]
  while (stack.length) {
    let { oid, type, close } = stack.pop()!
    if (close) {
      seen.delete(oid)
      done.set(oid, type)
      ordered.push(oid)
      continue
    }
    let previous = done.get(oid)
    if (previous) {
      if (previous != type) {
        throw new BadPush(`unexpected object type at ${oid}`)
      }
      continue
    }
    if (seen.has(oid)) throw new BadPush('cyclic object links')
    let object = pushed.get(oid)
    if (!object) {
      retained.set(oid, type)
      done.set(oid, type)
      continue
    }
    if (object.type != type) throw new BadPush(`expected ${type} ${oid}`)
    seen.add(oid)
    stack.push({ oid, type, close: true })
    for (let [oid, type] of links(object).reverse()) stack.push({ oid, type })
  }
  // The objects the push names without carrying are checked while their
  // other ids are read: neither waits on the other.
  let [known] = await Promise.all([
    names(repo.objects, [...retained.keys()]),
    lanes(6)([...retained], async ([id, type]) => {
      if (await kind(id) != type) {
        throw new BadPush(`missing ${type} ${id}`)
      }
    }),
  ])
  let ids = new Map<string, Oids>()
  for (let [id, oid256] of known) ids.set(id, { oid: id, oid256 })
  await preparing(repo, async (git) => {
    for (let id of ordered) ids.set(id, await git.receive(pushed.get(id)!, ids))
  })
  return carriedOf(pushed).bytes
}

let bodyOf = (bytes: Uint8Array): Uint8Array<ArrayBuffer> =>
  bytes.buffer instanceof ArrayBuffer
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength)
    : Uint8Array.from(bytes)

/** A push's objects in hand, as @yaks/git/index `listTrees` reads them before
 * they are stored: each blob's address (the SHA-256 its bytes are kept under)
 * by its id, and its bytes by that address. */
export let carriedOf = (
  pushed: ReadonlyMap<string, Obj>,
): Carried & { bytes: Map<string, Uint8Array<ArrayBuffer>> } => {
  let addresses = new Map<string, string>()
  let bytes = new Map<string, Uint8Array<ArrayBuffer>>()
  for (let [id, { type, bytes: raw }] of pushed) {
    if (type != 'blob') continue
    let body = bodyOf(raw)
    let address = sha256(body)
    addresses.set(id, address)
    bytes.set(address, body)
  }
  return { objects: pushed, addresses, bytes }
}
