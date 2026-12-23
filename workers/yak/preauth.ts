import { preauth } from '@yaks/platform/preauth'
import { APP_CULTURE } from './content.ts'
import { PAGES, uriOf, whole } from './guide.ts'
import { IDEAS } from './prompts.ts'
import { connector } from './seo.ts'

export { EITHER, NO_ARGS, NOAUTH, SIGNIN, spoken } from '@yaks/platform/preauth'
export type { Doc, Says, Site } from '@yaks/platform/preauth'

export let { about, answer, docs, guideText, publics, servedGuideText, what } =
  preauth({
    culture: APP_CULTURE,
    pages: PAGES,
    uriOf,
    whole,
    ideas: IDEAS,
    connector,
    text: async (path) => (await import('./guide-text.ts')).TEXT[path],
  })
export let DOCS = docs()
export let PUBLIC = publics()
