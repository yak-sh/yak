// The apex's crawler files (@yaks/site/crawlers) over yaks.app's own guide.
import { crawlers } from '@yaks/site/crawlers'
import {
  AGENT,
  DOCS,
  DRAWN,
  MARKDOWN,
  TECH,
} from '../../plugins/yaks-app/docs.ts'
import { PAGES, uriOf, whole } from '../../plugins/yaks-app/guide.ts'

export let { RENDERED, addresses, answer, llms, robots, sitemap } = crawlers({
  pages: [DOCS, TECH, AGENT],
  agent: AGENT.path,
  drawn: DRAWN,
  markdown: MARKDOWN,
  subjects: PAGES,
  whole,
  uriOf,
})
export let ADDRESSES = addresses()
