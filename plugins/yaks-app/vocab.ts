/** The guide tool declaration, with the current guide pages in its arguments. */
import type { VocabDoc } from '@yaks/vocab'
import { PAGES } from './guide.ts'
import document from './guide.vocab.json' with { type: 'json' }

export let slugs: string = PAGES.map((page) => page.slug).join(', ')
export let slots: Record<string, string> = {
  pages: PAGES.map((page) => `${page.slug} (${page.brief})`).join(', '),
}

let guide = document.$defs.guide
let page = guide.input.page
export let docs: VocabDoc[] = [{
  ...document,
  $defs: {
    guide: {
      ...guide,
      input: {
        page: {
          ...page,
          description: page.description.replace('{{slugs}}', slugs),
        },
      },
    },
  },
} as VocabDoc]
