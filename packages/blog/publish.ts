// Reconcile the public files with one snapshot of explicitly posted rows.
import { digest } from '@yaks/graph/sha256'
import {
  article,
  feed,
  type Frame,
  index,
  published,
  type Row,
} from './mod.tsx'
import { card } from './card.ts'
import { at, type Blog, root } from './paths.ts'
import { slugged } from './posts.ts'

/** The public file door and the host's card renderer. Cursors and retries
 * belong to the caller; repeated writes put the same files at the same paths. */
export type Files = {
  list: () => Promise<readonly { path: string; sha?: string }[]>
  put: (path: string, file: Blob) => Promise<unknown>
  drop: (path: string) => Promise<unknown>
  png: (html: string, width: number, height: number) => Promise<Blob>
  /** the bytes of an upload the app keeps, by its SHA-256 */
  picture?: (sha: string) => Promise<Blob>
}

/** The upload a lead picture names, or undefined for a picture elsewhere. */
let uploaded = (image?: string) =>
  image?.match(/^(?:\.\/)?api\/blob\/([0-9a-f]{64})$/)?.[1]

let html = (source: string) =>
  new Blob([source], { type: 'text/html; charset=utf-8' })
let isPng = async (blob: Blob) => {
  let bytes = new Uint8Array(await blob.slice(0, 24).arrayBuffer())
  if (
    bytes.length < 24 ||
    [137, 80, 78, 71, 13, 10, 26, 10].some((byte, i) => bytes[i] !== byte)
  ) return false
  let data = new DataView(bytes.buffer)
  return data.getUint32(16) === 1200 && data.getUint32(20) === 630
}

let drawn = async (files: Files, picture: string) => {
  let png = await files.png(picture, 1200, 630)
  if (!await isPng(png)) {
    throw new Error('The link card renderer did not return a 1200 × 630 PNG.')
  }
  return png.slice(0, png.size, 'image/png')
}

/** Applications serialize calls per blog. An interrupted run can reconcile
 * again from the present rows; it never copies unpublished rows into output.
 * A post's uploaded picture is public only while the post is.
 * A picture or card that cannot be drawn holds back no other post: everything else
 * is published, then its failure is thrown, and the next run draws the card. */
export let refresh = async (
  blog: Blog,
  rows: readonly Row[],
  files: Files,
  frame?: Frame,
  draw: (render: () => string) => string = (render) => render(),
): Promise<void> => {
  let failed: { error: unknown } | undefined
  let posts = published(rows)
  let prefix = root(blog)
  let previous = await files.list()
  let hashes = new Map(previous.map(({ path, sha }) => [path, sha]))
  let wanted = new Set(
    posts.flatMap(
      (post) => [
        `${prefix}/${post.slug}`,
        `${prefix}/${post.slug}.png`,
        ...uploaded(post.image) ? [`${prefix}/${post.slug}.jpg`] : [],
      ],
    ),
  )
  for (let { path } of previous) {
    if (!path.startsWith(`${prefix}/`) || wanted.has(path)) continue
    if (slugged(path.slice(prefix.length + 1).replace(/\.(png|jpg)$/, ''))) {
      await files.drop(path)
    }
  }
  let shown: typeof posts = []
  for (let post of posts) {
    let sha = uploaded(post.image)
    if (!sha) {
      shown.push(post)
      continue
    }
    let path = `${prefix}/${post.slug}.jpg`
    try {
      if (hashes.get(path) !== sha) {
        if (!files.picture) throw new Error('This host reads no uploads.')
        let bytes = await files.picture(sha)
        await files.put(path, bytes.slice(0, bytes.size, 'image/jpeg'))
      }
      shown.push({ ...post, image: at(blog, path) })
    } catch (error) {
      failed ??= { error }
      if (hashes.has(path)) await files.drop(path)
      shown.push({ ...post, image: undefined })
    }
  }
  for (let post of shown) {
    let path = `${prefix}/${post.slug}`
    let picture = card(blog, post)
    let source = draw(() => article(blog, post, frame))
    // A different card design invalidates the article's saved hash too.
    source += `\n<!-- ${await digest(picture)} -->`
    let changed = hashes.get(path) !== await digest(source)
    if (!changed && hashes.has(`${path}.png`)) continue
    let png = await drawn(files, picture).catch((error) => {
      failed ??= { error }
    })
    if (png) await files.put(`${path}.png`, png)
    // An older card goes, so the next run sees this one is owed.
    else if (hashes.has(`${path}.png`)) await files.drop(`${path}.png`)
    if (changed) await files.put(path, html(source))
  }
  // A blog with no posts has no address, so a host can link to it only while
  // its index is published.
  if (!posts.length) {
    for (let path of [prefix, `${prefix}/feed.xml`]) {
      if (hashes.has(path)) await files.drop(path)
    }
    return
  }
  let listing = draw(() => index(blog, shown, frame))
  if (hashes.get(prefix) !== await digest(listing)) {
    await files.put(prefix, html(listing))
  }
  let xml = feed(blog, posts)
  if (hashes.get(`${prefix}/feed.xml`) !== await digest(xml)) {
    await files.put(
      `${prefix}/feed.xml`,
      new Blob([xml], {
        type: 'application/atom+xml; charset=utf-8',
      }),
    )
  }
  if (failed) throw failed.error
}
