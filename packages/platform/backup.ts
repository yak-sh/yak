// What a backup of this host keeps of its buckets: every app's files, versions,
// Git history and uploads, the current workbenches, and the private inference
// receipts. A key keeps its owner's lasting name (`space.store`, `app.files`,
// `app.blobs`), which the directory's rows carry, so a file goes back under the
// key it had.
//
// Take the entries after the stores' own: bytes land before the row that names
// them, so files copied later hold whatever a store's copy names.
import type { SourceEntry } from '@yaks/backup'
import { bucketEntries, type Files, type Reference } from '@yaks/backup/bucket'
import { ownedPrefix } from '@yaks/blob/file-root'
import { addressed, SHA } from '@yaks/blob/pin'
import type { Versions } from '@yaks/blob/version'
import { type Classes, workbenchEntries } from '@yaks/sandbox/backup'
import type { Lending } from '@yaks/sandbox/cloudflare'
import type { App, Space } from './directory-types.ts'
import { META } from './release-index.ts'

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
// what a deploy makes again (source maps, the platform's modules); replies
// kept one day; and uploads still under way, whose parts no other account has.
let LEFT = [
  /^workbench\/[0-9a-f]{64}\//,
  /^\.source-maps\//,
  /^\.platform-assets\//,
  /^browse-replies\//,
  /^staging\/\d+\.[0-9a-f-]{36}$/,
  /^\.uploads\//,
]

/** Whether a backup leaves out this key of the blob bucket. */
/// leftOut('.source-maps/yak/ab.json.gz') -> true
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
    /^inference\/.*\/(receipt|media)$/.test(key) ? ['artifacts/'] : [],
}]

/** Every file of the platform a backup keeps. */
export let fileEntries = async function* (
  host: FilesHost,
): AsyncGenerator<SourceEntry> {
  yield* workbenchEntries(host.BLOBS, host.lent, host)
  for (let files of platformBuckets(host)) yield* bucketEntries(files)
}
