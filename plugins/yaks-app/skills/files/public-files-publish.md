## Public files: `publish`

A **public file** is a file an app publishes at a path under its own URL. From
then on that URL serves the file to anyone, before the app's worker runs and
regardless of the app's `access`. So a private app can put a page on the public
web without writing any authentication of its own: a private blog editor
publishes its posts, a private notebook publishes one page for a friend.

    import { publicFiles, publish, unpublish } from './api/client.js'

    let page = new Blob([html], { type: 'text/html; charset=utf-8' })
    let post = await publish(page, 'posts/hello')  // at the path you choose
    let link = await publish(page)                 // at a new UUID path
    // each → {path, url, sha, mime, size}; url is where it answers
    await unpublish('posts/hello')                 // the app serves the path again
    let all = await publicFiles()                  // every file it published

- **A path** is from the app's root with no leading slash, in segments of
  letters, digits, `-`, `_` and single dots. It is never under `api/` or a
  segment starting with `_`, and never `index.html` at the root, which would be
  served instead of the app to its own members too. `posts/hello/index.html`
  answers at `posts/hello/`.
- **With no path**, the file goes to a new UUID path: a link known only to the
  people you give it to, and anyone holding it can pass it on.
- **Its type** is the Blob's, so a page goes in a Blob of `text/html`; with
  none, the path's extension decides. HTML pages include the error reporter.
  Signed-in visitors get the feedback pill. On the free plan, signed-out
  visitors see the “Made with yaks.app” badge.
- **Publishing the same path again replaces the file.** It is part of no
  release, so a deploy or a rollback never moves it.
- **Only the app's owners and editors publish**, as writing its files is theirs:
  never a visitor of an `open` app, a guest invited to the one app, or a
  sandboxed copy's page.
- **It is static**: the bytes as published, the same for everyone. To show newer
  rows, publish the page again. Its scripts run on the app's own address, so
  publish only what you would deploy.
- Published files count against the space's photos and files.

The HTTP endpoints, under the app's own `/api/`:

    PUT    ./api/public/<path>   the bytes, typed by their content-type
    POST   ./api/public          the same, at a new UUID path
    DELETE ./api/public/<path>
    GET    ./api/public          → [{path, url, sha, mime, size}]

### Blog publication

An app gets automatic blog publication by declaring `blog_publish`, `post` and
`posted` in its `vocab.json`, copied from
[@yaks/blog](https://github.com/yak-sh/yak/blob/main/packages/blog/vocab.json).
Set `"local": true` beside `$defs`, so the app keeps its posts in its own store.
Without it, an app in a space that already has a blog stores `post` and `posted`
in the other app, and neither blog publishes them correctly. A sandboxed app
cannot publish. The publisher reads the title and Markdown body from
`doc{title, body}`, and the slug, category and summary in
`post{slug, kind, summary}`. These rows are restricted to app editors. Add
`posted{at}` with the publication time to publish the article, index, Atom feed
and PNG link card under `blog/`. Editing a published row refreshes the files
without a deploy. Removing `posted{at}` unpublishes the article and card and
updates the index and feed. Removing the last one unpublishes those too. The
`blog/` paths are reserved for the publisher in apps that opt in. Preview writes
do not publish to the live app.

A post's `image` can name one of the app's own uploads, as `./api/blob/<eid>`.
The publisher serves it as a JPEG at `blog/<slug>.jpg` while the post is
published and removes it afterwards. It serves the upload's bytes unchanged, so
draw a photo again as a JPEG before uploading it, which leaves out the location
the camera recorded. `kind` is an optional label in the blog's own words.

Drawing a link card uses a few seconds of browser time, charged to the space's
AI budget. When the budget is spent, the article, index and feed are still
published and the card is tried again each day.

A row with `posted{at}` stays private until it has a valid slug, summary, title
and body. When two posted rows share a slug, the one posted first keeps the
address. The other posts publish either way.
