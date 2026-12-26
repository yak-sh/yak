// Ordered trees keep at most a branch per level in memory. Each leaf is one
// bounded plaintext part or one inventory page; the root names one tree.
import { decode, encode, type Read, type Write } from './objects.ts'
import type { Tree } from './types.ts'

let fanout = 64
export type Plant = {
  leaf(bytes: Uint8Array): Promise<void>
  finish(): Promise<Tree | null>
}

let branch = async (write: Write, children: Tree[]): Promise<Tree> => {
  if (children.length === 1) return children[0]
  let height = 1 + Math.max(...children.map((child) => child.height))
  return { ...await write(encode(children)), height }
}

/** `levels` is the unfinished tree. A caller that keeps it between leaves can go
 * on from it later. */
export let planting = (write: Write, levels: Tree[][] = []): Plant => {
  let add = async (tree: Tree): Promise<void> => {
    let level = levels[tree.height] ??= []
    level.push(tree)
    if (level.length < fanout) return
    levels[tree.height] = []
    await add(await branch(write, level))
  }
  return {
    leaf: async (bytes) => await add({ ...await write(bytes), height: 0 }),
    finish: async () => {
      let tail: Tree | null = null
      for (let level of levels) {
        if (!level?.length) continue
        tail = await branch(write, tail ? [...level, tail] : level)
      }
      return tail
    },
  }
}

export let leaves = async function* (
  read: Read,
  tree: Tree | null,
): AsyncGenerator<Uint8Array> {
  if (tree === null) return
  if (
    !tree || !Number.isSafeInteger(tree.height) || tree.height < 0 ||
    tree.height > 64
  ) {
    throw new Error('invalid backup tree height')
  }
  let bytes = await read(tree)
  if (tree.height === 0) {
    yield bytes
    return
  }
  let children = decode<Tree[]>(bytes)
  if (
    !Array.isArray(children) || children.length < 2 ||
    children.length > fanout ||
    children.some((child) =>
      !Number.isSafeInteger(child.height) || child.height < 0 ||
      child.height >= tree.height
    )
  ) throw new Error('invalid backup tree')
  for (let child of children) yield* leaves(read, child)
}
