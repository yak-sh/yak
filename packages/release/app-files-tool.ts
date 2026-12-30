// app_files: read, write and restore an app's files, in its draft or in the
// release people see. A host lends the app a call names and what is dropped
// with a discarded draft; the rest is the release's and the draft's.
import {
  draftArg,
  drafted,
  type Drafting,
  fannedAt,
  landedIn,
  type Sent,
  stored,
  wroteAt,
  wrotePinned,
} from './draft-files.ts'
import { sentOnce } from '@yaks/outside/http'
import { commandRef, refusalWords } from '@yaks/tools/errors'
import { releaseFiles, type Releasing, rowCount, them } from './app-release.ts'
import { fileInputs } from './app-tools-vocab.ts'
import { digest, token } from '@yaks/graph/sha256'
import { size, toBase64 } from '@yaks/fp'
import { FILE_BYTES } from '@yaks/code-mode'
import { type Config, configured } from '@yaks/store/app-worker-config'
import {
  bodyOf,
  holding as heldUpTo,
  mimeOf,
  type Objects,
  PIECE,
  prefixed,
  stored as streamedTo,
} from '@yaks/blob'
import { viewOf } from './release-files.ts'
import { CallError } from '@yaks/tools'
import { entryPages, sourceOnly, whereIn } from '@yaks/serving/files'
import type { App, Space } from '@yaks/platform/directory-types'
import { overBudget } from '@yaks/directory/directory-pages'
import { styleGuideRead } from '@yaks/platform/routes'
import { VOCABS } from '@yaks/platform/names'
import { fileOperation, writesFiles } from '@yaks/connector/file-operation'
import { vouched, type Who } from '@yaks/platform/caller'
import { type Clock, clock } from '@yaks/workerd/timing'
import { type Edit, patching } from './app-patch.ts'
import { releaseMessage } from './release-record.ts'
import {
  addressed,
  type Files,
  noFile,
  noted,
  own,
  recent,
  releases,
  SHA,
  type Version,
} from '@yaks/platform/versions'
import {
  crossedPaths,
  draftDeleted,
  draftPaths,
  draftWords,
  pathWords,
  toolDraft,
} from './draft-choice.ts'
import {
  anew,
  type AppDraft,
  deleting,
  discarded,
  type Draft,
  drafting,
  draftsOf,
  type DraftTarget,
  fromOutside,
  goingBack,
  history,
  keptFile,
  modifying,
  NEW,
  ownBy,
  replaced,
  restoring,
  selecting,
  when,
  whichDraft,
  type Written,
} from './written.ts'
import { bytesOf, flag, refuse, text } from '@yaks/tools/arguments'
import { background, caught } from '@yaks/workerd/defects'
import { Stale } from '@yaks/graph/errors'
import type { Comp } from '@yaks/graph'
import type { Answer, AppWork, Showcase } from './app-tools.ts'
import type { Directory } from '@yaks/directory/directory'
import { glance, pack, perusal, peruse } from './file-read.ts'
import { appUrl, type Host } from '@yaks/platform/host'
import type { Reach } from '@yaks/platform/tool-reach'

/** What a host lends the file tool beside its drafts and releases. */
export type Filing = {
  /** the app a call names, `write` asking for a writer's seat; with
   * `allowMissing`, a space without that app answers no app */
  app: (
    args: Comp,
    write: boolean,
    allowMissing: boolean,
  ) => Promise<{ space: Space; app?: App | null; who: Who }>
  /** which agents are on an app, as lines and as data */
  working?: (
    at: { space: Space; app: App; who: Who },
  ) => Promise<{ lines: string[]; rows: object[] }>
  /** the call whose writes share one draft, where it is not this one */
  draftCall?: string
  /** drop what a discarded draft's preview kept */
  unbranched: (space: Space, app: App, draft: AppDraft) => Promise<void>
}

// What app_files does to a file, in the order an app is built, and what each
// takes: the op's schema and its refusal both say them from here.
let TAKES: Record<string, string> = {
  list: 'an optional draft',
  read: 'path, paths, or neither for every text file',
  write:
    'path and content (base64 for bytes), or files: [{path, content}, …], where sha in place of content copies a file the app holds',
  patch: 'path, find and replace, or edits: [{path, find, replace}, …]',
  fetch: 'path and url',
  delete: 'path',
  history: 'path',
  restore: 'path with optional sha or at, or no path to undo the last write',
  discard: 'draft when several drafts are open',
  describe: 'a short title and explanation in message',
}

let OPS = Object.keys(TAKES)

let DEFAULT_OP = 'A call with app and optional space or draft lists files. ' +
  'Omit op to read by path or paths, write with content or files, or patch with find and replace or edits.'

// The names a caller that meant `content` sends it under.
let CONTENTISH = ['contents', 'text', 'body', 'code', 'source', 'html', 'data']

// The refusal of a call with no op and nothing to write (the schema refuses an
// op it does not list): the likely fix first, read off what the call did send,
// then any argument the tool has no use for, since a caller that left the op
// out has often guessed a name too (`contents` for `content`).
let opless = (args: Comp) => {
  let stray = Object.keys(args).filter((k) => !Object.hasOwn(fileInputs, k))
  let unused = stray.length
    ? [' ', commandRef('app_files'), ` takes no ${stray.join(', ')}.`]
    : []
  let meant = args.edits != null || args.find != null || args.replace != null
    ? 'patch'
    : args.url != null
    ? 'fetch'
    : args.paths != null
    ? 'read'
    : args.sha != null || args.at != null
    ? 'restore'
    : null
  if (meant) {
    return `Set op: '${meant}'. ${meant} takes ${TAKES[meant]}.`
  }
  let named = stray.find((k) => CONTENTISH.includes(k))
  if (named) {
    return refusalWords(
      `Send the file's text as content, not ${named}: a write takes ` +
        `${TAKES.write}, and may leave op out.`,
      ...unused,
    )
  }
  return refusalWords(
    DEFAULT_OP + ' The available operations are ' +
      OPS.map((op) => `${op} (${TAKES[op]})`).join('; ') + '.',
    ...unused,
  )
}

