// An immutable radix index. A refresh loads and replaces only the leaves its
// frontier touches. Old roots still describe the exact packs they were read with.
import { ObjectChanged, type Objects } from '@yaks/blob'
import type { Catalog, Membership } from './objects.ts'

type Links = [string, string[]][]
type Node = { entries: Links } | { children: Record<string, string> }

let LEAF = 512
let encode = new TextEncoder()
let decode = new TextDecoder()

let groups = <T>(items: T[], digit: (item: T) => string) => {
  let by: Record<string, T[]> = {}
  for (let item of items) (by[digit(item)] ??= []).push(item)
  return Object.entries(by)
}

export let packIndex = (bucket: Objects, prefix: string) => {
  let kept = new Map<string, Promise<Node>>()
  let read = (id: string) => {
    let node = kept.get(id)
    if (!node) {
      node = bucket.read(prefix + id).then((bytes): Node => {
        if (!bytes) throw new ObjectChanged(prefix + id)
        return JSON.parse(decode.decode(bytes))
      })
      kept.set(id, node)
    }
    return node
  }

  let membership = (root: string): Membership => async (oids) => {
    let found = new Set<string>()
    let visit = async (
      id: string,
      at: number,
      names: string[],
    ): Promise<void> => {
      if (!names.length) return
      let node = await read(id)
      if ('entries' in node) {
        let present = new Map(node.entries)
        for (let oid of names) {
          if (present.has(oid)) found.add(oid)
        }
        return
      }
      await Promise.all(
        groups(names, (oid) => oid[at]).map(([digit, names]) => {
          let child = node.children[digit]
          return child && visit(child, at + 1, names)
        }),
      )
    }
    await visit(root, 0, oids)
    return found
  }

  let write = async (build: string, links: Catalog, root?: string) => {
    let grow = async (
      path: string,
      adds: Links,
      id?: string,
    ): Promise<string> => {
      let node = id ? await read(id) : { entries: [] }
      let at = path.length
      if ('entries' in node) {
        let entries = [...new Map([...node.entries, ...adds])]
        node = entries.length <= LEAF ? { entries } : {
          children: {},
        }
        adds = entries
      }
      if ('children' in node) {
        let children = { ...node.children }
        for (let [digit, entries] of groups(adds, ([oid]) => oid[at])) {
          children[digit] = await grow(path + digit, entries, children[digit])
        }
        node = { children }
      }
      let name = build + '/index/' + path
      await bucket.put(prefix + name, encode.encode(JSON.stringify(node)))
      return name
    }
    return await grow('', [...links], root)
  }

  let catalog = async (root: string): Promise<Catalog> => {
    let links: Catalog = new Map()
    let visit = async (id: string): Promise<void> => {
      let node = await read(id)
      if ('entries' in node) {
        for (let [oid, children] of node.entries) links.set(oid, children)
      } else {
        for (let child of Object.values(node.children)) await visit(child)
      }
    }
    await visit(root)
    return links
  }

  return { membership, catalog, write }
}
