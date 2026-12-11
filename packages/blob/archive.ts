// The door handing many files at once, as one zip (./zip.ts):
//
//   GET <at>zip?q=<query>          the files the query's rows name
//   GET <at>zip?eid=<eid>,<eid>    the files at these addresses or uses
//       &name=<name>               what the download is called (`files`)
//
// The rows are read as the caller, so a file is in the archive only where
// they may read the row naming it, and a file is called what that row calls
// it. A query is read a page at a time, from the first page to the last,
// unless it asks for a window of its own (`.limit`, `.after`).
//
// Which rows name files, and which rows keep what the bytes measure, are the
// store's words (`Listing`, the `listing` of an upload's `Naming`). A file's
// CRC-32 is kept on its content row once a download has worked it out, so a
// download asked again, or for its rest, needn't read the bytes again for it.

import { type Built, conjoin, line, parse, whole, windowOf } from '@yaks/query'
import type { Bundle } from '@yaks/graph'
import { Pending } from '@yaks/api/log'
import { lanes } from '@yaks/fp'
import { extensionOf } from './mime.ts'
import { servedOpen } from './serve.ts'
import type { Read } from './upload.ts'
import { type Entry, type Open, zip } from './zip.ts'

/** A file a row names: its bytes' address, what the row calls it, its
 * media type. */
export type Listed = { sha: string; name: string; mime: string }

/** What a content row says of its bytes: how many, their CRC-32 once it is
 * known, when they arrived, and the patch keeping a CRC-32 on it while it
 * says the same. */
export type Measured = {
  bytes: number
  crc?: number
  at?: string
  kept: (crc: number) => Bundle[]
}

/** How a store's words list files for a download of many. */
export type Listing = {
  /** the file a row names, or null for a row naming none */
  named: (row: Bundle) => Listed | null
  /** the rows naming the files at these addresses, or at these uses */
  chosen: (eids: string[]) => Built
  /** the content rows at these addresses */
  content: (shas: string[]) => Built
  /** what a content row says of its bytes, or null for a row saying none */
  measured: (row: Bundle) => Measured | null
}

/** How many rows a page of a query reads. */
export let PAGE = 1000

/** How many eids one read names. */
export let BATCH = 64

/** The most files one download holds. */
export let MOST = 50_000

// A refusal, as @yaks/api `refuse` answers one: its name sets the status.
let no = (name: string, message: string, code: string) =>
  Object.assign(new Error(message), { name, code })

let batches = <T>(items: T[]) =>
  Array.from(
    { length: Math.ceil(items.length / BATCH) },
    (_, i) => items.slice(i * BATCH, (i + 1) * BATCH),
  )

/// clean('../a/b:c?.jpg') -> '_a_b_c_.jpg'
/// clean(' . ') -> ''
/** A name safe to unpack on any computer: no folders, nothing Windows
 * refuses, no leading or trailing dots and spaces. */
