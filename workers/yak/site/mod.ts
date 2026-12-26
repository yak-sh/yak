// The site's pages (@yaks/site) as yaks.app draws them: the home app's words
// and the kit as its pages wear it.
//
// They are the files of the home app (apps/home, workers/yak site.ts `HOME`),
// which answers them at the apex: gen.ts writes them there (`drawn`), the
// pre-commit hook stages them with the change that drew them, and
// the box's deploy catch-up releases them once main's head is live
// (packages/admin service.ts `RELEASED`). The deploy's build (../assets.ts)
// writes every page into public/ too: the Worker's own file answers a page
// until the app does,
// whenever it can't, and while the app's is another drawing (site.ts
// `sitePage`, drawing.ts). Those are made, not kept, as `_ui.css` is:
// public/*.html is gitignored.
import { site } from '@yaks/site'
import { worn } from '@yaks/site/sheet-assets'
import { COPY } from './copy.ts'

/** Where the home app's files are kept. */
export let HOME = new URL('../../../apps/home/', import.meta.url)

export let { PAGES, page, drawn } = site({ copy: COPY, worn })
