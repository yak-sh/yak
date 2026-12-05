// Where a branch points, and how a manifest lands on it: the one step between
// "here are some files" and "this repository has a new commit".
//
// A ref is A row, one per repository and branch name ({@link refEid}), so
// moving a branch updates the row that is already there rather than adding a
// second row someone has to notice is stale. It is the one part of a
// repository that belongs to exactly one repository — objects are named by the
// digest of their own bytes and are therefore global — which is why the ref
// graph and the object graph are two separate arguments here ({@link Repo})
// and may be two separate stores.
//
// A landing holds what A commit needs and nothing else: the manifest, the two
// signatures, the message. The parent is not among them — it is read from the
// ref, so a commit written by whatever watches for releases and a commit
// written later by a repair pass are built the same way and land on the same
// chain.
//
// Writing A commit is repeatable, which is what makes a repair pass cheap:
// every id is a digest of the bytes, and the bytes are the manifest and the
// timestamps the caller hands over, so landing the same release twice produces
// the same objects. What it must not do twice is append — hence `beside`,
// where the caller writes the rows it has already checked are not there.

import { type Blobs, openedOf } from '@yaks/blob'
import type { Bundle, Comp, Eid } from '@yaks/graph'
import { Stale } from '@yaks/graph/errors'
import { token } from '@yaks/graph/sha256'
import { line } from '@yaks/query'
import { treeOf, type Who } from './commit.ts'
import { BLOB, REF, refEid } from './comp.ts'
import { MAIN } from './http.ts'
import { type Base, index, names, type Writes } from './index.ts'
import type { Oids } from './oid.ts'
import type { Files } from './tree.ts'

// Reads a reference property in either of the two forms a store returns: the
// bare eid that a read inside a transaction gives, and the `{eid, name}`
// object that a read over a store's HTTP API gives, which names what the
// reference points at as it goes. One reader, so a branch reads the same
// however the graph was reached.
let id = (v: unknown): string =>
  typeof v == 'string' ? v : String((v as { eid?: unknown } | null)?.eid ?? '')

/**
 * The two graphs and the byte store a repository is kept in.
 *
 * `refs` and `objects` may be the same graph — nothing here needs them
 * separate — but they are two arguments because a server that decides read
 * access per repository keeps its branches where that decision is made, and
 * its objects, which are global, in a store of their own.
 */
export type Repo = {
  /** the graph the `ref` row lives in */
  refs: Writes
  /** the graph the objects live in */
  objects: Writes
  /** the bytes: a tree's and a commit's, and the file a blob names */
  bytes: Blobs
}

/** One release, as landing it on a branch needs it. */
export type Landing = {
  /** the entity the repository belongs to */
  app: Eid
  /** the branch; defaults to `refs/heads/main` */
  branch?: string
  /** the manifest: path → the SHA-256 the byte store holds that file under */
  files: Files
  /** who made the change */
  author: Who
  /** who recorded it — the platform writing the commit */
  committer: Who
  /** the commit message */
  message: string
  headers?: Record<string, string>
  /**
   * The manifest a commit on this branch was made from, where the caller
   * knows it. The new manifest is folded against the branch's last commit
   * (./index.ts `Base`), so a release reads and writes only what it changed;
   * without it, every file is named again.
   */
  was?: (commit: string) => Files | null | Promise<Files | null>
  /**
   * Rows the caller wants recorded about this commit, written in the same
   * transaction as the moved ref. This package writes no row joining a commit
   * to whatever it was built from: those rows belong to whoever builds it.
   */
  beside?: (oids: Oids) => Bundle[]
}

/**
 * Where a branch points: the commit its ref names, or `null` before the first
 * commit. This is all of `ls-refs` on the server's side, so whatever mounts
 * the HTTP handlers reads a branch through this rather than by querying the
 * row itself.
 */
export let refAt = async (
  refs: Pick<Writes, 'read'>,
  app: Eid,
  name = MAIN,
): Promise<string | null> => {
  let [row] = await refs.read(line`.entity.eid=${refEid(app, name)}`)
  return id((row?.[REF] as Record<string, unknown> | undefined)?.commit) ||
    null
}

/** An object already written, with both its ids: its SHA-1 id is the row's own
 * eid, and its SHA-256 id is in the @yaks/key beside it. */
let named = async (g: Writes, oid: string): Promise<Oids | null> => {
  let name = (await names(g, [oid])).get(oid)
  return name ? { oid, oid256: name } : null
}

/** What a commit is folded against: its tree, read off its body, and the
 * manifest the caller says it was made from. */
let based = async (
  repo: Pick<Repo, 'objects' | 'bytes'>,
  commit: string,
  was: NonNullable<Landing['was']>,
  held?: Oids,
): Promise<Base | undefined> => {
  let files = await was(commit)
  if (!files) return
  let read = async () => {
    let [row] = await repo.objects.read(
      line`.gitobj.type=commit&?${BLOB}&.entity.eid=${commit}`,
    )
    let body = row && await repo.bytes.get(String((row[BLOB] as Comp)?.sha))
    let tree = body && treeOf(body)
    return (tree && await named(repo.objects, tree)) || undefined
  }
  return { tree: held ?? read(), files }
}

