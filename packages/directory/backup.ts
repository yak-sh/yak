// What a backup of this host keeps of its buckets: every app's files, versions,
// Git history and uploads, the current workbenches, and the private inference
// receipts. A key keeps its owner's lasting name (`space.store`, `app.files`,
// `app.blobs`), which the directory's rows carry, so a file goes back under the
// key it had.
//
// Take the entries after the stores' own: bytes land before the row that names
// them, so files copied later hold whatever a store's copy names.
import type { Json, RestoredEntry, SourceEntry } from '@yaks/backup'
import {
  bucketEntries,
  type Files,
  filesOf,
  type Reference,
  type RestoredFile,
} from '@yaks/backup/bucket'
import type { Exclusions } from '@yaks/backup/exclusions'
import { holding } from '@yaks/blob'
import { blobPrefix, receiptPrefix } from '@yaks/blob/blob-prefix'
import {
  declarationsPrefix,
  ownedPrefix,
  releasesPrefix,
} from '@yaks/blob/file-root'
import { addressed, SHA } from '@yaks/blob/pin'
import { uploadRoots } from '@yaks/blob/upload-erase'
import type { Versions } from '@yaks/blob/version'
import { callsApp } from '@yaks/model/inference-keys'
import {
  type Classes,
  type Owner,
  workbenchEntries,
} from '@yaks/sandbox/backup'
import type { Lending } from '@yaks/sandbox/cloudflare'
import type { App, Space } from '@yaks/platform/directory-types'
import { decode, type Index, META } from '@yaks/platform/release-index'

/** What the directory says its apps' files are. */
export type Naming = {
  all(): Promise<Space[]>
  allApps(spaces: Pick<Space, 'eid'>[]): Promise<App[]>
  /** the sources and files of every deploy an app keeps */
  pins(
    app: Pick<App, 'eid'>,
  ): Promise<{ sources: string[]; shas: Set<string> }>
  /** every write its drafts and history keep */
  marks(
    app: Pick<App, 'eid'>,
  ): Promise<{ sha?: string | null; was?: string | null }[]>
}

/** What the platform's files are read from. */
export type FilesHost = Classes & {
  BLOBS: Versions
  MODEL_RECEIPTS: Versions
  directory: Naming
  lent: Pick<Lending, 'read'>
}

// Left out: workbench archives, whose current ones are entries of their own;
// the trash, whose bytes a bucket rule deletes;
// what a deploy makes again (source maps, the platform's modules); replies
// kept one day; uploads still under way, whose parts no other account has;
// stores' eid filters, which a store makes again and a reader does without; and
// an order's reference photos, which its customer can delete for good and which
// @yaks/selling keeps out of any restorable history.
let LEFT = [
  /^workbench\/[0-9a-f]{64}\//,
  /^\.trash\//,
  /^\.source-maps\//,
  /^\.platform-assets\//,
  /^browse-replies\//,
  /^eids\//,
  /^staging\/\d+\.[0-9a-f-]{36}$/,
  /^\.uploads\//,
  /^\.references\//,
]

/** Whether a backup leaves out this key of the blob bucket. */
/// leftOut('.source-maps/yak/ab.json.gz') -> true
/// leftOut('.trash/workbench/ab/one.tar.gz') -> true
/// leftOut('.references/scope/group/photo/ab') -> true
/// leftOut('sha/ab') -> false
export let leftOut = (key: string): boolean => LEFT.some((at) => at.test(key))

/** The prefixes holding what a blob key's object names. */
/// namedBy('ada/.releases/app/v1.json') -> ['sha/', 'ada/.releases/app/.assets/']
/// namedBy('ada/.git/pack/head') -> ['ada/.git/pack']
/// namedBy('ada/.releases/app/v1/page.json') -> []
export let namedBy = (key: string): string[] => {
  let release = /^([^/]+\/\.releases\/[^/]+\/)[^/]+\.json$/.exec(key)
  if (release) return [SHA, release[1] + '.assets/']
  return key.endsWith('/.git/pack/head') ? [key.slice(0, -'/head'.length)] : []
}

/** The files the directory's rows name, each with the app naming it. An app
 * whose erasure began names nothing. */
