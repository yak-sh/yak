// A filesystem held in memory, mounted on @yaks/file/io at a path of its own:
// code that reads and writes through that module takes these files as it takes
// the disk's, so what it does is checked without one.

import {
  basename,
  constants,
  dirname,
  mkdirSync,
  mount,
  resolve,
  writeTextFileSync,
} from './io.ts'

const ROOT = '/@memory'

type Node = {
  ino: number
  mode: number
  data: Uint8Array
  atime: Date
  mtime: Date
  kids?: Map<string, Node>
  /** where a symbolic link points */
  to?: string
}
let inodes = 0
let node = (dir = false, mode = dir ? 0o755 : 0o644): Node => ({
  ino: ++inodes,
  mode,
  data: new Uint8Array(),
  atime: new Date(),
  mtime: new Date(),
  ...(dir ? { kids: new Map() } : {}),
})

let fail = (code: string, path: unknown): never => {
  throw Object.assign(new Error(`${code}: ${path}`), { code })
}
let tree = node(true)
// The node at a path, its links followed; the last one only where asked.
let find = (path: string, follow = true): Node | undefined => {
  let names = resolve(path).split('/').filter(Boolean)
  let at = tree
  for (let [i, name] of names.entries()) {
    let next = at.kids?.get(name)
    if (next?.to != null && (follow || i < names.length - 1)) {
      next = find(resolve(`/${names.slice(0, i).join('/')}`, next.to))
    }
    if (!next) return
    at = next
  }
  return at
}
let real = (path: string): string =>
  resolve(path).split('/').filter(Boolean).reduce((dir, name) => {
    let to = find(`${dir}/${name}`, false)?.to
    return to == null ? `${dir}/${name}` : real(resolve(dir || '/', to))
  }, '')
let own = (path: string): Node => find(path, false) ?? fail('ENOENT', path)
let get = (path: string): Node => find(path) ?? fail('ENOENT', path)
let entries = (path: string): Map<string, Node> =>
  get(path).kids ?? fail('ENOTDIR', path)

// Descriptors count down from -1, where the host never issues one.
let last = 0
let open = new Map<number, Node>()
let held = (fd: number): Node => open.get(fd) ?? fail('EBADF', fd)

let kind = (n: Node) => ({
  isFile: () => !n.kids && n.to == null,
  isDirectory: () => !!n.kids,
  isSymbolicLink: () => n.to != null,
})
let stats = (n: Node) => ({
  ...kind(n),
  dev: 0,
  ino: n.ino,
  mode: (n.kids ? 0o040000 : n.to != null ? 0o120000 : 0o100000) | n.mode,
  nlink: 1,
  size: n.data.length,
  atime: n.atime,
  mtime: n.mtime,
  mtimeMs: n.mtime.getTime(),
  ctime: n.mtime,
  birthtime: n.mtime,
})

let put = (n: Node, bytes: Uint8Array, at: number): number => {
  let data = new Uint8Array(Math.max(n.data.length, at + bytes.length))
  data.set(n.data)
  data.set(bytes, at)
  n.data = data
  n.mtime = new Date()
  return bytes.length
}

let openSync = (
  path: string,
  flags: string | number = 'r',
  mode?: number,
): number => {
  let { O_CREAT, O_EXCL, O_TRUNC } = constants()
  let bits = typeof flags == 'number'
    ? flags
    : (flags == 'r' ? 0 : O_CREAT) | (flags.includes('w') ? O_TRUNC : 0) |
      (flags.includes('x') ? O_EXCL : 0)
  let n = find(path)
  if (n && bits & O_EXCL) fail('EEXIST', path)
  if (!n) {
    if (!(bits & O_CREAT)) fail('ENOENT', path)
    n = node(false, mode)
    entries(dirname(path)).set(basename(path), n)
  } else if (bits & O_TRUNC) n.data = new Uint8Array()
  open.set(--last, n)
  return last
}

let remove = (path: string): void => {
  own(path)
  entries(dirname(path)).delete(basename(path))
}

