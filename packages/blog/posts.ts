// Projects private app rows into the public post list. Drafts never cross it.
export const KINDS = [
  "What's new",
  'How-to',
  'Breakdown',
  'Engineering',
] as const
export type Row = {
  doc?: { title?: string; body?: string }
  post?: {
    slug?: string
    kind?: typeof KINDS[number]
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
  kind: typeof KINDS[number]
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

export let published = (rows: readonly Row[]): Post[] => {
  let seen = new Set<string>()
  return rows.flatMap(({ doc, post, posted, updated }) => {
    if (!posted) return []
    let { slug, kind, summary, action, href, image, alt, clip } = post ?? {}
    let at = instant(posted.at)
    if (
      !slug || !slugged(slug) || !at || !kind || !KINDS.includes(kind) ||
      !doc?.title?.trim() || !doc.body?.trim() || !summary?.trim()
    ) {
      throw new Error(
        'A posted row needs a valid URL slug, label, date, title, body and summary.',
      )
    }
    if (seen.has(slug)) throw new Error(`More than one post uses ${slug}.`)
    seen.add(slug)
    let changed = instant(updated?.at) ?? at
    return [{
      slug,
      kind,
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
  }).sort((a, b) => b.at.localeCompare(a.at) || a.slug.localeCompare(b.slug))
}
