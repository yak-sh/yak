import type { Comp } from '@yaks/graph'
import { commandRef, type RefusalText, refusalWords } from '@yaks/tools/errors'
import { text } from '@yaks/tools/arguments'
// Writing an app's files into a draft: what may land, the pictures and icon
// checked first, the bytes kept, and the draft that names them.
import type { AppDraft } from './written.ts'
import { type Config, configured } from '@yaks/store/app-worker-config'
import { type Who } from '@yaks/platform/caller'
import { type Copies } from './copy-files.ts'
import { type App, type Space } from '@yaks/platform/directory-types'
import { type Directory } from '@yaks/directory/directory'
import { tooLong } from '@yaks/serving/files'
import { type drawn, ICON_SVG } from '@yaks/model/raster'
import { viewOf } from './release-files.ts'
import { LANES } from './release-record.ts'
import {
  addressed,
  type Files,
  own,
  SHA,
  withBuild,
} from '@yaks/platform/versions'
import {
  applied,
  type Change,
  type Draft,
  draftsOf,
  type DraftTarget,
  fanned,
  type GitEdit,
  hashed,
  type Modified,
  modifying,
  replayed,
  type Tell,
} from './written.ts'
import {
  broken,
  holding as heldUpTo,
  mimeOf,
  type Objects,
  PIECE,
  prefixed,
  type Put,
  stored as streamedTo,
} from '@yaks/blob'
import { lanes } from '@yaks/fp'
import { refuse } from '@yaks/tools/arguments'
import { type Clock, clock } from '@yaks/workerd/timing'
import { read } from '@yaks/yaml'

/** What a write to a draft answers: where it landed, the app's config with it
 * applied, and the files a replaced folder lost. */
export type Wrote = Pick<Modified<string[]>, 'already' | 'draft' | 'drafts'> & {
  config: Config
  gone: string[]
}

/** A file's address and size, with its bytes where they are not kept yet. */
export type Hashed = {
  path: string
  bytes?: Uint8Array
  sha: string
  size: number
}

/** A file to write: its bytes, or the address of bytes already kept. */
export type Sent =
  | { path: string; bytes: Uint8Array }
  | { path: string; sha: string; size: number }

// Each file by its address, in the order sent. New bytes are checked and
// hashed; kept ones were when they were first written at a path of their type.
let addressing = async (files: Sent[]): Promise<Hashed[]> => {
  await pictured(files.filter((f) => 'bytes' in f))
  return (await Promise.all(
    files.map((f) =>
      'bytes' in f ? hashed([f]) : [{ ...f, path: f.path.replace(/^\/+/, '') }]
    ),
  )).flat()
}

/** Files kept as they arrive, and the changes that name them. */
export type Pinning = {
  pin: (
    file: { path: string; bytes: Put },
  ) => Promise<{ path: string; sha: string; size: number }>
  /** every file sent, once its bytes are kept */
  pinned: () => Promise<Change[]>
}

let decoder = new TextDecoder()
let decoded = (bytes?: Uint8Array) => decoder.decode(bytes)

/** What a host lends the writing of files into a draft. */
export type Drafting = {
  /** the bucket's own keys, where files are kept by their address */
  raw: Objects
  directory: Directory
  /** draw an app's icon.svg, or say why it cannot be one */
  drawn: (svg: string, app: string) => ReturnType<typeof drawn>
  /** why these files are more than the space holds, where they are */
  full: Copies['full']
  /** tell the open previews of an app what was written */
  watching: (space: Space, app: App, person?: string | null) => Tell
  /** note that a person used the app */
  used: (app: App) => void
}

// A file named as a picture is one, refused at the write with what is wrong
// and what to send instead, whichever door brought it (@yaks/blob `broken`). A
// chat model asked for a PNG transcribes one it cannot checksum, and kept as it
// came, that file served as the app's icon and drew nothing (T-123684).
let pictured = async (
  files: { path: string; bytes: Uint8Array }[],
  advice: Advice = instead,
) => {
  for (let f of files) {
    let path = f.path.replace(/^\/+/, '')
    let why = await broken(f.bytes, mimeOf(path))
    if (why) {
      throw refuse(
        'arguments',
        refusalWords(`${path} does not decode: ${why}. `, advice(path)),
      )
    }
  }
}

