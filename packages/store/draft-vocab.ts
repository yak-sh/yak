// Which unreleased vocabulary a caller means, decided once for every tool
// that names a component: a query refused for a word, and graph_schema.
import type { RefusalText } from '@yaks/tools/errors'
import type { VocabDoc } from '@yaks/vocab'
import { writes } from '@yaks/member'
import { PLATFORM_STORE } from '@yaks/platform/names'
import type { Reach } from './store-reach.ts'

/** What a draft says of a word, `declared` when it declares it. */
export type DraftSays = RefusalText & { declared?: boolean }

/** The vocabulary of one app's selected draft. */
export type DraftVocab = {
  /** its declarations, absent where the file could not be read */
  doc?: VocabDoc
  /** the call that releases the draft */
  release: RefusalText
  says: (word: string) => DraftSays
}

/** The unreleased vocabulary a call over some apps means. */
export type Unreleased = Partial<Pick<DraftVocab, 'doc' | 'release'>> & {
  /** why the live vocabulary lacks a word */
  summary: (said: DraftSays) => string
  says: (word: string) => DraftSays | undefined
}

/**
 * The draft a call over `where` means: the one app it names, or the only app
 * never released among several. The caller must be able to write the app.
 * Where several apps were never released, it asks which one. A released app's
 * draft speaks only for the words it declares; the live release answers for
 * the rest.
 */
export let unreleased = async (
  where: Reach[],
  read: (target: Reach) => Promise<DraftVocab | undefined>,
): Promise<Unreleased | undefined> => {
  let drafts = where.filter(({ app, who }) =>
    app.store != PLATFORM_STORE && !who.guest && writes(who.role) &&
    (where.length == 1 || !app.version)
  )
  let absent = () => 'The query word is absent from live vocabulary.'
  if (drafts.length > 1) {
    return {
      summary: absent,
      says: (word) => ({
        text:
          `If .${word} is in a draft, pass its app as "space/app" to check the draft vocabulary.`,
        commands: [],
      }),
    }
  }
  let [target] = drafts
  let draft = target && await read(target)
  if (!draft) return
  let { doc, release, says } = draft
  if (!target.app.version) {
    return {
      doc,
      release,
      says,
      summary: (said) =>
        said.declared
          ? 'The query names a draft-only word. Release the draft with app_deploy, then retry.'
          : 'The app has no deployed vocabulary for this query. Check the draft vocabulary before deploying.',
    }
  }
  return {
    doc,
    release,
    summary: absent,
    says: (word) => {
      let said = says(word)
      return said.declared ? said : undefined
    },
  }
}