// Give a terse argument refusal the shape its op takes (T-1031).
// A refusal with its own recovery already says what to send.
let fileReadAdvice = async (
  args: Comp,
  run: () => Promise<Answer>,
): Promise<Answer> => {
  try {
    return await run()
  } catch (error) {
    let op = fileOperation(args)
    if (!overBudget(error) || !['list', 'read'].includes(op)) {
      throw error
    }
    let { space, app, draft, path, paths, encoding, offset } = args
    let at = { space, app, draft }
    let call = (input: Comp) => commandRef('app_files', { ...at, ...input })
    let asked = typeof path == 'string'
      ? path
      : Array.isArray(paths)
      ? paths[0]
      : undefined
    let same = call({ op: args.op, path, paths, encoding, offset })
    let detail = op == 'read' && paths == null && path != null
      ? refusalWords(
        "Retry when the Store's other reads finish with ",
        same,
        '.',
      )
      : op == 'read' && asked
      ? refusalWords(
        'Read one path at a time, starting with ',
        call({ op: 'read', path: asked }),
        '.',
      )
      : op == 'list'
      ? refusalWords(
        "Retry the listing when the Store's other reads finish with ",
        same,
        '.',
      )
      : refusalWords(
        'List the paths with ',
        call({ op: 'list' }),
        ', then pass one path per read.',
      )
    throw new CallError(
      'Refused',
      'Query page exceeds the Store read budget.',
      detail,
    )
  }
}

let shaped = async (
  args: Comp,
  run: () => Promise<Answer>,
): Promise<Answer> => {
  try {
    return await run()
  } catch (e) {
    let op = fileOperation(args)
    if (!(e instanceof CallError) || e.code != 'arguments' || e.detail) {
      throw e
    }
    // Which space was meant is no question about what the op takes.
    if (e.summary.startsWith('space: ')) throw e
    if (!OPS.includes(op) || e.summary.includes(TAKES[op])) throw e
    throw new CallError(
      'arguments',
      `${e.summary} — ${op} takes ${TAKES[op]}`,
      e.detail,
    )
  }
}

// A list argument, forgiving of a model that sends one id bare: a string
// and a list of one mean the same thing, and refusing the string would only
// teach the agent to guess again.
let list = (v: unknown, what: string) =>
  v == null ? [] : (Array.isArray(v) ? v : [v]).map((one) => text(one, what))

let filePath = (value: unknown, field = 'path') => {
  if (typeof value == 'string' && value) return value
  throw refuse(
    'arguments',
    `${field} is required. Set ${field} to a file path relative to the app root, such as 'index.html'.`,
  )
}

// A file as a write names it: its bytes, or the sha of bytes the app holds.
type Entry =
  | { path: string; bytes: Uint8Array<ArrayBuffer> }
  | { path: string; sha: string }

// The many-file form of a write: `files: [{path, content}]`, so an app is one
// call and not one call per file (C-32624 item 5). Each refusal says which
// entry was wrong, since the model sent them all at once.
let files = (
  v: unknown,
  name = 'files',
): Entry[] => {
  if (v == null) return []
  if (!Array.isArray(v)) {
    throw refuse('arguments', `${name}: a list of {path, content}`)
  }
  return v.map((one, i) => {
    if (!one || typeof one != 'object') {
      throw refuse('arguments', `${name}[${i}]: {path, content}`)
    }
    let f = one as Record<string, unknown>
    let path = filePath(f.path, `${name}[${i}].path`)
    return f.sha != null && f.content == null && f.base64 == null
      ? { path, sha: text(f.sha, `${name}[${i}].sha`) }
      : { path, bytes: bytesOf(f, `${name}[${i}].`) }
  })
}

// One entry is a plain write. With several, each entry has its own draft.
let entries = (v: unknown) => {
  if (v == null) return []
  let say =
    'drafts takes one to four entries, each {files: [{path, content}, …]}'
  if (!Array.isArray(v) || !v.length) {
    throw refuse('arguments', say)
  }
  if (v.length > 4) {
    throw refuse(
      'arguments',
      'drafts takes at most four entries per call. Send the rest in later ' +
        'calls with draft: new to start those drafts from the live files.',
    )
  }
  return v.map((one, i) => {
    let own = files(
      (one as Record<string, unknown> | null)?.files,
      `drafts[${i}].files`,
    )
    if (!own.length) throw refuse('arguments', `drafts[${i}]: ${say}`)
    return own
  })
}

let decoder = new TextDecoder()

let decoded = (bytes?: Uint8Array) => decoder.decode(bytes)

/**
 * How big the bytes a path's history names are, as a history says it
 * ("4213 B, "): what the write that left them recorded, and where none did,
 * the bucket's word for one asked to `look`, else nothing.
 */
let sizes =
  (blobs: Objects, rows: Written[]) => async (sha: string, look = false) => {
    let n = rows.find((w) => w.sha == sha && w.size != null)?.size ??
      (look ? (await blobs.open(addressed(sha)))?.size : null)
    return n == null ? '' : `${size(n)}, `
  }

/**
 * Where a file answers once a write has landed, in a sentence: its address,
 * or that it is source only, when the app's wrangler `config` serves a folder
 * (files.ts `servedAt`).
 */
let placing = (site: Host, space: Space, app: App, config: Config) =>
  whereIn(appUrl(space, app, site), config)

// The names a caller that meant `find` or `replace` sends them under: another
// editor's words for the same two strings.
let EDITISH: Record<string, 'find' | 'replace'> = {
  old_string: 'find',
  old_str: 'find',
  old: 'find',
  search: 'find',
  new_string: 'replace',
  new_str: 'replace',
  new: 'replace',
  replacement: 'replace',
  with: 'replace',
}

/**
 * A patch's edits, from either form of the call: `edits: [{path, find,
 * replace}]`, or the lone `path`, `find` and `replace` it has always taken.
 * Empty is a legal replacement — it is how a line is removed — so `replace`
 * asks for a string rather than for something.
 */
export let edits = (args: Record<string, unknown>): Edit[] => {
  let one = (f: Record<string, unknown>, at: string) => {
    if (typeof f.replace != 'string') {
      let misnamed = Object.keys(f).filter((k) => Object.hasOwn(EDITISH, k))
      throw refuse(
        'arguments',
        `${at}replace is required: ` +
          (misnamed.length
            ? `send ${
              misnamed.map((k) => `${at}${k} as ${at}${EDITISH[k]}`).join(
                ' and ',
              )
            }`
            : `the text that takes find's place, or '' to remove it`),
      )
    }
    return {
      path: filePath(f.path, `${at}path`).replace(/^\/+/, ''),
      find: text(f.find, `${at}find`),
      replace: f.replace,
      ...f.all != null ? { all: flag(f.all, `${at}all`) } : {},
    }
  }
  if (args.edits == null) return [one(args, '')]
  if (args.all != null) {
    throw refuse(
      'arguments',
      'Put all on each edits entry that should replace every match.',
    )
  }
  if (!Array.isArray(args.edits) || !args.edits.length) {
    throw refuse('arguments', 'edits: a list of {path, find, replace}')
  }
  return args.edits.map((f, i) => {
    if (!f || typeof f != 'object') {
      throw refuse('arguments', `edits[${i}]: {path, find, replace}`)
    }
    return one(f as Record<string, unknown>, `edits[${i}].`)
  })
}

