# Blog

`@yaks/blog` draws static blog pages, Atom feeds and link cards from published
post rows. A post has `doc{title, body}` and
`post{slug, kind, summary, action, href, x, image, alt, clip}`. The body is
Markdown. `posted{at}` selects rows for publication. Other rows are drafts, and
the public output does not include the `x` field.

```ts
import { feed, published } from '@yaks/blog'
import { ok } from '@yaks/testing'

let posts = published([{
  doc: { title: 'First post', body: 'Hello!' },
  post: { slug: 'first-post', kind: 'How-to', summary: 'A greeting.' },
  posted: { at: '2026-01-01T12:00:00Z' },
}])
ok(
  feed(
    { base: 'https://example.com', name: 'Example', description: 'Notes' },
    posts,
  )
    .includes('https://example.com/blog/first-post'),
)
```

`index` and `article` return HTML, with an optional site frame. `feed` returns
Atom XML. `@yaks/blog/vocab` declares the app's components. `@yaks/blog/publish`
reconciles published files via the caller's file door and 1200 × 630 PNG
renderer. The caller serializes refreshes and reads a fresh snapshot of the
posted rows on retry. With no posted rows it publishes no index or feed, so a
host can link to the blog while its index is published. The blog and its direct
post paths belong to that publisher; place unrelated files elsewhere.

A posted row without a valid slug, kind, date, title, body and summary is left
out until it has them. When two posted rows share a slug, the one posted first
keeps it. Neither stops the other posts from publishing.
