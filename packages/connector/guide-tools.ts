// The `guide` tool: the guide the host's site serves, read through the
// connector. The host lends the pages; none are this package's.
import { argsOf } from '@yaks/graph/call'
import type { Runs } from '@yaks/graph/tools'
import { saying } from '@yaks/tools/value'

/** What a host lends the tool. */
export type Guiding = {
  guide: {
    /** the subjects there is a page on */
    slugs: readonly string[]
    /** a page's markdown, or with no slug the overview of them all */
    read: (slug?: string) => Promise<string>
  }
}

export let runs = (_host: unknown, { reach }: { reach: Guiding }): Runs => ({
  guide: async (call) => {
    let { slugs, read } = reach.guide
    let { page } = argsOf(call)
    let asked = typeof page == 'string'
      ? page.trim().toLowerCase().replace(/\.md$/, '')
      : ''
    let subject = slugs.find((slug) => slug == asked)
    let markdown = await read(subject)
    return saying(
      asked && !subject
        ? `There is no guide page \`${asked}\`. The pages are ${
          slugs.join(', ')
        }. Here is the map.\n\n${markdown}`
        : markdown,
    )
  },
})