export let references = async function* (
  dir: Naming,
): AsyncGenerator<Reference> {
  let spaces = await dir.all()
  let of = new Map(spaces.map((space) => [space.eid, space]))
  for (let app of await dir.allApps(spaces)) {
    let space = of.get(app.space)
    if (!space || app.trashed?.erasing || space.trashed?.erasing) continue
    let root = ownedPrefix(space, app).split('/')[0]
    let { sources, shas } = await dir.pins(app)
    for (let source of new Set([app.source, ...sources])) {
      if (!source) continue
      yield {
        key: root + source.slice(source.indexOf('/')) + META,
        by: app.eid,
      }
    }
    for (let sha of shas) yield { key: addressed(sha), by: app.eid }
    for (let row of await dir.marks(app)) {
      for (let sha of [row.sha, row.was]) {
        if (sha) yield { key: addressed(sha), by: app.eid }
      }
    }
  }
}

/** The platform's buckets, as a backup copies them. */
export let platformBuckets = (
  host: Pick<FilesHost, 'BLOBS' | 'MODEL_RECEIPTS' | 'directory'>,
): Files[] => [{
  name: 'blobs',
  bucket: host.BLOBS,
  skip: leftOut,
  names: namedBy,
  references: () => references(host.directory),
}, {
  name: 'model-receipts',
  bucket: host.MODEL_RECEIPTS,
  names: (key) =>
    /^inference\/.*\/(receipt|media)$/.test(key)
      ? [
        callsApp(key)
          ? key.slice(0, key.lastIndexOf('/')) + '/artifacts/'
          : 'artifacts/',
      ]
      : [],
}]

/** Every file of the platform a backup keeps. */
export let fileEntries = async function* (
  host: FilesHost,
): AsyncGenerator<SourceEntry> {
  yield* workbenchEntries(host.BLOBS, host.lent, host)
  for (let files of platformBuckets(host)) yield* bucketEntries(files)
}

// ---- what a restore leaves out ----

/** What the staged directory says before its erased rows are purged: whose
 * each file was at the backup's cut. */
export type Placing = Naming & {
  /** the visitors' stores of an app or a person that no app took over
   * (@yaks/visits/visits `visits`) */
  visits(
    only: { app: string } | { by: string },
  ): Promise<{ visit: { blobs: string } }[]>
}

/** What was erased after a backup's cut, asked of its files. */
export type FileFilter = {
  /** whether this file of this bucket was erased */
  file(bucket: string, key: string): boolean
  /** whether this workbench was erased */
  workbench(owner: Owner): boolean
  /** Hear what a release's index names, erased or not. */
  names(key: string, index: Index): void
  /** The shared files only erased apps named, complete once every file was
   * read. `held` answers which of these SHA-256s the spaces' Git histories
   * still reach (@yaks/git/app-source `heldInGit`); those stay. */
  content(held: (shas: string[]) => Promise<Set<string>>): Promise<string[]>
}

// Each folder a key lies in, and the key itself as one, ending in `/`.
let folders = function* (key: string) {
  let path = key + '/'
  for (let at = path.indexOf('/'); at >= 0; at = path.indexOf('/', at + 1)) {
    yield path.slice(0, at + 1)
  }
}

let rootsOf = (space: Space, app: App) => [
  `${ownedPrefix(space, app)}/`,
  blobPrefix(space, app),
  releasesPrefix(space, app),
  declarationsPrefix(space, app),
  receiptPrefix(app),
]

// An app born after the directory was copied has no row in it, but its keys
// carry its eid.
let OWNED =
  /^(?:[^/]+\/\.(?:apps|releases|declarations)|\.model-receipts)\/([^/]+)\//

/** Which of a backup's files were erased since its cut. A file goes with the
 * app whose folder it is in, unless an app still standing has that folder too.
 * An app erased with its space has an address of its own: one with none had
 * moved to another space, and keeps its files. */
