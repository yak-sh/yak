// A directory as an app: `yak admin push apps/mail` makes the app hold exactly
// the files in that directory, through the connector's own tools (app_new,
// app_files, app_deploy), the ones any assistant calls. Git is the app's
// source of code, so a file the directory no longer has is deleted from the
// app too.
//
// A change made on the platform is carried into git, never pushed over: the
// space's Operator fixing the app, or its copy edited on the app's page
// (@yaks/copy). A file the app holds that matches no text git has of it, and
// none a push from this box sent to that path (`sentTexts`), is such a change: bytes a
// manual push sent from an uncommitted or unlanded checkout are the app's own
// source, not the platform's. A file the checkout lacks is its own only where
// git held it or a push sent it at that same path of that app; any other was
// added on the platform, so it is carried into git, or left in the app when it
// is not text. The push merges the change over the checkout's
// file, against the newest text the app held that git has or a push sent
// (./merge.ts): copy.json by key, where a key edited on the page keeps the
// page's text, any other JSON file key by key, so no key is written twice,
// every other file by line. A Git checkout commits the merge and the release
// uses the committed bytes. Where git and the platform changed the same part,
// the platform's wins and git keeps its version in history. A generated lock
// both changed is cleared from the draft so the release compiler regenerates
// it from the merged package.json.
//
// A file is sent as text when its bytes are UTF-8 and as base64 when they are
// not (an icon, a .wasm). Dotfiles are left out: nothing the platform serves
// starts with a dot, and `.DS_Store` is not part of an app.
//
// An app's pictures, PDFs, fonts and sounds are released like its code, so an
// installed copy carries them, but git does not keep their bytes
// (apps/.gitignore). A checkout that lacks one leaves the copy the app already
// holds, so the next release takes it again; only a checkout that has the
// bytes changes it. The app's own `icon.png` is kept in git like code, and a
// change made to it on the platform is carried into git whole: bytes have no
// lines to merge, so the platform's bytes win.
//
// An app that has an `on-release.ts` makes files when it is released
// (./make.ts): its
// default export is given each of the app's files by path, from the release
// or, for a picture git does not keep, the copy the app holds, and what it
// returns is released with the app's files, so a picture derived from the
// app's own (a storefront's product shots) is made once per release, never on
// a request. `on-release.ts` runs on the box that releases and is not the
// app's, so it is not sent.
//
// Nor is a test of the repository's own suite (`repoTest`): it imports what
// only this repository has, and yaks.app runs every test an app holds on each
// deploy, where it could not load. A test an app can run is sent.
//
// The one file the app holds that git need not is the package-lock.json the
// compile writes beside a package.json (workers/yak esbuild.ts): it pins what
// the deploy installed, so a push keeps it while its package.json is pushed,
// and a push that changes nothing deploys nothing.

import * as fs from '@yaks/file/io'
import * as systemProcess from '@yaks/process/system'
import { dirname } from 'node:path'

import { CallError } from '@yaks/tools/errors'
import { type Reply, saidBy, valueOf } from './api.ts'
import { merge, type Merged } from './merge.ts'
import { decodeBase64, encodeBase64, type Making } from './make.ts'

/** Where an app keeps what it makes as it is released (./make.ts). */
export let ON_RELEASE = 'on-release.ts'

/** One file as app_files takes it. */
export type File = { path: string; content: string } | {
  path: string
  base64: string
}

/** Where a push goes: the app's slug, its space when the account has several,
 * and the title and access it is created with when it does not exist yet (the
 * slug, and app_new's own default, unless named). */
export type Target = {
  app: string
  space?: string
  title?: string
  access?: 'public' | 'open' | 'private'
}

/** A connector call, as ./api.ts `rpc` makes one. */
export type Ask = (method: string, params?: unknown) => Promise<unknown>

/** A push's current phase, delivered before and after its slow operations. */
export type PushProgress =
  | { phase: 'list'; state: 'start' }
  | { phase: 'list'; state: 'done'; count: number }
  | { phase: 'create' | 'deploy'; state: 'start' | 'done'; deployed?: boolean }
  | { phase: 'hash'; state: 'start'; count: number }
  | {
    phase: 'hash'
    state: 'done'
    count: number
    changed: number
    removed: number
  }
  | {
    phase: 'upload'
    state: 'start' | 'done'
    done: number
    total: number
    batch: number
  }
  | {
    phase: 'delete'
    state: 'start' | 'done'
    done: number
    total: number
    path: string
  }

/** A file merged into Git, with the hash of the platform file it carried. */
export type Carried = File & { from?: string }

