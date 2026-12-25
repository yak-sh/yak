// The disk on Deno: Node's modules (./file.ts), but for a file's status, which
// Deno answers in a third of the time its `node:fs` does. A walk of a whole
// checkout asks it of thousands of files.
import * as node from './file.ts'
export * from './file.ts'

// Named here rather than by Deno's globals: a check under a Worker's types
// reads this module too, having resolved `@yaks/file/io` as Deno does.
type Status =
  & {
    [K in 'dev' | 'size']: number
  }
  & {
    [
      K in
        | 'ino'
        | 'mode'
        | 'nlink'
        | 'uid'
        | 'gid'
        | 'rdev'
        | 'blksize'
        | 'blocks'
    ]:
      | number
      | null
  }
  & {
    [K in 'atime' | 'mtime' | 'ctime' | 'birthtime']: Date | null
  }
  & { [K in 'isFile' | 'isDirectory' | 'isSymlink']: boolean }
declare const Deno: {
  statSync: (path: string | URL) => Status
  lstatSync: (path: string | URL) => Status
}

// Bound as the module loads, so a caller observing Deno's own doors sees no
// more here than it did of `node:fs`.
let { lstatSync, statSync } = Deno

let stats = (s: Status) => ({
  dev: s.dev,
  ino: s.ino ?? 0,
  mode: s.mode ?? 0,
  nlink: s.nlink ?? 0,
  uid: s.uid ?? 0,
  gid: s.gid ?? 0,
  rdev: s.rdev ?? 0,
  size: s.size,
  blksize: s.blksize ?? 0,
  blocks: s.blocks ?? 0,
  atime: s.atime ?? new Date(0),
  mtime: s.mtime ?? new Date(0),
  mtimeMs: s.mtime?.getTime() ?? 0,
  ctime: s.ctime ?? new Date(0),
  birthtime: s.birthtime ?? new Date(0),
  isFile: () => s.isFile,
  isDirectory: () => s.isDirectory,
  isSymbolicLink: () => s.isSymlink,
})

export let fs = {
  ...node.fs,
  statSync: (path: string | URL) => stats(statSync(path)),
  lstatSync: (path: string | URL) => stats(lstatSync(path)),
} as unknown as typeof node.fs
