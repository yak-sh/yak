# Blog

A private editor for a public blog. Only the app's owner and editors open the
editor. Publishing a post puts its page at `blog/<address>` under the app's own
address, open to anyone, with an index at `blog`, an Atom feed at
`blog/feed.xml` and a picture for shared links. The blog is called what the app
is called, so rename the app to rename the blog.

The `blog_publish` effect in `vocab.json` opts the app into the platform's
publisher ([Blog publication](https://yaks.app/docs/files)). `post.ts` decides
what a post needs before it is saved or published, `picture.ts` draws a photo
again without the location its camera recorded, and `main.ts` draws the list and
the form. A picture is a private upload until its post is published, and its
public copy goes when the post is unpublished.

The manifest is `local`, so a copy installed in a space that already has a blog
keeps its own posts instead of sharing the other app's `post` and `posted`.

In the yak repository, `deno task content` writes `vocab.json` from
`packages/blog/vocab.json`.