export type Saved = Carried & { inGit?: boolean }

/** The checkout a push reads from, its earlier file contents and the
 * platform hashes it already merged, newest first. */
export type Checkout = {
  earlier: (path: string) => AsyncIterable<string | { sha: string }>
  /** Whether git ignores the file, so a checkout can lack it without its
   * source having dropped it. */
  ignores?: (path: string) => Promise<boolean>
  /** Save the merge and optionally report the saved bytes and Git status. */
  write?: (files: Carried[]) => Promise<Saved[] | void>
}

/** A push's base version, confirmation and progress, its bounded wait for
 * the connector's file data contract, and the checkout the platform's changes
 * merge into.
 * `review: false` is a push from the app's source (the deploy catch-up's
 * release of main): a base behind live deploys from live without asking, since
 * what was deployed since (a copy edit saved on the page, another push from the
 * same source) is not lost to it. Another release going live while it writes
 * its files starts the push again, reading live and loading the source again.
 * A base ahead of live still waits for `confirm`. */
export type PushOptions = {
  checkout?: Checkout
  /** What the release changes and why, passed through to app_deploy. */
  message?: string
  base?: number
  confirm?: boolean
  review?: boolean
  /** Files maintained in the app and carried into each release. */
  keep?: string[]
  /** The texts pushes from this box sent: the app's own source, never a
   * platform change, whatever checkout or account sent them. */
  sent?: Sent
  remember?: (version: number) => void | Promise<void>
  /** What runs an app's on-release.ts (./make.ts `making`); without it, an
   * app's on-release.ts makes nothing. */
  make?: Making
  wait?: number
  poll?: number
  progress?: (event: PushProgress) => void
}

// An app_files write does per-file object-store and hashing work before its
// MCP request can answer. Bound both parallel work and request bytes so a
// directory with hundreds of files does not exhaust that request's deadline.
let MAX_FILES = 16
let MAX_BYTES = 256 * 1024

let batches = (files: File[]): File[][] => {
  let out: File[][] = []
  let group: File[] = []
  let bytes = 0
  for (let f of files) {
    let size = new TextEncoder().encode(JSON.stringify(f)).byteLength
    if (
      group.length && (group.length == MAX_FILES || bytes + size > MAX_BYTES)
    ) {
      out.push(group)
      group = []
      bytes = 0
    }
    group.push(f)
    bytes += size
  }
  if (group.length) out.push(group)
  return out
}

let utf8 = new TextDecoder('utf-8', { fatal: true, ignoreBOM: true })

/** A file's bytes as app_files takes them: text when they are UTF-8, base64
 * when they are not. */
export let fileOf = (path: string, bytes: Uint8Array): File => {
  try {
    return { path, content: utf8.decode(bytes) }
  } catch {
    return { path, base64: encodeBase64(bytes) }
  }
}

let bytesOf = (file: File) =>
  'content' in file
    ? new TextEncoder().encode(file.content)
    : decodeBase64(file.base64)

let sha256 = async (bytes: Uint8Array<ArrayBuffer>) => {
  let hash = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes))
  return Array.from(hash, (b) => b.toString(16).padStart(2, '0')).join('')
}

/** The sha256 of a file's bytes, as app_files names them. */
export let shaOf = (file: File): Promise<string> => sha256(bytesOf(file))

let ASSET =
  /\.(pdf|png|jpe?g|gif|webp|avif|ico|ttf|otf|woff2?|mp3|wav|ogg|m4a|mp4|webm)$/i

/// asset('yaks-stamp.png') -> true
/// asset('fonts/EBGaramond.woff2') -> true
/// asset('icon.png') -> false
/// asset('art/icon.png') -> true
/// asset('main.css') -> false
/** Whether the file at `path` is a picture, PDF, font or sound whose bytes git does
 * not keep (apps/.gitignore): every one but the app's icon. */
export let asset = (path: string) => ASSET.test(path) && path != 'icon.png'

