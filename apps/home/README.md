# home

yaks.app's own pages: the home page and its variants, pricing, help, the legal
pages and the style guide, as the `home` app in the `yak` space. The apex
answers each from here (workers/yak site.ts `HOME`), as an app answers at a
custom domain's root, so they wear the platform's scripts and the words of this
release's `copy.json`.

The pages are drawn from packages/site/pages/*.tsx with @yaks/ui's parts.
`deno task content` writes them here (workers/yak/site/mod.ts `drawn`); commit
them with the change that drew them. `copy.json` is their words, edited on the
page or here, and never written by that step.

The box's deploy catch-up releases them once the commit that changed them is
live (packages/admin README, "The deploy catch-up"), as

```sh
yak admin push apps/home --space yak --as admin@bot.yak.sh
```

does by hand. Until the app holds a page, and whenever it can't answer one, the
Worker's own copy of it answers instead. So does it while the app's page is
another drawing than the deploy's: each page names its drawing, a hash of its
markup (workers/yak drawing.ts), and the Worker's scripts and sheet were made
beside its own copy, so between a deploy and the release that follows it a
visitor is served the markup those scripts read.

## Blog rows

The home store's blog vocabulary is drawn from `@yaks/blog` by
`deno task content`.
`post{slug, kind, summary, action, href, x, image, alt, clip}` restricts the
whole post row, including `doc{title, body}`, to app editors. `posted{at}`
selects a row for publication, not for anonymous store reads. The `blog_publish`
effect reads the current posted rows and publishes the index, articles, Atom
feed and PNG link cards through the public file door. Changes to a published row
need no deploy. Remove `posted{at}` to take the article off the index and feed
and unpublish the article and its card. While no row is posted there is no index
or feed, and the site's footers and sitemap leave the blog out. Preview writes
do not publish to the live app.
