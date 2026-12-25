import { description, feedback } from '@yaks/feedback'
import type { VocabDoc } from '@yaks/vocab'
import { slotted } from '@yaks/vocab/tools'
import commandsJson from './vocab/command-tools.vocab.json' with {
  type: 'json',
}
import guideJson from './vocab/guide-tools.vocab.json' with { type: 'json' }
import raw from './vocab/support-tools.vocab.json' with { type: 'json' }

let { feedback: hosted, about } = raw.$defs

/** What fills the `guide` tool's words: the pages the host lends it
 * (./guide-tools.ts). */
export let guideSlots = (
  pages: readonly { slug: string; brief: string }[],
): Record<string, string> => ({
  pages: pages.map((page) => `${page.slug} (${page.brief})`).join(', '),
  slugs: pages.map((page) => page.slug).join(', '),
})

/** The tools anybody may call (./support-tools.ts), the pair that lists and
 * runs commands (./command-tools.ts), and `guide`. Feedback takes what every
 * host's takes (@yaks/feedback), and what a hosted thread adds. */
export let docs: VocabDoc[] = [
  {
    ...raw,
    $defs: {
      feedback: slotted({
        ...hosted,
        input: { ...feedback.input.properties, ...hosted.input },
      }, { feedback: description }),
      about,
    },
  } as VocabDoc,
  commandsJson as VocabDoc,
  guideJson as VocabDoc,
]
