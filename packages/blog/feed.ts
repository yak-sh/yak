// A static Atom feed. The feed has an author, inherited by its entries.
import { esc } from '@yaks/html/escape'
import { type Blog, feedAt, indexAt, postAt, titleOf } from './paths.ts'
import type { Post } from './posts.ts'

let text = (value: string) =>
  esc(
    // deno-lint-ignore no-control-regex -- XML 1.0 forbids these code points.
    value.replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, ''),
  )

export let feed = (blog: Blog, posts: readonly Post[]): string => {
  let updated = posts.reduce(
    (latest, post) => post.updated > latest ? post.updated : latest,
    '',
  )
  return `<?xml version="1.0" encoding="utf-8"?>
<feed xmlns="http://www.w3.org/2005/Atom">
<title>${text(titleOf(blog))}</title><author><name>${
    text(blog.name)
  }</name></author>
<id>${text(indexAt(blog))}</id><link href="${text(indexAt(blog))}"/>
<link rel="self" href="${text(feedAt(blog))}"/><updated>${
    updated || '1970-01-01T00:00:00.000Z'
  }</updated>
${
    posts.map((post) => {
      let link = text(postAt(blog, post.slug))
      return `<entry><title>${
        text(post.title)
      }</title><id>${link}</id><link href="${link}"/>
<published>${post.at}</published><updated>${post.updated}</updated>
${post.kind ? `<category term="${text(post.kind)}"/>` : ''}<summary>${
        text(post.summary)
      }</summary></entry>`
    }).join('\n')
  }
</feed>\n`
}
