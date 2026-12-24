import { preauth } from '@yaks/connector/preauth'
import { APP_CULTURE } from '../../plugins/yaks-app/content.ts'
import { PAGES, uriOf, whole } from '../../plugins/yaks-app/guide.ts'
import { IDEAS } from '../../plugins/yaks-app/prompts.ts'
import { connector } from './seo.ts'

export {
  EITHER,
  NO_ARGS,
  NOAUTH,
  SIGNIN,
  spoken,
} from '@yaks/connector/preauth'
export type { Doc, Says, Site } from '@yaks/connector/preauth'

export let { about, answer, docs, guideText, publics, servedGuideText, what } =
  preauth({
    culture: APP_CULTURE,
    pages: PAGES,
    uriOf,
    whole,
    ideas: IDEAS,
    connector,
    text: async (path) =>
      (await import('../../plugins/yaks-app/guide-text.ts')).TEXT[path],
  })
export let DOCS = docs()
export let PUBLIC = publics()