export let platformFileFilter = async (
  dir: Placing,
  { addresses, omits }: Pick<Exclusions, 'addresses' | 'omits'>,
): Promise<FileFilter> => {
  let holders = new Map<string, Set<string>>()
  let gone = new Set<string>()
  let erased = new Set<string>(), standing = new Set<string>()
  let spaces = await dir.all()
  let of = new Map(spaces.map((space) => [space.eid, space]))
  let uploads = new Map<string, string>()
  let indexes = new Map<string, string>()
  let anyApp = addresses.some(({ kind }) => kind == 'app')
  for (let app of await dir.allApps(spaces)) {
    let space = of.get(app.space)
    if (!space) continue
    for (let root of rootsOf(space, app)) {
      holders.set(root, (holders.get(root) ?? new Set()).add(app.eid))
    }
    uploads.set(app.eid, blobPrefix(space, app))
    if (!anyApp) continue
    let named = omits('app', app.eid) ? erased : standing
    let { sources, shas } = await dir.pins(app)
    let store = ownedPrefix(space, app).split('/')[0]
    for (let source of [app.source, ...sources]) {
      if (!source) continue
      indexes.set(store + source.slice(source.indexOf('/')) + META, app.eid)
    }
    for (let sha of shas) named.add(sha)
    for (let row of await dir.marks(app)) {
      for (let sha of [row.sha, row.was]) if (sha) named.add(sha)
    }
  }
  for (let { kind, id } of addresses) {
    if (kind == 'space') {
      let space = of.get(id)
      if (space) gone.add(`${space.store}/`)
    } else if (kind == 'upload') {
      let at = id.lastIndexOf('/')
      let prefix = uploads.get(id.slice(0, at))
      if (!prefix) continue
      for (let root of uploadRoots(prefix, id.slice(at + 1))) {
        gone.add(`${root}/`)
        // Erased by itself, whoever else holds the folder.
        holders.set(`${root}/`, new Set())
      }
    } else if (kind == 'app' || kind == 'person') {
      let only = kind == 'app' ? { app: id } : { by: id }
      for (let { visit } of await dir.visits(only)) gone.add(visit.blobs)
    }
  }
  return {
    file: (bucket, key) => {
      if (bucket == 'model-receipts') return omits('app', callsApp(key) ?? '')
      if (bucket != 'blobs' || key.startsWith(SHA)) return false
      let out = omits('app', OWNED.exec(key)?.[1] ?? '')
      let kept = false
      for (let folder of folders(key)) {
        let apps = holders.get(folder)
        if (apps && !apps.size) return true
        if (gone.has(folder)) out = true
        for (let app of apps ?? []) {
          if (omits('app', app)) out = true
          else kept = true
        }
      }
      return out && !kept
    },
    workbench: ({ within }) => omits('space', within),
    names: (key, index) => {
      let app = indexes.get(key) ?? OWNED.exec(key)?.[1] ?? ''
      let named = omits('app', app) ? erased : standing
      for (let { sha, asset } of Object.values(index)) {
        named.add(sha)
        if (asset) named.add(asset.sha)
      }
    },
    content: async (held) => {
      let loose = [...erased].filter((sha) => !standing.has(sha))
      if (!loose.length) return []
      let needed = await held(loose)
      return loose.filter((sha) => !needed.has(sha)).map(addressed)
    },
  }
}

// The largest release index a restore holds.
let INDEX_BYTES = 64 * 1024 * 1024

/** The files of a restored entry, without those erased since the backup's cut,
 * whose bytes are read through and dropped. Read each body before the next. */
export let restoredFiles = async function* (
  entry: Pick<RestoredEntry, 'body'> & { metadata?: Json },
  filter: FileFilter,
): AsyncGenerator<RestoredFile> {
  for await (let file of filesOf(entry)) {
    let { bucket, version: { key }, body } = file
    if (bucket == 'blobs' && namedBy(key).includes(SHA)) {
      let bytes = await holding({ stream: body }, INDEX_BYTES)
      if (!(bytes instanceof Uint8Array)) {
        throw new Error(`release index ${key} is too large to restore`)
      }
      filter.names(key, decode(bytes))
      body = new Blob([bytes]).stream()
    }
    if (filter.file(bucket, key)) await body.pipeTo(new WritableStream())
    else yield { ...file, body }
  }
}
