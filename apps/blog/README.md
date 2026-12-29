# Blog

A private editor for a public blog. Only the app's owner and editors open the
editor. Publishing a post puts its page at `blog/<address>` under the app's own
address, open to anyone, with an index at `blog`, an Atom feed at
`blog/feed.xml` and a picture for shared links.

`vocab.json` is written from `packages/blog/vocab.json` by `deno task content`.
Its `blog_publish` effect opts the app into the platform's publisher
([Blog publication](../../plugins/yaks-app/public/docs/files.md)). `post.ts`
decides what a post needs before it is saved or published, and `main.ts` draws
the list and the form.
