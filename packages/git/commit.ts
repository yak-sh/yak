// A commit, as Git writes one down: a tree, its parents, who wrote it, who
// recorded it, a blank line, and the message.
//
//   tree ac1c58…\n
//   parent 2b72ae…\n
//   author yaks <a6433884@users.yaks.app> 1757000000 +0000\n
//   committer yaks.app <git@yaks.app> 1757000000 +0000\n
//   \n
//   deploy 1\n
//
// The ids are HEX here, unlike a tree's raw bytes, and they are whichever of
// the two ids is being written — a SHA-256 commit names its tree and parents
// by their `oid256`.
//
// Two small points of fidelity. The timezone offset is always `+0000`, because
// the time this package is given is an instant read off the graph and not a
// place; and the message ends in exactly one newline, which is what
// `git commit-tree -m` writes, so a message read back out of a Git repository
// round-trips to the same object id.

import { concat } from './oid.ts'

/** One side of a commit's authorship: a name, an email address, and a time.
 * `at` is anything the `Date` constructor accepts — an ISO string read off the
 * graph, or milliseconds since the epoch. */
export type Who = { name: string; email: string; at: string | number | Date }

/** The contents of a commit, with every id under one hash algorithm. */
export type Commit = {
  /** the root tree's id */
  tree: string
  /** the commits this one follows, in order */
  parents?: string[]
  /** who wrote the change */
  author: Who
  /** who recorded it — for yaks.app, the platform itself */
  committer: Who
  /** the message, newline-terminated on the way out */
  message: string
  /** application metadata, stored in the commit header */
  headers?: Record<string, string>
}

let utf8 = new TextEncoder()

// `<`, `>` and a newline are the format's own punctuation: Git refuses them in
// an identity line, so a name containing one has them stripped rather than
// being allowed to write a commit nobody can parse.
let ident = (s: string): string => s.replace(/[<>\n]/g, '').trim()

/** Whole seconds since the epoch — the clock Git records. */
export let seconds = (at: Who['at']): number =>
  Math.floor(new Date(at).getTime() / 1000)

/** One authorship line's value: `name <email> 1757000000 +0000`. */
export let signature = (who: Who): string =>
  `${ident(who.name)} <${ident(who.email)}> ${seconds(who.at)} +0000`

/**
 * The tree a commit body names, or nothing if these bytes are not a commit.
 *
 * This is the one link in this package that no edge carries. A commit's
 * parents are rows (./comp.ts) because history is walked constantly, but its
 * tree is recorded only here, in the first line of the body the object id was
 * taken over — and packing reads that body anyway on its way out.
 */
export let treeOf = (body: Uint8Array): string | undefined => {
  let [word, id] = new TextDecoder().decode(body.subarray(0, 80))
    .split('\n')[0]
    .split(' ')
  return word == 'tree' && /^[0-9a-f]+$/.test(id ?? '') ? id : undefined
}

/** A commit object's body. */
export let commitBody = (c: Commit): Uint8Array<ArrayBuffer> => {
  let lines = [
    `tree ${c.tree}\n`,
    ...(c.parents ?? []).map((p) => `parent ${p}\n`),
    `author ${signature(c.author)}\n`,
    `committer ${signature(c.committer)}\n`,
    ...Object.entries(c.headers ?? {}).map(([key, value]) => {
      if (!/^[a-z][a-z0-9-]*$/.test(key) || /[\r\n\0]/.test(value)) {
        throw new Error('git: invalid commit header')
      }
      return `${key} ${value}\n`
    }),
    `\n`,
    c.message.replace(/\n*$/, '\n'),
  ]
  return concat(lines.map((l) => utf8.encode(l)))
}

/** Read the tree, ordered parents and complete message of a pushed commit. */
export let commitParts = (
  bytes: Uint8Array,
): { tree: string; parents: string[]; message: string } => {
  let body = new TextDecoder().decode(bytes)
  let end = body.indexOf('\n\n')
  let [tree, ...lines] = body.slice(0, end).split('\n')
  let parents = lines.filter((line) => line.startsWith('parent ')).map((line) =>
    line.slice(7)
  )
  let sha = /^[0-9a-f]{40}$/
  if (
    end < 0 || !tree.startsWith('tree ') ||
    ![tree.slice(5), ...parents].every((v) => sha.test(v))
  ) {
    throw new Error('git: invalid commit body')
  }
  return { tree: tree.slice(5), parents, message: body.slice(end + 2) }
}

/** Translate only the object IDs in the header. The message can contain arbitrary bytes. */
export let compatibleCommit = (
  bytes: Uint8Array,
  named: (id: string) => string,
): Uint8Array<ArrayBuffer> => {
  let end = bytes.findIndex((byte, i) => byte == 10 && bytes[i + 1] == 10)
  let header = new TextDecoder().decode(bytes.subarray(0, end))
  return concat([
    utf8.encode(
      header.replace(
        /^(tree|parent) ([0-9a-f]{40})$/gm,
        (_, key, oid) => `${key} ${named(oid)}`,
      ),
    ),
    bytes.subarray(end),
  ])
}

/** Keep the author's bytes and message when projecting a commit onto an app. */
export let projectedCommit = (
  bytes: Uint8Array,
  tree: string,
  parent: string | null,
  repository: string,
): Uint8Array<ArrayBuffer> => {
  let end = bytes.findIndex((byte, i) => byte == 10 && bytes[i + 1] == 10)
  let headers = new TextDecoder().decode(bytes.subarray(0, end))
    .split(/\n(?! )/)
    .filter((line) =>
      !/^(tree|parent|gpgsig(?:-sha256)?|mergetag|yak-app) /.test(line)
    )
  return concat([
    utf8.encode(
      [
        `tree ${tree}`,
        ...parent ? [`parent ${parent}`] : [],
        `yak-app ${repository}`,
        ...headers,
      ].join('\n'),
    ),
    bytes.subarray(end),
  ])
}

/** Change the graph links of a commit while keeping its authorship, and its
 * message unless another is given.
 * A signature over the old body cannot sign the rewritten commit. */
export let rewrittenCommit = (
  bytes: Uint8Array,
  tree: string,
  parents: string[],
  message?: string,
): Uint8Array<ArrayBuffer> => {
  let kept: Uint8Array[] = [utf8.encode([
    `tree ${tree}\n`,
    ...parents.map((parent) => `parent ${parent}\n`),
  ].join(''))]
  let text = new TextDecoder()
  let start = 0
  for (let end = 0; end < bytes.length; end++) {
    if (bytes[end] != 10 || bytes[end + 1] == 32) continue
    let line = bytes.subarray(start, end + 1)
    let name = text.decode(line.subarray(0, 20)).split(' ')[0]
    if (
      !['tree', 'parent', 'gpgsig', 'gpgsig-sha256', 'mergetag'].includes(name)
    ) {
      kept.push(line)
    }
    start = end + 1
    if (bytes[start] == 10) {
      return concat([
        ...kept,
        message == null
          ? bytes.subarray(start)
          : utf8.encode('\n' + message.replace(/\n*$/, '\n')),
      ])
    }
  }
  throw new Error('git: invalid commit body')
}