/** What to do about a picture at `path` that does not decode. */
export type Advice = (path: string) => string | RefusalText

// What to send in place of a picture that does not decode.
let instead: Advice = (path) =>
  path == 'icon.png'
    ? `Write the icon as ${ICON_SVG} instead. Send its markup as content ` +
      'and the platform will draw each install size.'
    : mimeOf(path) == 'image/svg+xml'
    ? "Send the SVG's markup as content"
    : refusalWords(
      "Send the picture's own bytes (op: 'fetch' from its https URL, or ",
      commandRef('sandbox_ship'),
      ' from the sandbox), or draw it as an SVG sent as content',
    )

// An icon.svg is drawn at the write too, since the app's icon is drawn from it
// (@yaks/model/raster), and one that cannot be is refused now rather than drawing
// nothing later. Its bytes are the write's own, or else the ones pinned at its
// sha by a write that learned where a file lands only after the bytes had gone
// (a drop takes a zip's shared folder off once the zip is read).
let iconed = async (host: Drafting, app: App, sent: Change[]) => {
  for (let f of sent) {
    if (f.path != ICON_SVG || !f.sha) continue
    let bytes = f.bytes ?? await host.raw.get(addressed(f.sha))
    let drawing = await host.drawn(decoded(bytes), app.slug)
    if (typeof drawing == 'string') {
      throw refuse(
        'arguments',
        `${f.path} cannot be drawn as the app's icon: ${drawing}`,
      )
    }
  }
}

/**
 * Bytes into the next release's private draft —
 * the write half of app_files, with no tool call in it, because bytes arrive
 * by other doors too: a zip somebody dropped on their space's page carries
 * pictures (app-drop.ts, T-34230), and `sandbox_ship` carries what a compiler
 * made (T-34264). Neither is `content: string` — a `.wasm` would not survive
 * a decode — which is why this takes bytes. Answers their app-relative paths,
 * and which of them the draft already held as sent (written.ts `modifying`),
 * so a write sent again after it was cut off says what had landed.
 *
 * Each file costs one put, at its content address, and the files go out at
 * once (T-34986); the draft records them in one directory write after (T-124791).
 * `files` is the wall clock of both.
 */
export let wroteAt = async (
  host: Drafting,
  space: Space,
  app: App,
  who: Who,
  files: Sent[],
  c: Clock = clock(),
  draft?: DraftTarget,
  replace?: string,
): Promise<Wrote & { paths: string[] }> => {
  return await wrotePinned(
    host,
    space,
    app,
    who,
    await c.time('pictures', () => addressing(files)),
    c,
    draft,
    replace,
  )
}

/**
 * Files named by their sha into the next release's private draft, each
 * carrying its bytes for the draft to put (`wroteAt`, once it has hashed them)
 * or already pinned (`pinning`). What turns on where a file lands is checked
 * here, by the path it lands at: the app's notes, the one file with a ceiling
 * of its own (@yaks/connector/app-roster), handed whole to any agent that can reach the app,
 * so refused over the cap at the write rather than truncated at the read; and
 * an icon.svg, drawn. Then the space's room, then the draft: the one
 * `draft` names, else the writer's own (written.ts `modifying`).
 */
export let wrotePinned = async (
  host: Drafting,
  space: Space,
  app: App,
  who: Who,
  sent: Change[],
  c: Clock = clock(),
  draft?: DraftTarget,
  replace?: string,
): Promise<Wrote & { paths: string[] }> => {
  await admitted(host, space, app, sent, c)
  let landing = await c.time(
    'files',
    () => drafted(host, space, app, who, sent, draft, replace),
  )
  return { ...landing, paths: sent.map((f) => f.path) }
}