let IMPORTED = /\b(?:from|import)\s*\(?\s*(['"])([^'"\n]+)\1/g

// Whether a relative import from the file at `path` leaves the app's directory.
let leaves = (path: string, spec: string) => {
  if (!spec.startsWith('.')) return false
  let depth = path.split('/').length - 1
  for (let part of spec.split('/')) {
    if (part == '..') depth--
    else if (part != '.') depth++
    if (depth < 0) return true
  }
  return false
}

/// repoTest({ path: 'a_test.ts', content: "import { test } from '@yaks/testing'" }) -> true
/// repoTest({ path: 'a_test.ts', content: "import { b } from '../b.ts'" }) -> true
/// repoTest({ path: 'lib/a_test.ts', content: "import { b } from '../b.ts'" }) -> false
/// repoTest({ path: 'a.ts', content: "import { test } from '@yaks/testing'" }) -> false
/** Whether a file is a test of the repository's suite rather than the app's:
 * one that imports @yaks/testing or a file outside the app's directory, which
 * no app can load. */
export let repoTest = (f: File): boolean =>
  /_test\.[jt]sx?$/.test(f.path) && 'content' in f &&
  [...f.content.matchAll(IMPORTED)].some(([, , spec]) =>
    /^@yaks\/testing(\/|$)/.test(spec) || leaves(f.path, spec)
  )

/// repoFile({ path: 'deno.json', content: '{}' }) -> true
/// repoFile({ path: 'lib/deno.json', content: '{}' }) -> false
/// repoFile({ path: 'main.ts', content: '' }) -> false
/** Whether a file in an app's directory is the repository's and no part of the
 * app: a test of the repository's suite (`repoTest`), or the `deno.json`
 * holding the settings Deno formats and lints the directory with. */
export let repoFile = (f: File): boolean => f.path == SETTINGS || repoTest(f)

let SETTINGS = 'deno.json'

// What a link in an app's directory points at. A directory copied without its
// neighbors keeps links to nothing: the settings link is no part of the app,
// and any other is the caller's to correct.
let linked = async (dir: string, path: string) => {
  try {
    return await fs.stat(`${dir}/${path}`)
  } catch (e) {
    if (!fs.isNotFound(e)) throw e
    if (path == SETTINGS) return
    throw new CallError('dir', `${path} in ${dir} links to a missing file.`)
  }
}

/** Every file under `dir`, paths relative to it, dotfiles left out, sorted.
 * A link to a file is that file's bytes, so an app can serve a file kept in a
 * package (apps/yak-sh's gouache.css is @yaks/ui's); a link to a directory is
 * not walked, as an app's `api` link points at what the platform serves. */
export let read = async (dir: string): Promise<File[]> => {
  let files: File[] = []
  let walk = async (rel: string) => {
    for await (let e of fs.readDir(`${dir}/${rel}`)) {
      if (e.name.startsWith('.')) continue
      let path = rel ? `${rel}/${e.name}` : e.name
      if (e.isDirectory) await walk(path)
      else if (
        e.isFile || e.isSymlink && (await linked(dir, path))?.isFile
      ) {
        files.push(fileOf(path, await fs.readFile(`${dir}/${path}`)))
      }
    }
  }
  await walk('')
  return files.sort((a, b) => a.path < b.path ? -1 : 1)
}

let LOCK = 'package-lock.json'
let PACKAGE = 'package.json'

// A lock the compile wrote beside a package.json the directory still has.
let pinned = (path: string, keep: Set<string>) =>
  /(^|\/)package-lock\.json$/.test(path) &&
  keep.has(path.replace(/package-lock\.json$/, 'package.json'))

let reply = async (ask: Ask, name: string, args: Record<string, unknown>) =>
  await ask('tools/call', { name, arguments: args }) as Reply

// What a tool said, for the person running the push.
let call = async (ask: Ask, name: string, args: Record<string, unknown>) =>
  saidBy(await reply(ask, name, args))

let filesIn = (value: Record<string, unknown>) => {
  let files = value.files
  if (
    !Array.isArray(files) ||
    files.some((f) =>
      !f || typeof f != 'object' ||
      typeof (f as { path?: unknown }).path != 'string'
    )
  ) {
    throw new Error('app_files answered malformed file data')
  }
  // A checkout can reach an older Worker while its own commit deploys.
  if (
    value.unreleased == null &&
    files.every((f) => (f as { sha?: unknown }).sha == null)
  ) return null
  if (
    typeof value.unreleased != 'boolean' ||
    files.some((f) =>
      !/^[0-9a-f]{64}$/.test(String((f as { sha?: unknown }).sha))
    )
  ) throw new Error('app_files answered malformed file data')
  if (value.version == null) return null
  if (
    typeof value.version != 'number' || !Number.isSafeInteger(value.version) ||
    value.version < 0
  ) throw new Error('app_files answered malformed version data')
  return {
    held: new Map(files.map((f) => [
      (f as { path: string }).path,
      (f as { sha: string }).sha,
    ])),
    unreleased: value.unreleased,
    version: value.version,
    draft: typeof value.draft == 'string' ? value.draft : undefined,
    lockRemoved: typeof value.draft == 'string' &&
      Array.isArray(value.drafts) &&
      value.drafts.some((draft) =>
        draft?.draft == value.draft && Array.isArray(draft.paths) &&
        draft.paths.includes(LOCK)
      ) && !files.some((f) => f.path == LOCK),
  }
}

// The files an app holds, read off the list's answer as data: its words are
// for a person, and carry more than the list (the unseen block). A checkout
// may speak the new data contract before the Worker built from that checkout
// is live. Wait through that bounded rollout gap; a refusal still throws from
// `valueOf` at once, and a server that never catches up is still a defect.
let listed = async (
  ask: Ask,
  at: Record<string, string>,
  opts: PushOptions,
  allowMissing = false,
) => {
  let wait = opts.wait ?? 120_000
  let deadline = Date.now() + wait
  for (;;) {
    let value = valueOf(
      await reply(ask, 'app_files', {
        ...at,
        op: 'list',
        ...(allowMissing ? { allow_missing: true } : {}),
      }),
    )
    if (value) {
      if (allowMissing && value.missing === true) return null
      let files = filesIn(value)
      if (files) return files
    }
    if (Date.now() >= deadline) {
      throw new Error(
        `app_files answered no file hashes or version after ${
          Math.round(wait / 1000)
        }s`,
      )
    }
    await new Promise((go) => setTimeout(go, opts.poll ?? 3_000))
  }
}

// The file at `path` the app holds as `sha`, as the platform changed it and
// merged over the checkout's (`ours`, empty where git no longer has it), or
// nothing when the app holds a text git has had at that path.
// The merge's base is the newest text the app held that either knows.
let carried = async (
  ask: Ask,
  at: Record<string, string>,
  path: string,
  sha: string,
  ours: string,
  checkout: Checkout,
  sent?: Sent,
) => {
  let texts = [ours]
  for await (let prior of checkout.earlier(path)) {
    if (typeof prior == 'string') texts.push(prior)
    else if (prior.sha == sha) return
  }
  let shas = await Promise.all(texts.map((content) => shaOf({ path, content })))
  if (shas.includes(sha)) return
  let live = valueOf(await reply(ask, 'app_files', { ...at, op: 'read', path }))
  if (typeof live?.content != 'string') return
  let past = valueOf(
    await reply(ask, 'app_files', { ...at, op: 'history', path }),
  )
  if (!Array.isArray(past?.replaced)) {
    throw new Error(`app_files answered no ${path} history`)
  }
  let base = ''
  for (let { sha } of past.replaced as { sha?: unknown }[]) {
    let i = shas.indexOf(String(sha))
    let text = i < 0 ? await sent?.text(String(sha)) : texts[i]
    if (text != null) {
      base = text
      break
    }
  }
  return merge(path, ours, live.content, base)
}

// The bytes the app holds at `path` as `sha`, when the platform changed them:
// bytes git never had and no push from this box sent. Bytes have no lines to
// merge, so they are carried whole.
let carriedBytes = async (
  ask: Ask,
  at: Record<string, string>,
  path: string,
  sha: string,
  checkout: Checkout,
  sent?: Sent,
) => {
  if (await sent?.to(sha, at, path)) return
  for await (let prior of checkout.earlier(path)) {
    let had = typeof prior == 'string'
      ? await shaOf({ path, content: prior })
      : prior.sha
    if (had == sha) return
  }
  return await heldBytes(ask, at, path)
}

// What becomes of a file the app holds as `sha` and the checkout lacks. It is
// deleted when git held those bytes at that path, or a push from this box sent
// them there: the source dropped it. Equal bytes sent to another path or app
// say nothing about this one. Any other file was added on the platform: its
// text is carried into git, and a file with no text to carry is left in the
// app. A release from git also leaves a file git never held at that path, and
// every push leaves one git ignores.
let lacked = async (
  ask: Ask,
  at: Record<string, string>,
  path: string,
  sha: string,
  checkout: Checkout,
  sent: Sent | undefined,
  release: boolean,
): Promise<Merged | 'delete' | 'leave'> => {
  if (await checkout.ignores?.(path)) return 'leave'
  let known = false
  for await (let prior of checkout.earlier(path)) {
    known = true
    let had = typeof prior == 'string'
      ? await shaOf({ path, content: prior })
      : prior.sha
    if (had == sha) return 'delete'
  }
  if (await sent?.to(sha, at, path)) {
    return release && !known ? 'leave' : 'delete'
  }
  let merged = await carried(ask, at, path, sha, '', checkout, sent)
  return merged?.content ? merged : 'leave'
}

// Each file the app holds as the platform changed it, merged over the
// checkout's: one `local` holds with other bytes, or one it lacks. `left` are
// the files it lacks that stay in the app without being carried.
let changes = async (
  ask: Ask,
  at: Record<string, string>,
  local: File[],
  hashes: string[],
  held: Map<string, string>,
  checkout: Checkout,
  { keep: kept = [], sent, review }: Pick<
    PushOptions,
    'keep' | 'sent' | 'review'
  >,
) => {
  let keep = new Set([...local.map((f) => f.path), ...kept])
  let ours = new Map(local.map((f, i) => [f.path, { f, sha: hashes[i] }]))
  let compiled = ours.has(PACKAGE) || held.has(PACKAGE)
  let out: Carried[] = []
  let left: string[] = []
  let relock = false
  for (let [path, sha] of held) {
    let mine = ours.get(path)
    if (
      mine
        ? mine.sha == sha
        : keep.has(path) || pinned(path, keep) || asset(path)
    ) continue
    if (mine && !('content' in mine.f)) {
      let bytes = await carriedBytes(ask, at, path, sha, checkout, sent)
      if (bytes) out.push({ ...fileOf(path, bytes), from: sha })
      continue
    }
    if (!mine) {
      let fate = await lacked(
        ask,
        at,
        path,
        sha,
        checkout,
        sent,
        review === false,
      )
      if (fate == 'leave') left.push(path)
      else if (fate != 'delete') {
        if (path == LOCK && compiled && fate.conflict) relock = true
        else out.push({ path, content: fate.content, from: sha })
      }
      continue
    }
    if (await sent?.to(sha, at, path)) continue
    let text = 'content' in mine.f ? mine.f.content : ''
    let merged = await carried(ask, at, path, sha, text, checkout, sent)
    if (path == LOCK && compiled && merged?.conflict) {
      relock = true
    } else if (merged && merged.content != text) {
      out.push({ path, content: merged.content, from: sha })
    }
  }
  return { carry: out, left, relock }
}

// The compiler writes the regenerated lock into its release. Keep those
// bytes in the checkout too, provided this is still the release we made.
let keepLock = async (
  ask: Ask,
  at: Record<string, string>,
  opts: PushOptions,
  version: number,
  previous: string | undefined,
) => {
  let write = opts.checkout?.write
  if (!write) return
  let fresh = await listed(ask, at, opts)
  let sha = fresh?.held.get(LOCK)
  if (!sha || fresh?.version != version) return
  let lock = valueOf(
    await reply(ask, 'app_files', { ...at, op: 'read', path: LOCK }),
  )
  if (lock?.version != version || typeof lock.content != 'string') return
  if (lock.sha == sha && lock.content != previous) {
    await write([{ path: LOCK, content: lock.content, from: sha }])
  }
}

// The bytes of the file the app holds at `path`, read a MiB at a time.
let heldBytes = async (ask: Ask, at: Record<string, string>, path: string) => {
  let parts: Uint8Array[] = []
  for (let offset: number | null = 0; offset != null;) {
    let value = valueOf(
      await reply(ask, 'app_files', {
        ...at,
        op: 'read',
        path,
        encoding: 'base64',
        offset,
      }),
    )
    if (typeof value?.base64 != 'string') {
      throw new Error(`app_files answered no bytes for ${path}`)
    }
    parts.push(bytesOf({ path, base64: value.base64 }))
    offset = typeof value.next_offset == 'number' ? value.next_offset : null
  }
  let out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0))
  parts.reduce((at, p) => (out.set(p, at), at + p.length), 0)
  return out
}

// `local` with what its on-release.ts makes from it, each made file in place of
// any file of its path.
let made = async (
  ask: Ask,
  at: Record<string, string>,
  local: File[],
  making: Making,
) => {
  let by = new Map(local.map((f) => [f.path, f]))
  let files = await making(ON_RELEASE, local, async (path) => {
    let f = by.get(path)
    return f ? bytesOf(f) : await heldBytes(ask, at, path)
  })
  let out = new Set(files.map((f) => f.path))
  return [
    ...local.filter((f) => !out.has(f.path)),
    ...files.map((f) => fileOf(f.path, f.bytes)),
  ].sort((a, b) => a.path < b.path ? -1 : 1)
}

/** The source and its merge history, loaded after the live version is read. */
export type PushSource = () => Promise<{
  files: File[]
  checkout?: Checkout
  message?: string
  /** Check that these files still come from the current Git source. */
  check?: () => Promise<void>
}>

/** The source moved before this push could release it. */
export class ReleaseSourceMoved extends Error {}

/** Publish a directory, reloading its source on every automatic retry. */
export let push = async (
  ask: Ask,
  source: File[] | PushSource,
  to: Target,
  opts: PushOptions = {},
): Promise<string[]> => {
  let said: string[] = []
  for (let races = 3;; races--) {
    try {
      return [...said, ...await pushing(ask, source, to, opts)]
    } catch (error) {
      if (opts.review !== false || !races) throw error
      if (error instanceof LiveMoved) said.push(error.message)
      else if (!(error instanceof ReleaseSourceMoved)) throw error
    }
  }
}

class LiveMoved extends Error {}

// Older Workers can still return a missing-app refusal during rollout.
let missingApp = (error: unknown, app: string) =>
  error instanceof CallError &&
  (error.code == 'missing' || error.code == 'mcp_tool') &&
  error.message.split('\n').some((line) =>
    line.startsWith(`no app ${app} in `) || line == `no app ${app}`
  )

// Only throw away a draft opened by this automatic attempt, not edits made
// in an existing draft or a manual push's draft awaiting confirmation.
let dropDraft = async (ask: Ask, at: Record<string, string>) => {
  if (at.draft && at.draft != 'new') {
    await call(ask, 'app_files', { ...at, op: 'discard' })
  }
}

let pushing = async (
  ask: Ask,
  source: File[] | PushSource,
  to: Target,
  opts: PushOptions,
): Promise<string[]> => {
  let at = { app: to.app, ...to.space ? { space: to.space } : {} }
  let said: string[] = []
  opts.progress?.({ phase: 'list', state: 'start' })
  let separate = opts.review === false && typeof source == 'function'
  let reading = separate ? { ...at, draft: 'new' } : at
  let held = await listed(ask, reading, opts, true).catch((e) => {
    if (!missingApp(e, to.app)) throw e
    return null
  })
  let loaded = typeof source == 'function' ? await source() : { files: source }
  let local = loaded.files, given = local
  if (!local.length) throw new CallError('dir', 'no files to push')
  opts = {
    ...opts,
    ...loaded.checkout && { checkout: loaded.checkout },
    ...loaded.message && { message: loaded.message },
  }
  if (!held) {
    await loaded.check?.()
    opts.progress?.({ phase: 'create', state: 'start' })
    said.push(
      await call(ask, 'app_new', {
        slug: to.app,
        title: to.title ?? to.app,
        blank: true,
        ...to.space ? { space: to.space } : {},
        ...to.access ? { access: to.access } : {},
      }),
    )
    opts.progress?.({ phase: 'create', state: 'done' })
    held = {
      held: new Map(),
      unreleased: true,
      version: 0,
      draft: undefined,
      lockRemoved: false,
    }
  } else {
    opts.progress?.({ phase: 'list', state: 'done', count: held.held.size })
  }
  // A remembered base past live means live went back (a rollback through
  // another door) since this checkout deployed. Pushing would undo that, so
  // it is asked for before a single file is written, and once confirmed the
  // push starts from what is live.
  if (opts.base != null && opts.base > held.version && !opts.confirm) {
    return [
      ...said,
      `live is v${held.version}, behind v${opts.base} this checkout last ` +
      'deployed (rolled back elsewhere); nothing was written, confirm with ' +
      '--confirm to deploy these files over it',
    ]
  }
  let base = opts.base != null && opts.base <= held.version &&
      opts.review !== false
    ? opts.base
    : held.version
  if (base != opts.base) await opts.remember?.(base)
  // app_files can select another author's lone draft, which an implicit
  // app_deploy won't release. Keep the draft the list or first write names.
  let staged = { ...reading, ...held.draft ? { draft: held.draft } : {} }
  let stage = async (args: Record<string, unknown>) => {
    let out = valueOf(await reply(ask, 'app_files', { ...staged, ...args }))
    if (typeof out?.draft == 'string') staged.draft = out.draft
    if (separate && (!staged.draft || staged.draft == 'new')) {
      throw new Error('app_files did not name the push draft')
    }
  }
  if (opts.make && local.some((f) => f.path == ON_RELEASE)) {
    local = await made(ask, staged, local, opts.make)
  }
  local = local.filter((f) => f.path != ON_RELEASE)
  opts.progress?.({ phase: 'hash', state: 'start', count: local.length })
  let hashes = await Promise.all(local.map(shaOf))
  let checkout = opts.checkout
  let { carry, left, relock } = checkout
    ? await changes(ask, staged, local, hashes, held.held, checkout, opts)
    : { carry: [], left: [], relock: false }
  if (carry.length) {
    await loaded.check?.()
    let written = await checkout?.write?.(carry)
    let saved: File[] = (written ?? carry).map((f) =>
      'content' in f
        ? { path: f.path, content: f.content }
        : { path: f.path, base64: f.base64 }
    )
    let by = new Map(saved.map((f) => [f.path, f]))
    let had = new Set(local.map((f) => f.path))
    local = [
      ...local.map((f) => by.get(f.path) ?? f),
      ...saved.filter((f) => !had.has(f.path)),
    ]
    hashes = await Promise.all(local.map(shaOf))
    let onDisk = new Set(
      written?.filter((f) => f.inGit === false).map((f) => f.path),
    )
    said.push(
      ...carry.map((f) =>
        `${f.path}: kept the change made on the platform` +
        (checkout?.write && !onDisk.has(f.path) ? ', in git too' : '')
      ),
    )
  }
  // Left out only now, so a change made to one on the platform was first merged
  // against the checkout's text.
  let shas = new Map(local.map((f, i) => [f.path, hashes[i]]))
  local = local.filter((f) => !repoFile(f))
  // A retry may find the deletion already staged in its draft.
  relock ||= held.lockRemoved && local.some((f) => f.path == LOCK)
  let keep = new Set([
    ...local.map((f) => f.path),
    ...opts.keep ?? [],
    ...left,
  ])
  let changed = local.filter((f) =>
    !(relock && f.path == LOCK) && held.held.get(f.path) != shas.get(f.path)
  )
  let gone = [...held.held.keys()].filter((p) =>
    relock && p == LOCK || !keep.has(p) && !pinned(p, keep) && !asset(p)
  )
  opts.progress?.({
    phase: 'hash',
    state: 'done',
    count: local.length,
    changed: changed.length,
    removed: gone.length,
  })
  // Recorded before any is written, so a push that stops part way still
  // knows the bytes it left as its own.
  await opts.sent?.keep(changed, at)
  let done = 0
  for (let batch of batches(changed)) {
    opts.progress?.({
      phase: 'upload',
      state: 'start',
      done,
      total: changed.length,
      batch: batch.length,
    })
    await stage({ files: batch })
    done += batch.length
    opts.progress?.({
      phase: 'upload',
      state: 'done',
      done,
      total: changed.length,
      batch: batch.length,
    })
  }
  done = 0
  for (let path of gone) {
    opts.progress?.({
      phase: 'delete',
      state: 'start',
      done,
      total: gone.length,
      path,
    })
    await stage({ op: 'delete', path })
    opts.progress?.({
      phase: 'delete',
      state: 'done',
      done: ++done,
      total: gone.length,
      path,
    })
  }
  if (!changed.length && !gone.length && (!held.unreleased || separate)) {
    return [...said, 'no files changed']
  }
  said.push(
    `wrote ${changed.length} file${changed.length == 1 ? '' : 's'}` +
      (gone.length ? `, deleted ${gone.join(', ')}` : ''),
  )
  try {
    await loaded.check?.()
  } catch (error) {
    if (separate && error instanceof ReleaseSourceMoved) {
      await dropDraft(ask, staged)
    }
    throw error
  }
  opts.progress?.({ phase: 'deploy', state: 'start' })
  // A release that outlasts app_deploy's patience answers that it is still
  // running; the same call again waits for it and answers how it ended.
  let args = {
    ...staged,
    base,
    ...typeof source == 'function' && opts.confirm
      ? { if_live: held.version }
      : {},
    ...opts.confirm ? { confirm: true } : {},
    ...opts.message ? { message: opts.message } : {},
  }
  let deployed = await reply(ask, 'app_deploy', args)
  let value = valueOf(deployed)
  while (value?.running === true) {
    let handle = value.result_handle
    deployed = typeof handle == 'string' && handle
      ? await reply(ask, 'result_wait', { result_handle: handle })
      : await reply(ask, 'app_deploy', args)
    value = valueOf(deployed)
  }
  if (
    typeof value?.deployed != 'boolean' ||
    typeof value.version != 'number' || !Number.isSafeInteger(value.version) ||
    value.version < 0
  ) throw new Error('app_deploy answered malformed version data')
  said.push(saidBy(deployed))
  if (value.deployed) {
    if (relock) {
      let old = given.find((f) => f.path == LOCK)
      await keepLock(
        ask,
        reading,
        opts,
        value.version,
        old && 'content' in old ? old.content : undefined,
      )
    }
    await opts.remember?.(value.version)
  } else if (opts.review === false) {
    if (value.version > base) {
      if (separate) await dropDraft(ask, staged)
      throw new LiveMoved(
        `live moved to v${value.version} during this release; pushed again`,
      )
    }
    throw new Error(`app_deploy deployed nothing: ${said.join('; ')}`)
  } else said.push('confirm with --confirm to deploy these files')
  opts.progress?.({ phase: 'deploy', state: 'done', deployed: value.deployed })
  return said
}

/** Where the box keeps its push bases: beside its graph, or in ~/.yak for a
 * graph kept in memory. */
export let homeOf = (db?: string): string =>
  db && db != ':memory:' ? dirname(db) : `${systemProcess.env.get('HOME')}/.yak`

/** A checkout's last read or deployed version for one target. Each target has
 * its own file beside the box's graph; it stays independent of other checkouts
 * and survives process restarts. No source file is written or uploaded. */
export let versions = async (
  home: string,
  key: string,
): Promise<Pick<PushOptions, 'base' | 'remember'>> => {
  let hash = await shaOf({ path: '', content: key })
  let dir = `${home}/push`
  let path = `${dir}/${hash}.json`
  let base: number | undefined
  try {
    let value = JSON.parse(await fs.readTextFile(path))
    if (typeof value != 'number' || !Number.isSafeInteger(value) || value < 0) {
      throw new Error(`invalid push base version in ${path}`)
    }
    base = value
  } catch (e) {
    if (!fs.isNotFound(e)) throw e
  }
  return {
    base,
    remember: async (version) => {
      await fs.mkdir(dir, { recursive: true })
      let temporary = await fs.makeTempFile({ dir, prefix: hash })
      try {
        await fs.writeTextFile(temporary, JSON.stringify(version))
        await fs.rename(temporary, path)
      } catch (e) {
        await fs.remove(temporary)
        throw e
      }
    },
  }
}

type At = { app?: string; space?: string }

/** What pushes sent, by its sha256: a text, or bytes that are not UTF-8. */
export type Sent = {
  /** The text a push sent, or nothing. */
  text: (sha: string) => Promise<string | undefined>
  /** Whether a push sent these bytes to this path of this app. */
  to: (sha: string, app: At, path: string) => Promise<boolean>
  keep: (files: File[], app: At) => Promise<void>
}

/** How long a sent text is kept since a push last sent it: as long as the
 * platform keeps a file's history (workers/yak written.ts `AGE`). */
let SENT_AGE = 30 * 24 * 60 * 60_000

/** The texts any push from this box sent, beside its push bases. A text the
 * app holds at a path one of them sent it to is the app's own source, whichever
 * checkout, account or release of main sent it, so no push carries it into git as a
 * change made on the platform: a manual push of uncommitted or unlanded work
 * is not merged back by the next push, nor by the deploy catch-up. A text
 * sent again is kept again, and one not sent for {@link SENT_AGE} is let go. */
export let sentTexts = (home: string): Sent => {
  let dir = `${home}/push/sent`
  let exists = (path: string) =>
    fs.stat(path).then(() => true, (e) => {
      if (fs.isNotFound(e)) return false
      throw e
    })
  // An empty file beside the bytes, naming where they were sent.
  let mark = async (sha: string, { space, app }: At, path: string) =>
    `${dir}/${sha}-${await shaOf({
      path: '',
      content: JSON.stringify([space ?? null, app, path]),
    })}`
  return {
    text: async (sha) => {
      if (!/^[0-9a-f]{64}$/.test(sha)) return
      try {
        return await fs.readTextFile(`${dir}/${sha}`)
      } catch (e) {
        if (!fs.isNotFound(e)) throw e
      }
    },
    to: async (sha, app, path) => await exists(await mark(sha, app, path)),
    keep: async (files, app) => {
      if (!files.length) return
      await fs.mkdir(dir, { recursive: true })
      for (let file of files) {
        let sha = await shaOf(file)
        let path = `${dir}/${sha}`
        let temporary = await fs.makeTempFile({ dir, prefix: '.sending' })
        try {
          await fs.writeFile(temporary, bytesOf(file))
          await fs.rename(temporary, path)
        } catch (e) {
          await fs.remove(temporary)
          throw e
        }
        await fs.writeTextFile(await mark(sha, app, file.path), '')
      }
      let old = Date.now() - SENT_AGE
      for await (let entry of fs.readDir(dir)) {
        let path = `${dir}/${entry.name}`
        let info = await fs.stat(path).catch((e) => {
          if (fs.isNotFound(e)) return
          throw e
        })
        if (info?.mtime && info.mtime.getTime() < old) {
          await fs.remove(path).catch((e) => {
            if (!fs.isNotFound(e)) throw e
          })
        }
      }
    },
  }
}
