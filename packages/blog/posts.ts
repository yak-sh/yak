// Projects private app rows into the public post list. Drafts never cross it.
export type Row = {
  doc?: { title?: string; body?: string }
  post?: {
    slug?: string
    kind?: string
    summary?: string
    action?: string
    href?: string
    x?: string
    image?: string
    alt?: string
    clip?: string
  }
  posted?: { at?: string }
  updated?: { at?: string }
}

export type Post = {
  slug: string
  kind?: string
  title: string
  body: string
  summary: string
  action?: string
  href?: string
  image?: string
  alt?: string
  clip?: string
  at: string
  updated: string
}

export let POSTED: string = '.post .posted .fields=post,posted,doc,updated'

let instant = (value?: string) => {
  let ms = value && Date.parse(value)
  return typeof ms === 'number' && Number.isFinite(ms)
    ? new Date(ms).toISOString()
    : undefined
}

export let slugged = (value: string): boolean =>
  /^[a-z0-9]+(-[a-z0-9]+)*$/.test(value) && value.length <= 120

/** The posts a blog shows, newest first. A posted row that still lacks something
 * its page shows stays private until it is whole, and of two rows at one address
 * the first posted keeps it: no row holds back the others. */
export let published = (rows: readonly Row[]): Post[] => {
  let whole = rows.flatMap(({ doc, post, posted, updated }) => {
    let { slug, kind, summary, action, href, image, alt, clip } = post ?? {}
    let at = instant(posted?.at)
    if (
      !slug || !slugged(slug) || !at ||
      !doc?.title?.trim() || !doc.body?.trim() || !summary?.trim()
    ) return []
    let changed = instant(updated?.at) ?? at
    return [{
      slug,
      kind: kind?.trim() || undefined,
      summary,
      action,
      href,
      image,
      alt,
      clip,
      at,
      updated: changed > at ? changed : at,
      title: doc.title,
      body: doc.body,
    }]
  })
  let seen = new Set<string>()
  return whole.sort((a, b) => a.at.localeCompare(b.at))
    .filter(({ slug }) => !seen.has(slug) && seen.add(slug))
    .sort((a, b) => b.at.localeCompare(a.at) || a.slug.localeCompare(b.slug))
}