// What turns on where files land, checked before any of them is written
// (`wrotePinned`).
let admitted = async (
  host: Drafting,
  space: Space,
  app: App,
  sent: Change[],
  c: Clock,
) => {
  for (let f of sent) {
    let no = tooLong(f.path, f.size ?? 0)
    if (no) throw refuse('limit', no)
  }
  await c.time('icon', () => iconed(host, app, sent))
  let stopped = await c.time('quota', () => host.full(space, sent))
  if (stopped) throw refuse('limit', stopped)
}

/** A source snapshot made ready to release: each file the release it
 * follows (`live`) lacks is
 * checked as any write is and put at its content address. The answer is the
 * files the release serves, the snapshot with that release's build, and
 * `kept`, the puts, which the release's record waits for and nothing before
 * it does: a release reads the bytes a push carried from its hand. */
export let pinRelease = async (
  host: Drafting,
  space: Space,
  app: App,
  files: Files,
  live: Files,
  read: NonNullable<import('@yaks/blob').Blobs['get']>,
  c: Clock = clock(),
): Promise<{ files: Files; kept: Promise<unknown> }> => {
  let fresh = new Map(
    Object.entries(files).filter(([path, sha]) => live[path] != sha),
  )
  let bytes = new Map<string, Uint8Array>()
  await lanes(LANES)([...new Set(fresh.values())], async (sha) => {
    let body = await read(sha)
    if (!body) throw new Error(`git: no bytes stored under ${sha}`)
    bytes.set(sha, body)
  })
  let changes = [...fresh].map(([path, sha]) => ({
    path,
    sha,
    bytes: bytes.get(sha)!,
    size: bytes.get(sha)!.length,
  }))
  await pictured(changes)
  let gone = own(Object.keys(live)).filter((path) =>
    !Object.hasOwn(files, path)
  )
    .map((path) => ({ path }))
  await admitted(host, space, app, [...changes, ...gone], c)
  let raw = host.raw
  let kept = c.time(
    'kept',
    () =>
      lanes(LANES)([...bytes], ([sha, body]) => raw.put(addressed(sha), body)),
  )
  kept.catch(() => {})
  return { files: withBuild(files, live), kept }
}

/** Stage a Git snapshot through the same write admission and draft transaction
 * as app_files. The incoming commit and its ref move with the draft. */
export let wroteGitDraft = async (
  host: Drafting,
  space: Space,
  app: App,
  who: Who,
  files: Files,
  read: NonNullable<import('@yaks/blob').Blobs['get']>,
  git: GitEdit,
  target: DraftTarget,
  c: Clock = clock(),
): Promise<Modified<null>> => {
  let raw = host.raw
  let get = new Map<string, Promise<Uint8Array | undefined>>()
  return await modifying(
    raw,
    host.directory,
    space,
    app,
    who,
    async (draft, standing) => {
      if (standing.version != app.version) {
        throw refuse('stale', 'the live app changed; pull before pushing again')
      }
      let changes = await Promise.all(
        Object.entries(files)
          .filter(([path, sha]) => draft.files[path] != sha)
          .map(async ([path, sha]) => {
            let bytes = get.get(sha) ?? Promise.resolve(read(sha))
            get.set(sha, bytes)
            let body = await bytes
            if (!body) throw new Error(`git: no bytes stored under ${sha}`)
            return { path, sha, bytes: body, size: body.length }
          }),
      )
      await pictured(changes)
      let gone = own(Object.keys(draft.files))
        .filter((path) => !Object.hasOwn(files, path)).map((path) => ({ path }))
      let sent = [...changes, ...gone]
      await admitted(host, space, app, sent, c)
      return { changes: sent, value: null }
    },
    host.watching(space, app, who.person),
    target,
    undefined,
    git,
  )
}

/**
 * Several drafts of an app from one write (app_files `drafts`): each holds
 * what the call's own draft held, then `shared`, then its entry's own files
 * (written.ts `fanned`). Every file is checked once, as any write checks it.
 * The later drafts are written first and the call's own last, so a call sent
 * again after it was cut off, its own draft holding the first entry already,
 * finds every later one open and gives it nothing of that entry. Bytes are put
 * by the first draft that names them, and the rest name their sha. Answers
 * the drafts in entry order, none where an entry changed nothing.
 */