let calls = {
  openSync,
  closeSync: (fd: number) => void open.delete(fd),
  fstatSync: (fd: number) => stats(held(fd)),
  readSync: (
    fd: number,
    into: Uint8Array,
    offset: number,
    length: number,
    at: number,
  ): number => {
    let bytes = held(fd).data.subarray(at, at + length)
    into.set(bytes, offset)
    return bytes.length
  },
  writeSync: (
    fd: number,
    from: Uint8Array,
    offset: number,
    length: number,
    at: number,
  ): number => put(held(fd), from.subarray(offset, offset + length), at),
  writeFileSync: (
    to: string | number,
    data: string | Uint8Array,
    o: { flag?: string | number; mode?: number } = {},
  ): void => {
    let fd = typeof to == 'number' ? to : openSync(to, o.flag ?? 'w', o.mode)
    let n = held(fd)
    put(
      n,
      typeof data == 'string' ? new TextEncoder().encode(data) : data,
      n.data.length,
    )
    if (typeof to != 'number') open.delete(fd)
  },
  readFileSync: (path: string, encoding?: string): string | Uint8Array => {
    let n = get(path)
    if (n.kids) fail('EISDIR', path)
    return encoding ? new TextDecoder().decode(n.data) : n.data.slice()
  },
  statSync: (path: string) => stats(get(path)),
  lstatSync: (path: string) => stats(own(path)),
  readdirSync: (path: string, o: { withFileTypes?: boolean } = {}) =>
    [...entries(path)].sort(([a], [b]) => a < b ? -1 : 1).map(([name, n]) =>
      o.withFileTypes ? { name, ...kind(n) } : name
    ),
  mkdtempSync: (prefix: string): string => {
    let path = prefix + crypto.randomUUID().slice(0, 6)
    calls.mkdirSync(path)
    return path
  },
  mkdirSync: (
    path: string,
    o: { recursive?: boolean; mode?: number } = {},
  ): void => {
    let n = find(path)
    if (n) return o.recursive && n.kids ? undefined : fail('EEXIST', path)
    if (o.recursive) calls.mkdirSync(dirname(path), o)
    entries(dirname(path)).set(basename(path), node(true, o.mode))
  },
  renameSync: (from: string, to: string): void => {
    let n = own(from)
    let into = entries(dirname(to))
    remove(from)
    into.set(basename(to), n)
  },
  unlinkSync: remove,
  rmSync: remove,
  rmdirSync: (path: string): void => {
    if (entries(path).size) fail('ENOTEMPTY', path)
    remove(path)
  },
  utimesSync: (
    path: string,
    atime: number | Date,
    mtime: number | Date,
  ): void => {
    let n = get(path)
    // As node takes them: a number is in seconds.
    let date = (t: number | Date) =>
      new Date(typeof t == 'number' ? t * 1000 : t)
    n.atime = date(atime)
    n.mtime = date(mtime)
  },
  chmodSync: (path: string, mode: number): void => void (get(path).mode = mode),
  copyFileSync: (from: string, to: string): void =>
    calls.writeFileSync(to, get(from).data),
  realpathSync: (path: string): string => (get(path), real(path)),
  symlinkSync: (to: string, path: string): void => {
    if (find(path, false)) fail('EEXIST', path)
    entries(dirname(path)).set(basename(path), { ...node(), to })
  },
  linkSync: (from: string, to: string): void => {
    if (find(to, false)) fail('EEXIST', to)
    entries(dirname(to)).set(basename(to), get(from))
  },
  fsyncSync: (fd: number): void => void held(fd),
  ftruncateSync: (fd: number, size = 0): void => {
    held(fd).data = held(fd).data.slice(0, size)
  },
}

type Call = (...args: unknown[]) => unknown
let sync = (name: string) => Reflect.get(calls, `${name}Sync`) as Call

// The same calls as node's callbacks and promises answer them.
let back = (name: string) => (...args: unknown[]) => {
  let done = args.pop() as (error: unknown, result?: unknown) => void
  queueMicrotask(() => {
    let result
    try {
      result = sync(name)(...args)
    } catch (error) {
      return done(error)
    }
    done(null, result)
  })
}
let later = (name: string) => async (...args: unknown[]) =>
  await sync(name)(...args)
let each = (names: string, as: (name: string) => Call) =>
  Object.fromEntries(names.split(' ').map((n) => [n, as(n)]))

mount({
  holds: (target) =>
    typeof target == 'number'
      ? target < 0
      : target == ROOT || target.startsWith(`${ROOT}/`),
  fs: { ...calls, ...each('open read write fstat fsync ftruncate', back) },
  fsp: each(
    'readFile writeFile mkdir mkdtemp readdir stat lstat rename rm rmdir ' +
      'unlink utimes chmod copyFile realpath symlink link',
    later,
  ),
})
mkdirSync(ROOT, { recursive: true })

/**
 * A fresh directory in memory holding `files`, a path under it each to its
 * text; its absolute path.
 *
 * ```ts
 * import { memory } from '@yaks/file/memory'
 * import { readTextFileSync } from '@yaks/file/io'
 * import { equal } from '@yaks/testing'
 *
 * let at = memory({ 'a/b.txt': 'hi' })
 * equal(readTextFileSync(`${at}/a/b.txt`), 'hi')
 * ```
 */
export let memory = (files: Record<string, string> = {}): string => {
  let at = `${ROOT}/${crypto.randomUUID()}`
  mkdirSync(at)
  for (let [name, text] of Object.entries(files)) {
    let path = `${at}/${name}`
    mkdirSync(dirname(path), { recursive: true })
    writeTextFileSync(path, text)
  }
  return at
}