/** The row that points a branch at a commit. */
export let moved = (app: Eid, name: string, commit: string): Bundle => ({
  entity: { eid: refEid(app, name) },
  [REF]: { app, name, commit },
})

/** Advance a ref only from the tip its writer read. */
export let advancing = (
  repo: Eid,
  name: string,
  before: string | null,
  after: string,
): Bundle => ({
  ...moved(repo, name, after),
  $was: { ref: { commit: token(before) } },
})

/** A ref held at the tip its writer read, moving nothing: the write it rides
 * in is refused once another writer has moved the ref. */
export let unmoved = (
  repo: Eid,
  name: string,
  at: string | null,
): Bundle => ({
  entity: { eid: refEid(repo, name) },
  $was: { ref: { commit: token(at) } },
})

/** Whether a guarded ref write lost to another writer. */
export let refMoved = (error: unknown, ref: Eid): boolean =>
  error instanceof Stale && error.eid == ref && error.comp == REF &&
  error.prop == 'commit'

/**
 * One manifest as a commit on a branch: every object it needs written, the
 * branch pointed at it, and whatever the caller passes in `beside` written in
 * that same transaction. Returns the commit's two ids.
 *
 * The parent is wherever the branch points now, read here rather than passed
 * in by the caller, so the chain follows the order the releases actually
 * happened in.
 */
export let commitOnto = async (
  repo: Repo,
  l: Landing,
): Promise<Oids> => {
  let name = l.branch ?? MAIN
  let at = await refAt(repo.refs, l.app, name)
  let { commit } = await prepareCommit(repo, l, at)
  await repo.refs.apply([
    ...l.beside?.(commit) ?? [],
    moved(l.app, name, commit.oid),
  ])
  return commit
}

/** Bytes a batch's caller already has ({@link preparing}): `held` by their
 * SHA-256, and `kept` once the caller's own puts of them have landed. */
export type InHand = {
  held?: ReadonlyMap<string, Uint8Array>
  kept?: Promise<unknown>
}

/** Build several objects with batched graph writes. Their bodies are kept
 * before a batch can publish pointers to them. A blob named over `held` bytes
 * is hashed from them, never read back from the store nor looked up in the
 * graph ahead of the batch, and nothing is
 * published before `kept` has landed, so the caller's puts and the batch's
 * work go on at once. */
export let preparing = async <T>(
  repo: Pick<Repo, 'objects' | 'bytes'>,
  build: (git: ReturnType<typeof index>) => Promise<T>,
  { held, kept }: InHand = {},
): Promise<T> => {
  let { objects, bytes } = repo
  let git = index(
    kept
      ? {
        read: objects.read,
        apply: async (rows) => (await kept, objects.apply(rows)),
      }
      : objects,
    held?.size ? inHand(bytes, held) : bytes,
    true,
    held,
    // A caller putting bytes of its own is writing new work: its tree and
    // commit are put beside the batch's read (index.ts `publish`).
    !!kept,
  )
  let result = await build(git)
  await git.flush()
  return result
}

// A byte store that answers `held` from memory.
let inHand = (
  bytes: Blobs,
  held: ReadonlyMap<string, Uint8Array>,
): Blobs => ({
  ...bytes,
  has: (sha) => held.has(sha) || bytes.has(sha),
  get: (sha) => held.get(sha) ?? bytes.get(sha),
  ...bytes.open && {
    open: (sha) => {
      let body = held.get(sha)
      return body ? Promise.resolve(openedOf(body)) : bytes.open!(sha)
    },
  },
})

/** A published commit and its root tree, both addressed by content. */
export type CommitTree = { commit: Oids; tree: Oids }

/** Build a commit with the object writer the caller is already using. A
 * caller holding the published parent can supply its commit and tree IDs,
 * and one still reading who made the change hands its author as a promise:
 * the tree is made meanwhile, and only the commit waits for it. */
export let buildCommit = (
  repo: Pick<Repo, 'objects' | 'bytes'>,
  l:
    & Pick<Landing, 'files' | 'committer' | 'message' | 'headers' | 'was'>
    & { author: Landing['author'] | Promise<Landing['author']> },
  at: string | CommitTree | null,
): (git: ReturnType<typeof index>) => Promise<CommitTree> =>
async (git) => {
  let held = typeof at == 'string' ? undefined : at
  let oid = typeof at == 'string' ? at : held?.commit.oid
  // The parent's other id is asked for while its tree is read and followed.
  let naming = typeof at == 'string' ? named(repo.objects, at) : held?.commit
  let base = oid && l.was
    ? await based(repo, oid, l.was, held?.tree)
    : undefined
  let [parent, tree, author] = await Promise.all([
    naming,
    git.files(l.files, base),
    l.author,
  ])
  if (at && !parent) throw new Error(`git: missing parent ${at}`)
  let commit = await git.commit({
    tree,
    parents: parent ? [parent] : [],
    author,
    committer: l.committer,
    message: l.message,
    headers: l.headers,
  })
  return { commit, tree }
}

/** Write immutable objects before the caller's transaction moves its refs. */
export let prepareCommit = (
  repo: Parameters<typeof buildCommit>[0],
  l: Parameters<typeof buildCommit>[1],
  at: Parameters<typeof buildCommit>[2],
  had?: InHand,
): Promise<CommitTree> => preparing(repo, buildCommit(repo, l, at), had)
