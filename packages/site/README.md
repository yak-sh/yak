# @yaks/site

yaks.app's public pages and the brand they share.

`.` draws the home page, the audience landing pages, pricing, help, the legal
pages and the style guide. The host hands in the pages' words (a @yaks/copy
`Copy`) and the kit as its pages wear it, and gets each page as a file:

```ts
import { site } from '@yaks/site'
import type { Composition } from '@yaks/ui'
import type { Copy } from '@yaks/copy'

export let index = (copy: Copy, worn: Composition): string =>
  site({ copy, worn }).page('index.html')
```

A page names its drawing, a hash of its outline, so a page filled with other
words is the same drawing. On yaks.app the words are `apps/home/copy.json`,
which `workers/yak/site/` hands in and `deno task content` draws from into
`apps/home`.

- `./document`: the document every page of the platform is. `page` renders a
  tree of parts, `shell` takes markup already drawn, and each loads the scripts
  its parts call for.
- `./crawlers`: robots.txt, the sitemap, llms.txt, security.txt and the
  connector's name and icons, over the guide the host lends.
- `./listed-pages`: the public pages as those lists name them.
- `./status-pages`: what a person sees when nothing is at an address, an app or
  space is in the trash, something broke, or a drop or invitation is answered.
- `./data-page`: the page @yaks/data-editor draws an app's data on.
- `./shell`: the public pages' head, header and footer. `topped` draws the
  header in a copy's words, and `drawnUnder` a page under it.
- `./sheets`, `./page-imports`: the head's links, module preloads and import
  map.
- `./page-assets`: the files that document loads, as data for whoever builds or
  serves them (@yaks/web/assets).
- `./page-assets`: the files a page loads, for a host to build or serve: its
  scripts (`pageAssets`), what is kept in `static/` (`pageFiles`) and its
  stylesheets (`pageSheets`).
- `./friends-pane`: the friends dock's page, framed beside an app, over the
  sign-in and skin its host reads.
- `./sheet-assets`, `./ui-guide`: the kit as these pages wear it, and the kit's
  own guide.
- `./copy`: the props of an element that shows a snippet of the copy (`text`,
  `attr`, `list`, `voiced`), and `worded`, which draws with a copy's words.
- `./home`, `./home/sky`: the parts a home page is told with, and the sky over
  it. `./home/assets` names the sheets, scripts and pictures they load, and the
  font.
- `./home/demos`, `./examples`: the demos the phone plays and the apps the
  carousel shows.
- `./townships`: the township page, and the deadlines script its calculator
  imports.
- `./mascot`: the yak, idle or at work, which the signed-in pages and the
  Operator show too.

Which page answers a request, and what is cached, are the host's: nothing here
reads a request. @yaks/platform does not import this package, so what its pages
show of the brand, such as the sign-in's sky, their host lends them.