/**
 * A file off the web, for `op: fetch` to write into an app — so vendoring a
 * library is one call and not a transcription of minified code (T-34337).
 *
 * https only: an app is made of bytes somebody can vouch for.
 */
export let fetched = async (
  said: string,
  send: typeof fetch = fetch,
): Promise<{ body: ReturnType<typeof bodyOf>; mime: string }> => {
  let at: URL
  try {
    at = new URL(said)
  } catch {
    throw refuse('arguments', `url: ${said} is not a URL`)
  }
  if (at.protocol != 'https:') {
    throw refuse(
      'arguments',
      `url: https only, not ${at.protocol.replace(':', '')}`,
    )
  }
  let r = await sentOnce('file', send)(at)
  if (!r.ok) throw refuse('arguments', `${at} answered ${r.status}`)
  return {
    // As it arrives: a file larger than a write holds streams to its address.
    body: bodyOf(r),
    // What the response said it is, without its parameters. An app serves
    // the file by its path (files.ts mimeOf), so this is a fact about where
    // the bytes came from — and the sentence to read when a `.js` written to
    // a `.txt` path serves as text.
    mime: (r.headers.get('content-type') ?? '').split(';')[0].trim(),
  }
}

// The same digest a `<script integrity>` attribute wants: base64, not hex.
// So a page that goes on loading the file from a CDN can be pinned to the
// bytes this fetch actually got.
export let sri = (sha: string): string =>
  btoa(String.fromCharCode(...sha.match(/../g)!.map((b) => parseInt(b, 16))))

/** Discard an open draft and let go of its preview. */
export let discardOpen = async (
  host: { directory: Directory; unbranched: Filing['unbranched'] },
  space: Space,
  app: App,
  who: Who,
  of: AppDraft,
): Promise<Answer> => {
  let paths = draftPaths(await host.directory.written(app, of.eid))
  try {
    await discarded(host.directory, app, of, who)
  } catch (error) {
    if (!(error instanceof Stale)) throw error
    throw refuse(
      'conflict',
      'The draft or its app changed. Check the open drafts and try again.',
    )
  }
  background(
    host.unbranched(space, app, of).catch((e) =>
      caught(e, {
        request: 'drop draft branch',
        space: space.slug,
        app: app.slug,
      })
    ),
  )
  return {
    text: `discarded draft ${of.eid} of ${space.slug}/${app.slug}: ` +
      'nothing of it was released. What it wrote stays in each ' +
      `file's history (${paths.join(', ') || 'it wrote nothing'}); ` +
      'op: history and op: restore bring a file back.',
    space,
    value: { discarded: of.eid },
  }
}

// The answer to a write of several drafts (`fannedAt`): the files they share,
// each draft's id with its own files, and what each next step takes.
let fannedOut = async (
  host: Drafting,
  directory: Directory,
  call: string | undefined,
  space: Space,
  app: App,
  who: Who,
  shared: Sent[],
  fan: Sent[][],
  c: Clock,
  asked: DraftTarget,
): Promise<Answer> => {
  let { sent, each, drafts } = await fannedAt(
    host,
    directory,
    space,
    app,
    who,
    shared,
    fan,
    c,
    asked,
    call,
  )
  let said = (fs: typeof sent) =>
    fs.map((f) => `${f.path} — ${stored(f.path, f.bytes ?? f.size, f.sha)}`)
      .join('\n')
  let ids = drafts.filter((d): d is string => !!d)
  return {
    text: `wrote ${ids.length} drafts of ${space.slug}/${app.slug}` +
      (sent.length ? `; shared by all:\n${said(sent)}` : ':') + '\n' +
      drafts.map((d, i) =>
        d
          ? `draft ${d}:\n${said(each[i])}`
          : `drafts[${i}] changed nothing the drafts started from, so ` +
            'opened no draft'
      ).join('\n') +
      "\napp_preview with draft: '<id>' shows one; decision_new with a " +
      "choice per draft, its shows the draft's id, asks the person which; " +
      "app_deploy with draft: '<id>' releases the one chosen.",
    space,
    value: { drafts: ids },
  }
}

// Review the immutable release on offer, never the current draft or the
// live files (which can be deployed without publishing).
let galleryFiles = async (
  reach: Pick<Reach, 'admin'>,
  lent: Releasing,
  showcase: Showcase,
  args: Comp,
  op: string,
): Promise<Answer> => {
  if (!await reach.admin()) {
    throw refuse(
      'access',
      'gallery submission files require the platform admin',
    )
  }
  if (
    !['list', 'read'].includes(op) || args.draft != null ||
    args.encoding != null
  ) {
    throw refuse(
      'arguments',
      'gallery submission files take list or text read only',
    )
  }
  let { space, app } =
    (await lent.directory.offers()).find(({ space, app }) =>
      space.slug === args.space && app.slug === args.app
    ) ?? {}
  if (!space || !app?.published) {
    throw refuse('conflict', 'No published app to review')
  }
  showcase.expecting(app, args.submission)
  let version = app.published.version
  let release = await lent.directory.deployAt(app, version)
  if (!release) throw refuse('missing', `No retained release v${version}`)
  let files = await releaseFiles(lent, release)
  let paths = own(Object.keys(files)).sort()
  let heading = `Gallery submission: ${space.slug}/${app.slug} v${version}.`
  if (op == 'list') {
    return {
      text: [heading, ...paths].join('\n'),
      value: { version, paths },
      heard: true,
    }
  }
  let named = [...list(args.path, 'path'), ...list(args.paths, 'paths')]
  let view = viewOf(lent.raw, 'review', files)
  let read = await peruse(
    named.length ? named : paths,
    (path) =>
      Object.hasOwn(files, path)
        ? view.open(`review/${path}`)
        : Promise.resolve(null),
  )
  return { text: heading + '\n' + perusal(read), heard: true }
}

