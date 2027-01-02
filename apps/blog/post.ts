/** What the editor writes: a post's row from the form's values, and what a post
 * still needs before it can be published. @module */

export type Post = {
  entity: { eid: string }
  doc?: { title?: string; body?: string }
  post?: {
    slug?: string
    kind?: string
    summary?: string
    action?: string
    href?: string
    image?: string
    alt?: string
  }
  posted?: { at?: string } | null
}
export type Values = Record<string, unknown>

let said = (v: unknown) => String(v ?? '').trim()

/** The address a title suggests.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * equal(slugOf('What’s new: a Café menu!'), 'whats-new-a-cafe-menu')
 * ```
 */
export let slugOf = (title: string): string =>
  title.normalize('NFD').replace(/[\u0300-\u036f'’]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').slice(0, 120).replace(/^-+|-+$/g, '')

/** A web address as a person types it, `https://` left off or not.
 *
 * ```ts
 * import { equal } from '@yaks/testing'
 * equal(linkOf('example.com/guide'), 'https://example.com/guide')
 * equal(linkOf('http://example.com'), 'http://example.com')
 * ```
 */
export let linkOf = (typed: string): string =>
  !typed || /^[a-z][a-z+-]*:(?!\d)/i.test(typed) ? typed : `https://${typed}`

let isLink = (href: string) => {
  try {
    let url = new URL(href)
    return /^https?:$/.test(url.protocol) && url.hostname.includes('.')
  } catch {
    return false
  }
}

/** The form's values for a stored post. */
export let valuesOf = (p?: Post): Values => ({ ...p?.post, ...p?.doc })

/** The post's row. An empty box clears its property. */
export let rowOf = (eid: string, v: Values) => {
  let text = (name: string) => said(v[name]) || null
  return {
    entity: { eid },
    doc: { title: said(v.title), body: String(v.body ?? '') },
    post: {
      slug: slugOf(said(v.slug) || said(v.title)) || null,
      kind: text('kind'),
      summary: text('summary'),
      action: text('action'),
      href: linkOf(said(v.href)) || null,
      image: text('image'),
      alt: text('alt'),
    },
  }
}

/** Why these values can't be saved, in words for the writer. A draft needs a
 * title; a published post needs everything its page shows. */
export let owed = (
  v: Values,
  posts: readonly Post[],
  eid: string | undefined,
  live: boolean,
): string | undefined => {
  if (!said(v.title)) return 'Add a title.'
  let { slug } = rowOf('', v).post
  if (slug && posts.some((p) => p.entity.eid != eid && p.post?.slug == slug)) {
    return `Another post is at “${slug}”. Choose a different address.`
  }
  if (!live) return
  if (!slug) return 'Add an address in letters or numbers.'
  if (!said(v.summary)) return 'Add a summary.'
  if (!said(v.body)) return 'Write the post.'
  let href = linkOf(said(v.href))
  if (said(v.action) && !href) return 'Add where the button goes.'
  if (href && !said(v.action)) return 'Add the words on the button.'
  if (href && !isLink(href)) {
    return 'The button needs a web address, such as https://example.com/guide.'
  }
}