export let fannedAt = async (
  host: Drafting,
  dir: Directory,
  space: Space,
  app: App,
  who: Who,
  shared: Sent[],
  own: Sent[][],
  c: Clock,
  asked: DraftTarget,
  call?: string,
): Promise<{ sent: Hashed[]; each: Hashed[][]; drafts: (string | null)[] }> => {
  let [sent, ...each] = await c.time(
    'pictures',
    () => Promise.all([shared, ...own].map(addressing)),
  )
  await admitted(host, space, app, [...sent, ...each.flat()], c)
  let { from, into, fresh } = await fanned(
    dir,
    app,
    await draftsOf(dir, app),
    who,
    asked,
    own.length,
    call,
  )
  let carry = replayed(from ? await dir.written(app, from.eid) : [])
  let put = new Set<string>()
  let once = (changes: Change[]) =>
    changes.map(({ bytes, ...ch }) => {
      if (!bytes || !ch.sha || put.has(ch.sha)) return ch
      put.add(ch.sha)
      return { ...ch, bytes }
    })
  let drafts: (string | null)[] = []
  for (let i of [...into.keys()].slice(1).concat(0)) {
    let changes = once([...fresh[i] ? carry : [], ...sent, ...each[i]])
    drafts[i] = (await c.time(
      'files',
      () => drafted(host, space, app, who, changes, into[i]),
    )).draft
  }
  return { sent, each, drafts }
}

/**
 * A stream's files pinned as they arrive (app-drop.ts): `pin` checks a file as
 * any write does, names it by its sha and puts it at its content address,
 * then answers once no more than `held` bytes wait on their puts, so however
 * long the stream, its files hold that much and the one in hand. A file is
 * held whole only up to {@link PIECE} bytes, so small files go up several at
 * once; a larger one streams to its address alone (`stored`), and is not read
 * whole to check that it decodes. `pinned` answers each file as a write
 * records it, bytes let go, once the last put is done, and `wrotePinned`
 * records them. A put that failed fails whichever of the two comes next.
 * `advice` words what to do about a picture that does not decode, where the
 * door has better to say than what to send instead.
 */
export let pinning = (
  blobs: Objects,
  held: number,
  reuse = false,
  advice?: Advice,
): Pinning => {
  let sent: Change[] = []
  let flying = new Set<Promise<void>>()
  let waiting = 0
  let failed: { error: unknown } | null = null
  let fail = () => {
    if (failed) throw failed.error
  }
  return {
    pin: async (file: { path: string; bytes: Put }) => {
      fail()
      let bytes = reuse && file.bytes instanceof Uint8Array
        ? file.bytes
        : await heldUpTo(file.bytes, PIECE)
      if (!(bytes instanceof Uint8Array)) {
        await Promise.all(flying)
        let { sha, size } = await streamedTo(prefixed(blobs, SHA), bytes)
        let f = { path: file.path.replace(/^\/+/, ''), sha, size }
        sent.push(f)
        fail()
        return f
      }
      await pictured([{ path: file.path, bytes }], advice)
      let [{ path, sha, size }] = await hashed([{ path: file.path, bytes }])
      let f = { path, sha, size }
      sent.push(f)
      waiting += f.size
      let key = addressed(f.sha)
      let put: Promise<void> = (async () => {
        if (!reuse || !await blobs.has(key)) await blobs.put(key, bytes)
      })()
        .catch((error) => void (failed ??= { error }))
        .finally(() => {
          waiting -= f.size
          flying.delete(put)
        })
      flying.add(put)
      while (waiting > held) await Promise.race(flying)
      fail()
      return f
    },
    pinned: async () => {
      await Promise.all(flying)
      fail()
      return sent
    },
  }
}

export let wrote = async (
  ...args: Parameters<typeof wroteAt>
): Promise<string[]> => (await wroteAt(...args)).paths

/**
 * Changes into an app's draft (written.ts `modifying`), with the wrangler
 * config the app serves by once they have landed, worked out beside them so
 * it adds no wait. Answers which paths the draft already held as sent, the
 * draft they landed in and the app's open drafts. With `replace`, all other
 * files under that folder are deleted in the same write.
 */
