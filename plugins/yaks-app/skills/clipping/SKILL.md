---
name: clipping
description: "Web Clipping (yaks.app). Web clipping, saving a page somebody is reading on another site into the app's store: a worker route that fetches the URL and reads its JSON-LD, Open Graph and meta tags and title with HTMLRewriter, one row per URL, a recipe example that keeps the picture, a bookmarklet that opens the app's clip page, why a script on another site cannot write to an app (no cross-origin writes), what to tell the person when a site blocks the fetch, and re-clipping a page on a schedule with a worker command and a wake."
---

# Web Clipping

**Web clipping** saves a page the person is reading on another website (a
recipe, a flat to rent, a paper, a jacket) into their app. This page shows how
to build it with what the platform has today: a route on the app's own
`worker.js` that fetches the address and reads the metadata the page carries
about itself, and a bookmarklet on their bookmarks bar that starts it.

The code is the same whatever they are saving. The worked example at the end is
recipes, because a recipe page carries more metadata than most and so uses all
three levels; the first half of the page is what you write for any site.

## Sections

The rest of this page is in the files beside this one, a file for each section.
Read the ones your task needs. They are listed in the page's order: a section
that one of them calls above, below or next is in this list.

- [Why the app fetches the page: no cross-origin writes](why-the-app-fetches-the-page-no-cross-origin-writes.md)
- [Page metadata: JSON-LD, Open Graph and the title](page-metadata-json-ld-open-graph-and-the-title.md)
- [Parsing the page with HTMLRewriter](parsing-the-page-with-htmlrewriter.md)
- [Storing the source URL, one row per URL](storing-the-source-url-one-row-per-url.md)
- [A generic clipping worker](a-generic-clipping-worker.md)
- [Example: clipping recipes](example-clipping-recipes.md)
- [The clip page (clip.html)](the-clip-page-cliphtml.md)
- [The bookmarklet](the-bookmarklet.md)
- [When a site blocks the fetch](when-a-site-blocks-the-fetch.md)
- [Re-clipping a page on a schedule](re-clipping-a-page-on-a-schedule.md)
- [Clipping on a phone](clipping-on-a-phone.md)
- [Keeping an article's text](keeping-an-articles-text.md)
- [Limitations](limitations.md)