let operated = async (
  reach: Pick<Reach, 'admin'>,
  { person, site, making, filing, showcase }: AppWork,
  args: Comp,
): Promise<Answer> => {
  let [lent, host] = await Promise.all([making.release(), making.drafting()])
  let batch = files(args.files)
  let fan = entries(args.drafts)
  let op = fileOperation(args)
  if (!OPS.includes(op)) throw refuse('arguments', opless(args))
  if (args.submission != null) {
    return await galleryFiles(reach, lent, showcase, args, op)
  }
  let allowMissing = args.allow_missing === true
  if (allowMissing && op != 'list') {
    throw refuse('arguments', 'allow_missing requires a file list')
  }
  if (fan.length && op != 'write') {
    throw refuse('arguments', `drafts: for a write, not op: ${op}`)
  }
  if (
    args.encoding != null &&
    (op != 'read' || args.path == null && args.paths == null)
  ) {
    throw refuse('arguments', 'encoding requires op: read with path or paths')
  }
  if (
    args.offset != null &&
    (args.encoding != 'base64' || args.paths != null ||
      typeof args.offset != 'number' ||
      !Number.isSafeInteger(args.offset) || args.offset < 0)
  ) {
    throw refuse(
      'arguments',
      'offset takes a nonnegative integer for a base64 read of one path.',
    )
  }
  let c = lent.clock ?? clock()
  // Reading is the platform admin's in every space, the way the graph
  // tier is: a gallery code review reads a stranger's files (@yaks/gallery/review-letters).
  let write = writesFiles(op)
  let { space, app, who } = await c.time(
    'inApp',
    () => filing.app(args, write, allowMissing),
  )
  if (!app) {
    return {
      text: `No app at ${space.slug}/${args.app}.`,
      space,
      value: { missing: true },
    }
  }
  let blobs = lent.raw
  // `draft: 'new'` opens the draft named for this call, so the call run
  // again after it was cut off lands in it (written.ts `anew`).
  let id = draftArg(args)
  let retry = (draft: string) =>
    commandRef('app_files', {
      space: space.slug,
      app: app.slug,
      op: write ? 'list' : op,
      ...op == 'read' || op == 'history' ? { path: args.path } : {},
      ...op == 'read'
        ? {
          paths: args.paths,
          encoding: args.encoding,
          offset: args.offset,
        }
        : {},
      draft,
    })
  let choose = (id?: string | null) =>
    toolDraft(
      retry,
      id,
      making.clock,
      write
        ? refusalWords(
          'Inspect a draft with ',
          commandRef('app_files'),
          ' op: "list" below. To apply your change, retry your original ',
          commandRef('app_files'),
          ` call with op: "${op}" and add the chosen draft id as "draft", keeping its other arguments. To start separate work from live, use "draft": "new".`,
        )
        : undefined,
      ownBy(who),
      !write
        ? {
          onAmbiguity: op == 'list',
          latestOwn: op == 'read' || op == 'history',
          retry: retry(NEW),
        }
        : undefined,
    )
  let asked = id == NEW
    ? anew(NEW, filing.draftCall ?? making.call)
    : choose(id)
  let heldBy = (d: AppDraft | null) => d ? choose(d.eid) : asked
  // A path as the app names it: written.ts keys the draft by app-relative
  // paths, and a leading slash names the same file.
  let named = (path: string) => path.replace(/^\/+/, '')
  // Reuse the draft read for operations that also display open drafts.
  let reading: Promise<AppDraft[]> | undefined
  let drafts = () => reading ??= draftsOf(lent.directory, app)
  let mine = async () =>
    selecting(lent.directory, app, await drafts(), who, asked)
  let writing: Promise<Written[]> | undefined
  let writes = () => writing ??= lent.directory.written(app)
  // Whether a read answers words from outside the space, so the turn
  // hears them (operator.ts `OWN_WORDS`, T-3462): bytes an installed
  // copy's publisher in another space released, or a file no member
  // wrote (`fromOutside`); a copy's release words, or a given app's from
  // before it came; any file the admin reads in a space they hold no
  // seat in. Its members' files are its own. What it reads of the
  // directory waits on no file, so a read starts it (`around`) beside its
  // own reads, and answering costs no round trip of its own; a read
  // that ends before answering leaves its failure unheard.
  let of = app.installed?.of
  let facts = () =>
    Promise.all([
      lent.directory.members(space),
      writes(),
      lent.directory.given(app),
      of ? lent.directory.appAt(of) : null,
      of ? lent.directory.deploys({ eid: of }) : [],
    ])
  let facing: ReturnType<typeof facts> | undefined
  let around = () => facing ??= facts()
  let outside = async (files: Files, said: Version[] = []) => {
    let [members, rows, given, source, theirs] = await around()
    return fromOutside(
      {
        person,
        administrative: who.administrative,
        members,
        rows,
        given,
        space: space.eid,
        source: source && { space: source.space.eid, releases: theirs },
      },
      files,
      said,
    )
  }
  // The draft names every file it holds by sha (written.ts), so listing,
  // comparing and finding a file read no bytes; only a file asked for
  // whole is read, from its content address.
  let draft = () =>
    c.time(
      'draft',
      () => drafting(blobs, lent.directory, app, mine()),
    )
  let at = (d: Draft, path: string) => `${d.root}/${path}`
  let selectedDraft = (d: Draft) => d.of?.eid ?? (id == NEW ? id : null)
  let missing = (
    d: Draft,
    path: string,
    where?: string,
    create?: Record<string, unknown>,
  ) => {
    let tree = d.of
      ? `draft ${d.of.eid}`
      : app.version
      ? `live v${app.version}`
      : `unreleased ${app.slug}`
    let draft = selectedDraft(d)
    return noFile(
      path,
      own(Object.keys(d.files)),
      tree,
      { space: space.slug, app: app.slug, draft: draft ?? NEW },
      where,
      create,
    )
  }
  if (op == 'describe') {
    let of = await mine()
    if (!of) {
      throw refuse('missing', 'There is no open draft to describe.')
    }
    let message = releaseMessage(args.message, 'message')
    await lent.directory.stamp({
      entities: [{
        entity: { eid: of.eid },
        app_draft: { message },
        $was: { app_draft: { app: token(app.eid) } },
      }],
    }, vouched(who))
    return {
      text: `Described draft ${of.eid}.`,
      space,
      value: { draft: of.eid, message },
    }
  }
  if (op == 'discard') {
    // A released draft's preview rows its release left on the branch go
    // with their branch (draft-merge.ts `keptDiscarded`).
    let named = draftArg(args)
    let kept = named && named != NEW
      ? await lent.directory.draftRows(app, named)
      : null
    if (kept) {
      let { keptDiscarded } = await import('./draft-merge.ts')
      await keptDiscarded(lent.merges(), space, app, kept, who)
      return {
        text: `discarded the ${rowCount(kept.rows)} released draft ` +
          `${named}'s preview left on its branch of ` +
          `${space.slug}/${app.slug}; the live app never had ` +
          them(kept.rows),
        space,
        value: { discarded: named, rows: kept.rows },
      }
    }
    let all = await drafts()
    let of = await mine()
    if (!of) {
      throw refuse(
        'missing',
        `no open draft of ${space.slug}/${app.slug} ` +
          `to discard${all.length ? `; ${whichDraft(all)}` : ''}`,
      )
    }
    return await discardOpen(
      { directory: lent.directory, unbranched: filing.unbranched },
      space,
      app,
      who,
      of,
    )
  }
  if (op == 'list') {
    around().catch(() => {})
    let [d, notes, head, rows, working] = await Promise.all([
      draft(),
      lent.directory.deployNotes(app),
      lent.directory.deployHead(app),
      writes(),
      filing.working?.({ space, app, who }),
    ])
    let live = head.live
    let files: Files = Object.fromEntries(
      Object.entries(d.files).filter(([path]) => own([path]).length),
    )
    let paths = Object.keys(files).sort()
    // Against the release that serves, not the version's row: a remake
    // writes its own lock into the release it makes (esbuild.ts), which
    // the version it remade keeps naming the lock it replaced.
    let unreleased = !live || d.unreleased
    let version = app.version ?? 0
    let { config } = await configured((p) =>
      p in files ? d.view.read(at(d, p)) : Promise.resolve(null)
    )
    let { dir, source } = sourceOnly(config, paths)
    let said = noted(notes)
    // Each open draft as who holds it, which paths it changed and since
    // when: the presence of everyone else editing the app (D-414), which
    // nobody locks.
    let wrote = (eid: string) => rows.filter((w) => w.draft == eid)
    let of = d.of
    let others = (await drafts()).filter((o) => o.eid != of?.eid)
    let names = new Map(
      await Promise.all(
        [...new Set(others.flatMap((o) => o.by ? [o.by] : []))].map(
          async (by) =>
            [by, (await lent.directory.nameAt(by)) ?? 'someone'] as const,
        ),
      ),
    )
    let held = (o: AppDraft) =>
      o.by ? `${names.get(o.by)}${o.via ? "'s agent" : ''}` : 'no author'
    let ours = of ? draftPaths(wrote(of.eid)) : []
    // A path it wrote and then took back, such as a file it added and
    // deleted, is no difference from live, and is said apart.
    let differs = ours.filter((p) => d.live[p] != d.files[p])
    let undone = ours.filter((p) => !differs.includes(p))
    let gone = ours.filter((p) => !d.files[p])
    let base = of?.base ?? version
    // A release since the draft opened that touched a path it changed
    // too: what the draft would put back over, said before it does.
    let crossed = of && ours.length && app.version &&
        (of.base ?? 0) < app.version
      ? crossedPaths(
        ours,
        of.base,
        app.version,
        (await Promise.all([
          of.base ? lent.directory.deployAt(app, of.base) : null,
          lent.directory.deployAt(app, app.version),
        ])).filter((v) => v != null),
      )
      : []
    // Every fact in the value said in the words too: claude.ai's model
    // reads only the words, and app_deploy's base is the draft's.
    return {
      text: [
        ...paths.length
          ? paths.map((path) => `${path} — sha256 ${files[path]}`)
          : ['(no files)'],
        ...dir
          ? [
            `The app serves ${dir}/; these are source only, not on the ` +
            `web: ${source.join(', ') || '(none)'}`,
          ]
          : [],
        !of
          ? id == NEW
            ? live ? `These are live v${version}.` : 'Nothing is released yet.'
            : live
            ? `These are live v${version}.` +
              (others.length
                ? ' Pass a draft ID below to open its files.'
                : ' A write opens a draft.')
            : 'Nothing is released yet, and this conversation has no ' +
              'draft of the app; its first write opens one.'
          : !live
          ? `Nothing is released yet. Draft ${of.eid} holds these: ` +
            `app_deploy(draft: '${of.eid}') releases it.`
          : unreleased
          ? `Draft ${of.eid} differs from live v${version} in ${
            pathWords(differs, gone).join(', ') || 'nothing it wrote'
          }; app_deploy(draft: '${of.eid}', base: ${base}) releases it.`
          : `Draft ${of.eid} is live v${version}, with nothing unreleased.`,
        ...live && undone.length
          ? [
            `Written in this draft but now the same as live: ${
              pathWords(undone, gone).join(', ')
            }.`,
          ]
          : [],
        ...crossed.length
          ? [
            `A release since this draft's base v${base} changed ${
              crossed.join(', ')
            }, which this draft changed too: read them before releasing.`,
          ]
          : [],
        ...others.length
          ? [
            'Other open drafts:',
            ...others.map((o) =>
              `- ${o.eid} · ${held(o)} · ${
                draftWords(wrote(o.eid)).join(', ') || 'nothing written'
              }${o.at ? ` · since ${o.at}` : ''}${
                o.behind ? ` · left behind by live v${version}` : ''
              }`
            ),
          ]
          : [],
        ...working?.lines ?? [],
        ...said.length ? ['', recent(said)] : [],
      ].join('\n'),
      space,
      value: {
        files: paths.map((path) => ({ path, sha: files[path] })),
        unreleased,
        version,
        draft: of?.eid ?? null,
        ...of ? { base } : {},
        drafts: [...of ? [of] : [], ...others].map((o) => ({
          draft: o.eid,
          by: o.by,
          via: o.via,
          at: o.at,
          ...o.behind ? { behind: true } : {},
          paths: draftPaths(wrote(o.eid)),
          deleted: draftDeleted(wrote(o.eid)),
          ...o == of ? { yours: true } : {},
        })),
        ...dir && { serves: dir, sourceOnly: source },
        ...working?.rows.length ? { working: working.rows } : {},
        releases: releases(said),
      },
      ...await outside(files, said) ? { heard: true as const } : {},
    }
  }
  // One path is that file whole, as what it is (files_read.ts `glance`):
  // text as its text, a picture as one. Several, or none, is the
  // app read back in one call (files_read.ts): what an assistant coming
  // back to an app needs before it changes anything (T-124200). The text
  // rides in the value too, for a program: the words can carry more than
  // the file (the unseen block), and `yak admin push` merges copy.json.
  if (op == 'read' && args.path != null && args.paths == null) {
    around().catch(() => {})
    let d = await draft()
    let path = named(filePath(args.path))
    let binary = args.encoding == 'base64'
    let opened = binary ? await d.view.open(at(d, path)) : null
    let bytes = binary ? null : await d.view.read(at(d, path))
    if (!bytes && !opened) {
      let draft = selectedDraft(d)
      let paths = own(Object.keys(d.files))
      let pages = path == 'index.html' && paths.length
        ? entryPages(
          (await configured((p) => d.view.read(at(d, p)))).config,
          paths,
        )
        : []
      let guide = styleGuideRead('GET', `/${path}`)
      // An app's vocabulary is one file: a second one beside it would
      // override it or go unread (./names.ts `VOCABS`).
      let vocabulary = VOCABS.includes(path)
        ? VOCABS.find((file) => paths.includes(file))
        : undefined
      let next = vocabulary
        ? refusalWords(
          `${vocabulary} is the app’s vocabulary. This call reads it.\n`,
          commandRef('app_files', {
            space: space.slug,
            app: app.slug,
            draft: draft ?? NEW,
            op: 'read',
            path: vocabulary,
          }),
        )
        : guide
        ? refusalWords(
          'This call opens the app’s style guide, which can be generated from its styles.\n',
          commandRef('app_preview', {
            space: space.slug,
            app: app.slug,
            path: 'style-guide/',
            ...d.of ? { draft: d.of.eid } : { released: true },
            screenshot: false,
          }),
        )
        : pages.length
        ? `Read ${pages.slice(0, 5).join(', ')} for an existing page.`
        : draft == NEW && !paths.length
        ? 'A write opens the new draft and saves its first file.'
        : undefined
      let create = vocabulary ? undefined : {
        space: space.slug,
        app: app.slug,
        draft: draft ?? NEW,
        op: 'write',
        path,
        content: '<file text>',
      }
      throw new CallError(
        'missing',
        missing(d, path, undefined, create),
        next,
      )
    }
    if (opened) {
      let offset = args.offset as number | undefined
      let retry = (offset: number) =>
        commandRef('app_files', {
          space: space.slug,
          app: app.slug,
          draft: selectedDraft(d) ?? NEW,
          op: 'read',
          path,
          encoding: 'base64',
          offset,
        })
      let tooLarge = () =>
        new CallError(
          'limit',
          'A base64 read can hold at most 1 MiB.',
          refusalWords(
            `${path} is ${opened.size} bytes. Read its first byte range with `,
            retry(0),
            '. Continue with each returned next_offset and join the decoded bytes.',
          ),
        )
      if (offset == null && opened.size > FILE_BYTES) throw tooLarge()
      if (offset != null && offset >= opened.size) {
        throw refuse(
          'arguments',
          refusalWords(
            `Offset ${offset} is outside ${path} (${opened.size} bytes). Start with `,
            retry(0),
            '.',
          ),
        )
      }
      let end = Math.min(opened.size, (offset ?? 0) + FILE_BYTES)
      let data = await heldUpTo({
        size: end - (offset ?? 0),
        stream: await opened.read(
          offset == null ? undefined : { from: offset, to: end - 1 },
        ),
      }, FILE_BYTES)
      if (!(data instanceof Uint8Array)) {
        await data.stream.cancel()
        throw tooLarge()
      }
      return {
        text: `Read ${path} as base64 (${size(data.byteLength)}).` +
          (offset != null && end < opened.size
            ? ` Continue with ${retry(end).text}.`
            : ''),
        space,
        value: {
          base64: toBase64(data),
          size: data.byteLength,
          ...offset == null ? {} : {
            offset,
            sha: d.files[path],
            total_size: opened.size,
            next_offset: end < opened.size ? end : null,
          },
          version: app.version ?? 0,
        },
        ...await outside({ [path]: d.files[path] })
          ? { heard: true as const }
          : {},
      }
    }
    let { text: said, value, images } = await glance(path, bytes!)
    return {
      text: said,
      space,
      value: { version: app.version ?? 0, ...value },
      ...images ? { images } : {},
      ...await outside({ [path]: d.files[path] })
        ? { heard: true as const }
        : {},
    }
  }
  // Several files as their bytes, for a program: a script's `fs` reads that
  // start together come as one call (@yaks/code-mode/files).
  if (op == 'read' && args.encoding == 'base64') {
    around().catch(() => {})
    let d = await draft()
    let paths = [...list(args.path, 'path'), ...list(args.paths, 'paths')]
      .map(named)
    let { files, unread } = await pack(
      paths,
      (path) => d.view.open(at(d, path)),
      FILE_BYTES,
    )
    let total = files.reduce((n, f) => n + f.size, 0)
    return {
      text: `Read ${files.length} files as base64 (${size(total)}).` +
        (unread.length
          ? ` Not read: ${
            unread.map((u) => `${u.path} (${u.why})`).join(', ')
          }.`
          : ''),
      space,
      value: { files, unread, version: app.version ?? 0 },
      ...await outside(Object.fromEntries(files.map((f) => [f.path, f.sha])))
        ? { heard: true as const }
        : {},
    }
  }
  // The releases' own words come with it: what the agents before this one
  // changed and why, so it builds on them rather than over them.
  if (op == 'read') {
    around().catch(() => {})
    let [d, all] = await Promise.all([draft(), lent.directory.deployNotes(app)])
    let asked = [...list(args.path, 'path'), ...list(args.paths, 'paths')]
      .map(named)
    let paths = asked.length ? asked : own(Object.keys(d.files)).sort()
    let read = await peruse(paths, (path) => d.view.open(at(d, path)))
    let version = app.version ?? 0
    let said = noted(all)
    return {
      text: [perusal(read, version), recent(said)].filter(Boolean)
        .join('\n\n'),
      space,
      value: {
        files: read.files.map(({ path, sha, size }) => ({
          path,
          sha,
          size,
        })),
        unread: read.unread,
        version,
        releases: releases(said),
      },
      ...await outside(
          Object.fromEntries(read.files.map((f) => [f.path, f.sha])),
          said,
        )
        ? { heard: true as const }
        : {},
    }
  }
  if (op == 'delete') {
    let path = named(filePath(args.path))
    // A delete takes bytes away like a write does, so it keeps them the
    // same way: the file's last write stays in its history the moment it
    // stops being a file, and op restore brings it back (T-34508). One
    // sent again after it landed finds the draft's own delete and says so.
    let { value: gone, draft: into, drafts: open } = await modifying(
      blobs,
      lent.directory,
      space,
      app,
      who,
      (d, _app, attempt) => Promise.resolve(deleting(d, path, attempt)),
      host.watching(space, app, person),
      asked,
    )
    if (!who.administrative) host.used(app)
    return {
      text: `${gone ? 'deleted' : 'already deleted'} ${path} — ` +
        `app_files(app: '${app.slug}', op: 'restore', path: '${path}') ` +
        'brings it back; staged for app_deploy' +
        landedIn(app, who, into, open),
      space,
      value: { draft: into },
    }
  }
  // What this file has been (T-34508): what each write to it the app
  // keeps took away, newest first, each a sha whose bytes are still
  // stored. `now` is at the top because "what is there this second" is
  // half of what somebody reading a history is trying to work out.
  if (op == 'history') {
    let path = named(filePath(args.path))
    let [d, all] = await Promise.all([
      draft(),
      history(lent.directory, app, path),
    ])
    let now = d.files[path] ?? null
    let gone = replaced(all)
    let sized = sizes(blobs, all)
    let name = async (by: string | null) =>
      (by && await lent.directory.nameAt(by)) || by || 'someone'
    return {
      text: [
        `${path} in ${space.slug}/${app.slug}:`,
        now
          ? `now — ${await sized(now, true)}sha256 ${now}`
          : 'now — no file there',
        ...await Promise.all(
          gone.map(async (w) =>
            `- until ${w.at} — ${await sized(
              w.sha,
            )}sha256 ${w.sha}, by ${await name(w.by)}`
          ),
        ),
        gone.length
          ? `app_files(app: '${app.slug}', op: 'restore', path: ` +
            `'${path}') puts back the newest of those; sha or at names ` +
            'another'
          : 'Nothing has replaced it, so there is nothing to put back.',
      ].join('\n'),
      space,
      value: { now, replaced: gone },
    }
  }
  // And putting one back, as a new write naming the sha it held, so what
  // it replaces is kept in turn and a restore can be undone by another.
  // No bytes move: they are already at their address.
  // Going back, with no path named: every file the app's newest standing
  // write changed returns to what it replaced, as one write.
  if (
    op == 'restore' && args.path == null && args.sha == null &&
    args.at == null
  ) {
    // Going back walks the writes released and this draft's own, never
    // another open draft's.
    let [rows, of] = await Promise.all([lent.directory.written(app), mine()])
    let others = new Set(
      (await drafts()).filter((o) => o.eid != of?.eid).map((o) => o.eid),
    )
    let back = goingBack(
      rows.filter((w) => !w.draft || !others.has(w.draft)),
    )
    if (!back) {
      throw refuse(
        'missing',
        `nothing to go back to in ${space.slug}/${app.slug} — no write ` +
          'it keeps still stands',
      )
    }
    for (let change of back.changes) {
      if (change.sha) {
        change.sha = await keptFile(lent.git, rows, change.path, change.sha)
      }
    }
    let gone = (await Promise.all(
      back.changes.map(async (c) =>
        c.sha && !await blobs.has(addressed(c.sha)) ? [c.path] : []
      ),
    )).flat()
    if (gone.length) {
      throw refuse(
        'missing',
        `the bytes ${gone.join(', ')} held before ${back.at} are no ` +
          'longer kept — the history goes back 30 days',
      )
    }
    let { config, draft: into, drafts: open } = await drafted(
      host,
      space,
      app,
      who,
      back.changes,
      heldBy(of),
    )
    let where = placing(site, space, app, config)
    return {
      text: `went back past the write of ${back.at}: ` +
        back.changes.map((c) =>
          c.sha
            ? `${c.path} → ${where(c.path)}, sha256 ${c.sha}`
            : `${c.path} removed`
        ).join('; ') +
        '. This is itself a write; op restore with no path again goes ' +
        'back one more. Staged for app_deploy.' +
        landedIn(app, who, into, open),
      space,
      value: { draft: into },
    }
  }
  if (op == 'restore') {
    let path = named(filePath(args.path))
    let [d, all] = await Promise.all([
      draft(),
      history(lent.directory, app, path),
    ])
    let now = d.files[path] ?? null
    let gone = replaced(all)
    if (!all.length) {
      throw refuse(
        'missing',
        `no history for ${path} in ${space.slug}/${app.slug} — nothing ` +
          'has replaced it, so what is there is what there has been',
      )
    }
    let { then, want } = restoring(all, now, {
      ...args.at != null ? { at: when(text(args.at, 'at')).getTime() } : {},
      ...args.sha != null ? { sha: text(args.sha, 'sha') } : {},
    })
    if (!want) {
      throw refuse(
        'missing',
        args.sha != null
          ? `no ${args.sha} in ${path}'s history — op history lists what ` +
            'it keeps'
          : args.at != null && then === undefined
          ? `${path} has not been written since ${args.at}, so what is ` +
            'there is already what it was then'
          : args.at != null
          ? `there was no file at ${path} at ${args.at} — op delete ` +
            'removes it'
          : `nothing has replaced ${path} in ${space.slug}/` +
            `${app.slug}, so what is there is what there has been`,
      )
    }
    want = await keptFile(lent.git, all, path, want)
    if (!await blobs.has(addressed(want))) {
      throw refuse(
        'missing',
        `${path}'s bytes ${want} are no longer kept — the history goes ` +
          'back 30 days',
      )
    }
    let until = gone.find((w) => w.sha == want)?.at
    let { config, draft: into, drafts: open } = await drafted(
      host,
      space,
      app,
      who,
      [{
        path,
        sha: want,
        size: all.find((w) => w.sha == want)?.size ?? null,
      }],
      heldBy(d.of),
    )
    let where = placing(site, space, app, config)
    return {
      text:
        `put ${path} back to ${
          until ? `what it was until ${until}` : `sha256 ${want}`
        } → ${where(path)}, sha256 ${want}. This is itself a write, so op ` +
        'history now has the bytes it replaced. Staged for app_deploy.' +
        landedIn(app, who, into, open),
      space,
      value: { draft: into },
    }
  }
  // A read-modify-write of one file, in one call: the loop an agent that
  // miscounted a bracket in a 46 KB file had no cheap way to run.
  if (op == 'patch') {
    let list = edits(args)
    let d = await draft()
    // The draft its edits were read from is the one they land in.
    let held = heldBy(d.of)
    let paths = [...new Set(list.map((e) => e.path))]
    let texts: Record<string, string> = Object.create(null)
    await Promise.all(paths.map(async (p) => {
      let was = await d.view.read(at(d, p))
      if (was) texts[p] = decoded(was)
    }))
    let done = patching(texts, list, {
      batch: args.edits != null,
      missing: (path, where) => missing(d, path, where),
    })
    let sent = paths.map((path) => ({
      path,
      bytes: new TextEncoder().encode(done.texts[path]),
    }))
    // Every file the edits touched, in one write to the draft.
    let { paths: wrote, config, draft: into, drafts: open } = await wroteAt(
      host,
      space,
      app,
      who,
      sent,
      c,
      held,
    )
    let where0 = landedIn(app, who, into, open)
    let where = placing(site, space, app, config)
    let each = await Promise.all(
      sent.map(async (f, i) =>
        `${wrote[i]} → ${where(wrote[i])} — ${
          stored(wrote[i], f.bytes, await digest(new Uint8Array(f.bytes)))
        }`
      ),
    )
    if (list.length == 1) {
      let { hits } = done.results[0]
      return {
        text: `patched ${each[0]}${
          hits > 1 ? ` (${hits} matches)` : ''
        }; staged for app_deploy${where0}`,
        space,
        value: { draft: into },
      }
    }
    return {
      text: `patched ${
        done.results.reduce((n, r) => n + r.hits, 0)
      } places in ${sent.length} ` +
        `file${sent.length == 1 ? '' : 's'}:\n` +
        done.results.map(({ path, line, hits }, i) =>
          `edits[${i}] ${path}: ${
            hits > 1 ? `${hits} matches, first at ` : ''
          }line ${line}`
        )
          .join('\n') +
        '\n' + each.join('\n') + '\nStaged for app_deploy.' + where0,
      space,
      value: {
        edits: done.results.map(({ path, line }) => ({ path, line })),
        draft: into,
      },
    }
  }
  // A library vendored, rather than a minified file transcribed by hand.
  if (op == 'fetch') {
    let path = filePath(args.path)
    let got = await c.time('fetch', () => fetched(text(args.url, 'url')))
    let bytes = await heldUpTo(got.body, PIECE)
    let pinned = bytes instanceof Uint8Array ? null : await c.time(
      'pin',
      () => streamedTo(prefixed(lent.raw, SHA), bytes),
    )
    let { paths: [p], config, draft: into, drafts: open } = pinned
      ? await wrotePinned(
        host,
        space,
        app,
        who,
        [{
          path: path.replace(/^\/+/, ''),
          sha: pinned.sha,
          size: pinned.size,
        }],
        c,
        asked,
      )
      : await wroteAt(
        host,
        space,
        app,
        who,
        [{ path, bytes: bytes as Uint8Array }],
        c,
        asked,
      )
    let sha = pinned?.sha ??
      await digest(bytes as Uint8Array<ArrayBuffer>)
    let where = placing(site, space, app, config)
    return {
      // The integrity hash so a page that goes on loading this from a
      // CDN can be pinned to the very bytes we got; the mime is what the
      // response claimed, and mimeOf(path) is what the app will serve.
      text:
        `fetched ${args.url} → ${where(p)} — ${
          stored(p, pinned?.size ?? bytes as Uint8Array, sha)
        }${got.mime ? `, ${got.mime}` : ''}, integrity sha256-${sri(sha)}` +
        (mimeOf(p) == 'application/octet-stream'
          ? ' — the app serves it as application/octet-stream; give the ' +
            'path a known extension to serve it as anything else'
          : '') +
        '; staged for app_deploy' + landedIn(app, who, into, open),
      space,
      value: { draft: into },
    }
  }
  let single = () => ({
    path: filePath(args.path),
    bytes: bytesOf(args),
  })
  // A file named by its sha is copied from what this app holds or has held,
  // in any of its drafts. The bucket is every space's, so no other sha is
  // taken, and a copy of words from outside is heard as a read of them is.
  let copied: Files = {}
  let filled = async (entries: Entry[]): Promise<Sent[]> => {
    if (entries.every((f) => 'bytes' in f)) return entries
    let [d, rows] = await Promise.all([draft(), writes()])
    let holding = [...Object.entries(d.files), ...Object.entries(d.live)]
    return await Promise.all(entries.map(async (f) => {
      if ('bytes' in f) return f
      let from = holding.find(([, sha]) => sha == f.sha)?.[0]
      let sha = f.sha
      if (from == null) {
        from = rows.find((w) => w.sha == f.sha || w.was == f.sha)?.path
        if (from == null) {
          throw refuse(
            'missing',
            `${f.path}: ${space.slug}/${app.slug} holds no file with ` +
              `sha256 ${f.sha}. op: list and op: history give the sha256 ` +
              'of each file it holds',
          )
        }
        sha = await keptFile(lent.git, rows, from, f.sha)
      }
      let kept = await blobs.open(addressed(sha))
      if (!kept) {
        throw refuse(
          'missing',
          `${f.path}: the bytes of ${f.sha} are no longer kept — the ` +
            'history goes back 30 days',
        )
      }
      copied[from] = sha
      // Under another type its bytes are checked as new ones are.
      if (mimeOf(from) != mimeOf(f.path)) {
        let bytes = await blobs.get(addressed(sha))
        if (bytes) return { path: f.path, bytes }
      }
      return { path: f.path, sha, size: kept.size }
    }))
  }
  let heard = async () =>
    Object.keys(copied).length && await outside(copied)
      ? { heard: true as const }
      : {}
  let shared = await filled(
    batch.length || args.path == null ? batch : [single()],
  )
  let laid = await Promise.all(fan.map(filled))
  if (fan.length > 1) {
    let answer = await fannedOut(
      host,
      lent.directory,
      making.call,
      space,
      app,
      who,
      shared,
      laid,
      c,
      id == NEW ? NEW : asked,
    )
    return { ...answer, ...await heard() }
  }
  let sent: Sent[] = fan.length
    ? [
      ...new Map([...shared, ...laid[0]].map((f) => [named(f.path), f]))
        .values(),
    ]
    : shared.length
    ? shared
    : [single()]
  let { paths, config, already, draft: into, drafts: open } = await wroteAt(
    host,
    space,
    app,
    who,
    sent,
    c,
    asked,
  )
  // What landed, per file: the measurement the caller checks its own
  // transcription against. A file the draft already held as sent was not
  // sent again, so a write cut off and sent again says what had landed.
  let there = new Set(already)
  let each = await Promise.all(
    sent.map(async (f, i) =>
      ('bytes' in f
        ? stored(paths[i], f.bytes, await digest(new Uint8Array(f.bytes)))
        : stored(paths[i], f.size, f.sha)) +
      (there.has(paths[i]) ? ', already there' : '')
    ),
  )
  let where = placing(site, space, app, config)
  return {
    text:
      (paths.length == 1
        ? `${there.size ? 'already had' : 'wrote'} ${paths[0]} → ${
          where(paths[0])
        } — ${each[0]}; staged for app_deploy`
        : `wrote ${
          there.size ? `${paths.length - there.size} of ` : ''
        }${paths.length} files → ${appUrl(space, app, site)}` +
          (there.size
            ? ` (the draft already held ${there.size} of them as sent)`
            : '') +
          ':\n' +
          paths.map((p, i) =>
            `${p}${where.dir ? ` → ${where(p)}` : ''} — ${each[i]}`
          ).join('\n') +
          '\nStaged for app_deploy.') + landedIn(app, who, into, open),
    space,
    value: {
      wrote: paths.filter((p) => !there.has(p)),
      already,
      draft: into,
    },
    ...await heard(),
  }
}

/** Run one file operation, its refusals saying what the operation takes. */
export let appFiles = (
  reach: Pick<Reach, 'admin'>,
  apps: AppWork,
  args: Comp,
): Promise<Answer> =>
  shaped(args, () => fileReadAdvice(args, () => operated(reach, apps, args)))