export let drafted = async (
  host: Drafting,
  space: Space,
  app: App,
  who: Who,
  changes: Change[],
  asked?: DraftTarget,
  replace?: string,
): Promise<Wrote> => {
  let raw = host.raw
  let config: Promise<Config> = Promise.resolve({})
  let keep = replace ? new Set(changes.map((c) => c.path)) : null
  let { already, draft, drafts, value: gone } = await modifying(
    raw,
    host.directory,
    space,
    app,
    who,
    (draft) => {
      let gone = keep
        ? own(Object.keys(draft.files)).filter((path) =>
          path.startsWith(`${replace}/`) && !keep.has(path)
        )
        : []
      let next = gone.length
        ? [...changes, ...gone.map((path) => ({ path }))]
        : changes
      config = configAfter(raw, next, draft)
      config.catch(() => {})
      return Promise.resolve({ changes: next, value: gone })
    },
    host.watching(space, app, who.person),
    asked,
  )
  if (!who.administrative) host.used(app)
  return { config: await config, already, draft, drafts, gone }
}

/**
 * The wrangler config an app serves by once `changes` have landed: bytes the
 * call sent, else what the draft holds after it. The draft names its files,
 * so an app with no wrangler file costs no read at all.
 */
let configAfter = async (raw: Objects, changes: Change[], draft: Draft) => {
  let sent = new Map(changes.map((c) => [c.path, c.bytes]))
  let files = applied(draft.files, changes)
  let view = viewOf(raw, draft.root, files)
  return (await configured((p) =>
    sent.get(p)
      ? Promise.resolve(sent.get(p) as Uint8Array<ArrayBuffer>)
      : p in files
      ? view.read(`${draft.root}/${p}`)
      : Promise.resolve(null)
  )).config
}

/**
 * What a write says about the bytes it stored: how many there are, their
 * sha256, for a `.json` file whether they parse, and for an icon.svg what it
 * becomes.
 *
 * A model writes a file by transcribing it, and a long one comes out with a
 * bracket run miscounted. Answering the measurement in the same call that
 * made the file means the mistake is caught where it was made, instead of
 * once the app is served broken (T-34337). The sha is what a second write
 * is compared against, and the byte count is what a hand-counted file is.
 */
export let stored = (
  path: string,
  bytes: Uint8Array | number,
  sha: string,
): string =>
  `${
    typeof bytes == 'number' ? bytes : bytes.byteLength
  } bytes, sha256 ${sha}` +
  (/\.(json|yml)$/.test(path) && typeof bytes != 'number'
    ? `, ${parses(path, bytes)}`
    : '') +
  (path == ICON_SVG ? ', rendered by the platform at each install size' : '')

// A declaration file's verdict, in its own language: a `.json` through
// JSON.parse, whose error carries the position — "at position 45971" names the
// bracket, and nothing else in the answer could — and a `.yml` through the
// YAML door, whose error names the line.
export let parses = (path: string, bytes: Uint8Array): string => {
  let text = decoded(bytes)
  let json = path.endsWith('.json')
  try {
    if (json) JSON.parse(text)
    else read(text, path)
    return 'parsed'
  } catch (e) {
    return `NOT valid ${json ? 'JSON' : 'YAML'} — ${(e as Error).message}`
  }
}

// Where a write landed, as its answer ends: the draft's id, and the person's
// other open drafts of the app, so a conversation goes on in the one it means
// (D-414) and releases only its own.
export let landedIn = (
  app: App,
  who: Who,
  id: string | null,
  drafts: AppDraft[],
): string => {
  if (!id) return ''
  let others = drafts.filter((d) =>
    d.eid != id && (!d.by || d.by == who.person)
  )
  return `\nIn draft ${id}: pass draft: '${id}' to go on in it, and to ` +
    'app_deploy to release it.' +
    (others.length
      ? ` Your other open drafts of ${app.slug}: ${
        others.map((d) => d.eid).join(', ')
      }.`
      : '')
}

/** The draft a call names, if it names one. */
export let draftArg = (args: Comp): string | null =>
  args.draft == null ? null : text(args.draft, 'draft')