export let clean = (name: string): string =>
  // deno-lint-ignore no-control-regex
  name.replace(/[\x00-\x1f\x7f/\\:*?"<>|]/g, '_').replace(/^[. ]+|[. ]+$/g, '')

/// called({ sha: 'ab'.repeat(32), name: '', mime: 'image/jpeg' }) -> 'abababababab.jpg'
/// called({ sha: 'ab'.repeat(32), name: 'IMG_1', mime: 'image/heic' }) -> 'IMG_1.heic'
/// called({ sha: 'ab'.repeat(32), name: 'cake.png', mime: 'image/png' }) -> 'cake.png'
/** What a file is called in the archive: its name, else the start of its
 * address, with the extension its type has where the name has none. */
export let called = ({ sha, name, mime }: Listed): string => {
  let base = clean(name) || sha.slice(0, 12)
  let ext = extensionOf(mime)
  return base.includes('.') || !ext ? base : `${base}.${ext}`
}

/// unique(['a.jpg', 'A.JPG', 'a.jpg', 'b']) -> ['a.jpg', 'A (2).JPG', 'a (3).jpg', 'b']
/** Names made unique the way a computer that ignores case sees them, each
 * repeat numbered before its extension. */
export let unique = (names: string[]): string[] => {
  let seen = new Set<string>()
  return names.map((name) => {
    let dot = name.lastIndexOf('.')
    let [stem, ext] = dot > 0
      ? [name.slice(0, dot), name.slice(dot)]
      : [name, '']
    let out = name
    for (let n = 2; seen.has(out.toLowerCase()); n++) {
      out = `${stem} (${n})${ext}`
    }
    seen.add(out.toLowerCase())
    return out
  })
}

// The rows of `q`, a page at a time, or as its own window says.
async function* pages(
  read: Read,
  q: string,
): AsyncGenerator<Bundle[], void> {
  let asked
  try {
    asked = windowOf(parse(q))
  } catch (e) {
    throw no('Refused', (e as Error).message, 'refused')
  }
  if (asked.limit != null || asked.after != null) {
    return yield await read(whole(q))
  }
  let after: string | undefined
  while (true) {
    let rows = await read(
      whole(
        conjoin(q, line`.limit=${PAGE}`, after ? line`.after=${after}` : ''),
      ),
    )
    yield rows
    // A page short of full is the last, as is one of no entities (`.count`).
    after = rows.at(-1)?.entity?.eid
    if (rows.length < PAGE || !after) return
  }
}

// The rows naming the files at `eids`, in the order the eids are given.
async function* chosen(
  read: Read,
  listing: Listing,
  eids: string[],
): AsyncGenerator<Bundle[], void> {
  let order = new Map(eids.map((eid, i) => [eid, i]))
  let rank = (row: Bundle) =>
    Math.min(
      order.get(row.entity.eid) ?? Infinity,
      order.get(listing.named(row)?.sha ?? '') ?? Infinity,
    )
  let rows: Bundle[] = []
  await lanes(4)(batches(eids), async (some) => {
    rows.push(...await read(listing.chosen(some)))
  })
  yield rows.sort((a, b) => rank(a) - rank(b))
}

/** What the door is given: the rows as the caller reads them, the store's
 * words for files, where their bytes are, and how a CRC-32 worked out is
 * written (trusted, since it is a fact of the bytes and not the caller's
 * say), held past the answer (`keep`) and reported where it fails. */
export type Host = {
  read: Read
  listing: Listing
  open: Open
  apply: (bundles: Bundle[]) => Promise<unknown>
  keep?: (work: Promise<void>) => void
  fail: (error: unknown) => void
}

/** A file in a download, and how its CRC-32 is kept. */
export type Filed = Entry & Pick<Measured, 'kept'>

// A CRC-32 kept: a row that changed or went meanwhile keeps none.
let keeping = (host: Host) => async (found: Filed[]) => {
  let rows = found.map((e) => e.kept(e.crc!))
  let stale = (e: unknown) => (e as Error)?.name == 'Stale'
  let landed = (e: unknown) => {
    if (!(e instanceof Pending) && !stale(e)) throw e
  }
  try {
    await host.apply(rows.flat())
  } catch (e) {
    landed(e)
    // One row that moved refuses the batch, so each is kept alone.
    if (stale(e)) await lanes(1)(rows, (some) => host.apply(some).catch(landed))
  }
}

/** The files a request chooses, as the entries of its archive. */
export let entries = async (
  host: Pick<Host, 'read' | 'listing'>,
  url: URL,
): Promise<Filed[]> => {
  let { read, listing } = host
  let q = url.searchParams.get('q')
  let eids = [
    ...new Set(
      url.searchParams.getAll('eid').flatMap((s) => s.split(','))
        .map((s) => s.trim()).filter(Boolean),
    ),
  ]
  if (!q && !eids.length) {
    throw no(
      'Refused',
      'a download names its files: ?q=<query> or ?eid=<eid>,<eid>',
      'refused',
    )
  }
  let files = new Map<string, Listed>()
  for await (
    let rows of q ? pages(read, q) : chosen(read, listing, eids)
  ) {
    for (let row of rows) {
      let file = listing.named(row)
      if (file && !files.has(file.sha)) files.set(file.sha, file)
    }
    if (files.size > MOST) {
      throw no(
        'Refused',
        `a download holds at most ${MOST} files: choose fewer`,
        'too_many_files',
      )
    }
  }
  let measures = new Map<string, Measured>()
  await lanes(4)(batches([...files.keys()]), async (shas) => {
    for (let row of await read(listing.content(shas))) {
      let measure = listing.measured(row)
      if (measure) measures.set(row.entity.eid, measure)
    }
  })
  let kept = [...files.values()].filter((f) => measures.has(f.sha))
  let names = unique(kept.map(called))
  return kept.map((f, i) => ({
    sha: f.sha,
    name: names[i],
    ...measures.get(f.sha)!,
  }))
}

/** The door: the files the request chooses as one zip, called `?name=`. */
export let archive = (host: Host) => async (request: Request) => {
  let url = new URL(request.url)
  let files = await entries(host, url)
  if (!files.length) {
    throw no('NotFound', 'none of these files can be read here', 'no_such_file')
  }
  let name = clean(url.searchParams.get('name') ?? '') || 'files'
  let kept = keeping(host)
  let archived = zip(files, {
    open: host.open,
    keep: (found) => {
      let work = kept(found).catch(host.fail)
      return host.keep ? host.keep(work) : work
    },
    fail: host.fail,
  })
  return await servedOpen(archived, {
    mime: 'application/zip',
    name: /\.zip$/i.test(name) ? name : `${name}.zip`,
    etag: archived.etag,
    cache: 'private',
    download: true,
  }, request)
}
